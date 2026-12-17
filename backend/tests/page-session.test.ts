import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { createSuiteRun } from '../src/services/suite-runner';
import { parkedKeys } from '../src/services/suite-pages';
import { authStateStorage } from '../src/services/auth-state-storage';
import prisma from '../src/prisma';
import redis from '../src/redis';
import { testQueue } from '../src/queue/queue';
import { startTestWorker, stopTestWorker } from '../src/queue/worker';


test('sequential PAGE suite loads once, preserves DOM, navigates on change and closes', {
  skip: process.env.RUN_PAGE_SESSION_TEST !== '1' ||
    !/^\/wrighttest_unit_[a-f0-9]{12}$/.test(new URL(process.env.DATABASE_URL || 'file:///').pathname),
  timeout: 90000
}, async t => {
  let visits = 0;
  const server = createServer((req, res) => {
    if (req.url === '/') visits++;
    if (!req.headers.cookie?.includes('signedIn=yes')) { res.writeHead(401).end(); return; }
    res.setHeader('Content-Type', 'text/html');
    res.end('<input id="field" value="' + (req.url === '/other' ? 'other' : 'first') + '">');
  });
  t.after(async () => {
    await stopTestWorker();

    server.close();
    await prisma.$disconnect();
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const url = 'http://127.0.0.1:' + address.port + '/';
  process.env.FRONTEND_INTERNAL_URL = url;
  const project = await prisma.project.create({ data: { name: 'Page sessions' } });
  const projectId = project.id;
  async function fixture(path: string, action: string, expected: string) {
    const check = await prisma.test.create({ data: {
      projectId, name: action, url: url + path, useProjectAuthentication: true,
      steps: [{ action: 'goto', value: url + path }, {
        action, selector: 'page.locator("#field")', options: { timeout: 1500 },
        ...(action === 'fill' ? { value: expected } : { expected })
      }]
    } });
    return check.id;
  }
  async function finish(id: string, status = 'PASSED') {
    for (let i = 0; i < 250; i++) {
      const run = await prisma.testRun.findUniqueOrThrow({ where: { id } });
      if (run.finishedAt) {
        assert.equal(run.status, status, run.error ?? id);
        assert.ok(run.tracePath);
        return run;
      }
      await delay(100);
    }
    throw new Error('Run did not finish');
  }
  const ids = [
    await fixture('', 'fill', 'alive'),
    await fixture('', 'assertValue', 'alive'),
    await fixture('', 'assertValue', 'alive'),
    await fixture('other', 'assertValue', 'other')
  ];
  const { id: environmentId } = await prisma.environment.create({ data: { projectId, name: 'Test' } });
  const storageKey = await authStateStorage.save(projectId, environmentId, {
    cookies: [{ name: 'signedIn', value: 'yes', domain: '127.0.0.1', path: '/', expires: -1,
      httpOnly: true, secure: false, sameSite: 'Lax' }], origins: []
  });
  await prisma.projectAuthState.create({ data: {
    projectId, environmentId, authCheckId: ids[0], storageKey, enabled: true, status: 'AVAILABLE'
  } });
  const makeSuite = (ids: string[]) => prisma.suite.create({ data: {
    name: 'Sequential', projectId, testIds: ids, executionMode: 'SEQUENTIAL',
    executionConfig: { optimization: { reuse: 'PAGE', maxConcurrency: 1 } }
  } });
  await startTestWorker();
  const suite = await makeSuite(ids);
  const other = await makeSuite([await fixture('', 'fill', 'second'), await fixture('', 'assertValue', 'second')]);
  const [{ runs }, parallel] = await Promise.all([suite, other].map(s => createSuiteRun(s, { environmentId })));
  const first = await finish(runs[0].id);
  const otherFirst = await finish(parallel.runs[0].id);
  assert.ok(first.startedAt < otherFirst.finishedAt! && otherFirst.startedAt < first.finishedAt!);
  const otherNext = await prisma.testRun.findFirstOrThrow({ where: { suiteRunId: otherFirst.suiteRunId, suiteOrder: 1 } });
  await finish(otherNext.id);
  for (let i = 1; i < ids.length; i++) {
    const child = await prisma.testRun.findFirstOrThrow({ where: { suiteRunId: first.suiteRunId, suiteOrder: i } });
    const run = await finish(child.id);
    assert.notEqual(first.tracePath, run.tracePath);
    assert.equal((run.executionMetrics as any).actualReuse, 'PAGE');
    assert.equal((run.executionMetrics as any).pagesCreated, 0);
  }
  assert.equal(visits, 2);
  assert.deepEqual(parkedKeys(), []);
  const failing = await makeSuite([ids[0], await fixture('', 'assertValue', 'wrong'), ids[2]]);
  const failed = await createSuiteRun(failing, { environmentId });
  const parent = await finish(failed.runs[0].id);
  const bad = await prisma.testRun.findFirstOrThrow({ where: { suiteRunId: parent.suiteRunId, suiteOrder: 1 } });
  await finish(bad.id, 'FAILED');
  assert.equal(await prisma.testRun.count({ where: { suiteRunId: parent.suiteRunId } }), 2);
  assert.deepEqual(parkedKeys(), []);
});

test.after(async () => {
  await testQueue.close();
  await redis.quit();
});
