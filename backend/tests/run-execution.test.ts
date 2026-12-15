import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { chromium, type BrowserServer } from 'playwright';
import { acquireBrowser, closeExecutionBrowsers } from '../src/services/execution-browser';
import { planExecution, resolveManagedTarget, summarizeOverlap } from '../src/services/run-execution';
import { VariableContext } from '../src/utils/variable-context';
import { mergeSuiteOptimization, suiteOptimizationPatchSchema } from '../src/schemas/execution.schema';

test('suite optimization patches preserve omitted fields and allow explicit resets', () => {
  const current = { maxConcurrency: 2, reuse: 'PAGE' as const, resourceGroups: { a: 'shared', b: 'shared' } };
  const patch = suiteOptimizationPatchSchema.parse({ maxConcurrency: 4 });
  assert.deepEqual(mergeSuiteOptimization(current, patch), { ...current, maxConcurrency: 4 });
  assert.deepEqual(mergeSuiteOptimization(undefined, patch), { maxConcurrency: 4, reuse: 'OFF', resourceGroups: {} });
  assert.deepEqual(mergeSuiteOptimization(current, { reuse: 'OFF' }), { ...current, reuse: 'OFF' });
  assert.deepEqual(mergeSuiteOptimization(current, { resourceGroups: {} }), { ...current, resourceGroups: {} });
  assert.deepEqual(mergeSuiteOptimization(current, undefined), current);
  assert.equal(mergeSuiteOptimization(current, null), undefined);
  assert.throws(() => suiteOptimizationPatchSchema.parse({ maxConcurrency: 17 }));
});

const url = 'https://fixture.example.test/records/{{RECORD_ID}}';
const check = {
  url, steps: [{ action: 'goto', value: url }], device: null, useProjectAuthentication: false,
  resourceGuard: {
    variable: 'RECORD_ID', identitySelector: '#record', cleanSelector: '#clean',
    writePath: '/records/{{RECORD_ID}}', readinessPath: '/ready/{{RECORD_ID}}'
  }
};
const variables = new VariableContext({ testDataVariables: { RECORD_ID: 'sample-a' } });
const target = resolveManagedTarget(check, variables, 'sample-a')!;

test('resource mapping matches actual Test Data and constrains auxiliary targets', () => {
  assert.equal(target.id, 'sample-a');
  assert.equal(target.writePrefix, '/records/sample-a');
  assert.equal(target.readinessUrl, 'https://fixture.example.test/ready/sample-a');
  assert.throws(() => resolveManagedTarget(check, variables, 'sample-b'), /does not match/);
  assert.throws(() => resolveManagedTarget(check, new VariableContext({
    projectVariables: { RECORD_ID: 'sample-a' }
  })), /literal Test Data/);
  assert.throws(() => resolveManagedTarget({
    ...check, steps: [...check.steps, { action: 'httpRequest', value: '' }]
  }, variables), /single target page/);
  assert.throws(() => resolveManagedTarget({
    ...check, resourceGuard: { ...check.resourceGuard, readinessPath: '//unrelated.example.test/{{RECORD_ID}}' }
  }, variables), /readinessPath/);
});

test('suite admission keeps predecessor order and serializes shared identities', () => {
  const configSnapshot = {
    orderedTestIds: ['a', 'b', 'c'],
    optimization: { maxConcurrency: 3, reuse: 'PAGE', resourceGroups: { a: 'sample-a', b: 'sample-b', c: 'sample-a' } }
  };
  const opts = { target, suiteOrder: 2, sharedAuthentication: false };
  const suite = { executionMode: 'INDEPENDENT', configSnapshot };
  assert.deepEqual(planExecution({ ...opts, suite }).predecessors, [0]);
  assert.equal(planExecution({ ...opts, suite }).cap, 3);
  assert.equal(planExecution({ ...opts, suite, sharedAuthentication: true }).exclusive, true);
  assert.equal(planExecution({ ...opts, suite: { ...suite, executionMode: 'SEQUENTIAL' } }).cap, 1);
  const incomplete = {
    ...suite, configSnapshot: { ...configSnapshot, optimization: { ...configSnapshot.optimization, resourceGroups: { a: 'sample-a' } } }
  };
  assert.deepEqual(planExecution({ ...opts, suite: incomplete }).predecessors, [0, 1]);
});

test('actual overlap measures intersecting intervals without counting touching runs', () => {
  const interval = (a: number, b: number) => ({
    executionStartedAt: new Date(a).toISOString(), executionFinishedAt: new Date(b).toISOString()
  });
  assert.deepEqual(summarizeOverlap([interval(10, 20), interval(20, 30)]), { peak: 1, overlapMs: 0 });
  assert.deepEqual(summarizeOverlap([interval(10, 100), interval(20, 50), interval(30, 40)]), { peak: 3, overlapMs: 30 });
});

test('a crashed Chromium is evicted and contexts start with separate storage', {
  skip: process.env.RUN_PARALLEL_BROWSER_REGRESSION !== '1', timeout: 30_000
}, async () => {
  let server: BrowserServer | undefined;
  try {
    const owner = await acquireBrowser('synthetic-project', true, async () => {
      server = await chromium.launchServer({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH, headless: true });
      return chromium.connect(server.wsEndpoint());
    });
    const reused = await acquireBrowser('synthetic-project', true);
    assert.equal(reused.browser, owner.browser);
    const first = await owner.browser.newContext();
    const other = await reused.browser.newContext();
    await first.addCookies([{ name: 'marker', value: 'first', url: 'https://fixture.example.test' }]);
    assert.equal((await other.cookies()).length, 0);
    const disconnected = once(owner.browser, 'disconnected');
    assert(server?.process().kill('SIGKILL'));
    await disconnected;
    const replacement = await acquireBrowser('synthetic-project', true);
    assert.equal(replacement.reused, false);
    assert.equal(replacement.browser.isConnected(), true);
  } finally {
    await closeExecutionBrowsers();
    await server?.close().catch(() => undefined);
  }
});
