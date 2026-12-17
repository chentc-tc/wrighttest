import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { jsonBody, redactStrings, WrightTestApi } from './api.js';
import { compareRuns, failureAnalysis, safeMetrics, suiteSummary, type SuiteReport } from './run-analysis.js';

const browserAssertions = new Set(['assertVisible', 'assertHidden', 'assertText', 'assertValue', 'assertURL', 'assertTitle', 'assertChecked', 'assertCount']);

export const StepSchema = z.object({
  action: z.enum(['goto', 'click', 'fill', 'press', 'keyboardPress', 'hover', 'scroll', 'uploadFile', 'download', 'switchTab', 'closeTab', 'waitForResponse', 'waitForURL', 'handleDialog', 'switchFrame', 'selectOption', 'assertVisible', 'assertHidden', 'assertText', 'assertValue', 'assertURL', 'assertTitle', 'assertChecked', 'assertCount', 'waitForSelector', 'executeSql', 'assertDatabaseResult', 'generateData', 'captureValue', 'httpRequest']),
  fileName: z.string().max(200).optional(),
  mimeType: z.string().max(128).regex(/^[\w.+-]+\/[\w.+-]+$/).optional(),
  failureMode: z.enum(['stop', 'continue']).optional().describe('Browser assertion only: continue records a mismatch and continues, with a failed final run.'),
  generator: z.enum(['username', 'email', 'password', 'uuid', 'string', 'number', 'boolean', 'date', 'timestamp', 'pattern']).optional(),
  generatorOptions: z.record(z.string().max(64), z.union([z.string().max(512), z.number().finite(), z.boolean()])).refine((options) => Object.keys(options).length <= 20).optional(),
  saveAs: z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/).optional(),
  captureSource: z.enum(['text', 'input', 'attribute', 'url', 'count']).optional(),
  attributeName: z.string().max(256).optional(),
  secret: z.boolean().optional(),
  replace: z.boolean().optional(),
  selector: z.string().optional(),
  selectorCandidates: z.array(z.string()).optional(),
  elementText: z.string().optional(),
  elementTag: z.string().optional(),
  value: z.string().optional(),
  expected: z.string().optional(),
  databaseConnectionId: z.string().min(1).optional(),
  sql: z.string().max(20_000).optional(),
  parameters: z.record(z.string(), z.union([z.string().max(10_000), z.number().finite(), z.boolean(), z.null()])).optional(),
  assertion: z.object({ type: z.enum(['rowCountEquals', 'rowCountGreaterThan', 'empty', 'notEmpty', 'columnEquals', 'columnContains', 'columnNotNull', 'affectedRowsEquals']), expected: z.string().optional(), column: z.string().max(256).optional(), rowIndex: z.number().int().nonnegative().max(100).optional() }).optional(),
  waitForResult: z.object({ timeoutMs: z.number().int().min(250).max(30_000), pollIntervalMs: z.number().int().min(250).max(5_000) }).optional(),
  saveResultAs: z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/).optional(),
  saveResultType: z.enum(['column', 'rowCount', 'affectedRows']).optional(),
  saveRowIndex: z.number().int().nonnegative().max(100).optional(),
  saveColumn: z.string().max(256).optional(),
  captureRows: z.boolean().optional(),
  http: z.object({
    method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']), url: z.string().min(1).max(8192),
    headers: z.array(z.object({ key: z.string().max(256), value: z.string().max(10000), enabled: z.boolean(), secret: z.boolean().optional() })).max(100).optional(),
    queryParams: z.array(z.object({ key: z.string().max(256), value: z.string().max(10000), enabled: z.boolean() })).max(100).optional(),
    body: z.object({ type: z.enum(['none', 'json', 'text', 'form-urlencoded']), value: z.string().max(512000).optional(), fields: z.array(z.object({ key: z.string().max(256), value: z.string().max(10000), enabled: z.boolean() })).max(100).optional() }).optional(),
    timeoutMs: z.number().int().min(100).max(120000).optional(), followRedirects: z.boolean().optional(),
    auth: z.discriminatedUnion('type', [z.object({ type: z.literal('none') }), z.object({ type: z.literal('bearer'), token: z.string().max(10000) }), z.object({ type: z.literal('basic'), username: z.string().max(2000), password: z.string().max(10000) }), z.object({ type: z.literal('apiKey'), apiKeyName: z.string().min(1).max(256), apiKeyValue: z.string().max(10000), apiKeyLocation: z.literal('header') })]).optional(),
    assertions: z.array(z.record(z.string(), z.unknown())).max(100).optional(),
    capture: z.array(z.object({ source: z.enum(['jsonPath', 'responseHeader', 'status', 'responseTime', 'textBody']), path: z.string().max(256).optional(), headerName: z.string().max(256).optional(), saveAs: z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/), secret: z.boolean().optional(), replace: z.boolean().optional() })).max(100).optional()
  }).optional(),
  options: z.object({ exact: z.boolean().optional(), timeout: z.number().int().positive().optional(), nth: z.number().int().nonnegative().optional(), followPopup: z.boolean().optional() }).optional()
}).superRefine((step, ctx) => {
  if (step.failureMode === 'continue' && !browserAssertions.has(step.action)) {
    ctx.addIssue({ code: 'custom', path: ['failureMode'], message: 'Only browser assertions can continue on failure' });
  }
});

const TestDataSchema = z.array(z.object({
  name: z.string().min(1).max(150),
  enabled: z.boolean(),
  variables: z.record(z.string(), z.union([
    z.string(),
    z.object({ kind: z.literal('literal'), value: z.unknown() }).strict(),
    z.object({ kind: z.literal('reference'), name: z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/), source: z.enum(['project', 'environment']).optional() }).strict(),
    z.object({ kind: z.literal('generated'), generator: z.enum(['username', 'email', 'password', 'uuid', 'string', 'number', 'boolean', 'date', 'timestamp', 'pattern']), options: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(), secret: z.boolean().optional() }).strict()
  ]))
})).max(100);

const ResourceGuard = z.object({
  variable: z.string(), caseIsolation: z.boolean().optional(), identitySelector: z.string(), cleanSelector: z.string(), writePath: z.string().optional(),
  readinessPath: z.string().optional(), accountVariable: z.string().optional(),
  reuseInitialNavigation: z.boolean().optional()
}).strict().nullable().optional();

const SuiteOptimization = z.object({
  maxConcurrency: z.number().int().min(1).max(16).optional(),
  reuse: z.enum(['OFF', 'BROWSER', 'PAGE']).optional(),
  resourceGroups: z.record(z.string(), z.string()).optional()
}).strict();

const SuiteFields = {
  name: z.string().min(1).max(100).optional(),
  executionMode: z.enum(['INDEPENDENT', 'SEQUENTIAL']).optional(),
  optimization: SuiteOptimization.optional(),
  orderedCheckIds: z.array(z.string().min(1)).min(1).optional(),
  dataCaseIndexes: z.record(z.string(), z.number().int().nonnegative()).optional(),
  mappings: z.array(z.object({
    sourceTestId: z.string().min(1), outputVariable: z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/),
    targetTestId: z.string().min(1), targetVariable: z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/),
    required: z.boolean().default(true), expectedType: z.enum(['string', 'number', 'boolean', 'json', 'null']).optional()
  })).optional()
};

const CheckFields = {
  resourceGuard: ResourceGuard,
  moduleId: z.string().min(1).nullable().optional(),
  name: z.string().min(1).max(200),
  url: z.string().min(1),
  steps: z.array(StepSchema),
  testData: TestDataSchema,
  device: z.string().nullable(),
  environmentId: z.string().nullable(),
  useProjectAuthentication: z.boolean()
};

const UpdateCheckFields = {
  resourceGuard: ResourceGuard,
  moduleId: z.string().min(1).nullable().optional(),
  name: z.string().min(1).max(200).optional(),
  url: z.string().min(1).optional(),
  steps: z.array(StepSchema).optional(),
  testData: TestDataSchema.optional(),
  device: z.string().nullable().optional(),
  environmentId: z.string().nullable().optional(),
  useProjectAuthentication: z.boolean().optional()
};

type ProjectSummary = {
  id: string; name: string; createdAt?: string; updatedAt?: string; currentUserRole?: string;
  checksCount?: number; summary?: unknown; [key: string]: unknown;
};

type RunPayload = {
  id: string;
  status: string;
  executionMetrics?: SuiteReport['testRuns'][number]['executionMetrics'];
  queuedAt?: string | null;
  startedAt?: string;
  finishedAt?: string | null;
  durationMs?: number | null;
  error?: string | null;
  currentStep?: number | null;
  totalSteps?: number | null;
  executedSteps?: number;
  passedSteps?: number;
  failedSteps?: number;
  unexecutedSteps?: number;
  progressPercent?: number;
  firstUnexecutedStep?: number;
  screenshots?: unknown;
  screenshotIndices?: number[];
  artifactPageBase?: string;
  stepResults?: unknown;
  trace?: { available?: boolean; state?: string; reason?: string; downloadUrl?: string; viewerUrl?: string };
  environment?: { variables?: unknown } | null;
  dataCaseVariables?: unknown;
  [key: string]: unknown;
};

const READ_ROLES = 'Owner, Editor, or Viewer';
const WRITE_ROLES = 'Owner or Editor';

function result(value: unknown) {
  const safeValue = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : { result: value };
  return { content: [{ type: 'text' as const, text: jsonBody(value) }], structuredContent: safeValue };
}

function fail(error: unknown) {
  const message = error instanceof Error ? error.message : 'WrightTest operation failed';
  return { content: [{ type: 'text' as const, text: message }], isError: true };
}

function projectView(project: ProjectSummary) {
  return {
    id: project.id,
    name: project.name,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    currentUserRole: project.currentUserRole,
    checksCount: project.checksCount,
    summary: project.summary
  };
}

function checkView(check: Record<string, unknown>) {
  return {
    id: check.id,
    projectId: check.projectId,
    moduleId: check.moduleId,
    name: check.name,
    url: check.url,
    device: check.device,
    environmentId: check.environmentId,
    useProjectAuthentication: check.useProjectAuthentication,
    resourceGuard: check.resourceGuard,
    steps: Array.isArray(check.steps) ? check.steps.map(step => browserAssertions.has(step?.action)
      ? { ...step, failureMode: step.failureMode === 'continue' ? 'continue' : 'stop' } : step) : check.steps,
    createdAt: check.createdAt,
    updatedAt: check.updatedAt
  };
}

const secretName = /(pass(word)?|secret|token|api[_-]?key|authorization|auth[_-]?code|verification[_-]?code|otp|cookie|credential|private[_-]?key)/i;

function safeRunPayload(run: RunPayload, api: WrightTestApi) {
  const environmentVariables = run.environment?.variables;
  const dataCaseVariables = run.dataCaseVariables;
  const secrets = [environmentVariables, dataCaseVariables]
    .filter((value): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value)))
    .flatMap((variables) => Object.entries(variables)
      .filter(([name]) => secretName.test(name))
      .map(([, value]) => value)
      .filter((value): value is string => typeof value === 'string'));
  const isSensitiveVariableName = (value: unknown) => typeof value === 'string' && secretName.test(value);
  const rawStepResults = Array.isArray(run.stepResults) ? run.stepResults : [];
  for (const step of rawStepResults) {
    if (!step || typeof step !== 'object' || Array.isArray(step)) continue;
    const record = step as Record<string, unknown>;
    const generated = record.generated;
    if (generated && typeof generated === 'object' && !Array.isArray(generated)) {
      const entry = generated as Record<string, unknown>;
      if ((entry.secret === true || entry.generator === 'password' || isSensitiveVariableName(entry.variableName)) &&
          typeof entry.value === 'string' && entry.value.length > 0) secrets.push(entry.value);
    }
    const captured = record.captured;
    if (captured && typeof captured === 'object' && !Array.isArray(captured)) {
      const entry = captured as Record<string, unknown>;
      if ((entry.secret === true || isSensitiveVariableName(entry.variableName)) && typeof entry.value === 'string' && entry.value.length > 0) secrets.push(entry.value);
    }
  }
  const hasShortSecret = secrets.some((secret) => secret.length > 0 && secret.length < 3);
  const gateway = new URL(api.absoluteUrl(''));
  const pageBase = /^\/api\/?$/.test(gateway.pathname)
    ? new URL('/runs/' + encodeURIComponent(run.id) + '/artifacts/', gateway).href : run.artifactPageBase;
  const browserLink = (artifact: string) => pageBase ? new URL(artifact, pageBase).href : undefined;
  const images = Array.isArray(run.screenshots) ? run.screenshots.map((url, position) => ({
    index: run.screenshotIndices?.[position] ?? position, url
  })).filter(({ url }) => typeof url === 'string' && url.startsWith('/api/artifacts?ticket=')) : [];
  const screenshotLinks = new Map(images.map(({ url, index }) => [url, browserLink(`screenshot/${index}`)]));
  const stepResults = rawStepResults.map((step) => {
    if (!step || typeof step !== 'object' || Array.isArray(step)) return null;
    const record = step as Record<string, unknown>;
    const generatedRecord = record.generated && typeof record.generated === 'object' && !Array.isArray(record.generated)
      ? record.generated as Record<string, unknown>
      : undefined;
    const capturedRecord = record.captured && typeof record.captured === 'object' && !Array.isArray(record.captured)
      ? record.captured as Record<string, unknown>
      : undefined;
    const httpRecord = record.http && typeof record.http === 'object' && !Array.isArray(record.http)
      ? record.http as Record<string, unknown>
      : undefined;
    const generatedSecret = generatedRecord && (
      generatedRecord.secret === true || generatedRecord.generator === 'password' ||
      (typeof generatedRecord.variableName === 'string' && /(pass(word)?|secret|token|api[_-]?key|authorization|auth[_-]?code|verification[_-]?code|otp|cookie|credential|private[_-]?key)/i.test(generatedRecord.variableName))
    );
    return {
      index: record.index,
      action: record.action,
      status: record.status,
      durationMs: record.durationMs,
      error: hasShortSecret ? undefined : record.error,
      screenshotError: hasShortSecret ? undefined : record.screenshotError,
      failureMode: record.failureMode,
      expected: hasShortSecret && typeof record.expected === 'string' ? '[redacted]' : record.expected,
      actual: hasShortSecret && typeof record.actual === 'string' ? null : record.actual,
      actualUnavailableReason: hasShortSecret && typeof record.actual === 'string' ? 'Sensitive assertion evidence was withheld.' : record.actualUnavailableReason,
      continued: record.continued,
      screenshotOpenUrl: screenshotLinks.get(record.screenshot),
      browserEvidence: record.browserEvidence,
      database: record.database && typeof record.database === 'object' ? record.database : undefined,
      http: httpRecord ? {
        method: httpRecord.method,
        url: httpRecord.url,
        status: httpRecord.status,
        durationMs: httpRecord.durationMs,
        responseBytes: httpRecord.responseBytes,
        requestHeaderNames: httpRecord.requestHeaderNames,
        responseHeaderNames: httpRecord.responseHeaderNames,
        assertions: httpRecord.assertions,
        captures: httpRecord.captures
      } : undefined,
      generated: generatedRecord ? {
        variableName: generatedRecord.variableName,
        generator: generatedRecord.generator,
        secret: Boolean(generatedSecret),
        ...(generatedSecret ? {} : { value: generatedRecord.value })
      } : undefined
      ,captured: capturedRecord ? {
        variableName: capturedRecord.variableName,
        source: capturedRecord.source,
        type: capturedRecord.type,
        createdByStep: capturedRecord.createdByStep,
        secret: Boolean(capturedRecord.secret || (typeof capturedRecord.variableName === 'string' && /(pass(word)?|secret|token|api[_-]?key|authorization|auth[_-]?code|verification[_-]?code|otp|cookie|credential|private[_-]?key)/i.test(capturedRecord.variableName))),
        ...((capturedRecord.secret !== true && typeof capturedRecord.variableName === 'string' && !/(pass(word)?|secret|token|api[_-]?key|authorization|auth[_-]?code|verification[_-]?code|otp|cookie|credential|private[_-]?key)/i.test(capturedRecord.variableName)) ? { value: capturedRecord.value } : {})
      } : undefined
    };
  }).filter(Boolean);
  const safeDataCaseVariables = run.dataCaseVariables && typeof run.dataCaseVariables === 'object' && !Array.isArray(run.dataCaseVariables)
    ? Object.fromEntries(Object.entries(run.dataCaseVariables as Record<string, unknown>).map(([name, value]) => [
        name,
        secretName.test(name) ? '••••••' : value
      ]))
    : undefined;
  const screenshots = images.map(({ url, index }) => ({ name: `Screenshot ${index + 1}`, openUrl: screenshotLinks.get(url) }));
  const trace = run.trace?.available
    ? {
        available: true, state: run.trace.state,
        openUrl: browserLink('viewer'), downloadPageUrl: browserLink('download')
      }
    : { available: false, state: run.trace?.state, reason: hasShortSecret ? undefined : redactStrings(run.trace?.reason, secrets) };

  const metadata = redactStrings({
    id: run.id,
    status: run.status,
    queuedAt: run.queuedAt,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    durationMs: run.durationMs,
    currentStep: run.currentStep,
    totalSteps: run.totalSteps,
    executedSteps: run.executedSteps,
    passedSteps: run.passedSteps,
    failedSteps: run.failedSteps,
    unexecutedSteps: run.unexecutedSteps,
    progressPercent: run.progressPercent,
    firstUnexecutedStep: run.firstUnexecutedStep,
    error: hasShortSecret ? undefined : run.error,
    dataCaseName: run.dataCaseName,
    dataCaseVariables: safeDataCaseVariables,
    executionMetrics: safeMetrics(run.executionMetrics),
    stepResults
  }, secrets);
  if (run.rawBrowserEvidence === true) {
    return {
      ...metadata, screenshots, trace, rawBrowserEvidence: true, error: run.error,
      stepResults: rawStepResults.map(step => {
        if (!step || typeof step !== 'object' || Array.isArray(step)) return null;
        const { screenshot, ...details } = step as Record<string, unknown>;
        return { ...details, screenshotOpenUrl: screenshotLinks.get(screenshot) };
      })
    };
  }
  return { ...metadata, screenshots, trace };
}

const Id = z.string().min(1).refine(id => id !== '.' && id !== '..');
const readOnly = { readOnlyHint: true };
const destructive = { readOnlyHint: false, destructiveHint: true };
const stepIndex = z.number().int().nonnegative();
const edits = z.array(z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('insert'), index: stepIndex, step: StepSchema }),
  z.strictObject({ op: z.literal('replace'), index: stepIndex, step: StepSchema }),
  z.strictObject({ op: z.literal('remove'), index: stepIndex }),
  z.strictObject({ op: z.literal('move'), index: stepIndex, to: stepIndex })
])).min(1).max(100);
const expectedUpdatedAt = z.iso.datetime().describe('Exact updatedAt from get_check or search_checks.');
const dryRun = z.boolean().optional().describe('Validate and preview without writing or queuing.');
const stepHelp = 'Operations apply in order using zero-based indexes. Move uses the final destination index. Pre-run new business actions before saving.';

async function analysisInput(api: WrightTestApi, id: string) {
  const run = await api.request<RunPayload>('/runs/' + encodeURIComponent(id));
  const safe = safeRunPayload({ ...run, rawBrowserEvidence: false }, api);
  return { ...safe, testId: run.testId, dataCaseIndex: run.dataCaseIndex, environmentId: run.environmentId } as Parameters<typeof failureAnalysis>[0];
}

function testDataView(value: unknown, key = ''): unknown {
  if (secretName.test(key)) return '[REDACTED]';
  if (Array.isArray(value)) return value.map(entry => testDataView(entry));
  if (!value || typeof value !== 'object') return value;
  const cell = value as Record<string, unknown>;
  if (cell.secret === true || cell.generator === 'password') return '[REDACTED]';
  return Object.fromEntries(Object.entries(cell).map(([name, entry]) => [name, testDataView(entry, name)]));
}

type CatalogItem = {
  id: string; name: string; moduleId: string | null; stepsCount?: number; updatedAt?: string;
  lastRunStatus?: string | null; runs?: { status: string }[];
};

async function checkSummaries(api: WrightTestApi, projectId: string, keyword?: string) {
  const path = '/projects/' + encodeURIComponent(projectId) + '/catalog/checks';
  const query = new URLSearchParams({ summary: '1', size: '500' });
  if (keyword) query.set('keyword', keyword);
  const checks = [];
  const seen = new Set<string>();
  // 旧生产后端会忽略 summary，按项目原有顺序分页读取，绝不回退到下载全部步骤。
  for (let page = 1; ; page++) {
    query.set('page', String(page));
    const response = await api.request<{ summary?: boolean; items: CatalogItem[]; total: number }>(path + '?' + query);
    for (const row of response.items) {
      if (seen.has(row.id)) throw new Error('Catalog changed during paging. Retry the lookup.');
      seen.add(row.id);
      checks.push({ id: row.id, name: row.name, moduleId: row.moduleId ?? null, stepsCount: row.stepsCount ?? null,
        lastRunStatus: row.lastRunStatus ?? row.runs?.[0]?.status ?? null, updatedAt: row.updatedAt ?? null });
    }
    if (checks.length === response.total) return { checks, legacy: !response.summary };
    if (!response.items.length || checks.length > response.total) throw new Error('Incomplete catalog. Retry the lookup.');
  }
}

export function registerWrightTestTools(server: McpServer, api: WrightTestApi) {
  server.registerTool('get_platform_health', {
    annotations: readOnly, description: 'Check backend, PostgreSQL, Redis and the local queue worker.', inputSchema: {}
  }, async () => {
    try { return result(await api.request('/health/platform')); } catch (error) { return fail(error); }
  });
  server.registerTool('get_auth_status', {
    annotations: readOnly, description: 'Read project authentication status and refresh metadata without cookies or storage keys.',
    inputSchema: { projectId: Id, environmentId: Id.optional() }
  }, async ({ projectId, environmentId }) => {
    try {
      const profiles = await api.request<Record<string, unknown>[]>('/projects/' + encodeURIComponent(projectId) + '/authentication');
      return result(profiles.filter(p => !environmentId || p.environmentId === environmentId).map(p => ({
        environmentId: p.environmentId, enabled: p.enabled, authCheckId: p.authCheckId, status: p.status,
        hasUsableState: p.hasUsableState, refreshedAt: p.refreshedAt, refreshedRunId: p.refreshedRunId,
        nextCookieExpiry: p.nextCookieExpiry, lastError: p.lastError
      })));
    } catch (error) { return fail(error); }
  });
  server.registerTool('refresh_auth', {
    description: 'Run the configured authentication Check. Use wait_for_run on testRunId and check get_auth_status afterwards.',
    inputSchema: { projectId: Id, environmentId: Id }
  }, async ({ projectId, environmentId }) => {
    try { return result(await api.request('/projects/' + encodeURIComponent(projectId) + '/authentication/' + encodeURIComponent(environmentId) + '/refresh', { method: 'POST', body: '{}' })); }
    catch (error) { return fail(error); }
  });
  server.registerTool('check_execution_readiness', {
    annotations: readOnly, description: 'Check a saved Check for missing variables, setup, data, authentication and resource issues without execution.',
    inputSchema: { checkId: Id, environmentId: Id.optional(), dataCaseIndex: stepIndex.optional() }
  }, async ({ checkId, ...options }) => {
    try { return result(await api.request('/tests/' + encodeURIComponent(checkId) + '/readiness', { method: 'POST', body: jsonBody(options) })); }
    catch (error) { return fail(error); }
  });
  server.registerTool('validate_suite', {
    annotations: readOnly, description: 'Validate saved membership, execution order, handoffs, data, variables and resource groups without queuing.',
    inputSchema: { suiteId: Id, environmentId: Id.optional(), dataCaseIndexes: SuiteFields.dataCaseIndexes }
  }, async ({ suiteId, ...options }) => {
    try { return result(await api.request('/suites/' + encodeURIComponent(suiteId) + '/validate', { method: 'POST', body: jsonBody(options) })); }
    catch (error) { return fail(error); }
  });
  server.registerTool('list_resource_blocks', {
    annotations: readOnly, description: 'List blocked or stale execution permits. Project Owner only.', inputSchema: { projectId: Id }
  }, async ({ projectId }) => {
    try { return result(await api.request('/projects/' + encodeURIComponent(projectId) + '/resource-blocks')); }
    catch (error) { return fail(error); }
  });
  server.registerTool('get_run_batch', {
    annotations: readOnly, description: 'Read case counts and ordered child runs of a data-driven batch.', inputSchema: { batchId: Id }
  }, async ({ batchId }) => {
    try { return result(await api.request('/run-batches/' + encodeURIComponent(batchId))); }
    catch (error) { return fail(error); }
  });
  server.registerTool('wait_for_batch', {
    annotations: readOnly, description: 'Poll a batch until terminal or timeout. Timeout returns the latest batch without cancelling it.',
    inputSchema: { batchId: Id, timeoutMs: z.number().int().min(1).max(120000).default(30000), pollIntervalMs: z.number().int().min(250).max(10000).default(1000) }
  }, async ({ batchId, timeoutMs, pollIntervalMs }, { signal }) => {
    const timeout = AbortSignal.timeout(timeoutMs);
    const stop = AbortSignal.any([timeout, signal]);
    let batch: { status: string } | undefined;
    try {
      while (true) {
        batch = await api.request<{ status: string }>('/run-batches/' + encodeURIComponent(batchId), { signal: stop });
        if (['PASSED', 'FAILED', 'CANCELLED'].includes(batch.status)) return result({ timedOut: false, status: batch.status, batch });
        await delay(pollIntervalMs, undefined, { signal: stop });
      }
    } catch (error) {
      if (timeout.aborted && !signal.aborted) return result({ timedOut: true, batchId, status: batch?.status, batch });
      return fail(error);
    }
  });
  server.registerTool('search_checks', {
    annotations: readOnly, description: 'Filter by partial name, moduleId (null for unassigned), or keyword in name, URL, module, action and selector. Never searches filled values.',
    inputSchema: { projectId: Id, name: z.string().optional(), moduleId: Id.nullable().optional(), keyword: z.string().max(500).optional(),
      offset: stepIndex.default(0), limit: z.number().int().min(1).max(100).default(50) }
  }, async ({ projectId, name, moduleId, keyword, offset, limit }) => {
    try {
      const base = '/projects/' + encodeURIComponent(projectId);
      const [{ checks, legacy }, catalog] = await Promise.all([checkSummaries(api, projectId, keyword?.trim()),
        api.request<{ modules: { id: string; name: string }[] }>(base + '/catalog')]);
      const modules = new Map(catalog.modules.map(m => [m.id, m.name]));
      const needle = keyword?.trim().toLowerCase();
      const matches = checks.filter(row => {
        if (moduleId !== undefined && row.moduleId !== moduleId) return false;
        if (name && !row.name.toLowerCase().includes(name.trim().toLowerCase())) return false;
        return !legacy || !needle || [row.name, modules.get(row.moduleId ?? '')]
          .some(text => text?.toLowerCase().includes(needle));
      });
      return result({ total: matches.length, offset,
        ...(legacy && needle ? { warning: 'Older backend: keyword matches Check and module names only. Upgrade the backend for URL, action and selector search.' } : {}),
        checks: matches.slice(offset, offset + limit).map(row => ({
        ...row, moduleName: modules.get(row.moduleId ?? '')
      })) });
    } catch (error) { return fail(error); }
  });

  server.registerTool('batch_create_checks', {
    description: 'Atomically create up to 50 Checks in one project. Include an observed preRunEvidence note or reference for each. No automatic business actions. Duplicate names in one module are rejected.',
    inputSchema: { projectId: Id, dryRun, checks: z.array(z.strictObject({
      ...UpdateCheckFields, name: CheckFields.name, url: CheckFields.url, steps: CheckFields.steps,
      preRunEvidence: z.string().trim().min(1).max(2000)
    })).min(1).max(50) }
  }, async ({ projectId, ...payload }) => {
    try { return result(await api.request('/projects/' + encodeURIComponent(projectId) + '/tests/batch-create', { method: 'POST', body: jsonBody(payload) })); }
    catch (error) { return fail(error); }
  });

  server.registerTool('batch_update_checks', {
    annotations: destructive, description: 'Apply common changes or step operations atomically to up to 50 Checks. Preview with dryRun. ' + stepHelp,
    inputSchema: { projectId: Id, dryRun, checks: z.array(z.strictObject({ checkId: Id, expectedUpdatedAt })).min(1).max(50),
      operations: edits.optional(), changes: z.strictObject(UpdateCheckFields).omit({ steps: true }).optional() }
  }, async ({ projectId, ...payload }) => {
    try { return result(await api.request('/projects/' + encodeURIComponent(projectId) + '/tests/batch-update', { method: 'PATCH', body: jsonBody(payload) })); }
    catch (error) { return fail(error); }
  });

  server.registerTool('clone_check', {
    description: 'Copy a Check within its project, including test data, authentication setting, environment, device, resource guard and steps. Optional name and module override.',
    inputSchema: { checkId: Id, name: UpdateCheckFields.name, moduleId: UpdateCheckFields.moduleId }
  }, async ({ checkId, ...payload }) => {
    try { return result(await api.request('/tests/' + encodeURIComponent(checkId) + '/clone', { method: 'POST', body: jsonBody(payload) })); }
    catch (error) { return fail(error); }
  });

  server.registerTool('patch_check_steps', {
    annotations: destructive, description: 'Insert, replace, move or remove selected steps without submitting the complete array. ' + stepHelp,
    inputSchema: { checkId: Id, expectedUpdatedAt, operations: edits, dryRun }
  }, async ({ checkId, ...payload }) => {
    try { return result(await api.request('/tests/' + encodeURIComponent(checkId) + '/steps', { method: 'PATCH', body: jsonBody(payload) })); }
    catch (error) { return fail(error); }
  });

  server.registerTool('analyze_run_failure', {
    annotations: readOnly, description: 'Summarize failed steps, comparisons, continuation and safe evidence links.',
    inputSchema: { runId: Id }
  }, async ({ runId }) => {
    try { return result(failureAnalysis(await analysisInput(api, runId))); }
    catch (error) { return fail(error); }
  });

  server.registerTool('compare_runs', {
    annotations: readOnly, description: 'Compare two runs by executed step index and action. Positive duration deltas mean slower.',
    inputSchema: { beforeRunId: Id, afterRunId: Id }
  }, async ({ beforeRunId, afterRunId }) => {
    try {
      const [before, after] = await Promise.all([analysisInput(api, beforeRunId), analysisInput(api, afterRunId)]);
      return result(compareRuns(before, after));
    } catch (error) { return fail(error); }
  });

  server.registerTool('rerun_failed_checks', {
    description: 'Queue failed suite members with current Check definitions and original suite settings. Use dryRun to inspect prerequisites. includeDependencies explicitly permits replaying mapped prerequisite Checks.',
    inputSchema: { suiteRunId: Id, dryRun, includeDependencies: z.boolean().optional() }
  }, async ({ suiteRunId, ...payload }) => {
    try { return result(await api.request('/suite-runs/' + encodeURIComponent(suiteRunId) + '/rerun-failed', { method: 'POST', body: jsonBody(payload) })); }
    catch (error) { return fail(error); }
  });

  server.registerTool('get_suite_execution_summary', {
    annotations: readOnly, description: 'Summarize actual concurrency, reuse, assertion counts, cleanup and measured same-resource overlaps.',
    inputSchema: { suiteRunId: Id }
  }, async ({ suiteRunId }) => {
    try { return result(suiteSummary(await api.request<SuiteReport>('/suite-runs/' + encodeURIComponent(suiteRunId)))); }
    catch (error) { return fail(error); }
  });

  server.registerTool('list_environments', {
    annotations: readOnly, description: 'List project environments and variable names without values.',
    inputSchema: { projectId: Id }
  }, async ({ projectId }) => {
    try {
      const environments = await api.request<{ id: string; name: string; variables?: Record<string, unknown> }[]>(`/projects/${encodeURIComponent(projectId)}/environments`);
      return result(environments.map(({ id, name, variables }) => ({ id, name, projectId, variableNames: Object.keys(variables ?? {}) })));
    } catch (error) { return fail(error); }
  });

  server.registerTool('get_test_data', {
    annotations: readOnly, description: 'Get configured cases with zero-based dataCaseIndex, enabled flags and masked variables. References are not resolved.',
    inputSchema: { checkId: Id }
  }, async ({ checkId }) => {
    try {
      const check = await api.request<{ testData: { name: string; enabled: boolean; variables: unknown }[] }>(`/tests/${encodeURIComponent(checkId)}`);
      return result({ checkId, testData: (check.testData ?? []).map(({ name, enabled, variables }, dataCaseIndex) =>
        ({ dataCaseIndex, name, enabled, variables: testDataView(variables) })) });
    } catch (error) { return fail(error); }
  });

  server.registerTool('delete_check', {
    annotations: destructive, description: 'Delete an unreferenced Check and its run history after explicit confirmation. Blocks suite, schedule, authentication and active run references.',
    inputSchema: { checkId: Id, confirmed: z.literal(true) }
  }, async ({ checkId }) => {
    try {
      await api.request(`/tests/${encodeURIComponent(checkId)}/unreferenced`, { method: 'DELETE' });
      return result({ checkId, deleted: true });
    } catch (error) { return fail(error); }
  });

  server.registerTool('get_suite', {
    annotations: readOnly, description: 'Read a single suite, ordered Check IDs, mappings, data case selections and optimization settings.',
    inputSchema: { suiteId: Id }
  }, async ({ suiteId }) => {
    try { return result(await api.request(`/suites/${encodeURIComponent(suiteId)}`)); }
    catch (error) { return fail(error); }
  });

  server.registerTool('update_suite', {
    description: 'Patch a suite. orderedCheckIds must contain all existing members exactly once. Supplied mappings and dataCaseIndexes replace those collections. Use mappings: [] when switching to independent mode.',
    inputSchema: { suiteId: Id, ...SuiteFields, optimization: SuiteOptimization.nullable().optional() }
  }, async ({ suiteId, name, executionMode, orderedCheckIds, mappings, dataCaseIndexes, optimization }) => {
    try {
      const executionConfig = { orderedTestIds: orderedCheckIds, mappings, dataCaseIndexes, optimization };
      const hasConfig = Object.values(executionConfig).some(value => value !== undefined);
      if (!hasConfig && !name && !executionMode) throw new Error('Specify at least one suite field to update');
      return result(await api.request(`/suites/${encodeURIComponent(suiteId)}`, {
        method: 'PATCH', body: jsonBody({ name, executionMode, executionConfig: hasConfig ? executionConfig : undefined })
      }));
    } catch (error) { return fail(error); }
  });

  server.registerTool('remove_check_from_suite', {
    annotations: destructive, description: 'Remove one member and its mappings, data selection and resource group. Keeps the Check. Cannot remove the last member.',
    inputSchema: { suiteId: Id, checkId: Id }
  }, async ({ suiteId, checkId }) => {
    try { return result(await api.request(`/suites/${encodeURIComponent(suiteId)}/checks/${encodeURIComponent(checkId)}`, { method: 'DELETE' })); }
    catch (error) { return fail(error); }
  });

  server.registerTool('delete_suite', {
    annotations: destructive, description: 'Delete a suite after explicit confirmation. Keeps its Checks. Blocks scheduled or active suites.',
    inputSchema: { suiteId: Id, confirmed: z.literal(true) }
  }, async ({ suiteId }) => {
    try {
      await api.request(`/suites/${encodeURIComponent(suiteId)}/unreferenced`, { method: 'DELETE' });
      return result({ suiteId, deleted: true });
    } catch (error) { return fail(error); }
  });

  server.registerTool('list_check_runs', {
    annotations: readOnly, description: 'List the newest 20 runs for one Check.',
    inputSchema: { checkId: Id }
  }, async ({ checkId }) => {
    try { return result(await api.request(`/tests/${encodeURIComponent(checkId)}/runs`)); }
    catch (error) { return fail(error); }
  });

  server.registerTool('list_suite_runs', {
    annotations: readOnly, description: 'List the newest 50 suite runs in a project, optionally filtered by suite.',
    inputSchema: { projectId: Id, suiteId: Id.optional() }
  }, async ({ projectId, suiteId }) => {
    try {
      const query = suiteId ? '?suiteId=' + encodeURIComponent(suiteId) : '';
      return result(await api.request(`/projects/${encodeURIComponent(projectId)}/suite-runs${query}`));
    } catch (error) { return fail(error); }
  });

  server.registerTool('run_all_data_cases', {
    description: 'Queue all enabled data cases for one Check in batch order. Returns batchId and individual run IDs.',
    inputSchema: { checkId: Id, environmentId: Id.optional() }
  }, async ({ checkId, environmentId }) => {
    try {
      return result(await api.request(`/tests/${encodeURIComponent(checkId)}/runs/all-cases`, {
        method: 'POST', body: jsonBody({ environmentId })
      }));
    } catch (error) { return fail(error); }
  });

  server.registerTool('wait_for_run', {
    annotations: readOnly, description: 'Wait for one runId or suiteRunId. Returns final results or timedOut with the latest status. Timeout does not cancel execution.',
    inputSchema: { runId: Id.optional(), suiteRunId: Id.optional(), timeoutMs: z.number().int().min(1).max(120_000).default(30_000),
      pollIntervalMs: z.number().int().min(250).max(10_000).default(1_000) }
  }, async ({ runId, suiteRunId, timeoutMs, pollIntervalMs }, { signal }) => {
    if (Boolean(runId) === Boolean(suiteRunId)) return fail(new Error('Provide exactly one of runId or suiteRunId'));
    const timeout = AbortSignal.timeout(timeoutMs);
    const stop = AbortSignal.any([timeout, signal]);
    const path = runId ? '/runs/' + encodeURIComponent(runId) : '/suite-runs/' + encodeURIComponent(suiteRunId!);
    let status: string | undefined;
    try {
      while (true) {
        const run = await api.request<RunPayload>(path, { signal: stop });
        status = run.status;
        if (['PASSED', 'FAILED', 'CANCELLED'].includes(status)) {
          return result({ timedOut: false, status, run: runId ? safeRunPayload(run, api) : run });
        }
        await delay(pollIntervalMs, undefined, { signal: stop });
      }
    } catch (error) {
      if (timeout.aborted && !signal.aborted) return result({ timedOut: true, runId, suiteRunId, status });
      return fail(error);
    }
  });

  server.registerTool('list_database_connections', {
    annotations: { readOnlyHint: true },
    description: `List safe database connection metadata in a project. Passwords and encrypted credentials are never returned. Requires ${READ_ROLES}.`,
    inputSchema: { projectId: z.string().min(1) }
  }, async ({ projectId }) => {
    try { return result(await api.request(`/projects/${encodeURIComponent(projectId)}/connections`)); }
    catch (error) { return fail(error); }
  });

  server.registerTool('get_database_connection', {
    annotations: { readOnlyHint: true },
    description: `Get safe metadata for a database connection. Passwords and encrypted credentials are never returned. Requires ${READ_ROLES}.`,
    inputSchema: { connectionId: z.string().min(1) }
  }, async ({ connectionId }) => {
    try { return result(await api.request(`/connections/${encodeURIComponent(connectionId)}`)); }
    catch (error) { return fail(error); }
  });

  server.registerTool('list_projects', {
    annotations: { readOnlyHint: true },
    description: `List projects the authenticated user can access (${READ_ROLES}).`,
    inputSchema: {}
  }, async () => {
    try {
      const projects = await api.request<ProjectSummary[]>('/projects');
      return result(projects.map(projectView));
    } catch (error) { return fail(error); }
  });

  server.registerTool('get_project', {
    annotations: { readOnlyHint: true },
    description: `Get a project summary. Requires ${READ_ROLES}.`,
    inputSchema: { projectId: z.string().min(1) }
  }, async ({ projectId }) => {
    try { return result(projectView(await api.request<ProjectSummary>(`/projects/${encodeURIComponent(projectId)}`))); }
    catch (error) { return fail(error); }
  });

  server.registerTool('create_project', {
    description: 'Create a project. WrightTest restricts this operation to the configured system administrator.',
    inputSchema: { name: z.string().min(1).max(100) }
  }, async ({ name }) => {
    try { return result(await api.request('/projects', { method: 'POST', body: jsonBody({ name }) })); }
    catch (error) { return fail(error); }
  });

  server.registerTool('update_project', {
    description: 'Rename a project. Requires project Owner role.',
    inputSchema: { projectId: z.string().min(1), name: z.string().min(1).max(100) }
  }, async ({ projectId, name }) => {
    try { return result(await api.request(`/projects/${encodeURIComponent(projectId)}`, { method: 'PATCH', body: jsonBody({ name }) })); }
    catch (error) { return fail(error); }
  });

  server.registerTool('list_project_variables', {
    annotations: { readOnlyHint: true },
    description: `List project variable metadata. Secret values are never returned. Requires ${READ_ROLES}.`,
    inputSchema: { projectId: z.string().min(1) }
  }, async ({ projectId }) => {
    try { return result(await api.request(`/projects/${encodeURIComponent(projectId)}/variables`)); }
    catch (error) { return fail(error); }
  });

  server.registerTool('create_project_variable', {
    description: `Create a project variable. Secret values are write-only and only Owners can create them. Requires ${WRITE_ROLES}.`,
    inputSchema: {
      projectId: z.string().min(1),
      name: z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/),
      type: z.enum(['string', 'number', 'boolean', 'json', 'null']),
      value: z.unknown(), secret: z.boolean().optional(), description: z.string().max(500).optional()
    }
  }, async ({ projectId, ...payload }) => {
    try { return result(await api.request(`/projects/${encodeURIComponent(projectId)}/variables`, { method: 'POST', body: jsonBody(payload) })); }
    catch (error) { return fail(error); }
  });

  server.registerTool('update_project_variable', {
    description: `Update variable metadata/value. Existing secrets are never returned; only Owners can change secret values. Requires ${WRITE_ROLES}.`,
    inputSchema: {
      variableId: z.string().min(1),
      name: z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/).optional(),
      type: z.enum(['string', 'number', 'boolean', 'json', 'null']).optional(),
      value: z.unknown().optional(), secret: z.boolean().optional(), description: z.string().max(500).optional()
    }
  }, async ({ variableId, ...payload }) => {
    try { return result(await api.request(`/variables/${encodeURIComponent(variableId)}`, { method: 'PATCH', body: jsonBody(payload) })); }
    catch (error) { return fail(error); }
  });

  server.registerTool('delete_project_variable', {
    description: `Delete a project variable. Only Owners can delete secret variables. Requires ${WRITE_ROLES}.`,
    inputSchema: { variableId: z.string().min(1) }
  }, async ({ variableId }) => {
    try { await api.request(`/variables/${encodeURIComponent(variableId)}`, { method: 'DELETE' }); return result({ deleted: true, variableId }); }
    catch (error) { return fail(error); }
  });

  server.registerTool('list_check_catalog', {
    annotations: { readOnlyHint: true },
    description: 'List project modules. Use moduleId when creating or editing checks.',
    inputSchema: { projectId: z.string().min(1) }
  }, async ({ projectId }) => {
    try { return result(await api.request('/projects/' + encodeURIComponent(projectId) + '/catalog')); }
    catch (error) { return fail(error); }
  });

  server.registerTool('create_check_module', {
    description: 'Create one module. Look up list_check_catalog first and reuse existing modules. Omit parentId for a root module.',
    inputSchema: { projectId: z.string().min(1), parentId: z.string().min(1).nullable().optional(), name: z.string().trim().min(1).max(200) }
  }, async ({ projectId, parentId, name }) => {
    try {
      return result(await api.request('/projects/' + encodeURIComponent(projectId) + '/catalog/modules', {
        method: 'POST', body: jsonBody({ name, parentId: parentId ?? null })
      }));
    } catch (error) { return fail(error); }
  });

  server.registerTool('list_checks', {
    annotations: { readOnlyHint: true },
    description: `List all Check summaries without steps. Older servers return null for stepsCount and updatedAt. Use get_check for details. Requires ${READ_ROLES}.`,
    inputSchema: { projectId: z.string().min(1) }
  }, async ({ projectId }) => {
    try {
      return result((await checkSummaries(api, projectId)).checks);
    } catch (error) { return fail(error); }
  });

  server.registerTool('get_check', {
    annotations: { readOnlyHint: true },
    description: `Get a check and its browser-flow steps. Requires ${READ_ROLES}.`,
    inputSchema: { checkId: z.string().min(1) }
  }, async ({ checkId }) => {
    try { return result(checkView(await api.request<Record<string, unknown>>(`/tests/${encodeURIComponent(checkId)}`))); }
    catch (error) { return fail(error); }
  });

  server.registerTool('validate_check', {
    description: `Validate draft steps before saving. Runs browser actions against the target and may change data. Obtain confirmation for consequential actions first. Skipped steps remain unverified. Requires ${WRITE_ROLES}.`,
    inputSchema: {
      projectId: z.string().min(1), url: CheckFields.url, steps: CheckFields.steps,
      device: z.string().optional(), environmentId: z.string().optional(), useProjectAuthentication: z.boolean().optional()
    }
  }, async payload => {
    try {
      const { valid, results } = await api.request<{ valid: boolean; results: { status: string }[] }>('/tests/validate', {
        method: 'POST', body: jsonBody(payload), signal: AbortSignal.timeout(120_000)
      });
      // Validation trace URLs contain temporary bearer tickets.
      return result({ valid, results, skippedSteps: results.filter(step => step.status === 'skipped').length });
    } catch (error) { return fail(error); }
  });

  server.registerTool('create_check', {
    description: `Create a browser check. Requires ${WRITE_ROLES}.`,
    inputSchema: { projectId: z.string().min(1), ...CheckFields, steps: z.array(StepSchema).optional(), testData: TestDataSchema.optional(), device: z.string().nullable().optional(), environmentId: z.string().nullable().optional(), useProjectAuthentication: z.boolean().optional() }
  }, async ({ projectId, ...payload }) => {
    try { return result(checkView(await api.request<Record<string, unknown>>(`/projects/${encodeURIComponent(projectId)}/tests`, { method: 'POST', body: jsonBody(payload) }))); }
    catch (error) { return fail(error); }
  });

  server.registerTool('update_check', {
    description: `Update a browser check. Requires ${WRITE_ROLES}.`,
    inputSchema: { checkId: z.string().min(1), ...UpdateCheckFields }
  }, async ({ checkId, ...payload }) => {
    try { return result(checkView(await api.request<Record<string, unknown>>(`/tests/${encodeURIComponent(checkId)}`, { method: 'PATCH', body: jsonBody(payload) }))); }
    catch (error) { return fail(error); }
  });

  server.registerTool('list_suites', {
    annotations: { readOnlyHint: true },
    description: `List suites in a project. Requires ${READ_ROLES}.`,
    inputSchema: { projectId: z.string().min(1) }
  }, async ({ projectId }) => {
    try { return result(await api.request(`/projects/${encodeURIComponent(projectId)}/suites`)); }
    catch (error) { return fail(error); }
  });

  server.registerTool('create_suite', {
    description: `Create a suite with ordered checks, execution mode, explicit output mappings, and optional Test Data case selections. Requires ${WRITE_ROLES}.`,
    inputSchema: {
      ...SuiteFields, projectId: Id, name: SuiteFields.name.unwrap(), checkIds: z.array(Id).min(1)
    }
  }, async ({ projectId, name, checkIds, executionMode, orderedCheckIds, dataCaseIndexes, mappings, optimization }) => {
    try {
      const testIds = orderedCheckIds ?? checkIds;
      return result(await api.request(`/projects/${encodeURIComponent(projectId)}/suites`, {
        method: 'POST', body: jsonBody({ name, testIds, executionMode: executionMode ?? 'INDEPENDENT', executionConfig: { orderedTestIds: testIds, mappings: mappings ?? [], dataCaseIndexes: dataCaseIndexes ?? {}, optimization } })
      }));
    }
    catch (error) { return fail(error); }
  });

  server.registerTool('update_suite_optimization', {
    description: `Patch concurrency, resource groups and browser reuse. Omitted fields are preserved. resourceGroups replaces the entire map. Pass optimization: null to reset all settings. Requires ${WRITE_ROLES}.`,
    inputSchema: { suiteId: z.string().min(1), optimization: SuiteOptimization.nullable() }
  }, async ({ suiteId, optimization }) => {
    try {
      return result(await api.request(`/suites/${encodeURIComponent(suiteId)}`, {
        method: 'PATCH', body: jsonBody({ executionConfig: { optimization } })
      }));
    } catch (error) { return fail(error); }
  });

  server.registerTool('add_check_to_suite', {
    description: `Add a check to an existing suite. Requires ${WRITE_ROLES}.`,
    inputSchema: { projectId: z.string().min(1), suiteId: z.string().min(1), checkId: z.string().min(1) }
  }, async ({ projectId, suiteId, checkId }) => {
    try {
      const suites = await api.request<{ id: string; testIds: unknown; executionConfig?: { orderedTestIds?: string[]; mappings?: unknown[]; dataCaseIndexes?: Record<string, number> } }[]>(`/projects/${encodeURIComponent(projectId)}/suites`);
      const suite = suites.find((item) => item.id === suiteId);
      if (!suite) throw new Error('Suite not found in project');
      const testIds = Array.isArray(suite.testIds) ? suite.testIds.filter((id): id is string => typeof id === 'string') : [];
      const orderedTestIds = [...new Set([...(suite.executionConfig?.orderedTestIds ?? testIds), checkId])];
      const updated = await api.request(`/suites/${encodeURIComponent(suiteId)}`, { method: 'PATCH', body: jsonBody({
        testIds: orderedTestIds,
        executionConfig: { orderedTestIds, mappings: suite.executionConfig?.mappings ?? [], dataCaseIndexes: suite.executionConfig?.dataCaseIndexes ?? {} }
      }) });
      return result(updated);
    } catch (error) { return fail(error); }
  });

  server.registerTool('run_check', {
    description: `Queue a check run and return immediately with its run ID. Requires ${WRITE_ROLES}. A data-driven check requires dataCaseIndex.`,
    inputSchema: { checkId: z.string().min(1), environmentId: z.string().optional(), dataCaseIndex: z.number().int().nonnegative().optional() }
  }, async ({ checkId, environmentId, dataCaseIndex }) => {
    try { return result(await api.request(`/tests/${encodeURIComponent(checkId)}/run`, { method: 'POST', body: jsonBody({ environmentId, dataCaseIndex }) })); }
    catch (error) { return fail(error); }
  });

  server.registerTool('run_suite', {
    description: `Queue a suite run and return its suiteRunId immediately. Sequential suites use their saved explicit variable mappings and data case selections. Requires ${WRITE_ROLES}.`,
    inputSchema: { suiteId: z.string().min(1), environmentId: z.string().optional(), dataCaseIndexes: z.record(z.string(), z.number().int().nonnegative()).optional() }
  }, async ({ suiteId, environmentId, dataCaseIndexes }) => {
    try { return result(await api.request(`/suites/${encodeURIComponent(suiteId)}/run`, { method: 'POST', body: jsonBody({ environmentId, dataCaseIndexes }) })); }
    catch (error) { return fail(error); }
  });

  server.registerTool('get_suite_run', {
    annotations: { readOnlyHint: true },
    description: `Get suite run state, ordered child check runs, safe handoff metadata, and errors. Variable values, including secrets, are never returned. Requires ${READ_ROLES}.`,
    inputSchema: { suiteRunId: z.string().min(1) }
  }, async ({ suiteRunId }) => {
    try {
      const suite = await api.request<SuiteReport>(`/suite-runs/${encodeURIComponent(suiteRunId)}`);
      return result({ ...suite, testRuns: suite.testRuns?.map(row => ({
        ...row, executionMetrics: safeMetrics(row.executionMetrics)
      })) });
    }
    catch (error) { return fail(error); }
  });

  server.registerTool('cancel_suite_run', {
    description: `Cancel a pending or running suite and interrupt its active browser steps. No subsequent sequential check will be started. Requires ${WRITE_ROLES}.`,
    inputSchema: { suiteRunId: z.string().min(1) }
  }, async ({ suiteRunId }) => {
    try { return result(await api.request(`/suite-runs/${encodeURIComponent(suiteRunId)}/cancel`, { method: 'POST', body: jsonBody({}) })); }
    catch (error) { return fail(error); }
  });

  server.registerTool('get_run_status', {
    annotations: { readOnlyHint: true },
    description: `Get execution status without waiting for the browser run to finish. Requires ${READ_ROLES}.`,
    inputSchema: { runId: z.string().min(1) }
  }, async ({ runId }) => {
    try {
      const run = await api.request<RunPayload>(`/runs/${encodeURIComponent(runId)}`);
      const safeRun = safeRunPayload(run, api);
      const { stepResults: _steps, screenshots: _screenshots, trace: _trace, dataCaseName: _case, dataCaseVariables: _variables, ...status } = safeRun;
      return result(status);
    } catch (error) { return fail(error); }
  });

  server.registerTool('get_run_results', {
    annotations: { readOnlyHint: true },
    description: `Get step results, trace state and artifact page links. Use openUrl or downloadPageUrl in a signed-in browser. Browser evidence follows the server configuration. Requires ${READ_ROLES}.`,
    inputSchema: { runId: z.string().min(1) }
  }, async ({ runId }) => {
    try { return result(safeRunPayload(await api.request<RunPayload>(`/runs/${encodeURIComponent(runId)}`), api)); }
    catch (error) { return fail(error); }
  });
}
