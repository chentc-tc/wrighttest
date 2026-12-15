import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';

const port = Number(process.env.PARALLEL_FIXTURE_PORT);
const base = `http://127.0.0.1:${port}`;
const api = process.env.VITE_BACKEND_URL;
assert(port && api && new URL(api).hostname === '127.0.0.1', 'Load the isolated root .env first.');

if (process.argv.includes('--fixture')) {
  const data = new Map();
  const events = [];
  const active = new Set();
  const modes = new Map();
  createServer(async (req, res) => {
    const url = new URL(req.url, base);
    const reply = body => res.end(JSON.stringify(body));
    if (url.pathname === '/fixture/events') return reply(events);
    if (url.pathname === '/fixture/mode' && req.method === 'POST') {
      modes.set(url.searchParams.get('id'), url.searchParams.get('mode'));
      if (url.searchParams.get('mode') === 'normal') data.delete(url.searchParams.get('id'));
      return reply({ ok: true });
    }
    const login = /^\/fixture-login\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
    if (login) {
      res.setHeader('Set-Cookie', `fixture_account=${login[1]}; HttpOnly; SameSite=Strict; Path=/`);
      res.setHeader('Content-Type', 'text/html');
      res.end(`<span id="account">${login[1]}</span>`);
      return;
    }
    const match = /^\/(record|write|ready)\/([A-Za-z0-9_-]+)(?:\/(set|clear))?$/.exec(url.pathname);
    if (!match) { res.writeHead(404).end(); return; }
    const [, kind, id, action] = match;
    if (kind === 'write' && req.method === 'POST') {
      let marker = '';
      for await (const chunk of req) marker += chunk;
      if (!/^[A-Za-z0-9_-]{0,100}$/.test(marker)) { res.writeHead(400).end(); return; }
      const event = { id, marker, action, start: Date.now(), overlap: active.has(id) };
      active.add(id);
      events.push(event);
      await sleep(modes.get(id) === 'slow' ? 2_000 : 325);
      if (action === 'set') data.set(id, marker);
      if (action === 'clear' && modes.get(id) !== 'dirty') data.delete(id);
      event.end = Date.now();
      active.delete(id);
      return reply({ value: data.get(id) ?? '' });
    }
    const account = /(?:^|; )fixture_account=([A-Za-z0-9_-]+)/.exec(req.headers.cookie ?? '')?.[1] ?? 'anonymous';
    if (modes.get(id) === 'session-expired') {
      res.writeHead(302, { location: '/expired' }).end();
      return;
    }
    if (kind === 'ready') return reply({ resourceId: id, accountId: account, clean: !data.has(id) && !active.has(id) });
    await sleep(350);
    res.setHeader('Content-Type', 'text/html');
    const shown = modes.get(id) === 'wrong-id' ? 'different-record' : id;
    const value = data.get(id) ?? '';
    res.end(`<!doctype html><title>Execution fixture</title>
      <span id="identity">${shown}</span><span id="account">${account}</span><span id="clean" ${value ? 'hidden' : ''}>clean</span>
      <input id="marker" placeholder="marker"><button id="set">Write</button><button id="clear">Clear</button>
      <output id="value">${value}</output>
      <script>
        const send = async (action) => {
          document.querySelector('#clean').hidden = true;
          const r = await fetch('/write/${id}/' + action, {method:'POST', body: document.querySelector('#marker').value});
          const {value} = await r.json();
          document.querySelector('#value').textContent = value;
          document.querySelector('#clean').hidden = Boolean(value);
          if (!value) document.querySelector('#marker').value = '';
        };
        document.querySelector('#set').onclick = () => send('set');
        document.querySelector('#clear').onclick = () => send('clear');
      </script>`);
  }).listen(port, '127.0.0.1', () => console.log(`Fixture listening at ${base}`));
} else {
  await runAcceptance();
}

async function runAcceptance() {
  const seed = randomUUID().slice(0, 8);
  const records = Array.from({ length: 4 }, (_, i) => `s${seed}-${i}`);
  const markers = records.map((_, i) => `m${seed}-${i}`);
  const outputDir = 'node_modules/.cache/parallel-31';
  const report = { projectId: '', modes: {}, cases: {} };
  let token;
  const call = async (route, method = 'GET', value) => {
    const r = await fetch(api + route, {
      method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(value ? { 'content-type': 'application/json' } : {}) },
      body: value ? JSON.stringify(value) : undefined
    });
    const body = await r.json();
    assert(r.ok, `${method} ${route} ${r.status} ${JSON.stringify(body)}`);
    return body;
  };
  const wait = async (fn, check, timeout = 90_000) => {
    for (const until = Date.now() + timeout; Date.now() < until;) {
      const value = await fn();
      if (check(value)) return value;
      await sleep(150);
    }
    throw new Error('Timed out waiting for the expected state.');
  };
  const events = () => fetch(base + '/fixture/events').then(res => res.json());
  const setMode = (id, mode) => fetch(base + '/fixture/mode?' + new URLSearchParams({ id, mode }), { method: 'POST' });
  token = (await call('/auth/login', 'POST', { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD })).token;
  const coldBrowser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH });
  try {
    const page = await coldBrowser.newPage();
    await page.goto(`${base}/record/${records[0]}`);
    assert.equal(await page.locator('#identity').innerText(), records[0]);
    await page.locator('#marker').fill('preview');
    await page.locator('#set').click();
    await page.waitForFunction(() => document.querySelector('#value').textContent === 'preview');
    if (process.argv.includes('--boundaries')) {
      await page.fill('#marker', 'handoff');
      await page.click('#set');
      await page.waitForFunction(() => document.querySelector('#value').textContent === 'handoff');
    }
    await page.locator('#clear').click();
    await page.locator('#clean').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#marker:placeholder-shown').inputValue(), '');
    if (process.argv.includes('--boundaries')) {
      for (const label of ['accountA', 'accountB']) {
        await page.goto(base + '/fixture-login/' + label);
        assert.equal(await page.locator('#account').innerText(), label);
      }
    }
  } finally {
    await coldBrowser.close();
  }

  const { id: projectId } = await call('/projects', 'POST', { name: `Parallel fixture ${seed}` });
  report.projectId = projectId;
  const url = `${base}/record/{{RECORD_ID}}`;
  const checks = [];
  for (const [i, marker] of markers.entries()) {
    checks.push(await call(`/projects/${projectId}/tests`, 'POST', {
      name: `Fixture writer ${i + 1}`, url, useProjectAuthentication: false,
      testData: records.map(id => ({ name: id, enabled: true, variables: { RECORD_ID: id, MARKER: marker } })),
      resourceGuard: {
        variable: 'RECORD_ID', identitySelector: '#identity', cleanSelector: '#clean',
        writePath: '/write/{{RECORD_ID}}', readinessPath: '/ready/{{RECORD_ID}}', reuseInitialNavigation: true
      },
      steps: [
        { action: 'goto', value: url },
        { action: 'assertText', selector: '#identity', expected: '{{RECORD_ID}}' },
        { action: 'fill', selector: '#marker', value: '{{MARKER}}' },
        { action: 'click', selector: '#set' },
        { action: 'assertText', selector: '#value', expected: '{{MARKER}}' },
        { action: 'captureValue', selector: '#value', captureSource: 'text', saveAs: 'WRITTEN_VALUE' },
        { action: 'click', selector: '#clear' },
        { action: 'assertVisible', selector: '#clean' },
        { action: 'assertText', selector: '#identity', expected: '{{RECORD_ID}}' }
      ]
    }));
  }
  const suite = (name, indexes, maxConcurrency, reuse, override, executionMode = 'INDEPENDENT', mappings = []) => {
    const testIds = checks.map(item => item.id);
    return call(`/projects/${projectId}/suites`, 'POST', {
      name, testIds, executionMode,
      executionConfig: {
        orderedTestIds: testIds, mappings,
        dataCaseIndexes: Object.fromEntries(testIds.map((id, i) => [id, indexes[i]])),
        optimization: {
          maxConcurrency, reuse,
          resourceGroups: Object.fromEntries(testIds.map((id, i) => [id, records[override?.[i] ?? indexes[i]]]))
        }
      }
    });
  };
  const start = id => call(`/suites/${id}/run`, 'POST', {});
  const runCheck = (id, options) => call(`/tests/${id}/run`, 'POST', options);
  const getRun = id => wait(() => call(`/runs/${id}`), run => ['PASSED', 'FAILED'].includes(run.status));
  const getSuite = id => call(`/suite-runs/${id}`);
  const terminal = id => wait(
    () => getSuite(id),
    run => ['PASSED', 'FAILED', 'CANCELLED'].includes(run.status) &&
      run.testRuns.every(item => !['PENDING', 'RUNNING'].includes(item.status))
  );
  const save = async () => {
    await mkdir(outputDir, { recursive: true });
    await writeFile(`${outputDir}/report-${seed}.json`, JSON.stringify(report, null, 2));
  };
  const benchmark = [
    ['off', [0, 0, 1, 1], 1, 'OFF'],
    ['browser', [0, 0, 1, 1], 1, 'BROWSER'],
    ['page', [0, 0, 1, 1], 1, 'PAGE'],
    ['parallel-two', [0, 0, 1, 1], 2, 'OFF'],
    ['parallel-page', [0, 0, 1, 1], 2, 'PAGE'],
    ['parallel-four', [0, 1, 2, 3], 4, 'OFF']
  ];
  try {
    if (process.argv.includes('--joint')) {
      checks.pop();
      const indexes = [0, 1, 0];
      const config = await suite('A1 B A2', indexes, 1, 'OFF');
      report.suiteId = config.id;
      for (const [i, check] of checks.entries()) {
        check.steps.splice(2, 0,
          { action: 'assertVisible', selector: '#clean:visible ~ #marker:placeholder-shown' },
          { action: 'assertCount', selector: '#value:not(:empty)', expected: '0' },
          { action: 'assertText', selector: '#account', expected: 'anonymous' });
        await call('/tests/' + check.id, 'PATCH', { steps: check.steps });
      }
      for (const mode of ['off', 'optimized', 'joint']) {
        if (mode === 'optimized') {
          await call('/suites/' + config.id, 'PATCH', { executionConfig: {
            optimization: { ...config.executionConfig.optimization, maxConcurrency: 2, reuse: 'PAGE' }
          } });
        } else if (mode === 'joint') {
          const steps = checks[0].steps.slice();
          steps.splice(8, 0, ...['first', 'second'].map(expected => ({
            action: 'assertText', selector: '#value', expected, options: { timeout: 350 }, failureMode: 'continue'
          })), { action: 'assertText', selector: '#value', expected: '{{MARKER}}' });
          await call('/tests/' + checks[0].id, 'PATCH', { steps });
        }
        const offset = (await events()).length;
        const started = Date.now();
        const result = await terminal((await start(config.id)).suiteRunId);
        const elapsed = Date.now() - started;
        const writes = (await events()).slice(offset).filter(e => records.includes(e.id));
        const runs = await Promise.all(result.testRuns.map(r => getRun(r.id)));
        const ready = await Promise.all(records.slice(0, 2).map(id => fetch(base + '/ready/' + id).then(r => r.json())));
        report.modes[mode] = { result, writes, elapsed, runs, ready };
        await save();
        console.log(mode, result.id, elapsed, runs.map(r => [r.id, r.status, r.executionMetrics.actualReuse, r.error]));
        assert.equal(writes.length, 6);
        assert(writes.every(e => !e.overlap && e.end));
        for (const i of [0, 1, 2]) {
          assert.deepEqual(writes.filter(e => e.marker === markers[i]).map(e => [e.id, e.action]),
            ['set', 'clear'].map(action => [records[indexes[i]], action]));
        }
        assert(ready.every(r => r.clean));
        const joint = mode === 'joint';
        const status = joint ? 'FAILED' : 'PASSED';
        assert.equal(result.status, status);
        assert.deepEqual(runs.map(r => r.status), [status, 'PASSED', 'PASSED']);
        assert.equal(result.concurrency.peak, mode === 'off' ? 1 : 2);
        assert.equal(writes.some(a => writes.some(b => a.id !== b.id && a.start < b.end && b.start < a.end)), mode !== 'off');
        assert(runs.every(r => r.executionMetrics.cleanup === 'verified' && r.stepResults.length === r.totalSteps));
        if (joint) {
          assert.equal(result.testRuns[0].failedSteps, 2);
          assert.deepEqual(runs[0].stepResults.filter(s => s.status === 'failed').map(s => [s.index,s.continued]), [[8,true],[9,true]]);
        }
        if (mode !== 'off') {
          assert.equal(runs[2].executionMetrics.actualReuse, 'PAGE');
          assert.equal(runs[2].executionMetrics.pagesCreated, 0);
          assert(writes.filter(e => e.marker === markers[0]).at(-1).end <= writes.find(e => e.marker === markers[2]).start);
        }
      }
      return;
    }
    if (process.argv.includes('--crash')) {
      assert.equal(process.platform, 'win32', 'The process-specific browser fault probe uses Windows Process IDs.');
      await setMode(records[0], 'slow');
      const offset = (await events()).length;
      const { testRunId } = await runCheck(checks[0].id, { dataCaseIndex: 0 });
      await wait(events, list => list.slice(offset).some(item => item.id === records[0] && item.action === 'set'));
      const backendPort = Number(new URL(api).port);
      assert(backendPort > 1024);
      const browserPid = execFileSync('powershell.exe', ['-NoProfile', '-Command', `
        $listen = Get-NetTCPConnection -LocalPort ${backendPort} -State Listen | Select-Object -First 1
        $worker = Get-CimInstance Win32_Process -Filter "ProcessId = $($listen.OwningProcess)"
        if ($worker.CommandLine -notlike '*backend/src/index.ts*' -or $worker.CommandLine -notlike '*case-parallel-browser-reuse*') { throw 'Unexpected backend process' }
        $children = @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $($worker.ProcessId)" | Where-Object {
          $_.CommandLine -like '*--remote-debugging-pipe*' -and $_.CommandLine -like '*playwright_chromiumdev_profile*'
        })
        if ($children.Count -ne 1) { throw 'Expected exactly one Chromium process owned by the isolated worker' }
        Stop-Process -Id $children[0].ProcessId -Force
        $children[0].ProcessId
      `], { encoding: 'utf8', windowsHide: true }).trim();
      const crashed = await getRun(testRunId);
      report.cases.crash = { browserPid, runId: testRunId, error: crashed.error, metrics: crashed.executionMetrics };
      assert.equal(crashed.status, 'FAILED');
      assert.equal(crashed.executionMetrics.cleanup, 'unknown');
      const blocked = await runCheck(checks[0].id, { dataCaseIndex: 0 });
      report.cases.crashBlocked = await getRun(blocked.testRunId);
      assert.match(report.cases.crashBlocked.error, /Resource blocked by run/);
      await wait(events, list => list.slice(offset).some(item => item.id === records[0] && item.end));
      await setMode(records[0], 'normal');
      await call(`/projects/${projectId}/resource-blocks/${testRunId}/recover`, 'POST', { stateRestored: true, workerStopped: true });
      report.cases.crashRecovery = await getRun((await runCheck(checks[0].id, { dataCaseIndex: 0 })).testRunId);
      assert.equal(report.cases.crashRecovery.status, 'PASSED');
      return;
    }
    if (process.argv.includes('--advanced')) {
      const normal = await suite('Cross-worker suite', [0, 0, 1, 1], 2, 'BROWSER');
      const offset = (await events()).length;
      const [first, second, standalone] = await Promise.all([start(normal.id), start(normal.id), runCheck(checks[0].id, { dataCaseIndex: 0 })]);
      const result = await Promise.all([terminal(first.suiteRunId), terminal(second.suiteRunId), getRun(standalone.testRunId)]);
      const crossWrites = (await events()).slice(offset);
      report.cases.crossWorker = { result, writes: crossWrites };
      assert(result.every(run => run.status === 'PASSED'));
      assert(crossWrites.every(event => !event.overlap));
      assert.equal(crossWrites.length, 18);
      const workerIds = new Set(result.slice(0, 2).flatMap(item => item.testRuns.map(row => row.executionMetrics.workerId)));
      assert(workerIds.size >= 2 && !workerIds.has(undefined), 'Expected at least two workers.');
      const traces = [];
      for (const suiteRun of result.slice(0, 2)) {
        for (const [index, row] of suiteRun.testRuns.entries()) {
          const run = await getRun(row.id);
          assert.equal(run.stepResults.find(step => step.captured)?.captured.value, markers[index]);
          assert.equal(run.trace.available, true);
          const bytes = Buffer.from(await (await fetch(api + run.trace.downloadUrl)).arrayBuffer());
          assert.equal(bytes.subarray(0, 2).toString(), 'PK');
          traces.push({ runId: run.id, bytes: bytes.length });
          assert(run.stepResults.every(step => !step.screenshot || run.screenshots.includes(step.screenshot)));
        }
      }
      report.cases.crossWorker.traces = traces;
    }
    if (process.argv.includes('--advanced') || process.argv.includes('--boundaries')) {
      const dependency = await suite('Sequential handoff', [0, 0, 1, 1], 4, 'OFF', undefined, 'SEQUENTIAL', [{
        sourceTestId: checks[0].id, outputVariable: 'WRITTEN_VALUE', targetTestId: checks[1].id,
        targetVariable: 'PREVIOUS_MARKER', required: true, expectedType: 'string'
      }]);
      // The second Check must consume the captured marker from the first.
      await call(`/tests/${checks[1].id}`, 'PATCH', { steps: [...checks[1].steps.slice(0, 5),
        { action: 'fill', selector: '#marker', value: '{{PREVIOUS_MARKER}}' },
        { action: 'click', selector: '#set' },
        { action: 'assertText', selector: '#value', expected: '{{PREVIOUS_MARKER}}' },
        ...checks[1].steps.slice(6)
      ] });
      report.cases.dependency = await terminal((await start(dependency.id)).suiteRunId);
      assert.equal(report.cases.dependency.status, 'PASSED');
      assert.equal(report.cases.dependency.concurrency.peak, 1);
      await call(`/tests/${checks[1].id}`, 'PATCH', { steps: checks[1].steps });

      const profiles = [];
      for (const label of ['accountA', 'accountB']) {
        const env = await call(`/projects/${projectId}/environments`, 'POST', { name: label, variables: { EXPECTED_ACCOUNT: label } });
        const loginUrl = `${base}/fixture-login/${label}`;
        const loginCheck = await call(`/projects/${projectId}/tests`, 'POST', {
          name: 'Fixture login ' + label, url: loginUrl, steps: [
            { action: 'goto', value: loginUrl }, { action: 'assertText', selector: '#account', expected: label }
          ]
        });
        await call(`/projects/${projectId}/authentication/${env.id}`, 'PUT', { authCheckId: loginCheck.id, enabled: true });
        const refresh = await call(`/projects/${projectId}/authentication/${env.id}/refresh`, 'POST', {});
        assert.equal((await getRun(refresh.testRunId)).status, 'PASSED');
        profiles.push(env);
      }
      await call(`/tests/${checks[0].id}`, 'PATCH', {
        useProjectAuthentication: true, resourceGuard: { ...checks[0].resourceGuard, accountVariable: 'EXPECTED_ACCOUNT' },
        steps: [checks[0].steps[0],
          { action: 'assertText', selector: '#account', expected: '{{EXPECTED_ACCOUNT}}' }, ...checks[0].steps.slice(1)]
      });
      const authRuns = await Promise.all(profiles.map((env, index) =>
        runCheck(checks[0].id, { environmentId: env.id, dataCaseIndex: index })));
      report.cases.accounts = await Promise.all(authRuns.map(run => getRun(run.testRunId)));
      assert(report.cases.accounts.every(run => run.status === 'PASSED'));
      const beforeExpiry = (await events()).length;
      await setMode(records[0], 'session-expired');
      const expired = await runCheck(checks[0].id, { environmentId: profiles[0].id, dataCaseIndex: 0 });
      report.cases.expired = await getRun(expired.testRunId);
      assert.equal(report.cases.expired.status, 'FAILED');
      assert.equal((await events()).length, beforeExpiry);
      await setMode(records[0], 'normal');
      if (!process.argv.includes('--boundaries')) return;
      await call(`/tests/${checks[0].id}`, 'PATCH', {
        useProjectAuthentication: false, resourceGuard: checks[0].resourceGuard, steps: checks[0].steps
      });
    }
    for (const [name, indexes, cap, reuse] of process.argv.includes('--boundaries') ? [] : benchmark) {
      const config = await suite(name, indexes, cap, reuse);
      report.modes[name] = [];
      for (let round = 0; round < 3; round++) {
        const offset = (await events()).length;
        const launched = await start(config.id);
        const result = await terminal(launched.suiteRunId);
        const writes = (await events()).slice(offset);
        report.modes[name].push({ ...result, writes });
        await save();
        assert.equal(result.status, 'PASSED', JSON.stringify(result.testRuns.filter(item => item.error)));
        assert.equal(result.concurrency.peak, cap);
        assert.equal(writes.length, 8);
        assert(writes.every(event => !event.overlap));
        for (const [i, marker] of markers.entries()) {
          assert.deepEqual(writes.filter(event => event.marker === marker).map(event => [event.id, event.action]), [
            [records[indexes[i]], 'set'], [records[indexes[i]], 'clear']
          ]);
        }
        if (reuse === 'PAGE') assert.equal(result.testRuns.filter(row => row.executionMetrics.actualReuse === 'PAGE').length, 2);
        if (cap > 1) assert(writes.some(a => writes.some(b => a.id !== b.id && a.start < b.end && b.start < a.end)));
        for (const row of result.testRuns) {
          const run = await call(`/runs/${row.id}`);
          assert.equal(run.trace.available, true);
          assert(run.screenshots.length > 0);
        }
        console.log(name, round + 1, result.id, result.concurrency);
      }
    }

    const bad = await suite('Wrong dataset binding', [0, 0, 1, 1], 2, 'OFF', [1, 0, 1, 1]);
    report.cases.mapping = await terminal((await start(bad.id)).suiteRunId);
    assert.match(report.cases.mapping.testRuns[0].error, /does not match the suite resource group/);

    await setMode(records[0], 'wrong-id');
    report.cases.identity = await terminal((await start(bad.id)).suiteRunId);
    assert.match(report.cases.identity.testRuns[1].error, /identity does not match/);
    await setMode(records[0], 'normal');

    const normal = await suite('Recovery and cancellation', [0, 0, 1, 1], 2, 'BROWSER');
    await setMode(records[0], 'dirty');
    report.cases.dirty = await terminal((await start(normal.id)).suiteRunId);
    const [dirty, blocked, unaffected] = report.cases.dirty.testRuns;
    assert.equal(dirty.executionMetrics.cleanup, 'unknown');
    assert.match(blocked.error, /Resource blocked by run/);
    assert.equal(unaffected.status, 'PASSED');
    const blocks = await call(`/projects/${projectId}/resource-blocks`);
    assert(blocks.some(item => item.runId === dirty.id));
    await setMode(records[0], 'normal');
    await call(`/projects/${projectId}/resource-blocks/${dirty.id}/recover`, 'POST', { stateRestored: true, workerStopped: true });
    report.cases.recovered = await terminal((await start(normal.id)).suiteRunId);
    assert.equal(report.cases.recovered.status, 'PASSED');

    await setMode(records[0], 'slow');
    const offset = (await events()).length;
    const cancelRun = await start(normal.id);
    await wait(events, list => list.slice(offset).some(item => item.id === records[0] && item.action === 'set'));
    await call(`/suite-runs/${cancelRun.suiteRunId}/cancel`, 'POST', {});
    report.cases.cancelled = await terminal(cancelRun.suiteRunId);
    assert.equal(report.cases.cancelled.status, 'CANCELLED');
    assert(report.cases.cancelled.testRuns.every(item => item.status === 'FAILED' || item.status === 'PASSED'));
    assert(!(await events()).slice(offset).some(item => item.marker === markers[1]));
  } finally {
    await save();
    console.log(`Local report ${outputDir}/report-${seed}.json`);
  }
}
