import { FastifyInstance } from 'fastify';
import { Prisma, type RunStatus } from '@prisma/client';
import prisma from '../prisma';
import { getAccessibleProjectIds, getAuthUser } from '../utils/project-access';

const runListSelect = {
  id: true,
  testId: true,
  status: true,
  startedAt: true,
  durationMs: true,
  environmentId: true,
  schedule: { select: { id: true, name: true } },
  test: { select: { id: true, name: true, project: { select: { id: true, name: true } } } }
} satisfies Prisma.TestRunSelect;

type ListedRun = Prisma.TestRunGetPayload<{ select: typeof runListSelect }>;
type DashboardRun = ListedRun & { error: string | null };

type RunHistoryTriggerFilter = 'all' | 'manual' | 'schedule';
type RunHistoryStatusFilter = 'all' | 'passed' | 'failed';

function getDayKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

function summarizeError(error?: string | null) {
  if (!error) return null;
  const firstLine = error.replace(/\r/g, '').split('\n').map((line) => line.trim()).find(Boolean);
  return firstLine ?? error.trim();
}

function getTriggerLabel(run: ListedRun) {
  return run.schedule ? 'Schedule' : 'Manual';
}

async function loadRuns(params: {
  projectIds?: string[];
  days: number;
  limit: number;
}) {
  const since = new Date(Date.now() - params.days * 24 * 60 * 60 * 1000);

  const runs = await prisma.testRun.findMany({
    where: {
      startedAt: { gte: since },
      ...(params.projectIds && params.projectIds.length > 0 ? { test: { projectId: { in: params.projectIds } } } : {})
    },
    select: { ...runListSelect, error: true },
    orderBy: { startedAt: 'desc' },
    take: params.limit
  });

  return runs;
}

function buildRunHistoryWhere(params: {
  projectIds?: string[];
  days: number;
  status: RunHistoryStatusFilter;
  trigger: RunHistoryTriggerFilter;
}) {
  const where: Prisma.TestRunWhereInput = {};

  if (params.days > 0) {
    where.startedAt = { gte: new Date(Date.now() - params.days * 24 * 60 * 60 * 1000) };
  }

  if (params.projectIds) {
    where.test = { projectId: { in: params.projectIds } };
  }

  if (params.status !== 'all') {
    where.status = params.status === 'passed' ? 'PASSED' : 'FAILED';
  }

  if (params.trigger === 'manual') {
    where.scheduleId = null;
  } else if (params.trigger === 'schedule') {
    where.scheduleId = { not: null };
  }

  return where;
}

export async function dashboardRoutes(fastify: FastifyInstance) {
  fastify.get<{
    Querystring: { projectId?: string; days?: string }
  }>('/dashboard', async (req) => {
    const { userId } = getAuthUser(req);
    const accessibleProjectIds = await getAccessibleProjectIds(userId);
    const projectIds = req.query.projectId ? accessibleProjectIds.filter((id) => id === req.query.projectId) : accessibleProjectIds;
    const days = Number(req.query.days ?? 30);
    const runs = await loadRuns({
      projectIds,
      days,
      limit: 8
    });

    const byDay = runs.reduce<Record<string, { passed: number; failed: number; total: number }>>((acc, run) => {
      const day = getDayKey(run.startedAt);
      if (!acc[day]) acc[day] = { passed: 0, failed: 0, total: 0 };
      acc[day].total += 1;
      if (run.status === 'PASSED') acc[day].passed += 1;
      if (run.status === 'FAILED') acc[day].failed += 1;
      return acc;
    }, {});

    const total = runs.length;
    const passed = runs.filter((run) => run.status === 'PASSED').length;
    const failed = runs.filter((run) => run.status === 'FAILED').length;
    const avgDurationMs = total
      ? Math.round(runs.reduce((sum, run) => sum + (run.durationMs ?? 0), 0) / total)
      : 0;

    const groupedByTest = new Map<string, DashboardRun[]>();
    for (const run of runs) {
      const list = groupedByTest.get(run.testId) ?? [];
      list.push(run);
      groupedByTest.set(run.testId, list);
    }

    const activeIssues = Array.from(groupedByTest.values())
      .map((list) => {
        const latest = list[0];
        const passedCount = list.filter((run) => run.status === 'PASSED').length;
        const failedCount = list.filter((run) => run.status === 'FAILED').length;
        const latestFailed = list.find((run) => run.status === 'FAILED') ?? null;
        const flaky = passedCount > 0 && failedCount > 0;
        const failingRepeatedly = latest.status === 'FAILED' && failedCount >= 2;

        if (!flaky && latest.status !== 'FAILED') {
          return null;
        }

        return {
          testId: latest.testId,
          checkName: latest.test.name,
          projectId: latest.test.project.id,
          projectName: latest.test.project.name,
          status: failingRepeatedly ? 'Failing repeatedly' : flaky ? 'Flaky' : 'Failed',
          latestRunId: latest.id,
          latestRunAt: latest.startedAt,
          latestFailedRunId: latestFailed?.id ?? latest.id,
          latestFailedAt: latestFailed?.startedAt ?? latest.startedAt,
          latestRunStatus: latest.status,
          errorSummary: summarizeError(latestFailed?.error ?? latest.error),
          environmentId: latest.environmentId,
          passedRuns: passedCount,
          failedRuns: failedCount,
          totalRuns: list.length
        };
      })
      .filter(Boolean)
      .sort((a, b) => Number(b!.latestRunAt) - Number(a!.latestRunAt)) as Array<{
      testId: string;
      checkName: string;
      projectId: string;
      projectName: string;
      status: string;
      latestRunId: string;
      latestRunAt: Date;
      latestFailedRunId: string;
      latestFailedAt: Date;
      latestRunStatus: RunStatus;
      errorSummary: string | null;
      environmentId: string | null;
      passedRuns: number;
      failedRuns: number;
      totalRuns: number;
    }>;

    const recentRuns = runs.map((run) => ({
      runId: run.id,
      testId: run.testId,
      checkName: run.test.name,
      projectId: run.test.project.id,
      projectName: run.test.project.name,
      status: run.status,
      durationMs: run.durationMs,
      startedAt: run.startedAt,
      trigger: getTriggerLabel(run),
      scheduleName: run.schedule?.name ?? null,
      environmentId: run.environmentId
    }));

    const flakyChecks = Array.from(groupedByTest.values())
      .map((list) => {
        const passedCount = list.filter((run) => run.status === 'PASSED').length;
        const failedCount = list.filter((run) => run.status === 'FAILED').length;
        if (!(passedCount > 0 && failedCount > 0)) return null;

        const latest = list[0];
        const latestFailed = list.find((run) => run.status === 'FAILED') ?? null;

        return {
          testId: latest.testId,
          checkName: latest.test.name,
          projectId: latest.test.project.id,
          projectName: latest.test.project.name,
          totalRuns: list.length,
          passed: passedCount,
          failed: failedCount,
          passRate: list.length ? Math.round((passedCount / list.length) * 100) : 0,
          lastFailure: latestFailed?.startedAt ?? latest.startedAt,
          latestFailedRunId: latestFailed?.id ?? latest.id,
          errorSummary: summarizeError(latestFailed?.error),
          latestRunId: latest.id
        };
      })
      .filter(Boolean)
      .sort((a, b) => b!.totalRuns - a!.totalRuns)
      .slice(0, 10) as Array<{
      testId: string;
      checkName: string;
      projectId: string;
      projectName: string;
      totalRuns: number;
      passed: number;
      failed: number;
      passRate: number;
      lastFailure: Date | null;
      latestFailedRunId: string;
      errorSummary: string | null;
      latestRunId: string;
    }>;

    return {
      summary: {
        total,
        passed,
        failed,
        passRate: total ? Math.round((passed / total) * 100) : 0,
        avgDurationMs,
        activeFailures: activeIssues.filter((issue) => issue.latestRunStatus === 'FAILED').length,
      flakyChecks: flakyChecks.length
      },
      recentRuns,
      activeIssues,
      flakyChecks,
      chart: Object.entries(byDay)
        .map(([date, counts]) => ({
          date,
          ...counts,
          passRate: counts.total ? Math.round((counts.passed / counts.total) * 100) : 0
        }))
        .sort((a, b) => a.date.localeCompare(b.date))
    };
  });

  fastify.get<{
    Querystring: { projectId?: string; days?: string; limit?: number; offset?: number; status?: string; trigger?: string }
  }>('/runs', {
    schema: {
      querystring: {
        type: 'object',
        properties: {
          limit: { type: 'integer', minimum: 0 },
          offset: { type: 'integer', minimum: 0, maximum: 2_147_483_647 }
        }
      }
    }
  }, async (req) => {
    const { userId } = getAuthUser(req);
    const accessibleProjectIds = await getAccessibleProjectIds(userId);
    const days = Number(req.query.days ?? 30);
    const limit = Math.min(req.query.limit ?? 100, 500);
    const offset = req.query.offset ?? 0;
    const status = (req.query.status === 'passed' || req.query.status === 'failed' ? req.query.status : 'all') as RunHistoryStatusFilter;
    const trigger = (req.query.trigger === 'manual' || req.query.trigger === 'schedule' ? req.query.trigger : 'all') as RunHistoryTriggerFilter;
    const projectIds = req.query.projectId
      ? accessibleProjectIds.filter((id) => id === req.query.projectId)
      : accessibleProjectIds;
    const where = buildRunHistoryWhere({
      projectIds,
      days,
      status,
      trigger
    });

    const countByStatus = prisma.testRun.groupBy({ by: ['status'], where, _count: { _all: true } });
    const [runs, totals, outcomes, slowestRun] = await prisma.$transaction([
      prisma.testRun.findMany({
        where,
        select: runListSelect,
        orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
        skip: offset,
        take: limit
      }),
      prisma.testRun.aggregate({ where, _count: true, _avg: { durationMs: true } }),
      countByStatus,
      prisma.testRun.findFirst({
        where: { ...where, durationMs: { not: null } },
        select: { id: true, testId: true, durationMs: true, test: runListSelect.test },
        orderBy: [{ durationMs: 'desc' }, { startedAt: 'desc' }, { id: 'desc' }]
      })
    ], { isolationLevel: 'RepeatableRead' });

    const total = totals._count;
    const passed = outcomes.find((row) => row.status === 'PASSED')?._count._all ?? 0;
    const failed = outcomes.find((row) => row.status === 'FAILED')?._count._all ?? 0;
    const avgDurationMs = totals._avg.durationMs === null ? null : Math.round(totals._avg.durationMs);

    return {
      runs: runs.map((run) => ({
        runId: run.id,
        testId: run.testId,
        checkName: run.test.name,
        projectId: run.test.project.id,
        projectName: run.test.project.name,
        status: run.status,
        durationMs: run.durationMs,
        startedAt: run.startedAt,
        trigger: getTriggerLabel(run),
        scheduleName: run.schedule?.name ?? null,
        environmentId: run.environmentId
      })),
      summary: {
        total,
        passed,
        failed,
        passRate: total ? Math.round((passed / total) * 100) : 0,
        avgDurationMs,
        slowestRun: slowestRun
          ? {
              runId: slowestRun.id,
              testId: slowestRun.testId,
              checkName: slowestRun.test.name,
              projectId: slowestRun.test.project.id,
              projectName: slowestRun.test.project.name,
              durationMs: slowestRun.durationMs
            }
          : null
      },
      total,
      days,
      limit
    };
  });

  fastify.get<{
    Querystring: { projectId?: string }
  }>('/dashboard/flaky', async (req) => {
    const { userId } = getAuthUser(req);
    const accessibleProjectIds = await getAccessibleProjectIds(userId);
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const runs = await prisma.testRun.findMany({
      where: {
        startedAt: { gte: since },
        test: {
          projectId: {
            in: req.query.projectId
              ? accessibleProjectIds.filter((id) => id === req.query.projectId)
              : accessibleProjectIds
          }
        }
      },
      select: {
        testId: true,
        status: true
      }
    });

    const grouped = runs.reduce<Record<string, { passed: number; failed: number; totalRuns: number }>>((acc, run) => {
      if (!acc[run.testId]) acc[run.testId] = { passed: 0, failed: 0, totalRuns: 0 };
      acc[run.testId].totalRuns += 1;
      if (run.status === 'PASSED') acc[run.testId].passed += 1;
      if (run.status === 'FAILED') acc[run.testId].failed += 1;
      return acc;
    }, {});

    const tests = await prisma.test.findMany({
      where: { id: { in: Object.keys(grouped) } },
      select: { id: true, name: true }
    });

    const testMap = Object.fromEntries(tests.map((test) => [test.id, test.name]));

    return Object.entries(grouped)
      .filter(([, counts]) => counts.passed > 0 && counts.failed > 0)
      .map(([testId, counts]) => ({
        testId,
        testName: testMap[testId] ?? 'Unknown',
        totalRuns: counts.totalRuns,
        passed: counts.passed,
        failed: counts.failed
      }))
      .sort((a, b) => b.totalRuns - a.totalRuns)
      .slice(0, 10);
  });
}
