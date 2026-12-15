import type { FastifyInstance } from 'fastify';
import prisma from '../prisma';
import { getAuthUser, requireProjectRole } from '../utils/project-access';

// Separate paths ensure that clients cannot fall back to an unguarded delete on older servers.
export async function guardedDeletionRoutes(app: FastifyInstance) {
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
