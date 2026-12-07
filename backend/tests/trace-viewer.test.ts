import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import { chromium } from 'playwright';
import { registerTraceViewer } from '../src/routes/trace-viewer';

test('native viewer and non-secure HTTP playback use the same recorded trace', async t => {
  const app = Fastify();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wt-viewer-'));
  const file = path.join(dir, 'trace.zip');
  t.after(async () => { await app.close(); await fs.rm(dir, { recursive:true, force:true }); });
  await registerTraceViewer(app, []);
  app.get('/api/artifacts', async (req, reply) => {
    if (req.url !== '/api/artifacts?ticket=sample') return reply.code(401).send();
    return reply.type('application/zip').send(await fs.readFile(file));
  });
  app.get('/example', async (_, reply) => reply.type('text/html').send(
    '<button onclick="this.textContent=123">start</button>'));
  const base = await app.listen({host:'127.0.0.1', port:0});
  const browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || undefined,
    args: ['--host-resolver-rules=MAP viewer.test 127.0.0.1', '--no-proxy-server']
  });
  t.after(() => browser.close());
  const context = await browser.newContext();
  await context.tracing.start({screenshots:true, snapshots:true});
  const page = await context.newPage();
  await page.goto(base + '/example');
  await context.tracing.group('Step 1 · click');
  await page.getByText('start').click();
  await context.tracing.groupEnd();
  await page.getByText('123').waitFor();
  await page.screenshot();
  await context.tracing.stop({path:file});
  await context.close();
  const viewer = await browser.newPage();
  viewer.setDefaultTimeout(15000);
  const query = '?trace=' + encodeURIComponent('/api/artifacts?ticket=sample');
  await viewer.goto(base + '/trace-viewer/' + query);
  await viewer.getByText('Actions', {exact:true}).first().waitFor();
  await viewer.getByText('Click', {exact:false}).first().waitFor();
  assert.equal(await viewer.locator('#wt-replay').count(), 0);
  const http = base.replace('127.0.0.1', 'viewer.test');
  await viewer.goto(http + '/api/trace-viewer' + query);
  assert.equal(await viewer.evaluate(() => window.isSecureContext), false);
  await viewer.waitForFunction(() => !document.body.innerText.includes('正在读取'));
  assert.match(await viewer.getByRole('status').first().innerText(), /[1-9]\d* 帧/);
  await viewer.waitForFunction(() => document.querySelector<HTMLImageElement>('#wt-replay img')?.naturalWidth);
  const actions = viewer.getByRole('combobox');
  await actions.locator('option').filter({hasText:'Step 1 · click'}).waitFor({state:'attached'});
  assert.ok(await actions.locator('option').count() >= 2);
  await actions.selectOption({index:1});
  await viewer.getByRole('button', {name:'播放'}).click();
  await viewer.goto(http + '/trace-viewer/?trace=/api/artifacts?ticket=expired');
  await viewer.getByText(/HTTP 401/).waitFor();
  await viewer.locator('input[type=file]').setInputFiles(file);
  await viewer.waitForFunction(() => document.querySelector<HTMLImageElement>('#wt-replay img')?.naturalWidth);
});
