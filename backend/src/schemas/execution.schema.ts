import { z } from 'zod';

export const resourceIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/);

export const resourceGuardSchema = z.object({
  variable: z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/),
  caseIsolation: z.boolean().optional(),
  identitySelector: z.string().trim().min(1).max(500),
  cleanSelector: z.string().trim().min(1).max(500),
  writePath: z.string().max(500).default(''),
  readinessPath: z.string().startsWith('/').max(500).optional(),
  accountVariable: z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/).optional(),
  reuseInitialNavigation: z.boolean().default(false)
}).strict().superRefine((guard, ctx) => {
  if (guard.caseIsolation) {
    if (!guard.accountVariable || guard.writePath || guard.readinessPath || guard.reuseInitialNavigation) {
      ctx.addIssue({ code: 'custom', message: 'Case isolation requires an account variable and deployment-managed paths without page reuse.' });
    }
    return;
  }
  if (!guard.writePath.startsWith('/')) ctx.addIssue({ code: 'custom', path: ['writePath'], message: 'Write path is required.' });
  for (const field of ['writePath', 'readinessPath'] as const) {
    const path = guard[field];
    if (path && (path.includes('//') || !path.split('/').includes(`{{${guard.variable}}}`) ||
      !/^\/[A-Za-z0-9_/-]+$/.test(path.replaceAll(`{{${guard.variable}}}`, 'resource')))) {
      ctx.addIssue({ code: 'custom', path: [field], message: 'Use a path with the resource variable as a full path segment.' });
    }
  }
  if (guard.accountVariable && !guard.readinessPath) {
    ctx.addIssue({ code: 'custom', path: ['readinessPath'], message: 'Account verification requires a readiness endpoint.' });
  }
});

export const suiteOptimizationPatchSchema = z.object({
  maxConcurrency: z.number().int().min(1).max(16).optional(),
  reuse: z.enum(['OFF', 'BROWSER', 'PAGE']).optional(),
  resourceGroups: z.record(z.string(), resourceIdSchema).optional()
}).strict();

export const suiteOptimizationSchema = suiteOptimizationPatchSchema.transform(value => ({
  maxConcurrency: value.maxConcurrency ?? 1,
  reuse: value.reuse ?? 'OFF',
  resourceGroups: value.resourceGroups ?? {}
}));

export function mergeSuiteOptimization(current: SuiteOptimization | undefined, patch: Partial<SuiteOptimization> | null | undefined) {
  if (patch === null) return undefined;
  if (patch === undefined) return current;
  return suiteOptimizationSchema.parse({ ...current, ...patch });
}

export type ResourceGuard = z.infer<typeof resourceGuardSchema>;
export type SuiteOptimization = z.infer<typeof suiteOptimizationSchema>;
