import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WrightTestApi } from '../src/api.js';
import { registerWrightTestTools } from '../src/tools.js';
import { registerBrowserTools } from '../src/browser-tools.js';

function firstText(response: unknown) {
  if (!response || typeof response !== 'object' || !('content' in response)) return '';
  const content = response.content;
  if (!Array.isArray(content)) return '';
  const first = content[0];
  return first && typeof first === 'object' && 'text' in first && typeof first.text === 'string' ? first.text : '';
}

async function connectedClient(fetchImpl: typeof fetch, baseUrl = 'http://wrighttest.test') {
  const api = new WrightTestApi(baseUrl, 'wtm_unit-test-token-not-real', fetchImpl);
  const server = new McpServer({ name: 'wrighttest-test', version: '0.0.0' });
  registerWrightTestTools(server, api);
  registerBrowserTools(server, api);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'wrighttest-test-client', version: '0.0.0' });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return { client, server };
}

test('MCP initializes and lists project, browser, and safe database metadata tools', async () => {
  const { client, server } = await connectedClient(async () => new Response('[]', { status: 200 }));
  const listed = await client.listTools();
  assert.deepEqual(new Set(listed.tools.map((tool) => tool.name)), new Set([
    'get_auth_status', 'refresh_auth', 'browser_start_authenticated', 'check_execution_readiness', 'validate_suite',
    'get_run_batch', 'wait_for_batch', 'list_resource_blocks', 'get_platform_health',
    'browser_export_steps', 'browser_replay_steps', 'browser_validate_steps', 'browser_capture_value',
    'browser_wait_for_response', 'browser_wait_for_url', 'browser_handle_dialog', 'browser_switch_frame',
    'search_checks', 'batch_create_checks', 'batch_update_checks', 'clone_check', 'patch_check_steps',
    'analyze_run_failure', 'compare_runs', 'rerun_failed_checks', 'get_suite_execution_summary',
    'browser_press', 'browser_hover', 'browser_scroll', 'browser_upload_file', 'browser_download', 'browser_list_tabs',
    'browser_switch_tab', 'browser_close_tab', 'browser_get_text', 'browser_assert', 'browser_inspect_selector',
    'list_environments', 'get_test_data', 'delete_check', 'get_suite', 'update_suite', 'remove_check_from_suite',
    'delete_suite', 'list_check_runs', 'list_suite_runs', 'run_all_data_cases', 'wait_for_run',
    'list_projects', 'get_project', 'create_project', 'update_project',
    'list_check_catalog', 'create_check_module', 'list_checks', 'get_check', 'create_check', 'update_check',
    'validate_check', 'list_suites', 'create_suite', 'update_suite_optimization', 'add_check_to_suite',
    'run_check', 'run_suite', 'get_suite_run', 'cancel_suite_run', 'get_run_status', 'get_run_results',
    'browser_start', 'browser_navigate', 'browser_snapshot', 'browser_click', 'browser_fill', 'browser_select', 'browser_screenshot', 'browser_wait', 'browser_close',
    'list_database_connections', 'get_database_connection',
    'list_project_variables', 'create_project_variable', 'update_project_variable', 'delete_project_variable'
  ]));
  await client.close();
  await server.close();
});

test('auth and readiness tools scope requests and never forward storage state', async t => {
  const { client, server } = await connectedClient(async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith('/authentication')) return Response.json([
      { environmentId: 'e', status: 'AVAILABLE', storageKey: 'hidden', cookies: ['hidden'] },
      { environmentId: 'other', status: 'UNAVAILABLE' }
    ]);
    return Response.json({ path, method: init?.method ?? 'GET', body: init?.body && JSON.parse(String(init.body)) });
  });
  t.after(async () => { await client.close(); await server.close(); });
  const invoke = async (name: string, args = {}) => JSON.parse(firstText(await client.callTool({ name, arguments: args })));
  const scope = { projectId: 'p', environmentId: 'e' };
  assert.deepEqual(await invoke('get_auth_status', scope), [{ environmentId: 'e', status: 'AVAILABLE' }]);
  assert.equal((await invoke('refresh_auth', scope)).path, '/projects/p/authentication/e/refresh');
  assert.equal((await invoke('get_platform_health')).path, '/health/platform');
  assert.equal((await invoke('list_resource_blocks', { projectId: 'p' })).path, '/projects/p/resource-blocks');
  assert.deepEqual((await invoke('check_execution_readiness', { checkId: 'c', dataCaseIndex: 0 })).body, { dataCaseIndex: 0 });
  assert.equal((await invoke('validate_suite', { suiteId: 's' })).path, '/suites/s/validate');
  assert.equal((await invoke('browser_start_authenticated', { ...scope, url: 'https://fixture.test/' })).path, '/browser-sessions/authenticated');
});

test('batch waits preserve progress on timeout and return failed terminal cases', async t => {
  let calls = 0;
  const { client, server } = await connectedClient(async url => {
    assert.equal(new URL(String(url)).pathname, '/run-batches/b');
    return Response.json({ status: ++calls > 3 ? 'FAILED' : 'RUNNING', completedCases: 1 });
  });
  t.after(async () => { await client.close(); await server.close(); });
  const invoke = async (name: string, args = {}) => JSON.parse(firstText(await client.callTool({ name, arguments: { batchId: 'b', ...args } })));
  assert.equal((await invoke('get_run_batch')).completedCases, 1);
  const partial = await invoke('wait_for_batch', { timeoutMs: 50 });
  assert.equal(partial.timedOut, true);
  assert.equal(partial.batch.completedCases, 1);
  assert.equal((await invoke('wait_for_batch', { pollIntervalMs: 250 })).status, 'FAILED');
});

for (const legacy of [false, true]) {
  test('list_checks returns 655 lightweight rows and only get_check loads details, legacy=' + legacy, async t => {
    const paths: string[] = [];
    const items = Array.from({ length: 655 }, (_, i) => ({
      id: String(i), name: 'Check ' + i, moduleId: null, stepsCount: legacy ? null : 100,
      lastRunStatus: i ? 'PASSED' : null, updatedAt: legacy ? null : '2026-12-15T12:00:00.000Z'
    }));
    const { client, server } = await connectedClient(async url => {
      const path = new URL(String(url));
      paths.push(path.pathname);
      if (path.pathname === '/tests/0') return Response.json({ id: '0', steps: [{ action: 'click', selector: '#details' }] });
      assert.equal(path.searchParams.get('summary'), '1');
      const start = (Number(path.searchParams.get('page')) - 1) * 500;
      return Response.json({ total: items.length, summary: !legacy, items: legacy
        ? items.slice(start, start + 500).map(({ id, name, moduleId, lastRunStatus }) => ({ id, name, moduleId, runs: lastRunStatus ? [{ status: lastRunStatus }] : [] }))
        : items.map(row => ({ ...row, testData: ['private'], url: 'private', steps: ['private'] })) });
    });
    t.after(async () => { await client.close(); await server.close(); });
    const result = await client.callTool({ name: 'list_checks', arguments: { projectId: 'p' } });
    assert.deepEqual(JSON.parse(firstText(result)), items);
    assert.doesNotMatch(JSON.stringify(result), /private/);
    assert.deepEqual(paths, Array(legacy ? 2 : 1).fill('/projects/p/catalog/checks'));
    const detail = await client.callTool({ name: 'get_check', arguments: { checkId: '0' } });
    assert.equal(JSON.parse(firstText(detail)).steps[0].selector, '#details');
  });
}

test('search combines filters and excludes filled values and step bodies', async t => {
  const { client, server } = await connectedClient(async url => Response.json(String(url).endsWith('/catalog')
    ? { modules: [{ id: 'm', name: 'Cases' }] }
    : { total: 1, items: [{ id: 'c', name: 'New entry', moduleId: 'm', updatedAt: 'stamp', steps: [{ action: 'fill', selector: '#x', value: 'private' }] }] }));
  t.after(async () => { await client.close(); await server.close(); });
  const search = async (keyword: string) => JSON.parse(firstText(await client.callTool({
    name: 'search_checks', arguments: { projectId: 'p', keyword, moduleId: 'm', name: 'NEW' }
  })));
  const found = await search('cases');
  assert.equal(found.checks[0].updatedAt, 'stamp');
  assert.doesNotMatch(JSON.stringify(found), /private|#x/);
  assert.equal((await search('private')).total, 0);
});

test('batch actions require evidence and timestamps and forward update, clone and retry options', async t => {
  const { client, server } = await connectedClient(async (url, init) => Response.json({
    path: new URL(String(url)).pathname, method: init?.method, ...JSON.parse(String(init?.body))
  }));
  t.after(async () => { await client.close(); await server.close(); });
  const invoke = (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args });
  const draft = { name: 'A', url: 'https://fixture.test', steps: [] };
  assert.equal((await invoke('batch_create_checks', { projectId: 'p', checks: [draft] })).isError, true);
  const created = await invoke('batch_create_checks', { projectId: 'p', checks: [{ ...draft, preRunEvidence: 'observed title' }], dryRun: true });
  assert.equal(JSON.parse(firstText(created)).path, '/projects/p/tests/batch-create');
  const target = { checkId: 'c', expectedUpdatedAt: new Date().toISOString() };
  const operations = [{ op: 'move', index: 2, to: 0 }];
  assert.equal((await invoke('patch_check_steps', { checkId: 'c', operations })).isError, true);
  const edited = await invoke('patch_check_steps', { ...target, operations });
  assert.deepEqual(JSON.parse(firstText(edited)).operations, operations);
  const updated = await invoke('batch_update_checks', { projectId: 'p', checks: [target], operations });
  assert.equal(JSON.parse(firstText(updated)).method, 'PATCH');
  assert.equal(JSON.parse(firstText(await invoke('clone_check', { checkId: 'c' }))).path, '/tests/c/clone');
  const retry = await invoke('rerun_failed_checks', { suiteRunId: 's', dryRun: true, includeDependencies: true });
  assert.deepEqual(JSON.parse(firstText(retry)), { method: 'POST', path: '/suite-runs/s/rerun-failed', dryRun: true, includeDependencies: true });
});

test('run analysis redacts secrets, uses gateway links and compares executed indexes', async t => {
  const { client, server } = await connectedClient(async url => {
    const failed = String(url).endsWith('/a');
    return Response.json({ id: failed ? 'a' : 'b', testId: 'c', status: failed ? 'FAILED' : 'PASSED',
      durationMs: failed ? 120 : 90, dataCaseVariables: { PASSWORD: 'hidden' }, trace: { available: true },
      artifactPageBase: 'https://old.test/runs/a/artifacts/', rawBrowserEvidence: true,
      stepResults: [{ index: 0, action: 'assertText', status: failed ? 'failed' : 'passed', expected: 'ok', actual: 'hidden', inputValue: 'hidden' }] });
  }, 'https://gateway.test/api');
  t.after(async () => { await client.close(); await server.close(); });
  const analysis = await client.callTool({ name: 'analyze_run_failure', arguments: { runId: 'a' } });
  assert.doesNotMatch(firstText(analysis), /hidden|old.test/);
  assert.equal(JSON.parse(firstText(analysis)).trace.openUrl, 'https://gateway.test/runs/a/artifacts/viewer');
  const compared = await client.callTool({ name: 'compare_runs', arguments: { beforeRunId: 'a', afterRunId: 'b' } });
  assert.equal(JSON.parse(firstText(compared)).steps[0].change, 'recovered');
  assert.equal(JSON.parse(firstText(compared)).durationDeltaMs, -30);
});

test('suite summary measures same-resource overlap separately from concurrent independent work', async t => {
  const { client, server } = await connectedClient(async () => Response.json({ id: 's', status: 'FAILED',
    concurrency: { peak: 3, overlapMs: 100 }, testRuns: ['a', 'b', 'a'].map((resourceId, i) => ({
      id: String(i), status: i ? 'PASSED' : 'FAILED', assertions: { total: 2, failed: i ? 0 : 1, continued: i ? 0 : 1 },
      executionMetrics: { resourceId, actualReuse: i ? 'PAGE' : 'OFF', executionStartedAt: new Date(0), executionFinishedAt: new Date(100) }
    })) }));
  t.after(async () => { await client.close(); await server.close(); });
  const report = JSON.parse(firstText(await client.callTool({ name: 'get_suite_execution_summary', arguments: { suiteRunId: 's' } })));
  assert.equal(report.assertions.total, 6);
  assert.equal(report.reuse.page, 2);
  assert.deepEqual(report.isolation.overlaps, [{ resourceId: 'a', runIds: ['0', '2'], overlapMs: 100 }]);
});

test('environment and test data tools omit credentials and preserve original case indexes', async t => {
  const { client, server } = await connectedClient(async url => {
    if (new URL(String(url)).pathname === '/projects/p/environments') {
      return Response.json([{ id: 'env', name: 'dev', variables: { KEY: 'hidden' } }]);
    }
    return Response.json({ steps: ['hidden'], testData: [
      { name: 'disabled', enabled: false, variables: {} },
      { name: 'enabled', enabled: true, variables: { ID: 'abc', PASSWORD: 'hidden',
        GEN: { kind: 'generated', generator: 'string', secret: true, options: { pattern: 'hidden' } },
        OBJ: { kind: 'literal', value: { token: 'hidden' } } } }
    ] });
  });
  t.after(async () => { await client.close(); await server.close(); });
  const env = await client.callTool({ name: 'list_environments', arguments: { projectId: 'p' } });
  assert.deepEqual(JSON.parse(firstText(env))[0].variableNames, ['KEY']);
  const data = await client.callTool({ name: 'get_test_data', arguments: { checkId: 'c' } });
  assert.doesNotMatch(JSON.stringify([env, data]), /hidden/);
  const cases = JSON.parse(firstText(data)).testData;
  assert.equal(cases[0].enabled, false);
  assert.equal(cases[1].dataCaseIndex, 1);
  assert.equal(cases[1].variables.ID, 'abc');
});

test('suite reads, edits and membership removal use distinct operations', async t => {
  const { client, server } = await connectedClient(async (url, init) => Response.json({
    path: new URL(String(url)).pathname, method: init?.method ?? 'GET', body: init?.body && JSON.parse(String(init.body))
  }));
  t.after(async () => { await client.close(); await server.close(); });
  const call = async (name: string, args = {}) => JSON.parse(firstText(await client.callTool({ name, arguments: { suiteId: 's', ...args } })));
  assert.deepEqual(await call('get_suite'), { path: '/suites/s', method: 'GET' });
  assert.deepEqual(await call('update_suite', { name: 'new' }), { path: '/suites/s', method: 'PATCH', body: { name: 'new' } });
  const mapping = { sourceTestId: 'b', targetTestId: 'a', outputVariable: 'ID', targetVariable: 'INPUT', required: true };
  const patch = await call('update_suite', { executionMode: 'SEQUENTIAL', orderedCheckIds: ['b', 'a'], mappings: [mapping] });
  assert.deepEqual(patch.body, { executionMode: 'SEQUENTIAL', executionConfig: { orderedTestIds: ['b', 'a'], mappings: [mapping] } });
  assert.deepEqual(await call('remove_check_from_suite', { checkId: 'b' }), { path: '/suites/s/checks/b', method: 'DELETE' });
});

test('deletion requires explicit confirmation, propagates conflicts and handles 204', async t => {
  const paths: string[] = [];
  const { client, server } = await connectedClient(async (url, init) => {
    paths.push(init?.method + ' ' + new URL(String(url)).pathname);
    return paths.length === 1 ? Response.json({ error: 'Referenced by suite' }, { status: 409 }) : new Response(null, { status: 204 });
  });
  t.after(async () => { await client.close(); await server.close(); });
  for (const name of ['delete_check', 'delete_suite']) {
    const args = name === 'delete_check' ? { checkId: 'c' } : { suiteId: 's' };
    assert.equal((await client.callTool({ name, arguments: args })).isError, true);
    const response = await client.callTool({ name, arguments: { ...args, confirmed: true } });
    if (name === 'delete_check') {
      assert.equal(response.isError, true);
      assert.match(firstText(response), /409.*Referenced by suite/);
    } else assert.deepEqual(JSON.parse(firstText(response)), { suiteId: 's', deleted: true });
  }
  assert.deepEqual(paths, ['DELETE /tests/c/unreferenced', 'DELETE /suites/s/unreferenced']);
});

test('history and all-case tools pass correct filters and preserve batch IDs', async t => {
  const { client, server } = await connectedClient(async (url, init) => {
    if (init?.method === 'POST') {
      assert.equal(new URL(String(url)).pathname, '/tests/c/runs/all-cases');
      assert.deepEqual(JSON.parse(String(init.body)), { environmentId: 'e' });
      return Response.json({ batchId: 'batch', runs: [{ testRunId: 'run' }] }, { status: 202 });
    }
    return Response.json([{ path: new URL(String(url)).pathname + new URL(String(url)).search }]);
  });
  t.after(async () => { await client.close(); await server.close(); });
  const call = async (name: string, args: Record<string, string>) => JSON.parse(firstText(await client.callTool({ name, arguments: args })));
  assert.equal((await call('list_check_runs', { checkId: 'c' }))[0].path, '/tests/c/runs');
  assert.equal((await call('list_suite_runs', { projectId: 'p', suiteId: 's' }))[0].path, '/projects/p/suite-runs?suiteId=s');
  assert.equal((await call('run_all_data_cases', { checkId: 'c', environmentId: 'e' })).runs[0].testRunId, 'run');
});

test('wait_for_run supports failure, cancellation, timeout and run evidence redaction', async t => {
  let calls = 0;
  const { client, server } = await connectedClient(async url => {
    const path = new URL(String(url)).pathname;
    if (path === '/suite-runs/s') return Response.json({ status: 'CANCELLED', testRuns: [] });
    if (path === '/runs/slow' || ++calls === 1) return Response.json({ status: 'RUNNING' });
    return Response.json({ id: 'r', status: 'FAILED', dataCaseVariables: { PASSWORD: 'hidden' }, error: 'Failed hidden' });
  });
  t.after(async () => { await client.close(); await server.close(); });
  const wait = (args: Record<string, unknown>) => client.callTool({ name: 'wait_for_run', arguments: args });
  assert.equal((await wait({ suiteRunId: 's', runId: 'r' })).isError, true);
  const failed = await wait({ runId: 'r', pollIntervalMs: 250 });
  assert.equal(JSON.parse(firstText(failed)).run.status, 'FAILED');
  assert.doesNotMatch(JSON.stringify(failed), /hidden/);
  assert.equal(calls, 2);
  assert.equal(JSON.parse(firstText(await wait({ suiteRunId: 's' }))).status, 'CANCELLED');
  assert.deepEqual(JSON.parse(firstText(await wait({ runId: 'slow', timeoutMs: 50 }))), { timedOut: true, runId: 'slow', status: 'RUNNING' });
});

test('validate_check previews a draft, reports skipped steps and withholds trace tickets', async t => {
  const draft = { projectId: 'p', url: 'https://fixture.test', device: 'Desktop Chrome', environmentId: 'env',
    useProjectAuthentication: false, steps: [{ action: 'click', selector: '.item' }, { action: 'goto', value: '{{URL}}' }] };
  const results = [{ index: 0, status: 'ambiguous', resolvedCount: 2, suggestion: '#item' }, { index: 1, status: 'skipped' }];
  const { client, server } = await connectedClient(async (url, init) => {
    assert.equal(new URL(String(url)).pathname, '/tests/validate');
    assert.equal(init?.method, 'POST');
    assert.deepEqual(JSON.parse(String(init?.body)), draft);
    return Response.json({ valid: false, results, traceUrl: '?ticket=private', traceViewerUrl: 'private' });
  });
  t.after(async () => { await client.close(); await server.close(); });
  const response = await client.callTool({ name: 'validate_check', arguments: draft });
  assert.deepEqual(JSON.parse(firstText(response)), { valid: false, results, skippedSteps: 1 });
  assert.doesNotMatch(JSON.stringify(response), /private/);
});

test('browser checks round-trip resource guards and soft assertions and reject soft clicks', async t => {
  const resourceGuard = { variable: 'ID', identitySelector: '#id', cleanSelector: '#clean', writePath: '/items/{{ID}}', reuseInitialNavigation: true };
  const steps = [{ action: 'assertText', selector: '#id', expected: 'abc', failureMode: 'continue' }, { action: 'assertVisible', selector: '#clean' }];
  let requests = 0;
  const { client, server } = await connectedClient(async (_url, init) => {
    requests++;
    return Response.json(JSON.parse(String(init?.body)));
  });
  t.after(async () => { await client.close(); await server.close(); });
  const response = await client.callTool({ name: 'create_check', arguments: { projectId: 'p', name: 'check', url: 'https://fixture.test', steps, resourceGuard } });
  const check = JSON.parse(firstText(response));
  assert.deepEqual(check.resourceGuard, resourceGuard);
  assert.deepEqual(check.steps, [steps[0], { ...steps[1], failureMode: 'stop' }]);
  const invalid = await client.callTool({ name: 'update_check', arguments: { checkId: 'a', steps: [{ action: 'click', failureMode: 'continue' }] } });
  assert.equal(invalid.isError, true);
  assert.equal(requests, 1);
});

test('suite creation and patches forward concurrency, reuse and explicit resets without injecting defaults', async t => {
  const optimization = { maxConcurrency: 2, reuse: 'PAGE', resourceGroups: { a: 'one', b: 'two' } };
  const { client, server } = await connectedClient(async (url, init) => {
    assert.equal(new URL(String(url)).pathname, init?.method === 'POST' ? '/projects/p/suites' : '/suites/s');
    return Response.json(JSON.parse(String(init?.body)));
  });
  t.after(async () => { await client.close(); await server.close(); });
  const created = await client.callTool({ name: 'create_suite', arguments: { projectId: 'p', name: 'suite', checkIds: ['a', 'b'], optimization } });
  assert.deepEqual(JSON.parse(firstText(created)).executionConfig.optimization, optimization);
  for (const patch of [{ maxConcurrency: 4 }, { reuse: 'BROWSER' }, { resourceGroups: {} }, null]) {
    const response = await client.callTool({ name: 'update_suite_optimization', arguments: { suiteId: 's', optimization: patch } });
    assert.deepEqual(JSON.parse(firstText(response)), { executionConfig: { optimization: patch } });
  }
});

test('run results preserve soft failure evidence, later steps and actual page reuse', async t => {
  const executionMetrics = { concurrencyLimit: 2, requestedReuse: 'PAGE', actualReuse: 'PAGE', pagesCreated: 0 };
  const stepResults = [
    { index: 0, action: 'assertText', status: 'failed', expected: 'A', actual: 'B', failureMode: 'continue', continued: true },
    { index: 1, action: 'assertVisible', status: 'passed' }
  ];
  const { client, server } = await connectedClient(async () => Response.json({ id: 'r', status: 'FAILED', stepResults, executionMetrics }));
  t.after(async () => { await client.close(); await server.close(); });
  const run = JSON.parse(firstText(await client.callTool({ name: 'get_run_results', arguments: { runId: 'r' } })));
  assert.equal(run.status, 'FAILED');
  assert.deepEqual(run.stepResults, stepResults);
  assert.deepEqual(run.executionMetrics, executionMetrics);
});

test('agents create individual modules without changing checks or suites', async () => {
  const calls: unknown[] = [];
  const { client, server } = await connectedClient(async (input, init) => {
    calls.push([new URL(String(input)).pathname, init?.method, JSON.parse(String(init?.body))]);
    return Response.json({ id: 'new' });
  });
  try {
    await client.callTool({ name: 'create_check_module', arguments: { projectId: 'p', name: 'Desk' } });
    await client.callTool({ name: 'create_check_module', arguments: { projectId: 'p', name: 'Notes', parentId: 'new' } });
    assert.deepEqual(calls, [
      ['/projects/p/catalog/modules', 'POST', { name: 'Desk', parentId: null }],
      ['/projects/p/catalog/modules', 'POST', { name: 'Notes', parentId: 'new' }],
    ]);
  } finally {
    await client.close();
    await server.close();
  }
});

test('preflight tools forward typed actions and report mismatches as tool errors', async t => {
  const sessionId = 'e8123a58-b00b-46cb-862f-e8bde37115a9';
  const tabId = 'bf0b4c73-30a1-4b4f-a932-ffbf77779621';
  const selector = 'page.locator("#case")';
  const calls: unknown[] = [];
  const { client, server } = await connectedClient(async (url, init) => {
    assert.equal(new URL(String(url)).pathname, '/browser-sessions/' + sessionId + '/preflight');
    assert.equal(init?.method, 'POST');
    const body = JSON.parse(String(init?.body));
    calls.push(body);
    return Response.json(body.action.operation === 'assert' ? { passed: false, actual: 'pending' } : { id: sessionId });
  });
  t.after(async () => { await client.close(); await server.close(); });
  const invoke = (operation: string, fields: object) => client.callTool({
    name: 'browser_' + operation, arguments: { sessionId, projectId: 'p', ...fields }
  });
  const file = { selector, fileName: 'case.txt', contentBase64: 'YQ==' };
  assert.equal((await invoke('upload_file', file)).isError, true);
  assert.equal((await invoke('close_tab', { tabId: 'invalid' })).isError, true);
  assert.equal(calls.length, 0);
  for (const [operation, fields] of Object.entries({
    export_steps: {}, replay_steps: { steps: [{ action: 'hover', selector }] },
    validate_steps: { steps: [{ action: 'switchFrame', selector }, { action: 'switchTab', value: '1' }] },
    capture_value: { selector, captureSource: 'text', saveAs: 'RESULT' },
    wait_for_response: { urlContains: '/items', status: 200 }, wait_for_url: { urlContains: '/items' },
    handle_dialog: { decision: 'dismiss' }, switch_frame: { selector },
    press: { key: 'Control+A' }, hover: { selector }, scroll: { selector, deltaY: 20 },
    upload_file: { ...file, confirmedSideEffect: true }, download: { selector },
    list_tabs: {}, switch_tab: { tabId }, close_tab: { tabId }, get_text: { selector },
    assert: { selector, assertion: 'assertText', expected: 'approved' }, inspect_selector: { selector }
  })) {
    const response = await invoke(operation, fields);
    assert.deepEqual(calls.at(-1), { projectId: 'p', action: { operation, ...fields } });
    assert.equal(Boolean(response.isError), operation === 'assert');
    if (operation === 'assert') assert.equal(JSON.parse(firstText(response)).actual, 'pending');
  }
});

test('browser MCP calls are forwarded to the authenticated backend and preserve actual action records', async () => {
  const calls: Array<{ path: string; method: string; body: unknown }> = [];
  const { client, server } = await connectedClient(async (input, init) => {
    const path = new URL(String(input)).pathname;
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    calls.push({ path, method: init?.method ?? 'GET', body });
    return Response.json({ id: 'session-1', url: 'https://example.test/', title: 'Example', actions: [{ action: 'click', selector: "page.getByRole('link', { name: 'More information' })" }], snapshot: 'page content', untrustedPageContent: true });
  });
  const response = await client.callTool({ name: 'browser_click', arguments: { projectId: 'project-1', sessionId: 'e8123a58-b00b-46cb-862f-e8bde37115a9', selector: "page.getByRole('link', { name: 'More information' })" } });
  assert.equal(response.isError, undefined);
  assert.equal(calls[0].path, '/browser-sessions/e8123a58-b00b-46cb-862f-e8bde37115a9/click');
  assert.equal(calls[0].method, 'POST');
  assert.equal((calls[0].body as Record<string, unknown>).projectId, 'project-1');
  assert.match(firstText(response), /untrustedPageContent/);
  await client.close();
  await server.close();
});

test('list_projects forwards the user API token and returns a safe project summary', async () => {
  let requestUrl = '';
  let authorization = '';
  const { client, server } = await connectedClient(async (input, init) => {
    requestUrl = String(input);
    authorization = new Headers(init?.headers).get('authorization') ?? '';
    return Response.json([{ id: 'p1', name: 'Demo', currentUserRole: 'VIEWER', tests: [{ id: 'secret-check' }], summary: { checksCount: 1 } }]);
  });
  const response = await client.callTool({ name: 'list_projects', arguments: {} });
  assert.equal(requestUrl, 'http://wrighttest.test/projects');
  assert.equal(authorization, 'Bearer wtm_unit-test-token-not-real');
  assert.match(firstText(response), /"id":"p1"/);
  assert.doesNotMatch(firstText(response), /secret-check/);
  await client.close();
  await server.close();
});

test('create_check delegates to the API and returns its sanitized check payload', async () => {
  let received: unknown;
  const databaseStep = {
    action: 'executeSql', databaseConnectionId: 'db-1',
    sql: 'SELECT status FROM orders WHERE id = :id', parameters: { id: '{{ORDER_ID}}' },
    assertion: { type: 'columnEquals', column: 'status', expected: 'pending' }
  };
  const { client, server } = await connectedClient(async (_input, init) => {
    received = JSON.parse(String(init?.body));
    return Response.json({ id: 'check-1', projectId: 'project-1', name: 'Landing', url: 'https://example.test', steps: [databaseStep] }, { status: 201 });
  });
  const response = await client.callTool({
    name: 'create_check',
    arguments: { projectId: 'project-1', name: 'Landing', url: 'https://example.test', steps: [databaseStep] }
  });
  assert.deepEqual(received, { name: 'Landing', url: 'https://example.test', steps: [databaseStep] });
  assert.equal(response.isError, undefined);
  await client.close();
  await server.close();
});

test('create_check accepts Generate Test Data steps without a dedicated MCP generator tool', async () => {
  const generatedStep = { action: 'generateData', generator: 'username', saveAs: 'USERNAME', generatorOptions: { prefix: 'qa_', length: 16 } };
  let received: unknown;
  const { client, server } = await connectedClient(async (_input, init) => {
    received = JSON.parse(String(init?.body));
    return Response.json({ id: 'check-1', projectId: 'project-1', name: 'Generated user', url: 'https://example.test', steps: [generatedStep] }, { status: 201 });
  });
  const response = await client.callTool({ name: 'create_check', arguments: { projectId: 'project-1', name: 'Generated user', url: 'https://example.test', steps: [generatedStep] } });
  assert.equal(response.isError, undefined);
  assert.deepEqual((received as Record<string, unknown>).steps, [generatedStep]);
  await client.close();
  await server.close();
});

test('create_check accepts browser Capture Value steps through the existing tool', async () => {
  const captureStep = { action: 'captureValue', captureSource: 'text', selector: "page.getByTestId('account-id')", saveAs: 'ACCOUNT_ID' };
  let received: unknown;
  const { client, server } = await connectedClient(async (_input, init) => {
    received = JSON.parse(String(init?.body));
    return Response.json({ id: 'check-capture', projectId: 'project-1', name: 'Capture account ID', url: 'https://example.test', steps: [captureStep] }, { status: 201 });
  });
  const response = await client.callTool({ name: 'create_check', arguments: { projectId: 'project-1', name: 'Capture account ID', url: 'https://example.test', steps: [captureStep] } });
  assert.equal(response.isError, undefined);
  assert.deepEqual((received as Record<string, unknown>).steps, [captureStep]);
  await client.close();
  await server.close();
});

test('create_check forwards HTTP requests, assertions, and captures through the existing tool', async () => {
  const httpStep = {
    action: 'httpRequest',
    http: {
      method: 'POST', url: 'https://api.example.test/users',
      auth: { type: 'bearer', token: '{{API_TOKEN}}' },
      body: { type: 'json', value: '{"name":"{{USERNAME}}"}' },
      assertions: [{ type: 'statusEquals', expected: 201 }, { type: 'jsonPathType', path: '$.id', expectedType: 'number' }],
      capture: [{ source: 'jsonPath', path: '$.id', saveAs: 'USER_ID' }]
    }
  };
  let received: unknown;
  const { client, server } = await connectedClient(async (_input, init) => {
    received = JSON.parse(String(init?.body));
    return Response.json({ id: 'check-http', projectId: 'project-1', name: 'Create user via API', url: 'https://api.example.test/', steps: [httpStep] }, { status: 201 });
  });
  const response = await client.callTool({ name: 'create_check', arguments: { projectId: 'project-1', name: 'Create user via API', url: 'https://api.example.test/', steps: [httpStep] } });
  assert.equal(response.isError, undefined);
  assert.deepEqual((received as Record<string, unknown>).steps, [httpStep]);
  await client.close();
  await server.close();
});

test('update_check accepts and forwards a partial patch', async () => {
  let requestPath = '';
  let requestMethod = '';
  let requestBody: unknown;
  const { client, server } = await connectedClient(async (input, init) => {
    requestPath = new URL(String(input)).pathname;
    requestMethod = init?.method ?? 'GET';
    requestBody = JSON.parse(String(init?.body));
    return Response.json({ id: 'check-1', projectId: 'project-1', name: 'Renamed check', url: 'https://example.test', steps: [] });
  });
  const response = await client.callTool({
    name: 'update_check',
    arguments: { checkId: 'check-1', name: 'Renamed check' }
  });
  assert.equal(response.isError, undefined);
  assert.equal(requestPath, '/tests/check-1');
  assert.equal(requestMethod, 'PATCH');
  assert.deepEqual(requestBody, { name: 'Renamed check' });
  await client.close();
  await server.close();
});

test('permission failures are returned as MCP tool errors', async () => {
  const { client, server } = await connectedClient(async () => Response.json({ error: 'Forbidden' }, { status: 403 }));
  const response = await client.callTool({ name: 'create_project', arguments: { name: 'Not allowed for this user' } });
  assert.equal(response.isError, true);
  assert.match(firstText(response), /403/);
  await client.close();
  await server.close();
});

test('invalid tool arguments are rejected before reaching the backend', async () => {
  let called = false;
  const { client, server } = await connectedClient(async () => {
    called = true;
    return Response.json({ id: 'unexpected' });
  });
  const response = await client.callTool({ name: 'create_project', arguments: { name: '' } });
  assert.equal(response.isError, true);
  assert.equal(called, false);
  await client.close();
  await server.close();
});

test('run results mask environment and test-data secrets while preserving safe variable metadata', async () => {
  const { client, server } = await connectedClient(async () => Response.json({
    id: 'run-1', status: 'FAILED', durationMs: 400, error: 'Login rejected for secret-value',
    environment: { variables: { PASSWORD: 'secret-value' } },
    dataCaseVariables: { AUTH_CODE: 'code-12345' },
    stepResults: [{ index: 0, target: 'secret-value', status: 'failed', error: 'Unexpected code-12345' }],
    screenshots: ['run-1_step1_failed.png'], trace: { available: false, reason: 'No trace' }
  }));
  const response = await client.callTool({ name: 'get_run_results', arguments: { runId: 'run-1' } });
  const text = firstText(response);
  assert.doesNotMatch(text, /secret-value|code-12345/);
  assert.match(text, /"AUTH_CODE":"••••••"/);
  assert.match(text, /dataCaseVariables/);
  assert.match(text, /\[REDACTED\]/);
  await client.close();
  await server.close();
});

test('run results mask explicitly secret captured values and preserve non-secret captures', async () => {
  const { client, server } = await connectedClient(async () => Response.json({
    id: 'run-capture', status: 'PASSED',
    stepResults: [
      { index: 0, action: 'captureValue', status: 'passed', captured: { variableName: 'ACCOUNT_ID', source: 'text', type: 'string', secret: false, createdByStep: 1, value: 'account-42' } },
      { index: 1, action: 'captureValue', status: 'passed', captured: { variableName: 'SESSION_VALUE', source: 'input', type: 'string', secret: true, createdByStep: 2, value: 'private-session-value' } }
    ],
    screenshots: ['/api/artifacts?ticket=captured-shot'],
    trace: { available: true, downloadUrl: '/api/artifacts?ticket=captured-trace' },
    artifactPageBase: 'https://wrighttest.test/runs/run-capture/artifacts/'
  }));
  const response = await client.callTool({ name: 'get_run_results', arguments: { runId: 'run-capture' } });
  const text = firstText(response);
  assert.match(text, /account-42/);
  assert.doesNotMatch(text, /private-session-value/);
  assert.match(text, /"SESSION_VALUE"/);
  assert.match(text, /"secret":true/);
  assert.doesNotMatch(text, /captured-shot|captured-trace/);
  assert.match(text, /artifacts\/screenshot\/0/);
  assert.match(text, /artifacts\/viewer/);
  assert.match(text, /"available":true/);
  await client.close();
  await server.close();
});

test('run results expose only scoped artifact links and never filesystem artifact names', async () => {
  const { client, server } = await connectedClient(async () => Response.json({
    id: 'run-artifact', status: 'PASSED', screenshots: ['/api/artifacts?ticket=scoped-short-ticket'], screenshotIndices: [3],
    artifactPageBase: 'https://wrighttest.test/runs/run-artifact/artifacts/',
    trace: {
      available: true,
      downloadUrl: '/api/artifacts?ticket=scoped-trace-ticket',
      viewerUrl: '/trace-viewer/?trace=%2Fapi%2Fartifacts%3Fticket%3Dscoped-trace-ticket'
    },
    tracePath: '/srv/wrighttest/traces/private-run.zip'
  }));
  const response = await client.callTool({ name: 'get_run_results', arguments: { runId: 'run-artifact' } });
  const text = firstText(response);
  assert.doesNotMatch(text, /scoped-short-ticket|scoped-trace-ticket/);
  assert.match(text, /artifacts\/screenshot\/3/);
  assert.doesNotMatch(text, /private-run\.zip|\/srv\/wrighttest/);
  await client.close();
  await server.close();
});

test('run results never expose generated secret values even if a backend payload contains one', async () => {
  const { client, server } = await connectedClient(async () => Response.json({
    id: 'run-2', status: 'PASSED',
    stepResults: [{ index: 0, action: 'generateData', status: 'passed', durationMs: 1, error: null, generated: { variableName: 'PASSWORD', generator: 'password', secret: false, value: 'synthetic-secret-value' } }]
  }));
  const response = await client.callTool({ name: 'get_run_results', arguments: { runId: 'run-2' } });
  const text = firstText(response);
  assert.doesNotMatch(text, /synthetic-secret-value/);
  assert.match(text, /"secret":true/);
  assert.match(text, /"available":false/);
  await client.close();
  await server.close();
});

test('backend connection failures do not expose the configured API token', async () => {
  const { client, server } = await connectedClient(async () => { throw new Error('fetch failed'); });
  const response = await client.callTool({ name: 'list_projects', arguments: {} });
  const text = firstText(response);
  assert.equal(response.isError, true);
  assert.doesNotMatch(text, /unit-test-token/);
  await client.close();
  await server.close();
});
