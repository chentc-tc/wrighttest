import type { FastifyInstance } from 'fastify';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import prisma from '../prisma';
import { CreateTestSchema, StepSchema, UpdateTestSchema, type CreateTestDto, type StepDto } from '../schemas/test.schema';
import { getAuthUser, requireProjectRole } from '../utils/project-access';
import { invalid } from '../services/check-catalog';
import { validateStepRequirements } from '../utils/step-validation';

const index = z.number().int().nonnegative();
const operations = z.array(z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('insert'), index, step: StepSchema }),
  z.strictObject({ op: z.literal('replace'), index, step: StepSchema }),
  z.strictObject({ op: z.literal('remove'), index }),
  z.strictObject({ op: z.literal('move'), index, to: index })
])).min(1).max(100);
const expectedUpdatedAt = z.iso.datetime();
const dryRun = z.boolean().default(false);
const create = z.strictObject({ dryRun, checks: z.array(CreateTestSchema.extend({
  preRunEvidence: z.string().trim().min(1).max(2000)
}).strict()).min(1).max(50) });
const edit = z.strictObject({
  dryRun, operations: operations.optional(), changes: UpdateTestSchema.omit({ steps: true }).strict().optional(),
  checks: z.array(z.strictObject({ checkId: z.string().min(1), expectedUpdatedAt })).min(1).max(50)
});
const clone = z.strictObject({ name: z.string().trim().min(1).max(200).optional(), moduleId: z.string().min(1).nullable().optional() });
const patch = z.strictObject({ dryRun, operations, expectedUpdatedAt });
type Tx = Prisma.TransactionClient;
type ByProject = { Params: { projectId: string } };
type ById = { Params: { id: string } };
const conflict = (message: string) => Object.assign(new Error(message), { statusCode: 409 });

export function applyOperations(source: StepDto[], edits: z.infer<typeof operations>) {
  const steps = [...source];
  for (const change of edits) {
    const { index, op } = change;
    if (index > steps.length || (op !== 'insert' && index === steps.length)) throw invalid('Step index out of range: ' + index);
    switch (op) {
      case 'insert': steps.splice(index, 0, change.step); break;
      case 'replace': steps[index] = change.step; break;
      case 'remove': steps.splice(index, 1); break;
      case 'move':
        if (change.to >= steps.length) throw invalid('Destination index out of range');
        steps.splice(change.to, 0, steps.splice(index, 1)[0]);
        break;
    }
  }
  return steps;
}

async function checkedData(tx: Tx, projectId: string, input: CreateTestDto) {
  for (const [index, step] of input.steps.entries()) {
    const issue = validateStepRequirements(step);
    if (issue) throw invalid('Step ' + index + ': ' + issue.message);
  }
  const environmentId = input.environmentId?.trim() || null;
  if (environmentId && !await tx.environment.count({ where: { id: environmentId, projectId } })) throw invalid('Invalid project environment');
  if (input.moduleId && !await tx.checkModule.count({ where: { id: input.moduleId, projectId } })) throw invalid('Invalid project module');
  const ids = [...new Set(input.steps.flatMap(s => s.databaseConnectionId ? [s.databaseConnectionId] : []))];
  if (ids.length && await tx.databaseConnection.count({ where: { projectId, id: { in: ids } } }) !== ids.length) {
    throw invalid('Invalid project database connection');
  }
  return { ...input, device: input.device?.trim() || null, environmentId, resourceGuard: input.resourceGuard ?? Prisma.DbNull,
    testData: input.testData as Prisma.InputJsonValue };
}

const summary = { id: true, name: true, updatedAt: true, moduleId: true } as const;

async function updateChecks(projectId: string, input: z.infer<typeof edit>) {
  if (!input.operations && !Object.keys(input.changes ?? {}).length) throw invalid('Specify operations or changes');
  const ids = input.checks.map(c => c.checkId);
  if (new Set(ids).size !== ids.length) throw invalid('Duplicate check IDs');
  return prisma.$transaction(async tx => {
    const rows = await tx.test.findMany({ where: { projectId, id: { in: ids } } });
    const checks = [];
    for (const { checkId, expectedUpdatedAt } of input.checks) {
      const row = rows.find(r => r.id === checkId);
      if (!row) throw invalid('Check unavailable in project: ' + checkId);
      // 步骤索引依赖读取时的顺序。任一成员被修改，都要回滚整批，避免改错步骤。
      if (row.updatedAt.toISOString() !== expectedUpdatedAt) throw conflict('Check changed. Reload ' + checkId);
      const before = z.array(StepSchema).parse(row.steps);
      const steps = input.operations ? applyOperations(before, input.operations) : before;
      const next = CreateTestSchema.parse({ ...row, ...input.changes, steps });
      const validated = await checkedData(tx, projectId, next);
      const data = Object.fromEntries(Object.entries(validated).filter(([key]) =>
        key === 'steps' ? Boolean(input.operations) : Object.hasOwn(input.changes ?? {}, key)));
      const result = input.dryRun ? { id: row.id, name: next.name, moduleId: next.moduleId, updatedAt: row.updatedAt }
        : await tx.test.update({ where: { id: row.id, projectId, updatedAt: row.updatedAt }, data, select: summary });
      checks.push({ ...result, beforeSteps: before.length, afterSteps: steps.length,
        changedFields: Object.keys(input.changes ?? {}), operations: input.operations?.map(change => ({
          op: change.op, index: change.index, ...('step' in change ? { action: change.step.action } : {}),
          ...(change.op === 'move' ? { to: change.to } : {})
        })) });
    }
    return { dryRun: input.dryRun, checks };
  }, { isolationLevel: 'Serializable', timeout: 15000 });
}

export async function checkEditRoutes(app: FastifyInstance) {
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof z.ZodError) {
      const issue = err.issues[0];
      return reply.code(400).send({ error: issue.path.join('.') + ': ' + issue.message });
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && ['P2034','P2025','P2003'].includes(err.code)) {
      return reply.code(409).send({ error: 'Check or dependency changed. Reload and retry.' });
    }
    if (err instanceof Error && 'statusCode' in err) return reply.code(Number(err.statusCode)).send({ error: err.message });
    return reply.code(500).send({ error: 'Check edit failed' });
  });

  app.post<ByProject>('/projects/:projectId/tests/batch-create', { bodyLimit: 7 * 1024 * 1024 }, async (req, reply) => {
    const { projectId } = req.params;
    await requireProjectRole(projectId, getAuthUser(req).userId, ['OWNER','EDITOR']);
    const input = create.parse(req.body);
    const checks = await prisma.$transaction(async tx => {
      const seen = new Set<string>();
      const results = [];
      for (const { preRunEvidence: _evidence, ...item } of input.checks) {
        const name = item.name.trim();
        const key = JSON.stringify([item.moduleId ?? null, name]);
        if (!name || seen.has(key) || await tx.test.count({ where: { projectId, moduleId: item.moduleId ?? null, name } })) {
          throw conflict('Empty or duplicate Check name in module: ' + name);
        }
        seen.add(key);
        const data = await checkedData(tx, projectId, { ...item, name });
        results.push(input.dryRun ? { name, moduleId: item.moduleId, stepsCount: item.steps.length }
          : await tx.test.create({ data: { projectId, ...data }, select: summary }));
      }
      return results;
    }, { isolationLevel: 'Serializable', timeout: 15000 });
    return reply.code(input.dryRun ? 200 : 201).send({ checks, dryRun: input.dryRun });
  });

  app.patch<ByProject>('/projects/:projectId/tests/batch-update', { bodyLimit: 7 * 1024 * 1024 }, async req => {
    const { projectId } = req.params;
    await requireProjectRole(projectId, getAuthUser(req).userId, ['OWNER','EDITOR']);
    return updateChecks(projectId, edit.parse(req.body));
  });

  app.patch<ById>('/tests/:id/steps', { bodyLimit: 7 * 1024 * 1024 }, async (req, reply) => {
    const checkId = req.params.id;
    const row = await prisma.test.findUnique({ where: { id: checkId }, select: { projectId: true } });
    if (!row) return reply.code(404).send({ error: 'Check not found' });
    await requireProjectRole(row.projectId, getAuthUser(req).userId, ['OWNER','EDITOR']);
    const { expectedUpdatedAt, ...changes } = patch.parse(req.body);
    return updateChecks(row.projectId, { ...changes, checks: [{ checkId, expectedUpdatedAt }] });
  });

  app.post<ById>('/tests/:id/clone', async (req, reply) => {
    const source = await prisma.test.findUnique({ where: { id: req.params.id } });
    if (!source) return reply.code(404).send({ error: 'Check not found' });
    const { projectId } = source;
    await requireProjectRole(projectId, getAuthUser(req).userId, ['OWNER','EDITOR']);
    const overrides = clone.parse(req.body ?? {});
    const copy = CreateTestSchema.parse({ ...source, name: source.name.slice(0, 195) + ' Copy', ...overrides });
    const created = await prisma.$transaction(async tx => {
      const data = await checkedData(tx, projectId, copy);
      return tx.test.create({ data: { projectId, ...data }, select: summary });
    });
    return reply.code(201).send(created);
  });
}
