import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const { ADMIN_EMAIL, ADMIN_PASSWORD, FRONTEND_URL, VITE_BACKEND_URL, SOFT_ASSERT_FIXTURE_PORT, PLAYWRIGHT_EXECUTABLE_PATH } = process.env;
assert.equal(new URL(VITE_BACKEND_URL).hostname, '127.0.0.1');
assert.equal(new URL(FRONTEND_URL).hostname, '127.0.0.1');
assert.ok(SOFT_ASSERT_FIXTURE_PORT);
const fixture = `http://127.0.0.1:${SOFT_ASSERT_FIXTURE_PORT}`;
const output = process.env.SOFT_ASSERT_OUTPUT ?? '.soft-assert-local';
await mkdir(output, { recursive: true });
assert.match(process.env.BULLMQ_PREFIX ?? '', /^wt-soft-assert-/);

async function request(path, { token, method = 'GET', body, status } = {}) {
  const response = await fetch(`${VITE_BACKEND_URL}${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  assert.ok(status ? response.status === status : response.ok, `${method} ${path} returned ${response.status}`);
  return response.json();
}

const { token } = await request('/auth/login', { method: 'POST', body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
const api = (path, opts) => request(path, { token, ...opts });
const cases = process.argv.slice(2);
const project = (await api('/projects')).find(project => project.name === 'Soft assertion acceptance') ??
  await api('/projects', { method: 'POST', body: { name: 'Soft assertion acceptance' } });

const text = (selector, expected, failureMode) => ({ action: 'assertText', selector, expected, failureMode, options: { timeout: 350, exact: true } });
const go = value => ({ action: 'goto', value });
const click = selector => ({ action: 'click', selector });
const clean = text('#state', 'clean');
const dirty = text('#state', 'dirty');
const fast = (action, fields = {}) => ({ action, failureMode: 'continue', options: { timeout: 350 }, ...fields });
const soft = () => text('#base', '93个月', 'continue');

function sampleSteps(url, failureMode, resetSelector = '#reset') {
  const steps = Array.from({ length: 66 }, () => text('#state', 'dirty'));
  [steps[0], steps[1]] = [go(url), click('#prepare')];
  [steps[34], steps[35], steps[36]] = [
    text('#range', '7年6个月 至 8年', failureMode),
    text('#base', '93个月', failureMode),
    text('#proposal', '93个月', failureMode)
  ];
  [steps[53], steps[54], steps[55]] = [text('#third-range', '第三组区间'), text('#third-base', '第三组基准'), text('#third-proposal', '第三组拟宣告')];
  steps[65] = click(resetSelector);
  return steps;
}

async function observeFixture(url) {
  const browser = await chromium.launch({ executablePath: PLAYWRIGHT_EXECUTABLE_PATH });
  try {
    const page = await browser.newPage();
    await page.goto(url);
    await page.locator('#prepare').click();
    await page.locator('#state[data-value=dirty]').waitFor();
    for (const [selector, expected] of [['#range', '0个月 至 0个月'], ['#base', '0个月'], ['#proposal', '0个月'], ['#third-range', '第三组区间'], ['#third-base', '第三组基准'], ['#third-proposal', '第三组拟宣告']]) {
      assert.equal(await page.locator(selector).textContent(), expected);
    }
    await page.locator('#reset').click();
    await page.locator('#state[data-value=clean]').waitFor();
  } finally {
    await browser.close();
  }
}

async function create(name, url, steps) {
  return api(`/projects/${project.id}/tests`, { method: 'POST', body: { name, url, steps, useProjectAuthentication: false } });
}

async function getTerminal(id) {
  for (let i = 0; i < 420; i++) {
    const run = await api(`/runs/${id}`);
    if (['PASSED', 'FAILED'].includes(run.status)) return run;
    await delay(250);
  }
  throw new Error(`Timed out waiting for local run ${id}`);
}

async function execute(name, url, steps) {
  const check = await create(name, url, steps);
  const { testRunId } = await api(`/tests/${check.id}/run`, { method: 'POST' });
  console.log(name, `${FRONTEND_URL}/runs/${testRunId}`);
  return getTerminal(testRunId);
}

function verify(run, status, total, executed, failed) {
  assert.equal(run.status, status);
  assert.equal(run.totalSteps, total);
  assert.equal(run.stepResults.length, executed);
  assert.equal(run.stepResults.filter(step => step.status === 'failed').length, failed);
  if (run.executedSteps !== undefined) {
    assert.deepEqual([run.executedSteps, run.passedSteps, run.failedSteps, run.unexecutedSteps], [executed, executed - failed, failed, total - executed]);
  }
}

async function evidence(name, run, extra = {}) {
  const failures = [];
  const verifiedSteps = [];
  for (const { index, action, status, error, durationMs, failureMode, expected, actual, actualUnavailableReason, continued, screenshot, screenshotError } of run.stepResults) {
    if (status !== 'failed' && !extra.verifiedPassedSteps?.includes(index + 1)) continue;
    const step = { index, action, status, error, durationMs, failureMode, expected, actual, actualUnavailableReason, continued, screenshotError };
    if (screenshot) {
      const response = await fetch(new URL(screenshot, VITE_BACKEND_URL));
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type') ?? '', /^image\/png/);
      step.screenshot = `${name}-${run.id}-step${index + 1}.png`;
      await writeFile(`${output}/${step.screenshot}`, Buffer.from(await response.arrayBuffer()));
    }
    if (status === 'failed') failures.push(step);
    else verifiedSteps.push(step);
  }
  const result = { id: run.id, checkId: run.testId, url: `${FRONTEND_URL}/runs/${run.id}`, status: run.status, error: run.error, total: run.totalSteps, executed: run.stepResults.length, passed: run.stepResults.filter(step => step.status === 'passed').length, failed: failures.length, unexecuted: run.totalSteps - run.stepResults.length, failures, ...(verifiedSteps.length ? { verifiedSteps } : {}), ...extra };
  await writeFile(`${output}/${name}.json`, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
}

async function withMcp(callback) {
  const credential = await api('/auth/api-tokens', { method: 'POST', body: { name: 'Soft assertion acceptance', expiresInDays: 1 } });
  const client = new Client({ name: 'wrighttest-soft-assertion-acceptance', version: '1.0.0' });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: ['mcp-server/dist/index.js'], env: {
      WRIGHTTEST_URL: VITE_BACKEND_URL, WRIGHTTEST_API_TOKEN: credential.token
    } }));
    assert.ok((await client.listTools()).tools.some(tool => tool.name === 'get_run_results'));
    return await callback(async (name, args, expectError = false) => {
      const reply = await client.callTool({ name, arguments: args });
      assert.equal(Boolean(reply.isError), expectError, `${name}: ${reply.isError ? reply.content[0]?.text : 'success'}`);
      return expectError ? reply.content[0]?.text : reply.structuredContent;
    });
  } finally {
    await client.close();
    const revoked = await fetch(`${VITE_BACKEND_URL}/auth/api-tokens/${credential.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
    assert.ok(revoked.ok);
  }
}

async function openUi(path, callback) {
  const browser = await chromium.launch({ executablePath: PLAYWRIGHT_EXECUTABLE_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.addInitScript(({ origin, token }) => {
      if (location.origin === origin) localStorage.setItem('wt_token', token);
    }, { origin: FRONTEND_URL, token });
    await page.goto(`${FRONTEND_URL}${path}`);
    return await callback(page);
  } finally {
    await browser.close();
  }
}

async function waitFor(read, accept) {
  for (let i = 0; i < 420; i++) {
    const value = await read();
    if (accept(value)) return value;
    await delay(150);
  }
  throw new Error('Timed out waiting for acceptance evidence');
}

async function verifySensitiveFills(call) {
  const raw = process.env.WRIGHTTEST_RAW_BROWSER_EVIDENCE === '1';
  const { PrismaClient } = await import('@prisma/client');
  const database = new URL(process.env.DATABASE_URL);
  assert.equal(database.hostname, '127.0.0.1');
  assert.equal(database.port, process.env.POSTGRES_PORT);
  const prisma = new PrismaClient();
  const marker = randomUUID();
  const alias = 'input[name=entry]';
  const html = `<!doctype html><meta charset="utf-8">
    <input id="entry" name="entry" oninput="document.querySelector('output').textContent='Echo '+this.value; document.querySelector('textarea').value=this.value">
    <output style="display:block;width:460px;height:28px"></output>
    <textarea readonly></textarea>
    <input id="control" value="public value">
    <button onclick="document.querySelector('#entry').value='changed'">Change</button>`;
  const url = 'data:text/html,' + encodeURIComponent(html);
  const browser = await chromium.launch({ executablePath: PLAYWRIGHT_EXECUTABLE_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    await page.goto(url);
    await page.fill('#entry', marker);
    assert.ok(await page.locator(alias).inputValue() === marker);
    assert.ok((await page.locator('output').innerText()).includes(marker));
    assert.ok(await page.locator('textarea').inputValue() === marker);
    const areas = await Promise.all(['#entry', 'output', 'textarea', '#control'].map(selector => page.locator(selector).boundingBox()));
    await page.click('button');
    assert.ok(await page.locator(alias).inputValue() === 'changed');
    const compare = (selector, expected, failureMode) => fast('assertValue', { selector, expected, failureMode });
    const scenarios = [
      ['default', '#entry', undefined],
      ['stop', alias, 'stop'],
      ['continue', alias, 'continue']
    ];
    for (const [label, selector, failureMode] of scenarios) {
      const name = 'A10-fill-' + label;
      const steps = [
        go(url), { action: 'fill', selector: '#entry', value: marker, secret: true },
        compare(alias, marker), compare(selector, 'mismatch', failureMode),
        compare('#entry', 'other', 'continue'),
        { action: 'captureValue', captureSource: 'input', selector: alias, saveAs: 'OBSERVED' },
        text('output', 'different', 'continue'),
        compare('#control', marker, 'continue'),
        click('button'), compare(alias, 'different', 'continue'),
        compare('#control', 'ordinary', 'continue'), compare('#control', 'public value')
      ];
      const run = await execute(name, url, steps);
      const softMode = failureMode === 'continue';
      verify(run, 'FAILED', 12, softMode ? 12 : 4, softMode ? 6 : 1);
      assert.equal(run.trace.available, true);
      const archive = await fetch(new URL(run.trace.downloadUrl, VITE_BACKEND_URL));
      assert.equal(archive.status, 200);
      const { unzipSync } = await import('fflate');
      const trace = unzipSync(new Uint8Array(await archive.arrayBuffer()));
      assert.ok(trace['trace.trace']?.length);
      const viewer = await browser.newPage();
      try {
        await viewer.goto(new URL(run.trace.viewerUrl, VITE_BACKEND_URL).href);
        await viewer.getByText('Step 2', { exact: false }).first().waitFor({ timeout: 15000 });
      } finally {
        await viewer.close();
      }
      const stored = await prisma.testRun.findUniqueOrThrow({
        where: { id: run.id }, select: { error: true, stepResults: true, traceUnavailableReason: true }
      });
      const status = await call('get_run_status', { runId: run.id });
      const results = await call('get_run_results', { runId: run.id });
      const history = await api('/tests/' + run.testId + '/runs');
      for (const payload of raw ? [] : [run, stored, history, status, results]) {
        assert.ok(!JSON.stringify(payload).includes(marker), 'Sensitive fill appeared in diagnostics');
      }
      assert.equal(status.failedSteps, run.failedSteps);
      assert.equal(status.executedSteps, run.executedSteps);
      for (const { stepResults } of [run, stored, results]) {
        if (raw) {
          assert.ok(stepResults[1].inputValue === marker);
          assert.ok(stepResults[3].actual === marker && stepResults[3].expected === 'mismatch');
          if (softMode) {
            assert.ok(stepResults[5].captured.value === marker);
            assert.ok(stepResults[6].actual.includes(marker));
            assert.ok(stepResults[7].expected === marker);
            assert.equal(stepResults[9].actual, 'changed');
          }
        }
        assert.equal(stepResults[2].status, 'passed');
        assert.equal(stepResults[3].failureMode, failureMode ?? 'stop');
        assert.equal(stepResults[3].continued, softMode);
        for (const i of softMode ? [3, 4, 6, 7, 9] : [3]) {
          assert.equal(stepResults[i].status, 'failed');
          if (raw) continue;
          assert.equal(stepResults[i].actual, null);
          assert.equal(stepResults[i].expected, '[redacted]');
          assert.ok(stepResults[i].actualUnavailableReason);
        }
        if (softMode) {
          assert.equal(stepResults[5].captured.secret, true);
          if (!raw) assert.equal(stepResults[5].captured.value, undefined);
          assert.equal(stepResults[10].actual, 'public value');
          assert.equal(stepResults[10].expected, 'ordinary');
          assert.equal(stepResults[11].status, 'passed');
        }
      }
      await openUi('/runs/' + run.id, async ui => {
        await ui.getByRole('button', { name: '只看失败步骤' }).waitFor();
        const content = await ui.locator('body').innerText();
        assert.ok(raw ? content.includes(marker) : !content.includes(marker) && content.includes('[redacted]'));
        if (softMode) assert.ok(content.includes('public value') && content.includes('ordinary'));
      });
      let maskedImages = 0;
      for (const step of run.stepResults.slice(1)) {
        const response = await fetch(new URL(step.screenshot, VITE_BACKEND_URL));
        assert.equal(response.status, 200);
        const png = Buffer.from(await response.arrayBuffer()).toString('base64');
        const masked = await page.evaluate(async ({ png, areas }) => {
          const image = new Image();
          image.src = 'data:image/png;base64,' + png;
          await image.decode();
          const context = document.createElement('canvas').getContext('2d');
          context.canvas.width = image.width;
          context.canvas.height = image.height;
          context.drawImage(image, 0, 0);
          return areas.map(({ x, y, width, height }) => {
            const pixels = context.getImageData(x + 2, y + 2, width - 4, height - 4).data;
            for (let i = 0; i < pixels.length; i += 4) {
              if (pixels[i] !== 255 || pixels[i + 1] !== 0 || pixels[i + 2] !== 255) return false;
            }
            return true;
          });
        }, { png, areas });
        assert.deepEqual(masked, [!raw, !raw, !raw, false], 'Mask mismatch at step ' + (step.index + 1));
        if (!raw) maskedImages++;
      }
      await evidence(name, run, { maskedImages, rawTraceOpened: true, verifiedChannels: ['storage', 'API', 'UI', 'MCP', 'PNG'] });
    }
  } finally {
    await browser.close();
    await prisma.$disconnect();
  }
}

for (const name of cases) {
  if (/^joint-[a-f0-9]{8}$/.test(name)) {
    const { projectId, suiteId, modes } = JSON.parse(await readFile(
      'node_modules/.cache/parallel-31/report-' + name.slice(6) + '.json', 'utf8'));
    const { runs, result } = modes.joint;
    const checkId = runs[0].testId;
    const suite = async () => (await api('/projects/' + projectId + '/suites')).find(s => s.id === suiteId);
    const { optimization, dataCaseIndexes } = (await suite()).executionConfig;
    assert.equal(optimization.reuse, 'PAGE');
    assert.equal(optimization.maxConcurrency, 2);
    await withMcp(async call => {
      const { resourceGuard, steps } = await call('get_check', { checkId });
      assert.equal(steps[8].failureMode, 'continue');
      assert.equal(resourceGuard.cleanSelector, '#clean');
      assert.deepEqual((await call('update_check', { checkId, resourceGuard })).resourceGuard, resourceGuard);
      const updated = await call('update_suite_optimization', { suiteId, optimization });
      assert.deepEqual(updated.executionConfig.optimization, optimization);
      assert.equal((await call('get_suite_run', { suiteRunId: result.id })).testRuns[0].failedSteps, 2);
      assert.equal((await call('get_run_results', { runId: runs[2].id })).executionMetrics.actualReuse, 'PAGE');
    });
    await openUi('/projects/' + projectId + '/suites', async page => {
      await page.locator('tr').filter({ hasText: 'A1 B A2' }).locator('.anticon-edit').click();
      const dialog = page.locator('.wt-suite-editor');
      await dialog.getByText('同资源页面', { exact: true }).waitFor();
      assert.equal(await dialog.getByRole('spinbutton').inputValue(), '2');
      const [response] = await Promise.all([
        page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith('/suites/' + suiteId)),
        dialog.locator('.ant-modal-footer .ant-btn-primary').click()
      ]);
      assert.equal(response.status(), 200);
    });
    const saved = (await suite()).executionConfig;
    assert.deepEqual(saved.optimization, optimization);
    assert.deepEqual(saved.dataCaseIndexes, dataCaseIndexes);
    console.log('Verified UI, MCP and API', projectId, suiteId, checkId);
    continue;
  }
  const url = `${fixture}/?sample=${name}`;
  if (name === 'A10-fill') await withMcp(verifySensitiveFills);
  if (name === 'A01' || name === 'A02') {
    await observeFixture(url);
    const run = await execute(name, url, sampleSteps(url, name === 'A02' ? 'continue' : undefined));
    const state = await fetch(`${fixture}/state?sample=${name}`).then(r => r.json());
    if (name === 'A01') {
      verify(run, 'FAILED', 66, 35, 1);
      assert.equal(state.value, 'dirty');
    } else {
      verify(run, 'FAILED', 66, 66, 3);
      assert.equal(state.value, 'clean');
      for (const i of [53, 54, 55, 65]) assert.equal(run.stepResults[i].status, 'passed');
      assert.deepEqual(run.stepResults.slice(34, 37).map(step => [step.expected, step.actual, step.continued, Boolean(step.screenshot)]), [
        ['7年6个月 至 8年', '0个月 至 0个月', true, true], ['93个月', '0个月', true, true], ['93个月', '0个月', true, true]
      ]);
    }
    await evidence(name, run, { independentState: state.value, ...(name === 'A02' ? { verifiedPassedSteps: [54, 55, 56, 66] } : {}) });
  }
  if (name === 'A03') {
    const run = await execute(name, url, [go(url), soft(), clean, text('#proposal', '93个月'), clean, clean]);
    verify(run, 'FAILED', 6, 4, 2);
    assert.equal(run.firstUnexecutedStep, 5);
    assert.deepEqual(run.stepResults.filter(step => step.status === 'failed').map(step => [step.index, step.failureMode, step.continued]), [[1, 'continue', true], [3, 'stop', false]]);
    await evidence(name, run);
  }
  if (name === 'A04') {
    const passed = await execute('A04-pass', url, [go(url), clean]);
    verify(passed, 'PASSED', 2, 2, 0);
    await evidence('A04-pass', passed);
    const failed = await execute('A04-last', url, [go(url), soft()]);
    verify(failed, 'FAILED', 2, 2, 1);
    assert.equal(failed.stepResults[1].continued, false);
    await evidence('A04-last', failed);
  }
  if (name === 'A05') {
    const assertions = [
      [fast('assertText', { selector: '#base', expected: '0个月' }), soft(), '93个月', '0个月'],
      [fast('assertValue', { selector: '#value', expected: 'observed' }), fast('assertValue', { selector: '#value', expected: 'expected' }), 'expected', 'observed'],
      [fast('assertVisible', { selector: '#base' }), fast('assertVisible', { selector: '#missing' }), true, false],
      [fast('assertHidden', { selector: '#hidden' }), fast('assertHidden', { selector: '#base' }), false, true],
      [fast('assertChecked', { selector: '#checked-on' }), fast('assertChecked', { selector: '#checked' }), true, false],
      [fast('assertCount', { selector: '.item', expected: '2' }), fast('assertCount', { selector: '.item', expected: '3' }), 3, 2],
      [fast('assertURL', { expected: 'sample=A05' }), fast('assertURL', { expected: 'unmatched-path' }), 'unmatched-path', url],
      [fast('assertTitle', { expected: 'Soft assertion fixture' }), fast('assertTitle', { expected: 'unmatched title' }), 'unmatched title', 'Soft assertion fixture']
    ];
    const run = await execute('A05-soft', url, [go(url), ...assertions.flatMap(([pass, fail]) => [pass, fail]), clean]);
    verify(run, 'FAILED', 18, 18, 8);
    for (const [i, [pass, , expected, actual]] of assertions.entries()) {
      assert.equal(run.stepResults[1 + i * 2].status, 'passed');
      const step = run.stepResults[2 + i * 2];
      assert.deepEqual([step.action, step.index, step.expected, step.actual, step.continued], [pass.action, 2 + i * 2, expected, actual, true]);
    }
    await evidence('A05-soft', run);
    for (const [pass, fail, expected, actual] of assertions) {
      const label = `A05-stop-${pass.action}`;
      const hard = await execute(label, url, [go(url), { ...pass, failureMode: 'stop' }, { ...fail, failureMode: 'stop' }, clean]);
      verify(hard, 'FAILED', 4, 3, 1);
      assert.deepEqual([hard.stepResults[2].expected, hard.stepResults[2].actual, hard.stepResults[2].continued], [expected, actual, false]);
      await evidence(label, hard);
    }
  }
  if (name === 'A06') {
    await observeFixture(url);
    const draft = { projectId: project.id, name, url, useProjectAuthentication: false };
    for (const bad of [{ ...soft(), failureMode: 'unknown' }, { ...click('#reset'), failureMode: 'continue' }]) {
      for (const [path, body] of [[`/projects/${project.id}/tests`, draft], ['/tests/validate', draft]]) {
        const invalid = await api(path, { method: 'POST', status: 400, body: { ...body, steps: [go(url), bad] } });
        assert.match(invalid.error.fieldErrors.steps[0], /^steps\.1\.failureMode/);
      }
    }
    const old = JSON.parse(await readFile(`${output}/A01.json`, 'utf8'));
    await withMcp(async call => {
      await call('create_check', { ...draft, steps: [go(url), { ...soft(), failureMode: 'unknown' }] }, true);
      await call('create_check', { ...draft, steps: [go(url), { ...click('#reset'), failureMode: 'continue' }] }, true);
      const found = await call('get_check', { checkId: old.checkId });
      assert.equal(found.steps[34].failureMode, 'stop');
      const created = await call('create_check', { ...draft, steps: [go(url), text('#base', '0个月')] });
      const updated = await call('update_check', { checkId: created.id, steps: [go(url), soft()] });
      assert.equal(updated.steps[1].failureMode, 'continue');
      await call('update_check', { checkId: created.id, steps: [{ ...click('#reset'), failureMode: 'continue' }] }, true);
      assert.equal((await call('get_check', { checkId: created.id })).steps[1].failureMode, 'continue');
      await openUi(`/tests/${created.id}/edit`, async page => {
        const step = index => page.locator(`[data-step-index="${index}"]`);
        await step(1).getByText('软断言', { exact: true }).waitFor();
        await step(1).locator('.wt-editor-step-card__actions button').last().click();
        await page.getByText('复制步骤', { exact: true }).click();
        await step(2).getByText('软断言', { exact: true }).waitFor();
        await step(2).locator('.ant-select').first().click();
        const popup = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)');
        await popup.waitFor();
        await popup.locator('.rc-virtual-list-holder').evaluate(element => { element.scrollTop = 0; });
        await popup.getByText('点击元素', { exact: true }).click();
        assert.equal(await step(2).getByLabel('失败处理方式').count(), 0);
        await step(2).getByPlaceholder('输入 Playwright 定位器').fill('#reset');
        const [validation] = await Promise.all([
          page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/tests/validate')),
          page.getByRole('button', { name: '保存更改' }).click()
        ]);
        assert.equal(validation.status(), 200);
        const report = await validation.json();
        assert.equal(report.valid, true, JSON.stringify(report.results));
        await waitFor(() => call('get_check', { checkId: created.id }), check => check.steps[2]?.action === 'click');
        await page.goto(`${FRONTEND_URL}/tests/${created.id}/edit`);
        await step(1).getByText('软断言', { exact: true }).waitFor();
        assert.equal(await step(2).getByLabel('失败处理方式').count(), 0);
        await page.screenshot({ path: `${output}/A06-editor.png` });
      });
      const saved = await call('get_check', { checkId: created.id });
      assert.deepEqual(saved.steps.map(step => [step.action, step.failureMode]), [['goto', undefined], ['assertText', 'continue'], ['click', undefined]]);
      const copiedId = await openUi(`/projects/${project.id}/checks`, async page => {
        await page.getByPlaceholder('搜索检查项或模块').fill(draft.name);
        const row = page.locator(`tr[data-row-key="${saved.id}"]`);
        await row.waitFor();
        await row.getByRole('button').last().click();
        const [response] = await Promise.all([
          page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith(`/projects/${project.id}/tests`)),
          page.getByText('创建副本', { exact: true }).click()
        ]);
        assert.equal(response.status(), 201);
        await page.getByText('软断言', { exact: true }).waitFor();
        return (await response.json()).id;
      });
      assert.equal((await call('get_check', { checkId: copiedId })).steps[1].failureMode, 'continue');
      const snapshot = await call('create_check', { ...draft, name: 'A06 active run snapshot', steps: [go(url), soft(), fast('assertVisible', { selector: '#missing', options: { timeout: 1500 } }), clean] });
      const { testRunId } = await call('run_check', { checkId: snapshot.id });
      await waitFor(() => call('get_run_status', { runId: testRunId }), result => result.failedSteps === 1 && result.status === 'RUNNING');
      await call('update_check', { checkId: snapshot.id, steps: [go(url), text('#base', 'changed after start')] });
      const run = await getTerminal(testRunId);
      verify(run, 'FAILED', 4, 4, 2);
      assert.equal(run.stepResults[1].expected, '93个月');
      assert.equal(run.stepResults[1].failureMode, 'continue');
      await evidence('A06-snapshot', run);
      await writeFile(`${output}/A06.json`, JSON.stringify({ checkId: saved.id, copiedId, editor: `${FRONTEND_URL}/tests/${saved.id}/edit`, legacyCheckId: old.checkId, activeSnapshotRunId: run.id, screenshot: 'A06-editor.png' }, null, 2));
    });
  }
  if (name === 'A07' || name.startsWith('A07-')) {
    const potential = [
      ['operation', click('#missing')],
      ['selector', fast('assertVisible', { selector: 'css=[[' })],
      ['strictness', fast('assertVisible', { selector: '.item' })],
      ['expired', go(`${fixture}/expired`)],
      ['crash', go('chrome://crash')],
      ['timeout', fast('assertVisible', { selector: '#missing', options: { timeout: 60000 } })]
    ];
    for (const [suffix, action] of potential) {
      const label = `A07-${suffix}`;
      if (name !== 'A07' && name !== label) continue;
      const run = await execute(label, url, [go(url), soft(), action, clean]);
      verify(run, 'FAILED', 4, 3, 2);
      assert.equal(run.stepResults[1].continued, true);
      assert.equal(run.stepResults[2].continued, false);
      if (suffix === 'timeout') assert.match(run.error, /global timeout/);
      if (suffix === 'expired') assert.match(run.error, /HTTP 401/);
      if (suffix === 'crash') assert.match(run.error, /crash|closed/i);
      await evidence(label, run);
    }
    if (name === 'A07' || name === 'A07-cancel') await withMcp(async call => {
      const check = await create('A07-cancel', url, [go(url), soft(), fast('assertVisible', { selector: '#missing', options: { timeout: 60000 } }), clean]);
      const suite = await call('create_suite', { projectId: project.id, name: 'A07 cancellation', checkIds: [check.id], executionMode: 'SEQUENTIAL' });
      const { suiteRunId } = await call('run_suite', { suiteId: suite.id });
      const suiteRun = await call('get_suite_run', { suiteRunId });
      const child = suiteRun.testRuns[0].id;
      await waitFor(() => call('get_run_status', { runId: child }), result => result.failedSteps === 1 && result.status === 'RUNNING');
      await call('cancel_suite_run', { suiteRunId });
      const run = await getTerminal(child);
      assert.equal(run.status, 'FAILED');
      assert.equal(run.stepResults[1].status, 'failed');
      assert.equal(run.stepResults[1].failureMode, 'continue');
      assert.ok(run.executedSteps < 4);
      assert.match(run.error, /cancelled/i);
      assert.equal((await call('get_suite_run', { suiteRunId })).status, 'CANCELLED');
      await evidence('A07-cancel', run, { suiteRunId });
    });
  }
  if (name === 'A08') {
    for (const [suffix, reset, expectedState] of [['clean', '#reset', 'clean'], ['failed', '#missing', 'dirty']]) {
      const sample = `A08-${suffix}`;
      const target = `${fixture}/?sample=${sample}`;
      await observeFixture(target);
      const run = await execute(sample, target, [go(target), click('#prepare'), dirty, soft(), click(reset), clean]);
      verify(run, 'FAILED', 6, suffix === 'clean' ? 6 : 5, suffix === 'clean' ? 1 : 2);
      const state = await fetch(`${fixture}/state?sample=${sample}`).then(r => r.json());
      assert.equal(state.value, expectedState);
      await evidence(sample, run, { independentState: state.value });
    }
  }
  if (name === 'A09') await withMcp(async call => {
    const good = await create('A09 passing member', url, [go(url), clean]);
    const bad = await create('A09 soft failure member', url, [go(url), soft(), clean]);
    const suite = await call('create_suite', { projectId: project.id, name: 'A09 mixed independent suite', checkIds: [good.id, bad.id] });
    const { suiteRunId } = await call('run_suite', { suiteId: suite.id });
    const result = await waitFor(() => call('get_suite_run', { suiteRunId }), suite => suite.status === 'FAILED');
    assert.deepEqual(result.testRuns.map(child => [child.status, child.executedSteps, child.failedSteps]), [['PASSED', 2, 0], ['FAILED', 3, 1]]);
    for (const [i, child] of result.testRuns.entries()) {
      const run = await getTerminal(child.id);
      const mcp = await call('get_run_results', { runId: child.id });
      assert.deepEqual([run.status, run.executedSteps, run.failedSteps], [mcp.status, mcp.executedSteps, mcp.failedSteps]);
      await evidence(`A09-member${i + 1}`, run);
    }
    const path = `/projects/${project.id}/suite-runs/${suiteRunId}`;
    await openUi(path, async page => {
      await page.getByText('A09 soft failure member', { exact: true }).filter({ visible: true }).waitFor();
      assert.ok(await page.getByText('3/3 · 失败 1', { exact: true }).filter({ visible: true }).count());
      await page.screenshot({ path: `${output}/A09-suite.png`, fullPage: true });
    });
    await writeFile(`${output}/A09.json`, JSON.stringify({ url: `${FRONTEND_URL}${path}`, suiteRunId, status: result.status, children: result.testRuns.map(({ id, status, executedSteps, failedSteps }) => ({ id, status, executedSteps, failedSteps })) }, null, 2));
  });
  if (name === 'A10') await withMcp(async call => {
    const historical = JSON.parse(await readFile('.soft-assert-local/A01.json', 'utf8'));
    const multiple = JSON.parse(await readFile(`${output}/A02.json`, 'utf8'));
    const secret = await execute('A10-sensitive', url, [go(`${url}&sig=synthetic-signed-marker`), fast('assertValue', { selector: '#password', expected: 'sensitive-expected-marker' }), fast('assertURL', { expected: 'never-match' }), clean]);
    verify(secret, 'FAILED', 4, 4, 2);
    const safe = await call('get_run_results', { runId: secret.id });
    for (const payload of [secret, safe]) {
      if (process.env.WRIGHTTEST_RAW_BROWSER_EVIDENCE === '1') {
        assert.equal(payload.stepResults[1].actual, 'synthetic-password-marker');
        assert.equal(payload.stepResults[1].expected, 'sensitive-expected-marker');
        assert.ok(payload.stepResults[2].actual.includes('synthetic-signed-marker'));
        continue;
      }
      assert.doesNotMatch(JSON.stringify(payload), /synthetic-password-marker|sensitive-expected-marker|synthetic-signed-marker/);
      assert.equal(payload.stepResults[1].actual, null);
      assert.equal(payload.stepResults[1].expected, '[redacted]');
    }
    assert.doesNotMatch(JSON.stringify(safe), /\?ticket=|%3Fticket/);
    assert.ok(safe.stepResults[1].screenshotOpenUrl.endsWith('/artifacts/screenshot/1'));
    const old = await call('get_run_results', { runId: historical.id });
    const legacy = old.stepResults[34].actual === undefined;
    if (legacy) assert.match(old.stepResults[34].error, /0个月/);
    else assert.equal(old.stepResults[34].actual, '0个月 至 0个月');
    const all = await call('get_run_results', { runId: multiple.id });
    assert.deepEqual([all.status, all.executedSteps, all.passedSteps, all.failedSteps, all.unexecutedSteps, all.progressPercent], ['FAILED', 66, 63, 3, 0, 100]);
    assert.deepEqual(all.stepResults.filter(step => step.status === 'failed').map(step => [step.index, step.continued, Boolean(step.screenshotOpenUrl)]), [[34, true, true], [35, true, true], [36, true, true]]);
    await openUi(`/runs/${historical.id}`, async page => {
      await page.getByText(legacy ? '未记录' : '0个月 至 0个月', { exact: true }).first().waitFor();
      await page.screenshot({ path: `${output}/A10-historical.png`, fullPage: true });
    });
    await openUi(`/runs/${multiple.id}`, async page => {
      await page.getByRole('button', { name: '只看失败步骤' }).waitFor();
      await page.getByRole('button', { name: '只看失败步骤' }).click();
      assert.equal(await page.locator('.wt-run-desktop-table tbody tr[data-row-key]').count(), 3);
      await page.getByRole('button', { name: '查看失败步骤' }).nth(1).click();
      const link = page.getByRole('link', { name: '查看失败步骤截图' }).nth(1);
      const [original] = await Promise.all([page.context().waitForEvent('page'), link.click()]);
      await original.locator('img').waitFor();
      await original.close();
      await page.screenshot({ path: `${output}/A10-failure-filter.png`, fullPage: true });
    });
    const outsiderProject = (await api('/projects')).find(project => project.name === 'Soft assertion access boundary') ??
      await api('/projects', { method: 'POST', body: { name: 'Soft assertion access boundary' } });
    const outsiderEmail = `${randomUUID()}@example.test`;
    const outsiderPassword = randomUUID();
    await api(`/projects/${outsiderProject.id}/members`, { method: 'POST', body: { email: outsiderEmail, password: outsiderPassword, role: 'VIEWER' } });
    const outsider = await request('/auth/login', { method: 'POST', body: { email: outsiderEmail, password: outsiderPassword } });
    assert.equal((await fetch(`${VITE_BACKEND_URL}/runs/${secret.id}`)).status, 401);
    assert.equal((await fetch(`${VITE_BACKEND_URL}/runs/${secret.id}`, { headers: { Authorization: `Bearer ${outsider.token}` } })).status, 403);
    await evidence('A10-sensitive', secret, { outsiderRunAccessStatus: 403, legacyRunId: historical.id, multiFailureRunId: multiple.id, uiEvidence: ['A10-historical.png', 'A10-failure-filter.png'] });
  });
}
