import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import prisma from '../prisma';
import { getAuthUser, requireProjectRole } from '../utils/project-access';
import { assignment, invalid } from '../services/check-catalog';
import { projectCheckOrder } from '../services/check-order';
import { Prisma } from '@prisma/client';

const id = z.string().min(1);
const target = z.object({ moduleId: id.nullable() });
const folder = z.object({ name: z.string().trim().min(1).max(200), parentId: id.nullable() });
const base = '/projects/:projectId/catalog';
type Route = { Params: { projectId: string; id: string } };

export async function catalogRoutes(app: FastifyInstance) {
  app.addHook('preHandler', async req => {
    const { projectId } = req.params as Route['Params'];
    await requireProjectRole(projectId, getAuthUser(req).userId,
      req.method === 'GET' ? ['OWNER','EDITOR','VIEWER'] : ['OWNER','EDITOR']);
  });
  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof z.ZodError) return reply.code(400).send({ error: 'Invalid catalog input' });
    if (error instanceof Error && 'code' in error) {
      if (error.code === 'P2002') {
        return reply.code(409).send({
          code: 'DUPLICATE_MODULE',
          error: 'A module with this name already exists at this level'
        });
      }
      if (error.code === 'P2003' || error.code === 'P2034') {
        return reply.code(409).send({ code: 'CATALOG_CHANGED', error: 'Catalog changed. Refresh and try again.' });
      }
    }
    return reply.send(error);
  });

  app.get<Route>(base, async ({ params: { projectId } }) => {
    const modules = await prisma.checkModule.findMany({ where: { projectId }, orderBy: { id: 'asc' } });
    return { modules };
  });

  // A compact revision lets open pickers detect changes made in other tabs or via MCP.
  app.get<Route>(base + '/revision', async ({ params: { projectId } }) => {
    const [revision] = await prisma.$queryRaw<Array<{ revision: string }>>`
      SELECT md5(string_agg(entry, ',' ORDER BY entry)) AS revision FROM (
        SELECT concat_ws(':', "id", "updatedAt", "sortOrder") AS entry FROM "Test" WHERE "projectId" = ${projectId}
        UNION ALL
        SELECT concat_ws(':', "id", "parentId", "name") FROM "CheckModule" WHERE "projectId" = ${projectId}
      ) AS catalog_entries`;
    return revision;
  });

  app.get<Route>(base + '/checks', async req => {
    const { projectId } = req.params;
    const { page, size, moduleId, summary, keyword } = z.object({
      summary: z.literal('1').optional(),
      keyword: z.string().trim().max(500).optional(),
      page: z.coerce.number().int().positive().default(1),
      size: z.coerce.number().int().min(1).max(500).default(100),
      moduleId: id.optional()
    }).parse(req.query);
    if (summary) {
      // 在数据库内统计步骤和最近运行状态，避免 Prisma 将完整 JSON 和运行历史载入内存。
      const filter = keyword ? Prisma.sql`AND (
        strpos(lower(t."name"), lower(${keyword})) > 0 OR strpos(lower(t."url"), lower(${keyword})) > 0
        OR strpos(lower(m."name"), lower(${keyword})) > 0 OR EXISTS (
          SELECT 1 FROM jsonb_array_elements(t."steps") AS s
          WHERE strpos(lower(s->>'action'), lower(${keyword})) > 0
             OR strpos(lower(s->>'selector'), lower(${keyword})) > 0
        )
      )` : Prisma.empty;
      const items = await prisma.$queryRaw<Array<{
        id: string; name: string; moduleId: string | null; stepsCount: number; lastRunStatus: string | null; updatedAt: Date;
      }>>`
        SELECT t."id", t."name", t."moduleId", jsonb_array_length(t."steps") AS "stepsCount",
               r.status AS "lastRunStatus", t."updatedAt"
        FROM "Test" t
        LEFT JOIN (
          SELECT DISTINCT ON (tr."testId") tr."testId", tr.status::text AS status
          FROM "TestRun" tr JOIN "Test" c ON c.id = tr."testId"
          WHERE c."projectId" = ${projectId}
          ORDER BY tr."testId", tr."startedAt" DESC, tr.id DESC
        ) r ON r."testId" = t.id
        ${keyword ? Prisma.sql`LEFT JOIN "CheckModule" m ON m.id = t."moduleId" AND m."projectId" = t."projectId"` : Prisma.empty}
        WHERE t."projectId" = ${projectId}
        ${moduleId ? Prisma.sql`AND t."moduleId" = ${moduleId}` : Prisma.empty}
        ${filter}
        ORDER BY t."sortOrder" ASC NULLS LAST, t."createdAt", t.id
      `;
      return { summary: true, total: items.length, items };
    }
    const where = { projectId, moduleId };
    const [total, items] = await prisma.$transaction([
      prisma.test.count({ where }),
      prisma.test.findMany({ where, orderBy: projectCheckOrder, skip: (page - 1) * size, take: size,
        select: { id: true, name: true, moduleId: true, runs: {
          take: 1, orderBy: { startedAt: 'desc' }, select: { status: true }
        } } })
    ]);
    return { total, items };
  });

  app.post<Route>(base + '/modules', async req => {
    const { projectId } = req.params;
    const { id: moduleId, newParentName, ...data } = folder.extend({
      id: id.optional(),
      newParentName: folder.shape.name.optional()
    }).parse(req.body);
    return prisma.$transaction(async tx => {
      const modules = await tx.checkModule.findMany({ where: { projectId } });
      const parents = new Map(modules.map(m => [m.id, m.parentId]));
      if (moduleId && !parents.has(moduleId)) throw invalid('Unknown module');
      for (let p = data.parentId; p; p = parents.get(p) ?? null) {
        if (p === moduleId || !parents.has(p)) throw invalid('Invalid parent module');
      }
      // When inserting a new parent, parentId specifies its location in the tree.
      if (newParentName) {
        const parent = await tx.checkModule.create({
          data: { projectId, name: newParentName, parentId: data.parentId }
        });
        data.parentId = parent.id;
      }
      return moduleId ? tx.checkModule.update({ where: { id: moduleId, projectId }, data })
        : tx.checkModule.create({ data: { projectId, ...data } });
    }, { isolationLevel: 'Serializable' });
  });

  app.delete<Route>(base + '/modules/:id', async req => {
    const { projectId, id: moduleId } = req.params;
    return prisma.$transaction(async tx => {
      const modules = await tx.checkModule.findMany({ where: { projectId }, orderBy: { id: 'asc' } });
      const current = modules.find(m => m.id === moduleId);
      if (!current) throw invalid('Unknown module');
      const children = new Map<string | null, typeof modules>();
      for (const m of modules) {
        if (!children.has(m.parentId)) children.set(m.parentId, []);
        children.get(m.parentId)!.push(m);
      }
      const branch = [moduleId];
      for (const id of branch) {
        for (const child of children.get(id) ?? []) branch.push(child.id);
      }
      if (await tx.test.findFirst({ where: { projectId, moduleId: { in: branch } }, select: { id:true } })) {
        throw invalid('Move checks first');
      }
      // Preserve empty descendants. Reserve existing names before promoting direct children.
      const parentId = current.parentId;
      const siblings = new Set(children.get(parentId)?.map(m => m.name));
      const direct = children.get(moduleId) ?? [];
      const reserved = new Set([...siblings, ...direct.map(m => m.name)]);
      for (const child of direct) {
        let name = child.name;
        if (siblings.has(name)) {
          let i = 2;
          do {
            const suffix = ' (' + i++ + ')';
            name = child.name.slice(0, 200 - suffix.length).replace(/[\uD800-\uDBFF]$/, '') + suffix;
          } while (reserved.has(name));
          reserved.add(name);
        }
        await tx.checkModule.update({ where: { id: child.id, projectId }, data: { parentId, name } });
      }
      return tx.checkModule.deleteMany({ where: { projectId, id: moduleId } });
    }, { isolationLevel: 'Serializable' });
  });

  app.patch<Route>(base + '/checks', async req => {
    const { projectId } = req.params;
    const input = target.extend({ ids: z.array(id).min(1).max(20000) }).parse(req.body);
    const data = await assignment(projectId, input);
    return prisma.$transaction(async tx => {
      const result = await tx.test.updateMany({ where: { projectId, id: { in: input.ids } }, data });
      if (result.count !== input.ids.length) throw invalid('Invalid check selection');
      return result;
    });
  });
}
