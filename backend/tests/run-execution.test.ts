import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { chromium, type BrowserServer } from 'playwright';
import { acquireBrowser, closeExecutionBrowsers } from '../src/services/execution-browser';
import { planExecution, summarizeOverlap } from '../src/services/run-execution';
import { mergeSuiteOptimization, suiteOptimizationPatchSchema } from '../src/schemas/execution.schema';

test('suite optimization patches preserve omitted fields and allow explicit resets', () => {
  const current = { maxConcurrency: 2, reuse: 'PAGE' as const };
  const patch = suiteOptimizationPatchSchema.parse({ maxConcurrency: 4 });
  assert.deepEqual(mergeSuiteOptimization(current, patch), { ...current, maxConcurrency: 4 });
  assert.deepEqual(mergeSuiteOptimization(undefined, patch), { maxConcurrency: 4, reuse: 'OFF' });
  assert.deepEqual(mergeSuiteOptimization(current, { reuse: 'OFF' }), { ...current, reuse: 'OFF' });
  assert.deepEqual(mergeSuiteOptimization(current, undefined), current);
  assert.equal(mergeSuiteOptimization(current, null), undefined);
  assert.throws(() => suiteOptimizationPatchSchema.parse({ maxConcurrency: 17 }));
});

test('independent suites honor concurrency without resource mappings', () => {
  const configSnapshot = { orderedTestIds: ['a', 'b', 'c'], optimization: { maxConcurrency: 3, reuse: 'BROWSER' } };
  const suite = { executionMode: 'INDEPENDENT', configSnapshot };
  const plan = planExecution({ suite, suiteOrder: 2 });
  assert.equal(plan.cap, 3);
  assert.deepEqual(plan.predecessors, []);
  assert.equal(plan.reuse, 'BROWSER');
  const sequential = planExecution({ suite: { ...suite, executionMode: 'SEQUENTIAL' }, suiteOrder: 2 });
  assert.equal(sequential.cap, 1);
  assert.deepEqual(sequential.predecessors, [0, 1]);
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
