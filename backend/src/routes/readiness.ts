import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import prisma from '../prisma';
import { getAuthUser, requireProjectRole } from '../utils/project-access';
import { validateStepRequirements } from '../utils/step-validation';
import { getTestDataCases } from '../utils/test-data';
import { normalizeSuiteConfig, validateSuiteConfiguration } from '../services/suite-runner';
import { authStateStorage, hasAuthenticationMaterial } from '../services/auth-state-storage';
import { StepSchema } from '../schemas/test.schema';

const options = z.strictObject({ environmentId: z.string().min(1).optional(),
  dataCaseIndex: z.number().int().nonnegative().optional() });
const suiteOptions = options.omit({ dataCaseIndex: true }).extend({
  dataCaseIndexes: z.record(z.string(), z.number().int().nonnegative()).optional()
});
type Params = { Params: { id: string } };

export async function readinessRoutes(app: FastifyInstance) {
  for (const suiteMode of [false, true]) {
    app.post<Params>(suiteMode ? '/suites/:id/validate' : '/tests/:id/readiness', async (req, reply) => {
      const args = (suiteMode ? suiteOptions : options).safeParse(req.body ?? {});
      if (!args.success) return reply.code(400).send({ error: 'Invalid readiness options' });
      const { id } = req.params;
      const suite = suiteMode ? await prisma.suite.findUnique({ where: { id } }) : null;
      const target = suiteMode ? suite : await prisma.test.findUnique({ where: { id }, select: { projectId: true } });
      if (!target) return reply.code(404).send({ error: 'Target not found' });
      const { projectId } = target;
      await requireProjectRole(projectId, getAuthUser(req).userId, ['OWNER','EDITOR','VIEWER']);
      const { environmentId } = args.data;
      const config = normalizeSuiteConfig(suite ?? { testIds: [id], executionConfig: {} });
      if ('dataCaseIndexes' in args.data) Object.assign(config.dataCaseIndexes, args.data.dataCaseIndexes);
      if ('dataCaseIndex' in args.data && args.data.dataCaseIndex !== undefined) config.dataCaseIndexes[id] = args.data.dataCaseIndex;
      const ids = config.orderedTestIds;
      const [checks, env, variables, connections, profile] = await Promise.all([
        prisma.test.findMany({ where: { projectId, id: { in: ids } } }),
        environmentId ? prisma.environment.findFirst({ where: { projectId, id: environmentId } }) : null,
        prisma.projectVariable.findMany({ where: { projectId }, select: { name: true } }),
        prisma.databaseConnection.findMany({ where: { projectId }, select: { id: true } }),
        environmentId ? prisma.projectAuthState.findFirst({ where: { projectId, environmentId } }) : null,
      ]);
      const errors: string[] = [], warnings: string[] = [];
      if (environmentId && !env) errors.push('Environment not found in project');
      if (checks.length !== ids.length) errors.push('Missing or duplicate Check in suite');
      const testIds = suite && Array.isArray(suite.testIds) ? suite.testIds.map(String) : ids;
      try {
        validateSuiteConfiguration({ executionMode: suite?.executionMode ?? 'INDEPENDENT', testIds, config, tests: checks });
      } catch (error) { errors.push(error instanceof Error ? error.message : 'Invalid configuration'); }
      if (profile?.enabled && checks.some(c => c.useProjectAuthentication)) {
        const state = profile.storageKey && await authStateStorage.get(profile.storageKey).catch(() => null);
        if (!state || !hasAuthenticationMaterial({ ...state, cookies: state.cookies.filter(c => c.expires <= 0 || c.expires > Date.now() / 1000) })) errors.push('Saved authentication unavailable or expired');
        else if (profile.status !== 'AVAILABLE') warnings.push('Check authentication status before running');
      }
      const projectNames = new Set(variables.map(v => v.name));
      const environmentNames = new Set(Object.keys(env?.variables ?? {}));
      for (const check of checks) {
        const issue = (message: string) => errors.push(check.id + ': ' + message);
        const known = new Set([...projectNames, ...environmentNames, ...config.mappings.filter(m => m.targetTestId === check.id).map(m => m.targetVariable)]);
        if (check.environmentId && !environmentId) warnings.push(check.id + ': pass environmentId to use a saved environment');
        const selected = getTestDataCases(check.testData)[config.dataCaseIndexes[check.id]];
        for (const [key, cell] of Object.entries(selected?.variables ?? {})) {
          if (typeof cell !== 'string' && cell.kind === 'reference') {
            const exists = (cell.source !== 'project' && environmentNames.has(cell.name)) || (cell.source !== 'environment' && projectNames.has(cell.name));
            if (!exists) issue('Missing data reference ' + cell.name);
          }
          known.add(key);
        }
        const parsed = z.array(StepSchema).safeParse(check.steps);
        if (!parsed.success || !parsed.data.length) { issue('Invalid or empty steps'); continue; }
        for (const [index, step] of parsed.data.entries()) {
          const problem = validateStepRequirements(step);
          if (problem) issue('Step ' + index + ': ' + problem.message);
          if (step.databaseConnectionId && !connections.some(c => c.id === step.databaseConnectionId)) issue('Unavailable database connection');
          for (const match of JSON.stringify(step).matchAll(/(?<!\\)\{\{([A-Za-z0-9_]+)\}\}/g)) {
            if (!known.has(match[1])) issue('Step ' + index + ': missing variable ' + match[1]);
          }
          for (const key of [step.saveAs, step.saveResultAs, ...(step.http?.capture ?? []).map(c => c.saveAs)]) if (key) known.add(key);
        }
      }
      return { ready: errors.length === 0, valid: errors.length === 0, errors, warnings, checkedIds: ids, environmentId,
        authentication: profile?.enabled ? profile.status : 'OFF', staticOnly: true };
    });
  }
}
