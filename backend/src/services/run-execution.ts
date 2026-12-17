import { resolveCasePolicy, type CasePolicy } from './case-policy';
import type { Prisma, Test } from '@prisma/client';
import prisma from '../prisma';
import { resourceGuardSchema, resourceIdSchema, type ResourceGuard } from '../schemas/execution.schema';
import type { Step } from '../types/step';
import { resolveBrowserUrl } from '../utils/runtime-url';
import type { VariableContext } from '../utils/variable-context';
import type { SuiteExecutionConfig } from './suite-runner';

export const PERMIT_STALE_MS = 30_000;
export const RUN_TIMEOUT_MS = 10 * 60_000;
const WRITE_ACTIONS = new Set(['click', 'fill', 'press', 'keyboardPress', 'selectOption', 'uploadFile', 'download', 'hover', 'scroll']);

export type ManagedTarget = ResourceGuard & { policy?: CasePolicy; id: string; url: string; writePrefix: string; readinessUrl?: string; accountId?: string };
export type ExecutionCheck = Pick<Test, 'url' | 'steps' | 'device' | 'useProjectAuthentication' | 'resourceGuard'>;

export function resolveManagedTarget(check: ExecutionCheck, variables: VariableContext, expected?: string): ManagedTarget | undefined {
  if (!check.resourceGuard) {
    if (expected) throw new Error('Resource group requires a write guard on the Check.');
    return;
  }
  const guard = resourceGuardSchema.parse(check.resourceGuard);
  const resource = variables.resolve(guard.variable);
  const id = resourceIdSchema.safeParse(resource?.value);
  if (!id.success || resource?.secret || resource?.source !== 'testData') {
    throw new Error('Resource identifier must be a non-secret literal Test Data value.');
  }
  if (expected && expected !== id.data) throw new Error('Selected Test Data does not match the suite resource group.');
  const steps = check.steps as unknown as Step[];
  const url = new URL(resolveBrowserUrl(variables.interpolate(check.url)));
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      steps[0]?.action !== 'goto' || !steps[0].value ||
      new URL(resolveBrowserUrl(variables.interpolate(steps[0].value))).href !== url.href) {
    throw new Error('Resource guard requires an initial navigation to the configured Check URL.');
  }
  if (steps.slice(1).some(step => ['goto', 'switchTab', 'closeTab', 'switchFrame', 'httpRequest', 'executeSql', 'assertDatabaseResult'].includes(step.action) || step.options?.followPopup)) {
    throw new Error('Resource-guarded Checks support a single target page and browser actions.');
  }
  if (guard.caseIsolation) {
    const account = guard.accountVariable && variables.resolve(guard.accountVariable);
    if (!check.useProjectAuthentication || !account || account.secret || typeof account.value !== 'string' || !account.value.trim()) {
      throw new Error('Case isolation requires project authentication and expected account identity.');
    }
    const policy = resolveCasePolicy(url, id.data);
    return { ...guard, id: id.data, url: url.href, accountId: account.value, policy, writePrefix: '' };
  }
  const writePrefix = guard.writePath.replaceAll(`{{${guard.variable}}}`, id.data).replace(/\/$/, '');
  const writeUrl = new URL(writePrefix, url);
  if (writeUrl.origin !== url.origin || writeUrl.pathname !== writePrefix ||
      !/^\/[A-Za-z0-9_/-]+$/.test(writePrefix) || !writePrefix.split('/').includes(id.data)) {
    throw new Error('Write path must resolve to the target origin and contain the exact resource segment.');
  }
  const account = guard.accountVariable ? variables.resolve(guard.accountVariable) : undefined;
  if (guard.accountVariable && (!account || account.secret || typeof account.value !== 'string' || !account.value.trim())) {
    throw new Error('Expected account identity must resolve to a non-secret string.');
  }
  const readiness = guard.readinessPath && new URL(guard.readinessPath.replaceAll(`{{${guard.variable}}}`, id.data), url);
  if (readiness && readiness.origin !== url.origin) throw new Error('Readiness endpoint must be on the target origin.');
  return {
    ...guard, id: id.data, url: url.href, writePrefix,
    ...(readiness ? { readinessUrl: readiness.href } : {}),
    ...(typeof account?.value === 'string' ? { accountId: account.value } : {})
  };
}

export function summarizeOverlap(values: unknown[]) {
  const events = values.flatMap(value => {
    const timing = value as { executionStartedAt?: string; executionFinishedAt?: string } | null;
    const start = Date.parse(timing?.executionStartedAt ?? '');
    const end = Date.parse(timing?.executionFinishedAt ?? '');
    return start < end ? [{ time: start, delta: 1 }, { time: end, delta: -1 }] : [];
  }).sort((a, b) => a.time - b.time || a.delta - b.delta);
  let active = 0;
  let peak = 0;
  let overlapMs = 0;
  let previous = 0;
  for (const event of events) {
    if (active > 1) overlapMs += event.time - previous;
    active += event.delta;
    peak = Math.max(active, peak);
    previous = event.time;
  }
  return { peak, overlapMs };
}

export function isBrowserWrite(action: Step['action']) {
  return WRITE_ACTIONS.has(action);
}

export function planExecution(input: {
  suite?: { executionMode: string; configSnapshot: unknown } | null;
  suiteOrder?: number | null;
  target?: ManagedTarget;
  sharedAuthentication: boolean;
}) {
  const config = input.suite?.configSnapshot as SuiteExecutionConfig | undefined;
  const options = config?.optimization;
  const expectedGroups = options?.resourceGroups ?? {};
  const order = input.suiteOrder ?? 0;
  const earlier = config?.orderedTestIds.slice(0, order) ?? [];
  const hasGroups = config?.orderedTestIds.every(id => Boolean(expectedGroups[id])) ?? false;
  const independent = input.suite?.executionMode === 'INDEPENDENT';
  const fallback = !independent
    ? input.suite ? 'Sequential suite' : input.target?.caseIsolation ? undefined : 'Standalone cold start'
    : !options ? 'Optimization is disabled'
    : options.maxConcurrency === 1 ? 'Suite concurrency is 1'
    : !hasGroups || !input.target ? 'Resource isolation is unproven'
    : input.sharedAuthentication ? 'Shared project authentication is serialized'
    : undefined;
  const cap = independent && options && hasGroups ? options.maxConcurrency : 1;
  return {
    cap,
    fallback,
    exclusive: !input.target || input.sharedAuthentication,
    reuse: input.target?.caseIsolation ? 'OFF' : options?.reuse ?? 'OFF',
    predecessors: earlier.flatMap((id, index) =>
      cap === 1 || expectedGroups[id] === input.target?.id ? [index] : [])
  } as const;
}

// Keep the original insert time across delayed attempts and batch sequencing.
export function queueTiming(queuedAt: Date | null, admittedAt: Date) {
  if (!queuedAt) return { queuedMs: null };
  const elapsed = admittedAt.getTime() - queuedAt.getTime();
  return elapsed < 0 ? { queuedMs: 0, queueClockSkewMs: -elapsed } : { queuedMs: elapsed };
}

export function publicExecutionMetrics(metrics: Prisma.JsonValue) {
  if (!metrics || typeof metrics !== 'object' || Array.isArray(metrics)) return null;
  const value = metrics.queuedMs;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? metrics : { ...metrics, queuedMs: null };
}

export async function claimExecution(input: {
  runId: string; projectId: string; environmentId: string | null; suiteRunId: string | null;
  resourceId: string | null; exclusive: boolean; cap: number; predecessors: readonly number[];
  caseIsolation?: boolean; invalid?: string;
}) {
  return prisma.$transaction(async tx => {
    // All workers and settings updates serialize on this singleton until permit insertion.
    const [settings] = await tx.$queryRaw<Array<{ runLimit: number }>>`
      SELECT "runLimit" FROM "InstanceSettings" WHERE id = 1 FOR UPDATE
    `;
    if (!settings) {
      // Accommodate a fresh schema created via db push without migration seed data.
      await tx.instanceSettings.upsert({ where: { id: 1 }, create: { id: 1, activeLocale: 'zh-CN' }, update: {} });
      return { status: 'wait' } as const;
    }
    // Only short admission transactions lock this row. Active permits survive a DB connection loss.
    const [project] = await tx.$queryRaw<Array<{ now: Date }>>`
      SELECT clock_timestamp() AS "now" FROM "Project" WHERE "id" = ${input.projectId} FOR UPDATE
    `;
    if (!project) return { status: 'ignored' } as const;
    const expiration = project.now.getTime() - PERMIT_STALE_MS;
    const run = await tx.testRun.findUnique({
      where: { id: input.runId }, select: { status: true, queuedAt: true, suiteRun: { select: { status: true } } }
    });
    if (run?.status !== 'PENDING' || (run.suiteRun && run.suiteRun.status !== 'RUNNING')) return { status: 'ignored' } as const;
    if (input.suiteRunId && input.predecessors.length && await tx.testRun.count({
      where: { suiteRunId: input.suiteRunId, suiteOrder: { in: [...input.predecessors] }, status: { in: ['PENDING', 'RUNNING'] } }
    })) return { status: 'wait' } as const;

    const affected: Prisma.RunResourcePermitWhereInput = input.resourceId === null ? {} : {
      OR: [{ resourceId: input.resourceId }, { resourceId: null }]
    };
    const pending = await tx.runResourcePermit.findMany({
      where: {
        AND: [
          { OR: [{ projectId: input.projectId }, ...(input.caseIsolation ? [{ caseIsolation: true }] : [])] },
          { OR: [{ finishedAt: null }, { blockedReason: { not: null }, recoveredAt: null }] }
        ]
      }
    });
    const conflicting = pending.filter(permit =>
      input.exclusive || permit.exclusive || permit.caseIsolation !== Boolean(input.caseIsolation) ||
      input.resourceId === null || permit.resourceId === null || permit.resourceId === input.resourceId);
    const blocked = conflicting.find(permit => permit.blockedReason || permit.heartbeatAt.getTime() <= expiration);
    const reason = input.invalid ?? (blocked && blocked.projectId !== input.projectId
      ? 'Case scope blocked by a different project. Contact the instance administrator.'
      : blocked ? `Resource blocked by run ${blocked.runId}. ${blocked.blockedReason ?? 'Its worker state is unknown.'}` : undefined);
    if (!reason && conflicting.some(permit => !permit.finishedAt)) return { status: 'wait' } as const;
    if (!reason && input.suiteRunId && pending.filter(permit => !permit.finishedAt &&
      permit.suiteRunId === input.suiteRunId).length >= input.cap) {
      return { status: 'wait' } as const;
    }

    // An unfinished permit remains charged even on cancellation or heartbeat loss.
    if (!reason && await tx.runResourcePermit.count({ where: { finishedAt: null } }) >= settings.runLimit) {
      return { status: 'wait' } as const;
    }
    const started = project.now;
    if ((await tx.testRun.updateMany({
      where: { id: input.runId, status: 'PENDING' }, data: { status: 'RUNNING', startedAt: started }
    })).count === 0) return { status: 'ignored' } as const;
    const previous = await tx.runResourcePermit.findFirst({
      where: { projectId: input.projectId, finishedAt: { not: null }, ...affected },
      orderBy: [{ finishedAt: 'desc' }, { runId: 'desc' }], select: { runId: true, recoveredAt: true }
    });
    if (!reason) await tx.runResourcePermit.create({
      data: {
        runId: input.runId, projectId: input.projectId, environmentId: input.environmentId,
        suiteRunId: input.suiteRunId, resourceId: input.resourceId, exclusive: input.exclusive,
        caseIsolation: Boolean(input.caseIsolation),
        startedAt: started, heartbeatAt: started
      }
    });
    return {
      status: 'started', timing: queueTiming(run.queuedAt, started),
      globalLimit: settings.runLimit,
      previousRunId: previous?.recoveredAt ? undefined : previous?.runId, blocked: reason
    } as const;
  });
}

export async function checkExecutionPermit(runId: string) {
  const updated = await prisma.$executeRaw`
    UPDATE "RunResourcePermit" AS permit SET "heartbeatAt" = (clock_timestamp() AT TIME ZONE 'UTC')
    FROM "TestRun" AS run LEFT JOIN "SuiteRun" AS suite ON suite.id = run."suiteRunId"
    WHERE permit."runId" = ${runId} AND run.id = permit."runId"
      AND run.status = 'RUNNING' AND (suite.id IS NULL OR suite.status = 'RUNNING')
      AND permit."finishedAt" IS NULL
      AND permit."heartbeatAt" > (clock_timestamp() AT TIME ZONE 'UTC') - ${PERMIT_STALE_MS} * INTERVAL '1 millisecond'
  `;
  if (!updated) throw new Error('Execution was cancelled or its permit expired.');
}

export async function recoverExecutionPermit(projectId: string, runId: string) {
  return prisma.$transaction(async tx => {
    const [project] = await tx.$queryRaw<Array<{ now: Date }>>`
      SELECT clock_timestamp() AS "now" FROM "Project" WHERE "id" = ${projectId} FOR UPDATE
    `;
    if (!project) return { count: 0 };
    const now = project.now;
    return tx.runResourcePermit.updateMany({
      where: {
        projectId, runId, recoveredAt: null,
        OR: [{ blockedReason: { not: null } }, { finishedAt: null, heartbeatAt: { lt: new Date(now.getTime() - PERMIT_STALE_MS) } }]
      },
      data: { recoveredAt: now, finishedAt: now, blockedReason: 'Resource restored by project owner.' }
    });
  });
}
