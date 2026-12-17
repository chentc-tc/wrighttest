import assert from 'node:assert/strict';
import { test } from 'node:test';
import prisma from '../src/prisma';
import { checkRunActive, claimExecution, planExecution } from '../src/services/run-execution';

test('standalone runs use fresh contexts', () => {
  assert.equal(planExecution({}).reuse, 'OFF');
});

// Run only in a dedicated disposable database, never against a shared instance.
test('standalone runs share capacity, respecting global limits', {
  skip: !/^\/wrighttest_process_[a-f0-9]{12}$/.test(new URL(process.env.DATABASE_URL || 'file:///').pathname)
}, async () => {
  await prisma.instanceSettings.upsert({ where: { id: 1 }, create: { id: 1, runLimit: 8 }, update: { runLimit: 8 } });
  const project = await prisma.project.create({ data: { name: 'Scheduling test' } });
  const check = await prisma.test.create({ data: { projectId: project.id, name: 'Fixture', url: 'https://example.test/' } });
  async function attempt() {
    const run = await prisma.testRun.create({ data: { testId: check.id } });
    const result = await claimExecution({
      ...planExecution({}), runId: run.id, suiteRunId: null
    });
    return result.status;
  }
  assert.equal(await attempt(), 'started');
  const results = await Promise.all(Array.from({ length: 8 }, () => attempt()));
  assert.equal(results.filter(s => s === 'started').length, 7);
  assert.equal(results.filter(s => s === 'wait').length, 1);
  assert.equal(await prisma.runSlot.count(), 8);
  const slot = await prisma.runSlot.findFirstOrThrow();
  await checkRunActive(slot.runId);
  const { completeSuiteChild } = await import('../src/services/suite-runner');
  const { testQueue } = await import('../src/queue/queue');
  const { default: redis } = await import('../src/redis');
  try {
    await completeSuiteChild(slot.runId, 'PASSED', [], { status: 'PASSED', finishedAt: new Date() });
  } finally {
    await testQueue.close();
    await redis.quit();
  }
  await assert.rejects(checkRunActive(slot.runId), /cancelled or its slot expired/);
  assert.equal(await attempt(), 'started');
});

test('independent suite enforces its own cap and releases capacity on deletion', {
  skip: !/^\/wrighttest_process_[a-f0-9]{12}$/.test(new URL(process.env.DATABASE_URL || 'file:///').pathname)
}, async () => {
  await prisma.instanceSettings.update({ where: { id: 1 }, data: { runLimit: 16 } });
  const project = await prisma.project.create({ data: { name: 'Suite scheduling' } });
  const suite = await prisma.suiteRun.create({ data: {
    projectId: project.id, suiteName: 'Parallel', executionMode: 'INDEPENDENT', status: 'RUNNING',
    configSnapshot: { optimization: { maxConcurrency: 2 } }
  } });
  const runs = await Promise.all([0, 1, 2].map(suiteOrder => prisma.testRun.create({
    data: { suiteRun: { connect: { id: suite.id } }, suiteOrder, test: { create: {
      projectId: project.id, name: 'Check ' + suiteOrder, url: 'https://example.test/'
    } } }
  })));
  const start = (run: typeof runs[number]) => claimExecution({
    ...planExecution({ suite, suiteOrder: run.suiteOrder }), runId: run.id, suiteRunId: suite.id
  });
  const results = await Promise.all(runs.map(start));
  assert.equal(results.filter(r => r.status === 'started').length, 2);
  const waiting = runs[results.findIndex(r => r.status === 'wait')];
  assert.ok(waiting);
  await prisma.testRun.delete({ where: { id: runs[results.findIndex(r => r.status === 'started')].id } });
  assert.equal((await start(waiting)).status, 'started');
});
