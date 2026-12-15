import { FastifyInstance } from 'fastify';
import type { SuiteRunStatus } from '@prisma/client';
import { z } from 'zod';
import { mergeSuiteOptimization, suiteOptimizationPatchSchema, suiteOptimizationSchema } from '../schemas/execution.schema';
import { PERMIT_STALE_MS, recoverExecutionPermit } from '../services/run-execution';
import prisma from '../prisma';
import { getAuthUser, getProjectAccessStatusCode, requireProjectRole } from '../utils/project-access';
import { createSuiteRun, failedRunPlan, getSafeSuiteRun, normalizeSuiteConfig, validateSuiteConfiguration, cancelSuiteRun, completeSuiteChild, type SuiteExecutionConfig } from '../services/suite-runner';
import { failAuthRefresh } from '../services/auth-state';
import { updateBatchAfterRun } from '../queue/batch-sequencer';

const SuiteSchema = z.object({
  name: z.string().min(1).max(100),
  testIds: z.array(z.string()).optional(),
  executionMode: z.enum(['INDEPENDENT', 'SEQUENTIAL']).optional(),
  executionConfig: z.object({
    optimization: suiteOptimizationPatchSchema.nullable().optional(),
    orderedTestIds: z.array(z.string()).optional(),
    mappings: z.array(z.object({
      sourceTestId: z.string().min(1), outputVariable: z.string().min(1),
      targetTestId: z.string().min(1), targetVariable: z.string().min(1),
      required: z.boolean().default(true),
      expectedType: z.enum(['string', 'number', 'boolean', 'json', 'null']).optional()
    })).optional(),
    dataCaseIndexes: z.record(z.string(), z.number().int().nonnegative()).optional()
  }).optional()
});

const RunSuiteSchema = z.object({
  environmentId: z.string().optional(),
  dataCaseIndexes: z.record(z.string(), z.number().int().nonnegative()).optional()
});

function suiteTestIds(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

async function validateConfig(projectId: string, testIds: string[], executionMode: 'INDEPENDENT' | 'SEQUENTIAL', config: SuiteExecutionConfig) {
  const tests = await prisma.test.findMany({ where: { id: { in: testIds }, projectId }, select: { id: true, steps: true, testData: true } });
  if (tests.length !== testIds.length) throw new Error('All tests must belong to the project');
  validateSuiteConfiguration({ executionMode, testIds, config, tests });
}

export async function suiteRoutes(fastify: FastifyInstance) {
  fastify.get<{ Params: { projectId: string } }>('/projects/:projectId/resource-blocks', async (req, reply) => {
    const { projectId } = req.params;
    try { await requireProjectRole(projectId, getAuthUser(req).userId, ['OWNER']); }
    catch (error) { return reply.status(getProjectAccessStatusCode(error)).send({ error: 'Forbidden' }); }
    return prisma.runResourcePermit.findMany({
      where: { projectId, recoveredAt: null, OR: [
        { blockedReason: { not: null } },
        { finishedAt: null, heartbeatAt: { lt: new Date(Date.now() - PERMIT_STALE_MS) } }
      ] },
      orderBy: { startedAt: 'desc' }
    });
  });

  fastify.post<{ Params: { projectId: string; runId: string } }>('/projects/:projectId/resource-blocks/:runId/recover', async (req, reply) => {
    const { projectId, runId } = req.params;
    try { await requireProjectRole(projectId, getAuthUser(req).userId, ['OWNER']); }
    catch (error) { return reply.status(getProjectAccessStatusCode(error)).send({ error: 'Forbidden' }); }
    if (!z.object({ stateRestored: z.literal(true), workerStopped: z.literal(true) }).safeParse(req.body).success) {
      return reply.status(400).send({ error: 'Confirm that the previous execution stopped and the resource was restored.' });
    }
    const recovered = await recoverExecutionPermit(projectId, runId);
    if (!recovered.count) return reply.status(409).send({ error: 'No recoverable resource block was found.' });
    const run = await prisma.testRun.findUnique({ where: { id: runId }, select: { status: true, runMode: true, authStateId: true } });
    if (run?.status === 'RUNNING') {
      const error = 'Previous execution stopped before its result was saved. The project owner restored the resource.';
      await completeSuiteChild(runId, 'FAILED', [], { status: 'FAILED', error, finishedAt: new Date() });
      if (run.runMode === 'AUTH_REFRESH' && run.authStateId) {
        await failAuthRefresh(run.authStateId, new Error(error));
      }
      await updateBatchAfterRun(runId);
    }
    return { runId, recovered: true };
  });

  fastify.get<{ Params: { projectId: string } }>('/projects/:projectId/suites', async (req, reply) => {
    const { userId } = getAuthUser(req);
    try {
      await requireProjectRole(req.params.projectId, userId, ['OWNER', 'EDITOR', 'VIEWER']);
    } catch (error) {
      return reply.status(getProjectAccessStatusCode(error)).send({ error: error instanceof Error ? error.message : 'Forbidden' });
    }

    return prisma.suite.findMany({
      where: { projectId: req.params.projectId },
      include: { _count: { select: { schedules: true } } },
      orderBy: { createdAt: 'desc' }
    });
  });

  fastify.post<{ Params: { projectId: string } }>('/projects/:projectId/suites', async (req, reply) => {
    const result = SuiteSchema.safeParse(req.body);
    if (!result.success) {
      return reply.status(400).send({ error: result.error.flatten() });
    }
    const testIds = result.data.testIds ?? [];

    const { userId } = getAuthUser(req);
    try {
      await requireProjectRole(req.params.projectId, userId, ['OWNER', 'EDITOR']);
    } catch (error) {
      return reply.status(getProjectAccessStatusCode(error)).send({ error: error instanceof Error ? error.message : 'Forbidden' });
    }

    if (testIds.length === 0) {
      return reply.status(400).send({ error: 'Select at least one test' });
    }

    const availableTests = await prisma.test.findMany({
      where: {
        id: { in: testIds },
        projectId: req.params.projectId
      },
      select: { id: true }
    });

    if (availableTests.length !== testIds.length) {
      return reply.status(400).send({ error: 'All tests must belong to the project' });
    }

    const executionMode = result.data.executionMode ?? 'INDEPENDENT';
    const executionConfig: SuiteExecutionConfig = {
      orderedTestIds: result.data.executionConfig?.orderedTestIds ?? testIds,
      mappings: result.data.executionConfig?.mappings ?? [],
      dataCaseIndexes: result.data.executionConfig?.dataCaseIndexes ?? {}
    };
    if (result.data.executionConfig?.optimization) executionConfig.optimization = suiteOptimizationSchema.parse(result.data.executionConfig.optimization);
    try {
      await validateConfig(req.params.projectId, testIds, executionMode, executionConfig);
    } catch (error) {
      return reply.status(400).send({ error: error instanceof Error ? error.message : 'Invalid suite configuration' });
    }
    const suite = await prisma.suite.create({
      data: { name: result.data.name, testIds, projectId: req.params.projectId, executionMode, executionConfig: executionConfig as never }
    });

    return reply.status(201).send(suite);
  });

  fastify.get<{ Params: { id: string } }>('/suites/:id', async (req, reply) => {
    const suite = await prisma.suite.findUnique({
      where: { id: req.params.id }, include: { _count: { select: { schedules: true } } }
    });
    if (!suite) return reply.status(404).send({ error: 'Suite not found' });
    await requireProjectRole(suite.projectId, getAuthUser(req).userId, ['OWNER', 'EDITOR', 'VIEWER']);
    return { ...suite, executionConfig: normalizeSuiteConfig(suite) };
  });

  fastify.delete<{ Params: { id: string; checkId: string } }>('/suites/:id/checks/:checkId', async (req, reply) => {
    const { id, checkId } = req.params;
    const suite = await prisma.suite.findUnique({ where: { id } });
    if (!suite) return reply.status(404).send({ error: 'Suite not found' });
    await requireProjectRole(suite.projectId, getAuthUser(req).userId, ['OWNER', 'EDITOR']);
    const ids = suiteTestIds(suite.testIds);
    if (!ids.includes(checkId)) return reply.status(404).send({ error: 'Check not in suite' });
    const testIds = ids.filter(testId => testId !== checkId);
    if (!testIds.length) return reply.status(409).send({ error: 'Cannot remove the last check from a suite' });
    const config = normalizeSuiteConfig(suite);
    config.orderedTestIds = config.orderedTestIds.filter(testId => testId !== checkId);
    config.mappings = config.mappings.filter(m => m.sourceTestId !== checkId && m.targetTestId !== checkId);
    delete config.dataCaseIndexes[checkId];
    if (config.optimization) delete config.optimization.resourceGroups[checkId];
    try {
      await validateConfig(suite.projectId, testIds, suite.executionMode, config);
    } catch (error) {
      return reply.status(400).send({ error: error instanceof Error ? error.message : 'Invalid suite configuration' });
    }
    const updated = await prisma.suite.updateMany({
      where: { id, updatedAt: suite.updatedAt }, data: { testIds, executionConfig: config as never }
    });
    if (!updated.count) return reply.status(409).send({ error: 'Suite changed. Reload it before retrying.' });
    return { suiteId: id, removedCheckId: checkId, testIds, executionConfig: config };
  });

  fastify.patch<{ Params: { id: string } }>('/suites/:id', async (req, reply) => {
    const result = SuiteSchema.partial().safeParse(req.body);
    if (!result.success) {
      return reply.status(400).send({ error: result.error.flatten() });
    }

    try {
      const current = await prisma.suite.findUnique({
        where: { id: req.params.id }
      });

      if (!current) return reply.status(404).send({ error: 'Suite not found' });

      const { userId } = getAuthUser(req);
      await requireProjectRole(current.projectId, userId, ['OWNER', 'EDITOR']);

      const nextName = result.data.name ?? current.name;
      const nextTestIds = result.data.testIds ? suiteTestIds(result.data.testIds) : suiteTestIds(current.testIds);
      const executionMode = result.data.executionMode ?? current.executionMode;
      const currentConfig = normalizeSuiteConfig(current);
      const executionConfig: SuiteExecutionConfig = {
        orderedTestIds: result.data.executionConfig?.orderedTestIds ?? (result.data.testIds ? nextTestIds : currentConfig.orderedTestIds),
        mappings: result.data.executionConfig?.mappings ?? currentConfig.mappings,
        dataCaseIndexes: result.data.executionConfig?.dataCaseIndexes ?? currentConfig.dataCaseIndexes
      };
      const optimization = mergeSuiteOptimization(currentConfig.optimization, result.data.executionConfig?.optimization);
      if (optimization) executionConfig.optimization = optimization;

      if (nextTestIds.length === 0) {
        return reply.status(400).send({ error: 'Select at least one test' });
      }

      await validateConfig(current.projectId, nextTestIds, executionMode, executionConfig);

      const suite = await prisma.suite.update({
        where: { id: req.params.id },
        data: {
          name: nextName,
          testIds: nextTestIds,
          executionMode,
          executionConfig: executionConfig as never
        }
      });

      return suite;
    } catch (error) {
      return reply.status(error instanceof Error && /Forbidden|permission|role/i.test(error.message) ? getProjectAccessStatusCode(error) : 400)
        .send({ error: error instanceof Error ? error.message : 'Invalid suite configuration' });
    }
  });

  fastify.delete<{ Params: { id: string } }>('/suites/:id', async (req, reply) => {
    try {
      const current = await prisma.suite.findUnique({
        where: { id: req.params.id },
        select: { projectId: true }
      });
      if (!current) return reply.status(404).send({ error: 'Suite not found' });

      const { userId } = getAuthUser(req);
      await requireProjectRole(current.projectId, userId, ['OWNER', 'EDITOR']);

      await prisma.suite.delete({ where: { id: req.params.id } });
      return reply.status(204).send();
    } catch (error) {
      return reply.status(getProjectAccessStatusCode(error)).send({ error: error instanceof Error ? error.message : 'Suite not found' });
    }
  });

  fastify.post<{ Params: { id: string } }>('/suites/:id/run', async (req, reply) => {
    const result = RunSuiteSchema.safeParse(req.body ?? {});
    if (!result.success) {
      return reply.status(400).send({ error: result.error.flatten() });
    }

    const suite = await prisma.suite.findUnique({
      where: { id: req.params.id }
    });

    if (!suite) return reply.status(404).send({ error: 'Suite not found' });

    const { userId } = getAuthUser(req);
    try {
      await requireProjectRole(suite.projectId, userId, ['OWNER', 'EDITOR']);
    } catch (error) {
      return reply.status(getProjectAccessStatusCode(error)).send({ error: error instanceof Error ? error.message : 'Forbidden' });
    }

    const testIds = suiteTestIds(suite.testIds);
    if (testIds.length === 0) return reply.status(400).send({ error: 'Suite has no tests' });

    if (result.data.environmentId) {
      const environment = await prisma.environment.findUnique({
        where: { id: result.data.environmentId }
      });

      if (!environment || environment.projectId !== suite.projectId) {
        return reply.status(404).send({ error: 'Environment not found' });
      }
    }

    try {
      const run = await createSuiteRun(suite, { ...result.data, triggeredBy: userId });
      return reply.status(202).send({ suiteId: suite.id, suiteRunId: run.suiteRun.id, queued: run.runs.length, jobs: run.runs.map(({ id, testId }) => ({ testRunId: id, testId })) });
    } catch (error) {
      return reply.status(400).send({ error: error instanceof Error ? error.message : 'Could not start suite' });
    }
  });

  fastify.get<{ Params: { projectId: string }; Querystring: { suiteId?: string } }>('/projects/:projectId/suite-runs', async (req, reply) => {
    const { userId } = getAuthUser(req);
    try { await requireProjectRole(req.params.projectId, userId, ['OWNER', 'EDITOR', 'VIEWER']); }
    catch (error) { return reply.status(getProjectAccessStatusCode(error)).send({ error: error instanceof Error ? error.message : 'Forbidden' }); }
    return prisma.suiteRun.findMany({
      where: { projectId: req.params.projectId, suiteId: req.query.suiteId },
      orderBy: { createdAt: 'desc' }, take: 50,
      select: { id: true, suiteId: true, suiteName: true, executionMode: true, status: true, error: true, startedAt: true, finishedAt: true, createdAt: true, environmentId: true }
    });
  });

  fastify.post<{ Params: { id: string } }>('/suite-runs/:id/rerun-failed', async (req, reply) => {
    const input = z.strictObject({ includeDependencies: z.boolean().optional(), dryRun: z.boolean().optional() }).safeParse(req.body ?? {});
    if (!input.success) return reply.code(400).send({ error: 'Invalid rerun options' });
    const previous = await prisma.suiteRun.findUnique({
      where: { id: req.params.id },
      select: { projectId: true, suiteId: true, suiteName: true, status: true, executionMode: true,
        environmentId: true, configSnapshot: true, testRuns: { where: { status: 'FAILED' }, select: { testId: true } } }
    });
    if (!previous) return reply.code(404).send({ error: 'Suite run not found' });
    const { userId } = getAuthUser(req);
    const { projectId, suiteId, environmentId, executionMode } = previous;
    await requireProjectRole(projectId, userId, ['OWNER', 'EDITOR']);
    if (!suiteId || previous.status !== 'FAILED' || !previous.testRuns.length) {
      return reply.code(409).send({ error: 'Requires a failed run of an existing suite with failed Checks' });
    }
    const failedCheckIds = previous.testRuns.map(run => run.testId);
    const config = normalizeSuiteConfig({ testIds: [], executionConfig: previous.configSnapshot });
    const { executionConfig, dependencies } = failedRunPlan(config, failedCheckIds);
    const testIds = executionConfig.orderedTestIds;
    if (!failedCheckIds.every(id => testIds.includes(id))) return reply.code(409).send({ error: 'Incomplete suite snapshot' });
    const plan = { sourceSuiteRunId: req.params.id, failedCheckIds, dependencyCheckIds: dependencies, orderedCheckIds: testIds };
    if (input.data.dryRun) return { ...plan, dryRun: true };
    if (dependencies.length && !input.data.includeDependencies) {
      return reply.code(409).send({ error: 'Mapped inputs require rerunning these prerequisites with includeDependencies=true: ' + dependencies.join(', ') });
    }
    if (environmentId && !await prisma.environment.count({ where: { id: environmentId, projectId } })) {
      return reply.code(409).send({ error: 'Original environment unavailable' });
    }
    try {
      const run = await createSuiteRun({ id: suiteId, projectId, name: previous.suiteName, executionMode, testIds, executionConfig },
        { triggeredBy: userId, environmentId: environmentId ?? undefined });
      return reply.code(202).send({ ...plan, suiteRunId: run.suiteRun.id, queued: run.runs.length });
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : 'Could not rerun failed checks' });
    }
  });

  fastify.get<{ Params: { id: string } }>('/suite-runs/:id', async (req, reply) => {
    const run = await getSafeSuiteRun(req.params.id);
    if (!run) return reply.status(404).send({ error: 'Suite run not found' });
    const { userId } = getAuthUser(req);
    try { await requireProjectRole(run.projectId, userId, ['OWNER', 'EDITOR', 'VIEWER']); }
    catch (error) { return reply.status(getProjectAccessStatusCode(error)).send({ error: error instanceof Error ? error.message : 'Forbidden' }); }
    return run;
  });

  fastify.post<{ Params: { id: string } }>('/suite-runs/:id/cancel', async (req, reply) => {
    const run = await prisma.suiteRun.findUnique({ where: { id: req.params.id }, select: { projectId: true } });
    if (!run) return reply.status(404).send({ error: 'Suite run not found' });
    const { userId } = getAuthUser(req);
    try { await requireProjectRole(run.projectId, userId, ['OWNER', 'EDITOR']); }
    catch (error) { return reply.status(getProjectAccessStatusCode(error)).send({ error: error instanceof Error ? error.message : 'Forbidden' }); }
    const updated = await cancelSuiteRun(req.params.id);
    if (updated.count === 0) return reply.status(409).send({ error: 'Suite run is already terminal' });
    return { id: req.params.id, status: 'CANCELLED' satisfies SuiteRunStatus };
  });
}
