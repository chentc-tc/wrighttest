import { loadRequestHeaders, newProjectPage } from '../services/request-headers';
import '../setup-playwright-env';
import { DelayedError, UnrecoverableError, Worker, Job } from 'bullmq';
import type { Prisma } from '@prisma/client';
import type { Locator, Page } from 'playwright';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { saveScreenshot, saveFile, withTraceDirectory } from '../services/run-artifacts';
import prisma from '../prisma';
import redis from '../redis';
import { publishCapacity } from './worker-capacity';
import { testQueuePrefix, type TestJobData } from './queue';
import { getTestWorkerConcurrency, markBatchRunning, updateBatchAfterRun } from './batch-sequencer';
import { isBrowserAssertion, type FailureMode, type Step } from '../types/step';
import {
  BrowserAssertionMismatch, browserScreenshotMasks, isSensitiveAssertion, isSensitiveTarget,
  rawBrowserEvidence, redactBrowserEvidence, runBrowserAssertion, SENSITIVE_BROWSER_FIELDS
} from '../services/browser-assertion';
import { resolveBrowserUrl } from '../utils/runtime-url';
import { isKnownDevice, resolveDeviceConfig } from '../utils/devices';
import { resolveLocator } from '../utils/locator';
import { isSecretVariableName, VariableContext, VariableEngineError } from '../utils/variable-context';
import { completeSuiteChild, expireSuiteHandoffs, recoverSuiteRuns } from '../services/suite-runner';
import { notifyRunResult } from '../services/notifier';
import { getBrowserName, launchChromium } from '../utils/browser';
import { hasAssertionSteps, validateStepRequirements } from '../utils/step-validation';
import {
  completeAuthRefresh,
  failAuthRefresh,
  resolveAuthStateForExecution
} from '../services/auth-state';
import { executeDatabaseStep, openDatabaseConnection, type SqlExecutionSummary, type SqlSession } from '../services/database-connections';
import { executeHttpRequest, type HttpExecutionSummary } from '../services/http-request';
import { browserRuntime, extendedActions } from '../services/browser-actions';
import { captureBrowserValue } from '../services/value-capture';
import { isResultScreenshot, renderStepResult } from '../services/step-result-screenshot';
import { generateTestDataValue, isSecretGeneratorStep } from '../services/test-data-generators';
import { decryptRunVariablesSnapshot } from '../services/project-variable-crypto';
import {
  checkExecutionPermit, claimExecution, isBrowserWrite, PERMIT_STALE_MS, planExecution,
  resolveManagedTarget, RUN_TIMEOUT_MS, type ExecutionCheck, type ManagedTarget
} from '../services/run-execution';
import type { SuiteExecutionConfig } from '../services/suite-runner';
import {
  acquireBrowser, closeExecutionBrowsers, keepParkedPage, ManagedPage, pageCompatibilityKey, ResourceCleanError, takeParkedPage
} from '../services/execution-browser';
import {
  buildActionCandidates,
  dedupe,
  formatSelectorAttempts,
  scopedVariants,
  summarizePlaywrightError,
  type SelectorAttempt,
  type TargetAction,
  waitForUniqueSelector
} from '../utils/selector-helpers';

function getStepTarget(step: Step) {
  if (step.action === 'generateData') return step.saveAs ? `{{${step.saveAs}}}` : '';
  if (step.action === 'goto') return step.value ?? '';
  if (step.action === 'press' || step.action === 'keyboardPress' || step.action === 'selectOption') return step.value ?? '';
  if ('selector' in step && step.selector) return step.selector;
  if ('expected' in step && step.expected) return step.expected;
  return '';
}

async function runKeyboardPress(page: Page, index: number, step: Step) {
  if (!step.value?.trim()) {
    throw new Error(`keyboardPress failed: key is required for step ${index + 1}.`);
  }

  await page.keyboard.press(step.value);
}

async function runSingleTargetAction(
  page: Page,
  index: number,
  action: TargetAction,
  step: Step,
  beforeFill?: (locator: Locator) => Promise<void>
) {
  if (!step.selector) {
    throw new Error(`${action} failed: selector is required for step ${index + 1}.`);
  }

  const preferred = await waitForUniqueSelector(page, step.selector);
  if (preferred.count === 1) {
    try {
      const locator = resolveLocator(page, step.selector);
      switch (action) {
        case 'click':
          await locator.click({ timeout: 10000 });
          break;
        case 'fill':
          await beforeFill?.(locator);
          await locator.fill(step.value!);
          break;
        case 'press':
          await locator.press(step.value!);
          break;
        case 'selectOption':
          await locator.selectOption(step.value!);
          break;
        case 'waitForSelector':
          await locator.waitFor({ timeout: 10000 });
          break;
      }
      return;
    } catch (error) {
      throw new Error(
        `${action} failed for step ${index + 1}. Unique selector found: ${step.selector}. ${summarizePlaywrightError(error)}`
      );
    }
  }

  const allCandidates = buildActionCandidates(step, action);
  const attempts: SelectorAttempt[] = [];
  let lastUniqueActionError: { candidate: string; error: unknown } | null = null;

  for (const candidate of allCandidates) {
    if (candidate === step.selector) {
      attempts.push({
        candidate,
        count: preferred.count,
        error: preferred.error
      });
      continue;
    }

    let count = 0;
    try {
      count = await resolveLocator(page, candidate).count();
    } catch (error) {
      attempts.push({
        candidate,
        count: 0,
        error: summarizePlaywrightError(error)
      });
      continue;
    }

    attempts.push({ candidate, count });

    if (count !== 1) {
      continue;
    }

    try {
      const locator = resolveLocator(page, candidate);
      switch (action) {
        case 'click':
          await locator.click({ timeout: 10000 });
          break;
        case 'fill':
          await beforeFill?.(locator);
          await locator.fill(step.value!);
          break;
        case 'press':
          await locator.press(step.value!);
          break;
        case 'selectOption':
          await locator.selectOption(step.value!);
          break;
        case 'waitForSelector':
          await locator.waitFor({ timeout: 10000 });
          break;
      }
      return;
    } catch (error) {
      lastUniqueActionError = { candidate, error };
    }
  }

  const tried = formatSelectorAttempts(attempts);
  const ambiguousAttempt = attempts.find((attempt) => attempt.count > 1);

  if (lastUniqueActionError) {
    throw new Error(
      `${action} failed for step ${index + 1}. Unique selector found: ${lastUniqueActionError.candidate}. ${summarizePlaywrightError(lastUniqueActionError.error)}`
    );
  }

  if (ambiguousAttempt) {
    throw new Error(
      `${action} failed: selector ambiguous for step ${index + 1}. "${ambiguousAttempt.candidate}" matched ${ambiguousAttempt.count} elements. Tried: ${tried}`
    );
  }

  throw new Error(
    `${action} failed: selector not found for step ${index + 1}. Tried: ${tried}`
  );
}

type RunStepResult = {
  browserEvidence?: Record<string, unknown>;
  index: number;
  action: Step['action'];
  target: string;
  status: 'passed' | 'failed';
  durationMs: number;
  screenshot?: string | null;
  screenshotError?: string;
  failureMode?: FailureMode;
  expected?: string | number | boolean;
  actual?: string | number | boolean | null;
  actualUnavailableReason?: string;
  continued?: boolean;
  sensitiveFill?: boolean;
  inputValue?: string;
  error?: string | null;
  database?: SqlExecutionSummary;
  http?: HttpExecutionSummary;
  generated?: { variableName: string; generator: string; secret: boolean; value?: string | number | boolean };
  captured?: { variableName: string; source: NonNullable<Step['captureSource']> | 'sql'; type: string; secret: boolean; createdByStep: number; value?: string | number | boolean | null | Record<string, unknown> | unknown[] };
  variableError?: {
    code: string;
    variableName?: string;
    stepIndex?: number;
    expectedType?: string;
  };
};

let started = false;
let testWorker: Worker<TestJobData> | null = null;
let suiteRunCleanupTimer: NodeJS.Timeout | null = null;
const workerId = randomUUID();
let capacityTimer: NodeJS.Timeout | undefined;

async function retryAdmission(job: Job<TestJobData>, token?: string): Promise<never> {
  await job.moveToDelayed(Date.now() + 300 + Math.floor(Math.random() * 150), token);
  throw new DelayedError();
}

async function runTest(job: Job<TestJobData>, token?: string) {
  const { testRunId, testId } = job.data;
  const runSnapshot = await prisma.testRun.findUnique({
    where: { id: testRunId },
    include: { suiteRun: { select: { status: true, executionMode: true, configSnapshot: true } }, test: true }
  });
  if (!runSnapshot) throw new Error(`TestRun ${testRunId} not found`);
  if (runSnapshot.status === 'PASSED' || runSnapshot.status === 'FAILED') return;
  if (runSnapshot.status === 'PENDING' && runSnapshot.suiteRun?.status === 'CANCELLED') {
    await prisma.testRun.updateMany({
      where: { id: testRunId, status: 'PENDING' },
      data: { status: 'FAILED', error: 'Not started because the Suite Run was cancelled.', finishedAt: new Date(), durationMs: 0 }
    });
    return;
  }

  if (runSnapshot.status === 'RUNNING') {
    const permit = await prisma.runResourcePermit.findUnique({ where: { runId: testRunId } });
    if (permit && !permit.finishedAt && Date.now() - permit.heartbeatAt.getTime() <= PERMIT_STALE_MS) {
      return retryAdmission(job, token);
    }
    const error = 'Previous worker stopped with unknown state. Execution was not replayed.';
    await completeSuiteChild(testRunId, 'FAILED', [], {
      status: 'FAILED', error, finishedAt: new Date()
    }, permit ? { blockedReason: error } : undefined);
    if (runSnapshot.runMode === 'AUTH_REFRESH' && runSnapshot.authStateId) {
      await failAuthRefresh(runSnapshot.authStateId, new Error(error));
    }
    await updateBatchAfterRun(testRunId);
    return;
  }
  const test = { ...runSnapshot.test, ...(runSnapshot.executionSnapshot as unknown as ExecutionCheck | null) };
  const isAuthRefresh = runSnapshot.runMode === 'AUTH_REFRESH';
  const sharedAuthentication = isAuthRefresh || Boolean(test.useProjectAuthentication && runSnapshot.environmentId);
  let variableContext = new VariableContext();
  let target: ManagedTarget | undefined;
  let siteHeaders: Awaited<ReturnType<typeof loadRequestHeaders>> = [];
  let invalid: string | undefined;
  let legacyOnCaseOrigin = false;
  try {
    let variables: ConstructorParameters<typeof VariableContext>[0] = {
      testDataVariables: (runSnapshot.dataCaseVariables ?? {}) as Record<string, unknown>
    };
    if (runSnapshot.variablesSnapshot) {
      variables = decryptRunVariablesSnapshot(runSnapshot.variablesSnapshot) as typeof variables;
    } else if (runSnapshot.environmentId) {
      const environment = await prisma.environment.findUnique({ where: { id: runSnapshot.environmentId } });
      variables.environmentVariables = (environment?.variables ?? {}) as Record<string, unknown>;
    }
    variableContext = new VariableContext(variables);
    const config = runSnapshot.suiteRun?.configSnapshot as SuiteExecutionConfig | undefined;
    if (!isAuthRefresh) target = resolveManagedTarget(test, variableContext, config?.optimization?.resourceGroups[testId]);
    // Legacy Checks targeting the audited site cannot prove any narrower write boundary.
    if (!target?.caseIsolation && process.env.CASE_ISOLATION_ORIGIN && process.env.CASE_ISOLATION_POLICY) {
      const urls = [test.url, ...(test.steps as unknown as Step[]).flatMap(step =>
        step.action === 'goto' && step.value ? [step.value] : [])];
      legacyOnCaseOrigin = urls.some(value => {
        try {
          return new URL(resolveBrowserUrl(variableContext.interpolate(value))).origin === process.env.CASE_ISOLATION_ORIGIN;
        } catch {
          return true; // A dynamic target might resolve to the same site.
        }
      });
    }
    siteHeaders = await loadRequestHeaders(test.projectId);
    if (target?.caseIsolation && !runSnapshot.environmentId) invalid = 'Case isolation requires an authenticated environment.';
  } catch (error) {
    invalid = variableContext.redact(error instanceof Error ? error.message : String(error));
  }
  const plan = planExecution({
    suite: runSnapshot.suiteRun, suiteOrder: runSnapshot.suiteOrder, target,
    sharedAuthentication: legacyOnCaseOrigin || (sharedAuthentication && !target?.caseIsolation) || siteHeaders.length > 0
  });
  const admission = await claimExecution({
    ...plan, caseIsolation: legacyOnCaseOrigin || target?.caseIsolation,
    runId: testRunId, suiteRunId: runSnapshot.suiteRunId, projectId: test.projectId,
    environmentId: runSnapshot.environmentId, resourceId: target?.id ?? null, invalid
  });
  if (admission.status === 'wait') return retryAdmission(job, token);
  if (admission.status === 'ignored') return;

  const steps = test.steps as unknown as Step[];
  const deviceConfig = resolveDeviceConfig(test.device);
  if (test.device && !isKnownDevice(test.device)) {
    console.warn(`[Worker] Unknown device "${test.device}", using desktop`);
  }

  const screenshots: string[] = [];
  const stepResults: RunStepResult[] = [];
  const startedAt = Date.now();
  let currentStep = 0;
  let browser: Awaited<ReturnType<typeof launchChromium>> | null = null;
  let browserHandle: Awaited<ReturnType<typeof acquireBrowser>> | undefined;
  let context: Awaited<ReturnType<Awaited<ReturnType<typeof launchChromium>>['newContext']>> | null = null;
  let managed: ManagedPage | undefined;
  let reuseKey: string | undefined;
  let pageReused = false;
  let navigationReason = 'Cold navigation';
  let browserCreated = 0;
  let pagesCreated = 0;
  let navigationReadyMs: number | undefined;
  let reuseReadyMs = 0;
  let cleanup: 'not-required' | 'verified' | 'unknown' = 'not-required';
  let cleanupReason: string | undefined;
  let legacyWritePossible = false;
  let interrupted: Error | undefined;
  let checking = false;
  const checkPermit = async () => {
    if (interrupted) throw interrupted;
    await checkExecutionPermit(testRunId);
    if (interrupted) throw interrupted;
  };
  const interrupt = (error: unknown) => {
    interrupted ??= error instanceof Error ? error : new Error(String(error));
    void context?.close().catch(() => undefined);
  };
  const monitor = admission.blocked ? undefined : setInterval(() => {
    if (checking) return;
    checking = true;
    void checkPermit().catch(interrupt).finally(() => { checking = false; });
  }, 500);
  const timeout = admission.blocked ? undefined : setTimeout(() => interrupt(new Error('Run timed out.')), RUN_TIMEOUT_MS);
  let initialPage: Page | undefined;
  let resultPage: Page | undefined;
  let traceStarted = false;
  let tracePath: string | null = null;
  let traceUnavailableReason: string | null = null;
  let runError: Error | null = null;
  let firstSoftFailure: Error | null = null;
  let detachListeners: (() => void) | undefined;
  let executionPage: Page | undefined;
  let authFailure: Error | null = null;
  const configuredTimeout = Number(process.env.BROWSER_RUN_TIMEOUT_MS);
  const timeoutMs = Number.isSafeInteger(configuredTimeout) && configuredTimeout > 0 && configuredTimeout <= 2_147_483_647
    ? configuredTimeout : 10 * 60_000;
  const hasBrowserSteps = steps.some(step => !['executeSql', 'assertDatabaseResult', 'generateData', 'httpRequest'].includes(step.action));
  const deadline = hasBrowserSteps ? startedAt + timeoutMs : Infinity;
  const timer = hasBrowserSteps && !admission.blocked ? setTimeout(() => interrupt(timeoutMessage), Math.max(0, deadline - Date.now())) : undefined;
  const timeoutMessage = 'Browser run exceeded its global timeout.';
  const ensureActive = () => {
    if (Date.now() >= deadline) interrupt(timeoutMessage);
    if (interrupted) throw interrupted;
    if (authFailure) throw authFailure;
  };
  const serializedSteps = () => JSON.parse(JSON.stringify(stepResults)) as Prisma.InputJsonValue;
  const errorMessage = (error: unknown) => redactBrowserEvidence(error instanceof Error ? error.message : String(error), variableContext);
  const databaseSessions = new Map<string, { session: SqlSession; name: string; accessMode: 'READ_ONLY' | 'READ_WRITE' }>();

  console.log(`[Worker] Using ${getBrowserName()} for test run ${testRunId}`);

  try {
    if (admission.blocked) throw new Error(admission.blocked);
    await markBatchRunning(testRunId);
    await prisma.testRun.update({ where: { id: testRunId }, data: { totalSteps: steps.length, currentStep: 0 } });
    await checkPermit();
    if (isAuthRefresh && !runSnapshot.authStateId) {
      throw new Error(`Authentication refresh run ${testRunId} is missing its authentication profile.`);
    }
    if (isAuthRefresh && !hasAssertionSteps(steps)) {
      throw new Error(
        'Authentication check must contain at least one assertion that confirms login succeeded, such as Assert URL or Assert visible.'
      );
    }

    const storageState = await resolveAuthStateForExecution({
      projectId: test.projectId,
      environmentId: runSnapshot.environmentId,
      useProjectAuthentication: test.useProjectAuthentication,
      isAuthRefresh
    });
    if (target?.caseIsolation && (!storageState || siteHeaders.length)) {
      throw new Error('Case isolation requires saved authentication without shared headers.');
    }
    if (plan.reuse === 'PAGE' && target?.reuseInitialNavigation && target.readinessUrl &&
        ((!storageState && !siteHeaders.length) || target.accountId) && runSnapshot.suiteRunId) {
      navigationReason = 'No compatible page from the immediately previous resource run on this worker';
      reuseKey = pageCompatibilityKey({
        suiteRunId: runSnapshot.suiteRunId, projectId: test.projectId, environmentId: runSnapshot.environmentId,
        target, deviceConfig, siteHeaders, storageState
      });
      managed = await takeParkedPage(reuseKey, admission.previousRunId);
      if (managed) {
        try {
          const readyStarted = Date.now();
          await managed.enter(checkPermit);
          await managed.verifyClean();
          reuseReadyMs = Date.now() - readyStarted;
          pageReused = true;
          navigationReason = 'Verified clean page and explicitly reusable initial navigation';
          context = managed.context;
          browser = managed.browser.browser;
        } catch {
          await managed.close();
          managed = undefined;
          navigationReason = 'Previous page failed target, identity or clean-state verification';
        }
      }
    } else if (plan.reuse === 'PAGE') {
      navigationReason = 'Page reuse requires explicit navigation consent, a live readiness endpoint and a verified account when authenticated';
    }
    if (!context) {
      browserHandle = await acquireBrowser(test.projectId, plan.reuse !== 'OFF' && !isAuthRefresh);
      browser = browserHandle.browser;
      browserCreated = Number(!browserHandle.reused);
      await checkPermit();
      context = await browser.newContext({
        ...deviceConfig,
        ...(target || siteHeaders.length ? { serviceWorkers: 'block' as const } : {}),
        ...(target ? { acceptDownloads: false } : {}),
        ...(storageState ? { storageState } : {})
      });
      if (target) {
        managed = new ManagedPage(context, browserHandle, target);
        await managed.initialize(siteHeaders);
        await managed.enter(checkPermit);
      }
      pagesCreated++;
    }
    try {
      await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
      traceStarted = true;
    } catch (error) {
      traceUnavailableReason = `Could not start tracing: ${errorMessage(error)}`;
    }

    let page: Page = managed?.page ?? await newProjectPage(context, siteHeaders);
    const sensitiveFills = new Set<Locator>();
    initialPage = executionPage = page;
    const onCrash = (target: Page) => {
      if (target === executionPage) interrupt('Browser page crashed.');
    };
    const runtime = browserRuntime(context);
    const watchPage = (target: Page) => target.on('crash', onCrash);
    watchPage(page);
    context.on('page', watchPage);
    const onResponse = (response: import('playwright').Response) => {
      if (![401, 403].includes(response.status()) || !response.request().isNavigationRequest()) return;
      try {
        const frame = response.frame();
        if (frame === frame.page().mainFrame()) authFailure ??= new Error(`Main document was denied access (HTTP ${response.status()}).`);
      } catch {
        // Navigation responses can arrive before Playwright has created their frame.
      }
    };
    context.on('response', onResponse);
    detachListeners = () => {
      runtime.dispose();
      context?.off('response', onResponse);
      context?.off('page', watchPage);
      context?.pages().forEach(p => p.off('crash', onCrash));
    };

    for (const [index, rawStep] of steps.entries()) {
      ensureActive();
      const previous = stepResults.at(-1);
      let step = rawStep;
      const assertion = isBrowserAssertion(rawStep.action);
      const failureMode = assertion ? (!isAuthRefresh && rawStep.failureMode === 'continue' ? 'continue' : 'stop') : undefined;
      let comparison: Awaited<ReturnType<typeof runBrowserAssertion>>;
      let mismatch: BrowserAssertionMismatch | undefined;
      let sensitiveFill = rawStep.action === 'fill' && isSensitiveAssertion(rawStep);
      currentStep = index + 1;
      const stepStartedAt = Date.now();
      let stepError: Error | null = null;
      let databaseSummary: SqlExecutionSummary | undefined;
      let httpSummary: HttpExecutionSummary | undefined;
      let generatedSummary: RunStepResult['generated'];
      let capturedSummary: RunStepResult['captured'];
      let browserEvidence: RunStepResult['browserEvidence'];

      await prisma.testRun.update({
        where: { id: testRunId },
        data: {
          currentStep
        }
      });

      let groupStarted = false;
      if (traceStarted) {
        try {
          await context.tracing.group(`Step ${index + 1} · ${rawStep.action}`);
          groupStarted = true;
        } catch (error) {
          console.warn(`[Worker] Could not group trace step ${index + 1}:`, errorMessage(error));
        }
      }
      try {
        await checkPermit();
        ensureActive();
        // 真正进入下一步后才标记软断言已继续，避免末步失败或运行中断时误报。
        if (previous?.status === 'failed' && previous.failureMode === 'continue') previous.continued = true;
        step = variableContext.resolveStep(rawStep, index);
        const requirementIssue = validateStepRequirements(step);
        if (requirementIssue) {
          throw new Error(requirementIssue.message);
        }
        if (managed && isBrowserWrite(step.action)) {
          await managed.verifyIdentity();
          if (target?.accountId) await managed.verifyReadiness(false);
          await checkPermit();
          managed.allowWrites();
        }
        if (!managed && (isBrowserWrite(step.action) || ['executeSql', 'httpRequest'].includes(step.action))) {
          legacyWritePossible = true;
        }

        const action = step.action;
        if (['goto','click','press','keyboardPress','selectOption','fill','uploadFile'].includes(action)) runtime.resetResponses();
        if (extendedActions.has(action)) {
          const { page: next, ...evidence } = await runtime.run(page, step);
          if (Object.keys(evidence).length) browserEvidence = evidence;
          if (next) {
            page = next;
            executionPage = runtime.raw(page);
          }
        } else if (isBrowserAssertion(action)) {
          comparison = await runBrowserAssertion(page, { ...step, action }, variableContext, sensitiveFills);
        } else switch (action) {
          case 'generateData': {
            const variableName = step.saveAs!;
            const secret = isSecretGeneratorStep(step);
            variableContext.assertRuntimeWritable(variableName, step.replace, index);
            const generatedValue = generateTestDataValue(step.generator, step.generatorOptions);
            variableContext.setRuntime(variableName, generatedValue, {
              source: 'generated',
              secret,
              createdByStep: index + 1,
              replace: step.replace
            });
            generatedSummary = {
              variableName,
              generator: step.generator!,
              secret,
              ...(rawBrowserEvidence() || !secret ? { value: generatedValue } : {})
            };
            break;
          }
          case 'captureValue': {
            const variableName = step.saveAs!;
            variableContext.assertRuntimeWritable(variableName, step.replace, index);
            const { value: capturedValue, secret: sourceSecret } = await captureBrowserValue(page, step);
            const sensitiveCapture = typeof capturedValue === 'string' && (
              variableContext.redact(capturedValue) !== capturedValue ||
              (step.selector && await isSensitiveTarget(resolveLocator(page, step.selector), sensitiveFills))
            );
            variableContext.setRuntime(variableName, capturedValue, {
              source: 'captured',
              secret: Boolean(step.secret || sourceSecret || sensitiveCapture || isSecretVariableName(variableName)),
              createdByStep: index + 1, replace: step.replace
            });
            const entry = variableContext.resolve(variableName)!;
            capturedSummary = {
              variableName,
              source: step.captureSource!,
              type: entry.type,
              secret: entry.secret,
              createdByStep: index + 1,
              ...(rawBrowserEvidence() || !entry.secret ? { value: capturedValue } : {})
            };
            break;
          }
          case 'executeSql':
          case 'assertDatabaseResult': {
            if (step.saveResultAs) variableContext.assertRuntimeWritable(step.saveResultAs, step.replace, index);
            const connectionId = step.databaseConnectionId!;
            let databaseSession = databaseSessions.get(connectionId);
            if (!databaseSession) {
              const connection = await prisma.databaseConnection.findFirst({ where: { id: connectionId, projectId: test.projectId } });
              if (!connection) throw new Error('The database connection was not found in this project.');
              databaseSession = {
                session: await openDatabaseConnection(connection),
                name: connection.name,
                accessMode: connection.accessMode
              };
              databaseSessions.set(connectionId, databaseSession);
            }
            const execution = await executeDatabaseStep(
              databaseSession.session,
              databaseSession.name,
              databaseSession.accessMode,
              step,
              variableContext
            );
            databaseSummary = execution.summary;
            if (step.saveResultAs && Object.prototype.hasOwnProperty.call(execution, 'savedValue')) {
              variableContext.setRuntime(step.saveResultAs, execution.savedValue, {
                source: 'captured', secret: Boolean(step.secret || execution.savedValueSecret || isSecretVariableName(step.saveResultAs)),
                createdByStep: index + 1, replace: step.replace
              });
              const entry = variableContext.resolve(step.saveResultAs)!;
              capturedSummary = {
                variableName: step.saveResultAs,
                source: 'sql',
                type: entry.type,
                secret: entry.secret,
                createdByStep: index + 1,
                ...(rawBrowserEvidence() || !entry.secret ? { value: execution.savedValue } : {})
              };
            }
            break;
          }
          case 'httpRequest': {
            const execution = await executeHttpRequest(rawStep, variableContext, index);
            httpSummary = execution.summary;
            if (execution.failed) throw new Error(execution.error ?? 'HTTP assertion failed.');
            break;
          }
          case 'goto': {
            const navigationStart = Date.now();
            if (managed) {
              if (!pageReused) {
                await managed.navigate(step.options?.timeout);
                await managed.verifyClean();
                if (reuseKey) await managed.recordStorage();
              }
            } else {
              await page.goto(resolveBrowserUrl(step.value!), { waitUntil: 'domcontentloaded', timeout: step.options?.timeout });
            }
            if (index === 0) navigationReadyMs = Date.now() - navigationStart + reuseReadyMs;
            break;
          }
          case 'click': {
            const opener = page;
            if (step.options?.followPopup) {
              const [popup] = await Promise.all([
                opener.waitForEvent('popup', { timeout: step.options.timeout ?? 30_000 }),
                runSingleTargetAction(opener, index, 'click', step)
              ]);
              page = executionPage = popup;
            } else {
              await runSingleTargetAction(opener, index, 'click', step);
            }
            break;
          }
          case 'fill':
            sensitiveFill ||= isSensitiveAssertion(step) || variableContext.redact(step.value!) !== step.value;
            if (sensitiveFill) variableContext.rememberSensitiveInput(step.value!);
            await runSingleTargetAction(page, index, 'fill', step, async locator => {
              if (!sensitiveFill && await isSensitiveTarget(locator, sensitiveFills)) {
                sensitiveFill = true;
                variableContext.rememberSensitiveInput(step.value!);
              }
              if (sensitiveFill) sensitiveFills.add(locator);
            });
            break;
          case 'press':
            await runSingleTargetAction(page, index, 'press', step);
            break;
          case 'keyboardPress':
            await runKeyboardPress(page, index, step);
            break;
          case 'selectOption':
            await runSingleTargetAction(page, index, 'selectOption', step);
            break;
          case 'waitForSelector':
            await runSingleTargetAction(page, index, 'waitForSelector', step);
            break;
          default:
            throw new Error(`Unsupported action: ${step.action}`);
        }
        if (action !== 'handleDialog' || index === steps.length - 1) await runtime.finish();
        ensureActive();
      } catch (error) {
        if (Date.now() >= deadline) interrupt(timeoutMessage);
        error = interrupted ?? authFailure ?? error;
        if (error instanceof BrowserAssertionMismatch) mismatch = error;
        const message = error instanceof Error ? error.message : String(error);
        if (error instanceof Error && 'databaseSummary' in error) {
          databaseSummary = error.databaseSummary as SqlExecutionSummary;
        }
        if (error instanceof ResourceCleanError) {
          cleanup = 'unknown';
          cleanupReason = error.message;
        }
        stepError = error instanceof VariableEngineError
          ? error
          : new Error(redactBrowserEvidence(message, variableContext));
      } finally {
        let screenshot: string | null = null;
        let screenshotError: string | undefined;
        const durationMs = Date.now() - stepStartedAt;
        try {
          let screenshotPage = page;
          const summary = isResultScreenshot(step.action);
          if (summary) {
            resultPage ??= await context.newPage();
            await renderStepResult(resultPage, {
              step: index + 1, action: step.action, durationMs,
              http: httpSummary, database: databaseSummary, error: stepError?.message
            });
            screenshotPage = resultPage;
          }
          const filename = `${testRunId}_step${index + 1}${stepError ? '_failed' : ''}.png`;
          const mask = summary ? [] : await browserScreenshotMasks(screenshotPage, step, variableContext, sensitiveFills);
          await saveScreenshot(testRunId, filename, await screenshotPage.screenshot({ fullPage: summary, timeout: 10_000, mask }));
          screenshots.push(filename);
          screenshot = filename;
        } catch (error) {
          screenshotError = errorMessage(error);
        } finally {
          if (groupStarted) await context.tracing.groupEnd().catch((error) => {
            console.warn(`[Worker] Could not close trace group for step ${index + 1}:`, errorMessage(error));
          });
        }

        stepResults.push({
          index,
          action: step.action,
          ...(browserEvidence ? { browserEvidence } : {}),
          ...(step.action === 'fill' ? { sensitiveFill } : {}),
          ...comparison,
          ...(rawBrowserEvidence() && step.action === 'fill' ? { inputValue: step.value } : {}),
          target: rawBrowserEvidence() ? getStepTarget(step) : sensitiveFill || isSensitiveAssertion(rawStep) || mismatch?.expected === '[redacted]'
            ? '[redacted]' : redactBrowserEvidence(assertion ? rawStep.selector ?? '' : getStepTarget(rawStep), variableContext),
          ...(failureMode ? { failureMode } : {}),
          ...(stepError ? { continued: false } : {}),
          ...(mismatch ? { expected: mismatch.expected, actual: mismatch.actual, actualUnavailableReason: mismatch.actualUnavailableReason }
            : assertion && stepError ? { actual: null, actualUnavailableReason: 'The assertion did not complete a comparison.' } : {}),
          status: stepError ? 'failed' : 'passed',
          durationMs,
          screenshot,
          ...(screenshotError ? { screenshotError } : {}),
          error: stepError?.message ?? null,
          ...(stepError instanceof VariableEngineError ? {
            variableError: {
              code: stepError.code,
              ...(stepError.variableName ? { variableName: stepError.variableName } : {}),
              ...(stepError.stepIndex === undefined ? {} : { stepIndex: stepError.stepIndex }),
              ...(stepError.expectedType ? { expectedType: stepError.expectedType } : {})
            }
          } : {}),
          ...(databaseSummary ? { database: databaseSummary } : {}),
          ...(httpSummary ? { http: httpSummary } : {}),
          ...(generatedSummary ? { generated: generatedSummary } : {}),
          ...(capturedSummary ? { captured: capturedSummary } : {})
        });
      }

      await prisma.testRun.update({ where: { id: testRunId }, data: { stepResults: serializedSteps(), screenshots } });
      ensureActive();
      if (stepError) {
        if (!mismatch || failureMode !== 'continue') throw stepError;
        firstSoftFailure ??= stepError;
      }
    }

    ensureActive();
    if (isAuthRefresh) {
      // SPA login handlers can finish after the click action itself resolves.
      await page.waitForTimeout(500);
      await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => undefined);
      ensureActive();
      const capturedState = await context.storageState({ indexedDB: true });
      await completeAuthRefresh({
        profileId: runSnapshot.authStateId!,
        authCheckId: test.id,
        runId: testRunId,
        state: capturedState
      });
    }
  } catch (error) {
    runError = new Error(errorMessage(error));
  } finally {
    if (managed?.attemptedWrite || (managed && (!runError || target?.caseIsolation))) {
      try {
        await checkPermit();
        await managed.verifyClean();
        cleanup = 'verified';
        cleanupReason = undefined;
      } catch (error) {
        cleanup = 'unknown';
        cleanupReason = `Clean state could not be verified: ${errorMessage(error)}`;
        runError ??= new Error(cleanupReason);
      }
    }
    if (initialPage && stepResults.length === 0) {
      const name = `${testRunId}_run.png`;
      try {
        await saveScreenshot(testRunId, name, await initialPage.screenshot({ timeout: 10000, mask: rawBrowserEvidence() ? [] : initialPage.frames().map(frame => frame.locator(SENSITIVE_BROWSER_FIELDS)) }));
        screenshots.push(name);
      } catch (error) {
        runError ??= new Error(`Could not save the run screenshot: ${errorMessage(error)}`);
      }
    }
    await Promise.all([...databaseSessions.values()].map(({ session }) => session.close().catch(() => {
      console.warn('[Worker] Failed to close a database session after the run.');
    })));
    if (context && traceStarted) {
      const traceName = `${testRunId}.zip`;
      const tracing = context.tracing;
      try {
        await withTraceDirectory(async dir => {
          await tracing.stop({ path: path.join(dir, traceName) });
          await saveFile(dir, traceName, { runId: testRunId });
        });
        tracePath = traceName;
      } catch (traceError) {
        traceUnavailableReason = `Could not save the trace: ${errorMessage(traceError)}`;
        tracePath = null;
        console.error(`[Worker] Failed to save trace for ${testRunId}:`, errorMessage(traceError));
      }
    } else if (context && !traceStarted) {
      traceUnavailableReason ??= 'Trace was not created because browser context failed before tracing started.';
    } else if (!context) {
      traceUnavailableReason = runError ? `Recording could not start: ${errorMessage(runError)}` : 'Browser context could not be initialized.';
    }

    try {
      detachListeners?.();
      // 复用页面前必须验证资源已恢复，并保留本次运行独立的 Trace。
      const keepPage = managed && reuseKey && !runError && !interrupted && tracePath && cleanup === 'verified'
        && await keepParkedPage(reuseKey, testRunId, managed);
      if (!keepPage) {
        if (managed) {
          await managed.close();
        } else {
          try {
            await context?.close();
          } catch (error) {
            await browserHandle?.release(true);
            browserHandle = undefined;
            throw error;
          } finally {
            await browserHandle?.release();
          }
        }
      }
    } catch (error) {
      cleanup = 'unknown';
      cleanupReason = `Could not close or park the browser safely: ${errorMessage(error)}`;
      runError ??= new Error(cleanupReason);
      if (managed) await managed.close().catch(() => undefined);
    }
    clearInterval(monitor);
    clearTimeout(timeout);
    clearTimeout(timer);
    if (interrupted) {
      runError ??= interrupted;
      if (managed?.attemptedWrite || legacyWritePossible) {
        cleanup = 'unknown';
        cleanupReason ??= 'Execution ended before resource cleanup could be verified.';
      }
    }
  }

  if (isAuthRefresh && runError && runSnapshot.authStateId) {
    await failAuthRefresh(runSnapshot.authStateId, runError).catch((authError) => {
      console.error(`[Worker] Failed to update authentication profile ${runSnapshot.authStateId}:`, authError);
    });
  }

  const completionData = {
      status: runError || firstSoftFailure ? 'FAILED' : 'PASSED',
      finishedAt: new Date(),
      durationMs: Date.now() - startedAt,
      currentStep,
      totalSteps: steps.length,
      screenshots,
      stepResults: serializedSteps(),
      error: runError ? errorMessage(runError) : firstSoftFailure?.message ?? null,
      tracePath,
    traceUnavailableReason,
    executionMetrics: {
      resourceId: target?.id ?? null,
      workerId,
      admissionBlocked: Boolean(admission.blocked),
      environmentId: runSnapshot.environmentId,
      globalLimit: admission.globalLimit,
      caseIsolation: Boolean(target?.caseIsolation),
      concurrencyLimit: plan.cap,
      serialReason: plan.fallback ?? (plan.predecessors.length ? 'Earlier Check in the same resource group' : null),
      requestedReuse: plan.reuse,
      actualReuse: pageReused ? 'PAGE' : browser && !browserCreated ? 'BROWSER' : 'OFF',
      navigationReason,
      browserCreated, pagesCreated, ...admission.timing, navigationReadyMs: navigationReadyMs ?? null,
      executionStartedAt: new Date(startedAt).toISOString(),
      executionFinishedAt: new Date().toISOString(),
      cleanup,
      cleanupReason: cleanupReason ?? null
    }
    } as const;
  await completeSuiteChild(testRunId, completionData.status, variableContext.getRuntimeEntries(), completionData,
    admission.blocked ? undefined : { blockedReason: cleanupReason });

  const finalRun = await prisma.testRun.findUnique({ where: { id: testRunId } });
  if (finalRun && !isAuthRefresh) {
    await notifyRunResult(finalRun).catch((notifyError) => {
      console.error('[Worker] Notification error:', notifyError);
    });
  }

  await updateBatchAfterRun(testRunId).catch((batchError) => {
    console.error(`[Worker] Failed to update batch for test run ${testRunId}:`, batchError);
  });

  if (runError || firstSoftFailure) {
    throw new UnrecoverableError(errorMessage(runError ?? firstSoftFailure));
  }
}

export function workerRunning() {
  return Boolean(testWorker?.isRunning() && !testWorker.isPaused());
}

export async function startTestWorker() {
  if (started) return;
  started = true;

  await recoverSuiteRuns();
  suiteRunCleanupTimer = setInterval(() => {
    void expireSuiteHandoffs().catch((error) => console.error('[Worker] Could not expire suite handoff values:', error));
  }, 10 * 60 * 1000);
  suiteRunCleanupTimer.unref();

  testWorker = new Worker<TestJobData>('test-runs', runTest, {
    connection: redis,
    prefix: testQueuePrefix,
    concurrency: getTestWorkerConcurrency()
  });

  const report = () => {
    if (testWorker) void publishCapacity(workerId, testWorker.concurrency, workerRunning())
      .catch(() => console.warn('[Worker] Capacity heartbeat failed.'));
  };
  report();
  capacityTimer = setInterval(report, 3000);
  capacityTimer.unref();

  testWorker.on('completed', (job) => {
    console.log(`[Worker] Job ${job.id} completed`);
  });

  testWorker.on('failed', (job, err) => {
    console.error(`[Worker] Job ${job?.id} failed:`, err.message);
  });
}

export async function stopTestWorker() {
  if (!testWorker) return;
  if (suiteRunCleanupTimer) clearInterval(suiteRunCleanupTimer);
  suiteRunCleanupTimer = null;
  clearInterval(capacityTimer);
  await publishCapacity(workerId, testWorker.concurrency, false).catch(() => undefined);
  await testWorker.close();
  await closeExecutionBrowsers();
  testWorker = null;
  started = false;
}
