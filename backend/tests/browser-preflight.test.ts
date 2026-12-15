import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { chromium, type Browser, type LaunchOptions } from 'playwright';
import { BrowserSessionManager } from '../src/services/browser-sessions';
import { preflightSchema } from '../src/services/browser-preflight';

const html = `<!doctype html><title>Cases</title>
<style>#menu:hover + span {display:inline} span{display:none} #list{height:40px;overflow:auto}</style>
<input id="search" onkeydown="if(event.key==='Enter')document.querySelector('#status').innerText='Found'">
<input type="password" id="password"><div id="status">Waiting</div>
<button id="menu">Menu</button><span id="detail">Details</span>
<div id="list"><div style="height:500px">Rows</div></div>
<p id="a" class="row">Case A</p><p id="b" class="row">Case B</p>
<input type="file" id="file" onchange="document.querySelector('#status').innerText=this.files[0].name">
<a id="export" download="case.txt" href="data:text/plain,example">Export</a>
<button type="button" id="open" onclick="window.open().document.title='Report'">View</button>
<iframe id="inner" srcdoc="<b id='label'>Case number</b>"></iframe>
<button type="button" id="query" onclick="fetch('/cases')">Query</button>
<button type="button" id="confirm" onclick="document.querySelector('#status').innerText=confirm('Proceed?')?'Yes':'No'">Confirm</button>
<div id="auth"></div><script>document.querySelector('#auth').innerText=localStorage.getItem('marker')?'Signed in':'Guest'</script>`;

// Fulfil only the synthetic page, without opening a listening port or making external requests.
async function launchFixture(options?: LaunchOptions) {
  const browser = await chromium.launch({ ...options, executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH, headless: true });
  return {
    close: () => browser.close(),
    async newContext(config) {
      const context = await browser.newContext(config);
      const newPage = context.newPage.bind(context);
      context.newPage = async () => {
        const page = await newPage();
        await page.route('https://fixture.example.test/', route => route.fulfill({ contentType: 'text/html', body: html }));
        await page.route('https://fixture.example.test/cases', route => route.fulfill({ status: 200, body: '[]' }));
        return page;
      };
      return context;
    }
  } as Browser;
}

test('preflight validates file, selector and tab inputs', () => {
  const file = { operation: 'upload_file', selector: 'page.locator("#file")', contentBase64: 'YQ==', fileName: 'a.txt' };
  assert.throws(() => preflightSchema.parse(file));
  assert.throws(() => preflightSchema.parse({ ...file, confirmedSideEffect: true, fileName: '../a.txt' }));
  assert.throws(() => preflightSchema.parse({ ...file, confirmedSideEffect: true, contentBase64: '???' }));
  assert.throws(() => preflightSchema.parse({ operation: 'switch_tab', tabId: 'bad' }));
  assert.throws(() => preflightSchema.parse({ operation: 'get_text', selector: '' }));
});

test('authenticated fixture replays steps, waits, frames and captures without disclosing state', { timeout: 45000 }, async t => {
  const manager = new BrowserSessionManager(launchFixture);
  t.after(() => manager.closeAll());
  const url = 'https://fixture.example.test/';
  const session = await manager.start('owner', 'project', url, [], { cookies: [], origins: [
    { origin: new URL(url).origin, localStorage: [{ name: 'marker', value: 'private-marker' }] }
  ] });
  assert.equal(session.authenticated, true);
  const run = async (operation: string, fields = {}) =>
    await manager.preflight(session.id, 'owner', 'project', preflightSchema.parse({ operation, ...fields })) as Record<string, unknown>;
  const by = (css: string) => 'page.locator(' + JSON.stringify(css) + ')';
  assert.equal((await run('get_text', { selector: by('#auth') })).text, 'Signed in');
  const steps = [{ action: 'click', selector: by('#query') }];
  const preview = await run('validate_steps', { steps });
  assert.equal(preview.valid, true);
  assert.equal((preview.actions as unknown[]).length, 1);
  await run('wait_for_url', { urlContains: 'fixture.example.test' });
  assert.equal((await run('replay_steps', { steps })).passed, true);
  assert.equal((await run('wait_for_response', { urlContains: '/cases', status: 200 })).status, 200);
  await run('switch_frame', { selector: by('#inner') });
  const captured = await run('capture_value', { selector: by('#label'), captureSource: 'text', saveAs: 'LABEL' });
  assert.equal(captured.value, 'Case number');
  assert.equal((await run('replay_steps', { steps: [{ action: 'assertText', selector: by('#label'), expected: '{{LABEL}}' }] })).passed, true);
  await run('switch_frame');
  await assert.rejects(run('handle_dialog', { decision: 'accept' }), /confirmation/);
  await run('handle_dialog', { decision: 'dismiss' });
  await manager.click(session.id, 'owner', 'project', by('#confirm'));
  assert.equal((await run('get_text', { selector: by('#status') })).text, 'No');
  const exported = await run('export_steps');
  assert.equal(exported.complete, true);
  assert.doesNotMatch(JSON.stringify(exported), /private-marker/);
  assert.match(JSON.stringify(exported.steps), /\{\{LABEL\}\}/);
});

test('Chromium preflight covers interaction, evidence, transient files and tab ownership', { timeout: 45000 }, async t => {
  const manager = new BrowserSessionManager(launchFixture);
  t.after(() => manager.closeAll());
  const session = await manager.start('owner', 'project', 'https://fixture.example.test/');
  const run = async (operation: string, fields = {}) => {
    const input = preflightSchema.parse({ operation, ...fields });
    return await manager.preflight(session.id, 'owner', 'project', input) as Record<string, unknown>;
  };
  const by = (css: string) => ({ selector: 'page.locator(' + JSON.stringify(css) + ')' });
  const text = async () => (await run('get_text', by('#status'))).text;
  await assert.rejects(manager.preflight(session.id, 'other', 'project', { operation: 'list_tabs' }), /another user/);
  await assert.rejects(run('get_text', by('#password')), /Sensitive/);
  await assert.rejects(run('press', { ...by('#password'), key: 'Enter' }), /credential/);
  await assert.rejects(run('get_text', by('.row')), /found 2/);
  await assert.rejects(run('get_text', { selector: 'page.locator("p").click()' }), /literal/);
  const inspection = await run('inspect_selector', by('.row'));
  assert.equal(inspection.count, 2);
  assert.deepEqual(inspection.selectorCandidates, [by('#a').selector, by('#b').selector]);
  assert.equal((await run('inspect_selector', by('.missing'))).count, 0);
  assert.equal(await text(), 'Waiting');
  await run('press', { ...by('#search'), key: 'Enter' });
  assert.equal(await text(), 'Found');
  await run('press', { key: 'Control+A' });
  await run('hover', by('#menu'));
  const visible = await run('assert', { assertion: 'assertVisible', ...by('#detail') });
  assert.equal(visible.passed, true);
  const mismatch = await run('assert', { assertion: 'assertText', ...by('#status'), expected: 'Missing', timeoutMs: 150 });
  assert.equal(mismatch.passed, false);
  assert.deepEqual(mismatch.actions, visible.actions);
  assert.equal((await run('assert', { assertion: 'assertCount', ...by('.row'), expected: '2' })).passed, true);
  assert.deepEqual((await run('scroll', { ...by('#list'), deltaY: 120 })).after, { x: 0, y: 120 });
  const upload = await run('upload_file', { ...by('#file'), fileName: 'sample.txt', contentBase64: 'YQ==', confirmedSideEffect: true });
  assert.equal(upload.bytes, 1);
  assert.equal(await text(), 'sample.txt');
  assert.doesNotMatch(JSON.stringify(upload), /YQ==/);
  const file = await run('download', by('#export'));
  assert.equal(file.fileName, 'case.txt');
  assert.equal(file.bytes, 7);
  assert.equal(file.sha256, createHash('sha256').update('example').digest('hex'));
  const portable = await run('export_steps');
  assert.equal(portable.complete, false);
  assert.doesNotMatch(JSON.stringify(portable), /YQ==/);
  const inline = await run('export_steps', { includeFileContent: true });
  assert.equal(inline.complete, true);
  assert.match(JSON.stringify(inline.steps), /YQ==/);
  await manager.click(session.id, 'owner', 'project', by('#open').selector);
  const tabs = (await run('list_tabs', { minTabs: 2 })).tabs as Array<{tabId: string; active: boolean}>;
  assert.equal(tabs.length, 2, JSON.stringify(tabs));
  const tabId = tabs.find(tab => !tab.active)!.tabId;
  await run('switch_tab', { tabId });
  assert.equal((await run('assert', { assertion: 'assertTitle', expected: 'Report' })).passed, true);
  assert.equal((await run('close_tab', { tabId })).activeTabId, session.activeTabId);
  await assert.rejects(run('switch_tab', { tabId }), /not found/);
  await assert.rejects(run('close_tab', { tabId: session.activeTabId }), /last tab/);
});
