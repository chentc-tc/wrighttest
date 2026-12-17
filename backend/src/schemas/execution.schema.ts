import { z } from 'zod';

export const suiteOptimizationPatchSchema = z.object({
  maxConcurrency: z.number().int().min(1).max(16).optional(),
  reuse: z.enum(['OFF', 'BROWSER', 'PAGE']).optional(),
}).strict();

export const suiteOptimizationSchema = suiteOptimizationPatchSchema.strip().transform(value => ({
  maxConcurrency: value.maxConcurrency ?? 1,
  reuse: value.reuse ?? 'OFF',
}));

export function mergeSuiteOptimization(current: SuiteOptimization | undefined, patch: Partial<SuiteOptimization> | null | undefined) {
  if (patch === null) return undefined;
  if (patch === undefined) return current;
  return suiteOptimizationSchema.parse({ ...current, ...patch });
}

export type SuiteOptimization = z.infer<typeof suiteOptimizationSchema>;
