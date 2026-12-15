import { loadRequestHeaders, newProjectPage } from '../services/request-headers';
import '../setup-playwright-env';
import { Worker, Job } from 'bullmq';
import type { Prisma } from '@prisma/client';
import type { Locator, Page } from 'playwright';
import path from 'node:path';
import { saveScreenshot, saveFile, withTraceDirectory } from '../services/run-artifacts';
import prisma from '../prisma';
import redis from '../redis';
import { testQueuePrefix, type TestJobData } from './queue';
import { getTestWorkerConcurrency, markBatchRunning, updateBatchAfterRun } from './batch-sequencer';
import { isBrowserAssertion, type FailureMode, type Step } from '../types/step';
import {
  BrowserAssertionMismatch, browserScreenshotMasks, isSensitiveAssertion, isSensitiveTarget,
  redactBrowserEvidence, runBrowserAssertion, SENSITIVE_BROWSER_FIELDS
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
import { captureBrowserValue } from '../services/value-capture';
import { isResultScreenshot, renderStepResult } from '../services/step-result-screenshot';
import { generateTestDataValue, isSecretGeneratorStep } from '../services/test-data-generators';
import { decryptRunVariablesSnapshot } from '../services/project-variable-crypto';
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

async function runTest(job: Job<TestJobData>) {
  const { testRunId, testId } = job.data;
  const runSnapshot = await prisma.testRun.findUnique({ where: { id: testRunId }, include: { suiteRun: { select: { status: true } } } });
  if (!runSnapshot) throw new Error(`TestRun ${testRunId} not found`);
  if (runSnapshot.status === 'PASSED' || runSnapshot.status === 'FAILED') return;
  if (runSnapshot.suiteRun?.status === 'CANCELLED') {
    await prisma.testRun.updateMany({
      where: { id: testRunId, status: 'PENDING' },
      data: { status: 'FAILED', error: 'Not started because the Suite Run was cancelled.', finishedAt: new Date(), durationMs: 0 }
    });
    return;
  }

  const claimed = await prisma.testRun.updateMany({ where: { id: testRunId, status: 'PENDING' }, data: { status: 'RUNNING' } });
  if (claimed.count === 0) {
    const latest = await prisma.testRun.findUnique({ where: { id: testRunId }, select: { status: true } });
    if (latest?.status !== 'RUNNING') return;
  }
  await markBatchRunning(testRunId);

  const test = await prisma.test.findUnique({ where: { id: testId } });
  if (!test) {
    throw new Error(`Test ${testId} not found`);
  }

  let variableContext = new VariableContext();
  const isAuthRefresh = runSnapshot.runMode === 'AUTH_REFRESH';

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
  let context: Awaited<ReturnType<Awaited<ReturnType<typeof launchChromium>>['newContext']>> | null = null;
  let initialPage: Page | undefined;
  let resultPage: Page | undefined;
  let traceStarted = false;
  let tracePath: string | null = null;
  let traceUnavailableReason: string | null = null;
  let runError: Error | null = null;
  let firstSoftFailure: Error | null = null;
  let interruption: Error | null = null;
  let executionPage: Page | undefined;
  let authFailure: Error | null = null;
  const configuredTimeout = Number(process.env.BROWSER_RUN_TIMEOUT_MS);
  const timeoutMs = Number.isSafeInteger(configuredTimeout) && configuredTimeout > 0 && configuredTimeout <= 2_147_483_647
    ? configuredTimeout : 10 * 60_000;
  const hasBrowserSteps = steps.some(step => !['executeSql', 'assertDatabaseResult', 'generateData', 'httpRequest'].includes(step.action));
  const deadline = hasBrowserSteps ? startedAt + timeoutMs : Infinity;
  const interrupt = (message: string) => {
    if (interruption) return;
    interruption = new Error(message);
    void executionPage?.close().catch(() => undefined);
  };
  const timeoutMessage = 'Browser run exceeded its global timeout.';
  const checkCancellation = async () => {
    if (!runSnapshot.suiteRunId || interruption) return;
    const suite = await prisma.suiteRun.findUnique({ where: { id: runSnapshot.suiteRunId }, select: { status: true } });
    if (suite?.status === 'CANCELLED') interrupt('Browser run cancelled by project user.');
  };
  let cancellationCheck: Promise<void> | undefined;
  const ensureActive = () => {
    if (Date.now() >= deadline) interrupt(timeoutMessage);
    if (interruption) throw interruption;
    if (authFailure) throw authFailure;
  };
  const serializedSteps = () => JSON.parse(JSON.stringify(stepResults)) as Prisma.InputJsonValue;
  const errorMessage = (error: unknown) => redactBrowserEvidence(error instanceof Error ? error.message : String(error), variableContext);
  const databaseSessions = new Map<string, { session: SqlSession; name: string; accessMode: 'READ_ONLY' | 'READ_WRITE' }>();

  console.log(`[Worker] Using ${getBrowserName()} for test run ${testRunId}`);

  await prisma.testRun.update({
    where: { id: testRunId },
    data: {
      status: 'RUNNING',
      totalSteps: steps.length,
      currentStep: 0,
      screenshots: [],
      stepResults: []
    }
  });

  const timer = hasBrowserSteps ? setTimeout(() => interrupt(timeoutMessage), Math.max(0, deadline - Date.now())) : undefined;
  const poll = runSnapshot.suiteRunId ? setInterval(() => {
    cancellationCheck ??= checkCancellation().catch(() => {
      interrupt('Could not check whether the Suite Run was cancelled.');
    }).finally(() => { cancellationCheck = undefined; });
  }, 250) : undefined;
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
    const siteHeaders = await loadRequestHeaders(test.projectId);
    browser = await launchChromium();
    context = await browser.newContext({
      ...deviceConfig,
      ...(siteHeaders.length ? { serviceWorkers: 'block' as const } : {}),
      ...(storageState ? { storageState } : {})
    });
    try {
      await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
      traceStarted = true;
    } catch (error) {
      traceUnavailableReason = `Could not start tracing: ${errorMessage(error)}`;
    }

    let page: Page = await newProjectPage(context, siteHeaders);
    const sensitiveFills = new Set<Locator>();
    initialPage = executionPage = page;
    const watchPage = (target: Page) => target.on('crash', () => {
      if (target === executionPage) interrupt('Browser page crashed.');
    });
    watchPage(page);
    context.on('page', watchPage);
    context.on('response', (response) => {
      if (![401, 403].includes(response.status()) || !response.request().isNavigationRequest()) return;
      try {
        const frame = response.frame();
        if (frame === frame.page().mainFrame()) authFailure ??= new Error(`Main document was denied access (HTTP ${response.status()}).`);
      } catch {
        // Navigation responses can arrive before Playwright has created their frame.
      }
    });

    for (const [index, rawStep] of steps.entries()) {
      await checkCancellation();
      ensureActive();
      const previous = stepResults.at(-1);
      let step = rawStep;
      const assertion = isBrowserAssertion(rawStep.action);
      const failureMode = assertion ? (!isAuthRefresh && rawStep.failureMode === 'continue' ? 'continue' : 'stop') : undefined;
      let mismatch: BrowserAssertionMismatch | undefined;
      let sensitiveFill = rawStep.action === 'fill' && isSensitiveAssertion(rawStep);
      currentStep = index + 1;
      const stepStartedAt = Date.now();
      let stepError: Error | null = null;
      let databaseSummary: SqlExecutionSummary | undefined;
      let httpSummary: HttpExecutionSummary | undefined;
      let generatedSummary: RunStepResult['generated'];
      let capturedSummary: RunStepResult['captured'];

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
        ensureActive();
        if (previous?.status === 'failed' && previous.failureMode === 'continue') previous.continued = true;
        step = variableContext.resolveStep(rawStep, index);
        const requirementIssue = validateStepRequirements(step);
        if (requirementIssue) {
          throw new Error(requirementIssue.message);
        }

        const action = step.action;
        if (isBrowserAssertion(action)) {
          await runBrowserAssertion(page, { ...step, action }, variableContext, sensitiveFills);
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
              ...(!secret ? { value: generatedValue } : {})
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
              ...(!entry.secret ? { value: capturedValue } : {})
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
                ...(!entry.secret ? { value: execution.savedValue } : {})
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
          case 'goto':
            await page.goto(resolveBrowserUrl(step.value!), { waitUntil: 'domcontentloaded', timeout: step.options?.timeout });
            break;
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
        ensureActive();
      } catch (error) {
        if (Date.now() >= deadline) interrupt(timeoutMessage);
        error = interruption ?? authFailure ?? error;
        if (error instanceof BrowserAssertionMismatch) mismatch = error;
        const message = error instanceof Error ? error.message : String(error);
        if (error instanceof Error && 'databaseSummary' in error) {
          databaseSummary = error.databaseSummary as SqlExecutionSummary;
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
          ...(step.action === 'fill' ? { sensitiveFill } : {}),
          target: sensitiveFill || isSensitiveAssertion(rawStep) || mismatch?.expected === '[redacted]'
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

    await checkCancellation();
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
    clearTimeout(timer);
    clearInterval(poll);
    if (initialPage && stepResults.length === 0) {
      const name = `${testRunId}_run.png`;
      try {
        await saveScreenshot(testRunId, name, await initialPage.screenshot({ timeout: 10000, mask: initialPage.frames().map(frame => frame.locator(SENSITIVE_BROWSER_FIELDS)) }));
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

    if (context) {
      await context.close().catch((closeError) => {
        console.error(`[Worker] Failed to close context for ${testRunId}:`, errorMessage(closeError));
      });
    }

    if (browser) {
      await browser.close().catch((closeError) => {
        console.error(`[Worker] Failed to close browser for ${testRunId}:`, errorMessage(closeError));
      });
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
      error: (runError ?? firstSoftFailure)?.message ?? null,
      tracePath,
      traceUnavailableReason
    } as const;
  await completeSuiteChild(testRunId, completionData.status, variableContext.getRuntimeEntries(), completionData);

  const finalRun = await prisma.testRun.findUnique({ where: { id: testRunId } });
  if (finalRun && !isAuthRefresh) {
    await notifyRunResult(finalRun).catch((notifyError) => {
      console.error('[Worker] Notification error:', notifyError);
    });
  }

  await updateBatchAfterRun(testRunId).catch((batchError) => {
    console.error(`[Worker] Failed to update batch for test run ${testRunId}:`, batchError);
  });

  if (runError) {
    throw runError;
  }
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
  await testWorker.close();
  testWorker = null;
  started = false;
}
