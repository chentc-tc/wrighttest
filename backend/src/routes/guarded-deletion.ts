import type { FastifyInstance } from 'fastify';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import prisma from '../prisma';
import { getAuthUser, requireProjectRole } from '../utils/project-access';

const selection = z.object({
  testIds: z.array(z.string().min(1).max(128)).min(1).max(10000)
}).strict();

async function deleteSelectedChecks(tx: Prisma.TransactionClient, projectId: string, testIds: string[]) {
  const where = { projectId, id: { in: testIds } };
  const checks = await tx.test.findMany({
    where,
    select: {
      id: true,
      schedules: { take: 1, select: { id: true } },
      authProfiles: { take: 1, select: { id: true } },
      runs: { where: { status: { in: ['PENDING', 'RUNNING'] } }, take: 1, select: { id: true } }
    }
  });
  if (checks.length !== testIds.length) return { code: 'STALE_SELECTION' } as const;

  // 套件成员和自定义执行顺序分别存储在两个 JSON 字段中，删除前需要同时检查。
  const suites = await tx.suite.findMany({
    where: { projectId }, select: { name: true, testIds: true, executionConfig: true }
  });
  const membership = new Map<string, string>();
  for (const suite of suites) {
    const config = suite.executionConfig as Prisma.JsonObject | null;
    for (const ids of [suite.testIds, config?.orderedTestIds]) {
      if (!Array.isArray(ids)) continue;
      for (const id of ids) if (typeof id === 'string') membership.set(id, suite.name);
    }
  }
  const blocked = checks.flatMap(({ id, schedules, authProfiles, runs }) => {
    const reasons: string[] = [];
    if (membership.has(id)) reasons.push('suite');
    if (schedules.length) reasons.push('schedule');
    if (authProfiles.length) reasons.push('authentication');
    if (runs.length) reasons.push('active');
    return reasons.length ? [{ id, reasons, suite: membership.get(id) }] : [];
  });
  if (blocked.length) return { code: 'CHECKS_IN_USE', blocked } as const;
  return tx.test.deleteMany({ where });
}

// Separate paths ensure that clients cannot fall back to an unguarded delete on older servers.
export async function guardedDeletionRoutes(app: FastifyInstance) {
  app.post<{ Params: { projectId: string } }>('/projects/:projectId/tests/batch-delete', async (req, reply) => {
    const { projectId } = req.params;
    await requireProjectRole(projectId, getAuthUser(req).userId, ['OWNER', 'EDITOR']);
    const parsed = selection.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid check selection' });
    const ids = [...new Set(parsed.data.testIds)];
    try {
      const result = await prisma.$transaction(tx => deleteSelectedChecks(tx, projectId, ids), {
        isolationLevel: 'Serializable', timeout: 30000
      });
      if ('code' in result) return reply.code(409).send(result);
      return result;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
        return reply.code(409).send({ code: 'STALE_SELECTION' });
      }
      throw error;
    }
  });

  for (const kind of ['tests', 'suites'] as const) {
    app.delete<{ Params: { id: string } }>(`/${kind}/:id/unreferenced`, async (req, reply) => {
      const { id } = req.params;
      const check = kind === 'tests';
      const lookup = { where: { id }, select: { projectId: true } };
      const item = check ? await prisma.test.findUnique(lookup) : await prisma.suite.findUnique(lookup);
      if (!item) return reply.status(404).send({ error: 'Target not found' });
      const { projectId } = item;
      await requireProjectRole(projectId, getAuthUser(req).userId, ['OWNER', 'EDITOR']);
      const conflict = await prisma.$transaction(async tx => {
        const schedule = await tx.schedule.findFirst({
          where: check ? { testId: id } : { suiteId: id }, select: { id: true }
        });
        if (schedule) return 'Referenced by schedule ' + schedule.id;
        if (check) {
          const suites = await tx.suite.findMany({
            where: { projectId, OR: [
              { testIds: { array_contains: [id] } },
              { executionConfig: { path: ['orderedTestIds'], array_contains: [id] } }
            ] }, select: { id: true }
          });
          if (suites.length) return 'Remove this check from suites first: ' + suites.map(s => s.id).join(', ');
          if (await tx.projectAuthState.count({ where: { authCheckId: id } })) return 'Referenced by project authentication';
          if (await tx.testRun.count({ where: { testId: id, status: { in: ['PENDING', 'RUNNING'] } } })) return 'Check has active runs';
          await tx.test.delete({ where: { id, projectId } });
        } else {
          if (await tx.suiteRun.count({ where: { suiteId: id, status: { in: ['PENDING', 'RUNNING'] } } })) return 'Suite has active runs';
          await tx.suite.delete({ where: { id, projectId } });
        }
      }, { isolationLevel: 'Serializable' });
      if (conflict) return reply.status(409).send({ error: conflict });
      return reply.status(204).send();
    });
  }
}
