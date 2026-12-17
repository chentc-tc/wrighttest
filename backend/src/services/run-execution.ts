import type { Prisma, Test } from '@prisma/client';
import prisma from '../prisma';
import type { SuiteExecutionConfig } from './suite-runner';

export const HEARTBEAT_TIMEOUT_MS = 30_000;
export const RUN_TIMEOUT_MS = 10 * 60_000;

export type ExecutionCheck = Pick<Test, 'url' | 'steps' | 'device' | 'useProjectAuthentication'>;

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

export function planExecution(input: {
  suite?: { executionMode: string; configSnapshot: unknown } | null;
  suiteOrder?: number | null;
}) {
  const config = input.suite?.configSnapshot as SuiteExecutionConfig | undefined;
  const sequential = input.suite?.executionMode === 'SEQUENTIAL';
  const cap = sequential ? 1 : config?.optimization?.maxConcurrency ?? 1;
  return {
    cap,
    fallback: !input.suite ? undefined : sequential ? 'Sequential suite' : cap === 1 ? 'Suite concurrency is 1' : undefined,
    reuse: config?.optimization?.reuse ?? 'OFF',
    predecessors: cap === 1 ? (config?.orderedTestIds ?? []).slice(0, input.suiteOrder ?? 0).map((_, index) => index) : []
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
  runId: string; suiteRunId: string | null; cap: number; predecessors: readonly number[];
}) {
  return prisma.$transaction(async tx => {
    // Serialize capacity checks across workers only until the slot is reserved.
    const [settings] = await tx.$queryRaw<Array<{ runLimit: number }>>`
      SELECT "runLimit" FROM "InstanceSettings" WHERE id = 1 FOR UPDATE
    `;
    if (!settings) {
      // Accommodate a fresh schema created via db push without migration seed data.
      await tx.instanceSettings.upsert({ where: { id: 1 }, create: { id: 1, activeLocale: 'zh-CN' }, update: {} });
      return { status: 'wait' } as const;
    }
    const run = await tx.testRun.findUnique({
      where: { id: input.runId }, select: { status: true, queuedAt: true, suiteRun: { select: { status: true } } }
    });
    if (run?.status !== 'PENDING' || (run.suiteRun && run.suiteRun.status !== 'RUNNING')) return { status: 'ignored' } as const;
    if (input.suiteRunId && input.predecessors.length && await tx.testRun.count({
      where: { suiteRunId: input.suiteRunId, suiteOrder: { in: [...input.predecessors] }, status: { in: ['PENDING', 'RUNNING'] } }
    })) return { status: 'wait' } as const;

    if (input.suiteRunId && await tx.runSlot.count({ where: { suiteRunId: input.suiteRunId } }) >= input.cap) {
      return { status: 'wait' } as const;
    }
    if (await tx.runSlot.count() >= settings.runLimit) return { status: 'wait' } as const;
    const [{ now: started }] = await tx.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS "now"`;
    if ((await tx.testRun.updateMany({
      where: { id: input.runId, status: 'PENDING' }, data: { status: 'RUNNING', startedAt: started }
    })).count === 0) return { status: 'ignored' } as const;
    await tx.runSlot.create({ data: { runId: input.runId, suiteRunId: input.suiteRunId, heartbeatAt: started } });
    return {
      status: 'started', timing: queueTiming(run.queuedAt, started),
      globalLimit: settings.runLimit,
    } as const;
  });
}

export async function checkRunActive(runId: string) {
  const updated = await prisma.$executeRaw`
    UPDATE "RunSlot" AS slot SET "heartbeatAt" = (clock_timestamp() AT TIME ZONE 'UTC')
    FROM "TestRun" AS run LEFT JOIN "SuiteRun" AS suite ON suite.id = run."suiteRunId"
    WHERE slot."runId" = ${runId} AND run.id = slot."runId"
      AND run.status = 'RUNNING' AND (suite.id IS NULL OR suite.status = 'RUNNING')
      AND slot."heartbeatAt" > (clock_timestamp() AT TIME ZONE 'UTC') - ${HEARTBEAT_TIMEOUT_MS} * INTERVAL '1 millisecond'
  `;
  if (!updated) throw new Error('Execution was cancelled or its slot expired.');
}
