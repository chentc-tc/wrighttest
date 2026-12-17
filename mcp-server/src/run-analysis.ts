type Step = {
  index: number; action: string; status: string; durationMs?: number; error?: string;
  expected?: unknown; actual?: unknown; actualUnavailableReason?: string; failureMode?: string;
  continued?: boolean; screenshotOpenUrl?: string; screenshotError?: string;
  http?: { assertions?: { passed: boolean; message: string }[] };
};

type Run = {
  id: string; testId?: string; status: string; durationMs?: number | null; error?: string | null;
  totalSteps?: number | null; unexecutedSteps?: number; stepResults: (Step | null)[];
  trace?: unknown; screenshots?: unknown; dataCaseIndex?: number; environmentId?: string;
};

const steps = (run: Run) => run.stepResults.filter((step): step is Step => step != null);
const delta = (before?: number | null, after?: number | null) =>
  typeof before === 'number' && typeof after === 'number' ? after - before : null;

export function failureAnalysis(run: Run) {
  const failures = steps(run).filter(step => step.status === 'failed').map(step => ({
    index: step.index, stepNumber: step.index + 1, action: step.action, error: step.error,
    expected: step.expected, actual: step.actual, actualUnavailableReason: step.actualUnavailableReason,
    failureMode: step.failureMode, continued: step.continued, durationMs: step.durationMs,
    screenshotOpenUrl: step.screenshotOpenUrl, screenshotError: step.screenshotError,
    failedHttpAssertions: step.http?.assertions?.filter(item => !item.passed)
  }));
  return { runId: run.id, checkId: run.testId, status: run.status, error: run.error, failedSteps: failures.length,
    unexecutedSteps: run.unexecutedSteps, failures, screenshots: run.screenshots, trace: run.trace };
}

export function compareRuns(before: Run, after: Run) {
  const left = new Map(steps(before).map(step => [step.index, step]));
  const right = new Map(steps(after).map(step => [step.index, step]));
  const summary = (run: Run) => ({ runId: run.id, checkId: run.testId, status: run.status, durationMs: run.durationMs,
    environmentId: run.environmentId, dataCaseIndex: run.dataCaseIndex, failedSteps: steps(run).filter(s => s.status === 'failed').length });
  const describe = (step?: Step) => step && ({ action: step.action, status: step.status, durationMs: step.durationMs, error: step.error });
  const comparisons = [...new Set([...left.keys(), ...right.keys()])].sort((a, b) => a - b).map(index => {
    const a = left.get(index), b = right.get(index);
    const change = !a ? 'onlyAfter' : !b ? 'onlyBefore' : a.action !== b.action ? 'differentAction'
      : a.status === b.status ? 'unchanged' : b.status === 'failed' ? 'regressed' : 'recovered';
    return { index, change, before: describe(a), after: describe(b),
      durationDeltaMs: a?.action === b?.action ? delta(a?.durationMs, b?.durationMs) : null };
  });
  return { before: summary(before), after: summary(after), durationDeltaMs: delta(before.durationMs, after.durationMs),
    sameCheck: before.testId && after.testId ? before.testId === after.testId : null,
    alignment: 'Executed step index and action only', steps: comparisons };
}

// Older servers may still send a signed duration. Keep an omitted field absent.
export function safeMetrics(metrics?: Metrics | null) {
  if (!metrics || !('queuedMs' in metrics)) return metrics;
  const value = metrics.queuedMs;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? metrics : { ...metrics, queuedMs: null };
}

type Metrics = {
  actualReuse?: string; requestedReuse?: string; resourceId?: string; cleanup?: string; admissionBlocked?: boolean;
  serialReason?: string; executionStartedAt?: string; executionFinishedAt?: string; queuedMs?: number | null; queueClockSkewMs?: number; pagesCreated?: number;
};
export type SuiteReport = {
  id: string; status: string; executionMode: string; concurrency?: { peak: number; overlapMs: number };
  orderedChecks?: unknown[]; configSnapshot?: { optimization?: { maxConcurrency: number; reuse: string } };
  testRuns: { id: string; testId: string; status: string; executionMetrics?: Metrics | null; failedSteps?: number;
    assertions?: { total: number; failed: number; continued: number } }[];
};

export function suiteSummary(run: SuiteReport) {
  const rows = run.testRuns;
  const metrics = rows.flatMap(row => row.executionMetrics ? [row.executionMetrics] : []);
  const assertions = rows.reduce((sum, row) => {
    if (!row.assertions) { sum.unreported++; return sum; }
    sum.total += row.assertions.total;
    sum.failed += row.assertions.failed;
    sum.continued += row.assertions.continued;
    return sum;
  }, { total: 0, failed: 0, continued: 0, unreported: 0 });
  const resources = new Map<string, { id: string; start: number; end: number }[]>();
  const overlaps = [];
  for (const { id, executionMetrics: metric } of rows) {
    if (!metric?.resourceId || metric.admissionBlocked) continue;
    const start = Date.parse(metric.executionStartedAt ?? ''), end = Date.parse(metric.executionFinishedAt ?? '');
    if (!(start < end)) continue;
    const prior = resources.get(metric.resourceId) ?? [];
    for (const other of prior) {
      const overlapMs = Math.min(end, other.end) - Math.max(start, other.start);
      if (overlapMs > 0) overlaps.push({ resourceId: metric.resourceId, runIds: [other.id, id], overlapMs });
    }
    prior.push({ id, start, end });
    resources.set(metric.resourceId, prior);
  }
  return {
    suiteRunId: run.id, status: run.status, executionMode: run.executionMode, concurrency: run.concurrency,
    configuredConcurrency: run.configSnapshot?.optimization?.maxConcurrency ?? 1,
    checks: { planned: run.orderedChecks?.length, started: rows.length,
      passed: rows.filter(r => r.status === 'PASSED').length, failed: rows.filter(r => r.status === 'FAILED').length },
    assertions, reuse: { page: metrics.filter(m => m.actualReuse === 'PAGE').length,
      browser: metrics.filter(m => m.actualReuse === 'BROWSER').length, off: metrics.filter(m => m.actualReuse === 'OFF').length },
    isolation: { timedResources: resources.size, overlaps, blocked: metrics.filter(m => m.admissionBlocked).length,
      verifiedCleanup: metrics.filter(m => m.cleanup === 'verified').length, unknownCleanup: metrics.filter(m => m.cleanup === 'unknown').length },
    missingMetrics: rows.length - metrics.length,
    runs: rows.map(r => ({ runId: r.id, checkId: r.testId, status: r.status, failedSteps: r.failedSteps, metrics: safeMetrics(r.executionMetrics) }))
  };
}
