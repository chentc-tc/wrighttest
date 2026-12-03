import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import AdmZip from 'adm-zip';
import type { APIRequestContext } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WrightTestApi } from '../../../mcp-server/src/api';
import { registerWrightTestTools } from '../../../mcp-server/src/tools';
import type { TestRun } from '../../../frontend/src/types';
import { apiBaseUrl, expect, openAuthenticatedPage, test } from '../support/workspace';

async function completed(api: APIRequestContext, id: string) {
  let run: TestRun;
  await expect.poll(async () => {
    const response = await api.get(`/runs/${id}`);
    expect(response.ok()).toBeTruthy();
    run = await response.json();
    return run.status;
  }, { timeout: 60000, intervals: [500, 1000] }).toMatch(/^(PASSED|FAILED)$/);
  return run!;
}

async function verifyFiles(api: APIRequestContext, run: TestRun) {
  expect(run.trace?.state, run.trace?.reason).toBe('available');
  expect(run.screenshots.length).toBe(run.stepResults!.length);
  const archive = await api.get(run.trace!.downloadUrl!);
  expect(archive.status()).toBe(200);
  const zip = new AdmZip(await archive.body());
  const entries = zip.getEntries().filter((entry) => entry.entryName.endsWith('.trace'));
  const events = entries.map((entry) => entry.getData().toString()).join('\n');
  for (const step of run.stepResults!) {
    expect(events.includes(`Step ${step.index + 1} · ${step.action}`)).toBe(true);
    expect(step.screenshot).toBe(run.screenshots[step.index]);
    const image = await api.get(step.screenshot!);
    expect(image.status()).toBe(200);
    expect((await image.body()).subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  }
  return events;
}

test('login batch records passed and failed steps and both web and MCP reopen the artifacts', async ({ page, workspace }) => {
  const { adminApi: api, projectId } = workspace;
  const password = 'fixture-login-only';
  const server = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (req.method === 'POST' && req.url === '/session') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const form = new URLSearchParams(Buffer.concat(chunks).toString());
      if (form.get('username') === 'trace-tester' && form.get('password') === password) {
        res.writeHead(303, { Location: '/home', 'Set-Cookie': 'fixture_session=active; HttpOnly; Path=/' });
      } else res.writeHead(401);
      res.end();
    } else if (req.url === '/home' && req.headers.cookie?.includes('fixture_session=active')) {
      res.end('<title>Account home</title><h1>Signed in</h1>');
    } else { res.writeHead(404); res.end(); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const form = `<form action="${origin}/session" method="post"><input name="username"><input type="password" name="password"><button>Sign in</button></form>`;
  const url = `data:text/html;charset=utf-8,${encodeURIComponent(form)}`;
  const mcp = new McpServer({ name: 'artifact-test', version: '1' });
  const client = new Client({ name: 'artifact-test-client', version: '1' });
  let checkId: string | undefined;
  let environmentId: string | undefined;
  let authenticatedCheck: string | undefined;
  try {
    registerWrightTestTools(mcp, new WrightTestApi(apiBaseUrl, workspace.owner.token));
    const [left, right] = InMemoryTransport.createLinkedPair();
    await mcp.connect(right);
    await client.connect(left);
    const create = await api.post(`/projects/${projectId}/tests`, { data: {
      name: 'Trace login batch', url, useProjectAuthentication: false,
      testData: ['Account home', 'Deliberate mismatch'].map((name) => ({
        name, enabled: true, variables: { EXPECTED_TITLE: name, LOGIN_PASSWORD: password }
      })),
      steps: [
        { action: 'goto', value: url },
        { action: 'fill', selector: '[name=username]', value: 'trace-tester' },
        { action: 'fill', selector: '[name=password]', value: '{{LOGIN_PASSWORD}}' },
        { action: 'click', selector: 'button' },
        { action: 'captureValue', captureSource: 'url', saveAs: 'CURRENT_URL' },
        { action: 'assertTitle', expected: '{{EXPECTED_TITLE}}', options: { exact: true, timeout: 1500 } }
      ]
    } });
    expect(create.status(), await create.text()).toBe(201);
    checkId = (await create.json()).id;
    const batch = await api.post(`/tests/${checkId}/runs/all-cases`, { data: {} });
    expect(batch.status(), await batch.text()).toBe(202);
    const { runs } = await batch.json() as { runs: Array<{ id: string }> };
    expect(runs).toHaveLength(2);
    expect(runs[0].id).not.toBe(runs[1].id);
    const results = await Promise.all(runs.map(({ id }) => completed(api, id)));
    for (const [index, run] of results.entries()) {
      const { id } = run;
      expect(run.status, run.error).toBe(index === 0 ? 'PASSED' : 'FAILED');
      await verifyFiles(api, run);
      const result = await client.callTool({ name: 'get_run_results', arguments: { runId: id } });
      const content = result.content as Array<{ text: string }>;
      const report = JSON.parse(content[0].text);
      expect(report.trace.available).toBe(true);
      expect(report.screenshots).toHaveLength(6);
      expect(report.trace.openUrl).toContain(`/runs/${id}/artifacts/viewer`);
      expect((await api.get(report.screenshots[5].url)).status()).toBe(200);
      await openAuthenticatedPage(page, workspace.owner, `/runs/${id}`);
      const launcher = page.getByRole('link', { name: 'Open trace', exact: true }).first();
      await expect(launcher).toHaveAttribute('href', `/runs/${id}/artifacts/viewer`);
      const popupPromise = page.waitForEvent('popup');
      await launcher.click();
      const viewer = await popupPromise;
      await expect(viewer.getByText('Step 6 · assertTitle', { exact: true }).first()).toBeVisible();
      await viewer.close();
      if (index === 0) {
        const downloadPage = await page.context().newPage();
        const downloading = downloadPage.waitForEvent('download');
        await downloadPage.goto(report.trace.downloadPageUrl, { waitUntil: 'commit' });
        expect((await downloading).suggestedFilename()).toBe(`${id}.zip`);
        await downloadPage.close();
      }
    }
    const environment = await api.post(`/projects/${projectId}/environments`, { data: {
      name: 'Reusable trace session', variables: { EXPECTED_TITLE: 'Account home', LOGIN_PASSWORD: password }
    } });
    expect(environment.status()).toBe(201);
    environmentId = (await environment.json()).id;
    const profile = `/projects/${projectId}/authentication/${environmentId}`;
    expect((await api.put(profile, { data: { enabled: true, authCheckId: checkId } })).ok()).toBe(true);
    const refresh = await api.post(`${profile}/refresh`, { data: {} });
    expect(refresh.status()).toBe(202);
    const refreshed = await completed(api, (await refresh.json()).testRunId);
    expect(refreshed.status, refreshed.error).toBe('PASSED');
    await verifyFiles(api, refreshed);

    const startUrl = `data:text/html,${encodeURIComponent(`<a href="${origin}/home">Open account</a>`)}`;
    const reuse = await api.post(`/projects/${projectId}/tests`, { data: {
      name: 'Trace authenticated session', url: startUrl, environmentId, useProjectAuthentication: true,
      steps: [{ action: 'goto', value: startUrl }, { action: 'click', selector: 'a' }, { action: 'assertTitle', expected: 'Account home' }]
    } });
    expect(reuse.status()).toBe(201);
    authenticatedCheck = (await reuse.json()).id;
    const queued = await api.post(`/tests/${authenticatedCheck}/run`, { data: { environmentId } });
    expect(queued.status()).toBe(202);
    const reused = await completed(api, (await queued.json()).testRunId);
    expect(reused.status, reused.error).toBe('PASSED');
    await verifyFiles(api, reused);
  } finally {
    server.close();
    await client.close();
    await mcp.close();
    if (environmentId) await api.delete(`/projects/${projectId}/authentication/${environmentId}`);
    if (authenticatedCheck) await api.delete(`/tests/${authenticatedCheck}`);
    if (checkId) await api.delete(`/tests/${checkId}`);
    if (environmentId) await api.delete(`/environments/${environmentId}`);
  }
});

test('pure HTTP and pure SQL checks record a readable result screenshot and numbered trace group', async ({ workspace }) => {
  const { adminApi: api, projectId } = workspace;
  const db = new URL(process.env.DATABASE_URL!);
  expect(['127.0.0.1', 'localhost', '[::1]']).toContain(db.hostname);
  const connection = await api.post(`/projects/${projectId}/connections`, { data: {
    name: 'Trace SQL fixture', provider: 'POSTGRESQL', accessMode: 'READ_ONLY', ssl: false,
    host: '127.0.0.1', port: Number(db.port || process.env.POSTGRES_HOST_PORT || process.env.POSTGRES_PORT),
    database: decodeURIComponent(db.pathname.slice(1)),
    username: decodeURIComponent(db.username), password: decodeURIComponent(db.password)
  } });
  expect(connection.status()).toBe(201);
  const { id: connectionId } = await connection.json();
  const checks = [];
  try {
    const cases = [
      { step: { action: 'httpRequest', http: { method: 'GET', url: `${apiBaseUrl}/health`, assertions: [{ type: 'statusEquals', expected: 200 }] } }, expected: 'HTTP 200' },
      { step: { action: 'executeSql', databaseConnectionId: connectionId, sql: 'SELECT 1 AS result' }, expected: 'Rows returned: 1' }
    ];
    for (const { step, expected } of cases) {
      const create = await api.post(`/projects/${projectId}/tests`, { data: {
        name: `Artifact ${step.action}`, url: 'about:blank', steps: [step], testData: [], useProjectAuthentication: false
      } });
      expect(create.status(), await create.text()).toBe(201);
      const { id } = await create.json();
      checks.push(id);
      const start = await api.post(`/tests/${id}/run`, { data: {} });
      expect(start.status()).toBe(202);
      const run = await completed(api, (await start.json()).testRunId);
      expect(run.status, run.error).toBe('PASSED');
      const events = await verifyFiles(api, run);
      expect(events.includes('Step result screenshot')).toBe(true);
      expect(events.includes(expected)).toBe(true);
    }
  } finally {
    for (const id of checks) await api.delete(`/tests/${id}`);
    await api.delete(`/connections/${connectionId}`);
  }
});
