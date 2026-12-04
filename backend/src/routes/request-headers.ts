import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import prisma from '../prisma';
import { getAuthUser, requireProjectRole } from '../utils/project-access';
import { encryptHeader, isProjectVariableEncryptionConfigured } from '../services/project-variable-crypto';

const path = '/projects/:projectId/request-headers';
type Route = { Params: { projectId: string; id: string } };
const fields = { id:true, origin:true, name:true, enabled:true, updatedAt:true } as const;
const origin = z.string().trim().max(2048).transform((input, ctx) => {
  try {
    const url = new URL(input);
    if (/^https?:\/\/[^/?#\\\s@*]+\/?$/i.test(input) && url.hostname && !url.username && !url.password) return url.origin;
  } catch { /* report the field without echoing input */ }
  ctx.addIssue({ code:'custom', message:'Invalid origin' });
  return z.NEVER;
});
const reserved = /^(?:host|cookie2?|connection|content-length|transfer-encoding|upgrade|te|trailer|keep-alive|origin|referer|user-agent|accept-encoding|authorization|set-cookie|via|forwarded|x-forwarded-.+|proxy-.+|sec-.+)$/i;
const schema = z.object({
  origin,
  name: z.string().trim().max(128).regex(/^[A-Za-z0-9!#$%&'*+.^_|~-]+$/).refine(name => !reserved.test(name)),
  value: z.string().max(8192).regex(/^[\x20-\x7e]+$/).refine(v => v.trim().length > 0),
  enabled: z.boolean().default(true)
}).strict();
const patch = schema.partial().extend({ enabled:z.boolean().optional() }).refine(v => Object.keys(v).length > 0);

export async function requestHeaderRoutes(app: FastifyInstance) {
  app.addHook('preHandler', async req => {
    const { projectId } = req.params as Route['Params'];
    await requireProjectRole(projectId, getAuthUser(req).userId,
      req.method === 'GET' ? ['OWNER','EDITOR','VIEWER'] : ['OWNER','EDITOR']);
  });
  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof z.ZodError) return reply.code(400).send({ code:'INVALID_HEADER', field:error.issues[0]?.path[0] });
    if (error instanceof Error && 'code' in error) {
      if (error.code === 'P2002') return reply.code(409).send({ code:'DUPLICATE_HEADER' });
      if (error.code === 'P2025') return reply.code(409).send({ code:'HEADER_CHANGED' });
    }
    const status = (error as {statusCode?:number}).statusCode;
    return reply.code(status || 500).send({ code:status === 403 ? 'FORBIDDEN' : 'HEADER_FAILED' });
  });
  app.get<Route>(path, async req => prisma.projectRequestHeader.findMany({
    where:{ projectId:req.params.projectId }, select:fields, orderBy:[{origin:'asc'},{normalizedName:'asc'}]
  }));
  app.post<Route>(path, async (req, reply) => {
    const { projectId } = req.params;
    const { name, value, origin, enabled } = schema.parse(req.body);
    if (!isProjectVariableEncryptionConfigured()) return reply.code(503).send({ code:'ENCRYPTION_REQUIRED' });
    const normalizedName = name.toLowerCase();
    const encryptedValue = encryptHeader(value, projectId, origin, normalizedName);
    const row = await prisma.projectRequestHeader.create({
      data:{projectId, origin, name, normalizedName, encryptedValue, enabled}, select:fields
    });
    return reply.code(201).send(row);
  });
  app.patch<Route>(path + '/:id', async (req, reply) => {
    const { projectId, id } = req.params;
    const input = patch.parse(req.body);
    const old = await prisma.projectRequestHeader.findFirst({ where:{projectId,id}, select:fields });
    if (!old) return reply.code(404).send({ code:'HEADER_CHANGED' });
    const origin = input.origin ?? old.origin;
    const name = input.name ?? old.name;
    const normalizedName = name.toLowerCase();
    if (!input.value && (origin !== old.origin || normalizedName !== old.name.toLowerCase())) {
      return reply.code(400).send({ code:'REENTER_HEADER' });
    }
    if (input.value && !isProjectVariableEncryptionConfigured()) return reply.code(503).send({ code:'ENCRYPTION_REQUIRED' });
    return prisma.projectRequestHeader.update({
      where:{id, projectId, updatedAt:old.updatedAt}, select:fields,
      data:{origin, name, normalizedName, enabled:input.enabled,
        encryptedValue:input.value ? encryptHeader(input.value, projectId, origin, normalizedName) : undefined}
    });
  });
  app.delete<Route>(path + '/:id', async (req, reply) => {
    const { projectId, id } = req.params;
    const result = await prisma.projectRequestHeader.deleteMany({ where:{projectId,id} });
    if (!result.count) return reply.code(404).send({code:'HEADER_CHANGED'});
    return reply.code(204).send();
  });
}
