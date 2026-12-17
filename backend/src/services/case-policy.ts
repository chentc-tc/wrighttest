import { z } from 'zod';

// These rules come only from the deployment, never from a Check or its variables.
const key = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]{0,79}$/)
  .refine((k) => !['constructor', '__proto__', 'prototype'].includes(k));
const field = z
  .string()
  .max(300)
  .refine((s) => s.split('.').every((k) => key.safeParse(k).success));
const path = z
  .string()
  .max(500)
  .regex(/^\/[A-Za-z0-9_./{}-]*(?:\?[A-Za-z0-9_]+=[A-Za-z0-9_{}-]+(?:&[A-Za-z0-9_]+=[A-Za-z0-9_{}-]+)*)?$/)
  .refine((s) => !s.includes('//') && !s.includes('..') && !/[{}]/.test(s.replaceAll('{id}', '')));
const scalar = z.enum(['case', 'string', 'number', 'boolean']);
const rule = z
  .strictObject({
    method: z.enum(['POST', 'PUT', 'PATCH']),
    path,
    fields: z.record(field, scalar)
  })
  .refine((r) => Object.values(r.fields).includes('case'));
const schema = z.strictObject({
  session: z.literal('immutable-cookie'),
  cookie: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
  page: z.string().max(500).startsWith('/').includes('{id}'),
  reads: z.array(path).max(128),
  identity: z.strictObject({ path, account: field }),
  detail: z.strictObject({
    path: path.refine((s) => s.includes('{id}')),
    id: field,
    clean: field,
    cleanValue: z.union([z.boolean(), z.number(), z.string().max(100), z.null()]),
    marker: field.optional()
  }),
  writes: z.array(rule).min(1).max(16)
});
export type CasePolicy = z.infer<typeof schema>;

export function resolveCasePolicy(url: URL, id: string): CasePolicy {
  try {
    const policy = schema.parse(JSON.parse(process.env.CASE_ISOLATION_POLICY ?? ''));
    if (
      url.origin !== process.env.CASE_ISOLATION_ORIGIN ||
      (url.protocol !== 'https:' && url.hostname !== '127.0.0.1') ||
      !/^[a-z0-9][a-z0-9_-]*$/.test(id) ||
      url.href !== url.origin + policy.page.replaceAll('{id}', id)
    )
      throw new Error();
    const resolve = (template: string) => {
      const value = template.replaceAll('{id}', id);
      const target = new URL(value, url.origin);
      const names = Array.from(target.searchParams.keys());
      if (target.href !== url.origin + value || new Set(names).size !== names.length) throw new Error();
      return value;
    };
    policy.identity.path = resolve(policy.identity.path);
    policy.detail.path = resolve(policy.detail.path);
    policy.reads = policy.reads.map(resolve);
    const seen = new Set<string>();
    for (const write of policy.writes) {
      write.path = resolve(write.path);
      const route = write.method + write.path;
      if (seen.has(route)) throw new Error();
      seen.add(route);
    }
    return policy;
  } catch {
    throw new Error('Missing or invalid trusted case policy, origin or canonical page.');
  }
}

export function evidenceField(value: unknown, name: string): unknown {
  for (const part of name.split('.')) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, part)) return undefined;
    value = (value as Record<string, unknown>)[part];
  }
  return value;
}

// Closed object shapes: every leaf is required, order is irrelevant. Only
// reconstructed JSON goes upstream, never raw payloads or caller headers.
export function casePayload(policy: CasePolicy, method: string, route: string, raw: string, id: string) {
  const match = policy.writes.find((w) => w.method === method && w.path === route);
  if (!match || raw.length > 262144) throw new Error('Unapproved case endpoint.');
  const fields = match.fields;
  const body: unknown = JSON.parse(raw);
  let keys = 0;
  const leaves = new Set<string>();
  function visit(input: unknown, prefix: string) {
    if (
      prefix.length > 300 ||
      !input ||
      typeof input !== 'object' ||
      Array.isArray(input) ||
      !Object.keys(input).length
    ) {
      throw new Error('Invalid case object.');
    }
    for (const [k, value] of Object.entries(input)) {
      keys++;
      const name = prefix + key.parse(k);
      if (typeof value === 'object') visit(value, name + '.');
      else {
        const type = fields[name];
        if (
          type === 'case' ? value !== id : typeof value !== type || (type === 'number' && !Number.isFinite(value))
        )
          throw new Error('Unexpected case field or target.');
        leaves.add(name);
      }
    }
  }
  visit(body, '');
  // Count JSON member names before duplicate names could be lost by JSON.parse.
  const members = Array.from(raw.matchAll(/"(?:[^"\\]|\\.)*"\s*(:)?/g)).filter((m) => m[1]).length;
  if (keys !== members || leaves.size !== Object.keys(fields).length)
    throw new Error('Missing or duplicate case field.');
  return JSON.stringify(body);
}
