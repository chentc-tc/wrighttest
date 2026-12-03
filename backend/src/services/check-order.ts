import type { Prisma } from '@prisma/client';
import prisma from '../prisma';

export const projectCheckOrder = [
  { sortOrder: { sort: 'asc', nulls: 'last' } },
  { createdAt: 'asc' },
  { id: 'asc' }
] satisfies Prisma.TestOrderByWithRelationInput[];

type CheckMove = {
  checkId: string;
  targetCheckId: string;
  placement: 'before' | 'after';
};

export async function moveProjectCheck(projectId: string, { checkId, targetCheckId, placement }: CheckMove) {
  return prisma.$transaction(async (tx) => {
    // Serialize moves within the same project so each is based on the latest order.
    await tx.$queryRaw`SELECT "id" FROM "Project" WHERE "id" = ${projectId} FOR NO KEY UPDATE`;
    const checks = await tx.test.findMany({
      where: { projectId },
      select: { id: true },
      orderBy: projectCheckOrder
    });
    const checkIds = checks.map(({ id }) => id);
    const sourceIndex = checkIds.indexOf(checkId);
    const remaining = checkIds.filter((id) => id !== checkId);
    const targetIndex = remaining.indexOf(targetCheckId);
    if (sourceIndex < 0 || targetIndex < 0) return null;

    const insertIndex = targetIndex + (placement === 'after' ? 1 : 0);
    if (insertIndex === sourceIndex) return checkIds;
    remaining.splice(insertIndex, 0, checkId);

    await tx.$executeRaw`
      UPDATE "Test" AS test
      SET "sortOrder" = ordering.position::integer
      FROM jsonb_array_elements_text(${JSON.stringify(remaining)}::jsonb)
        WITH ORDINALITY AS ordering(id, position)
      WHERE test."projectId" = ${projectId}
        AND test.id = ordering.id
        AND test."sortOrder" IS DISTINCT FROM ordering.position::integer
    `;
    return remaining;
  });
}
