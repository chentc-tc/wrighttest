import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createWrightTestHttpServer } from '../src/http.js';

const editorToken = `wtm_${'a'.repeat(43)}`;
const viewerToken = `wtm_${'b'.repeat(43)}`;

async function listen(server: Server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return `http://127.0.0.1:${address.port}`;
}

test('remote agents create, inspect, and list checks using their own WrightTest permissions', async (t) => {
  const activeTokens = new Set([editorToken, viewerToken]);
  const savedChecks: Record<string, unknown>[] = [];
  const backend = createServer(async (request, response) => {
    const token = request.headers.authorization?.slice('Bearer '.length) ?? '';
    let status = 200;
    let body: unknown;
    if (!activeTokens.has(token)) {
      status = 401;
      body = { error: 'Unauthorized' };
    } else if (request.url === '/auth/me') {
      body = { userId: token === editorToken ? 'editor' : 'viewer' };
    } else if (request.method === 'GET' && request.url === '/projects/project-1/tests') {
      body = savedChecks;
    } else if (request.method === 'GET' && request.url === '/tests/check-1') {
      body = savedChecks[0];
    } else if (request.method === 'POST' && request.url === '/projects/project-1/tests' && token === editorToken) {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      body = { ...JSON.parse(Buffer.concat(chunks).toString('utf8')), id: 'check-1', projectId: 'project-1' };
      savedChecks.push(body as Record<string, unknown>);
      status = 201;
    } else {
      status = 403;
      body = { error: 'Forbidden' };
    }
    response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
  });
  t.after(() => backend.close());
  const backendUrl = await listen(backend);

  const server = createWrightTestHttpServer({ backendUrl, publicUrl: new URL('https://wrighttest.example/mcp') });
  t.after(() => server.close());
  const endpoint = new URL('/mcp', await listen(server));

  const post = (bearer?: string, origin?: string) => fetch(endpoint, {
    method: 'POST',
    headers: { ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}), ...(origin ? { Origin: origin } : {}) }
  });
  const anonymous = await post();
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.headers.get('www-authenticate'), 'Bearer');
  await anonymous.body?.cancel();
  for (const badToken of ['invalid-token', `wtm_${'c'.repeat(43)}`]) {
    const response = await post(badToken);
    assert.equal(response.status, 401);
    await response.body?.cancel();
  }
  const deniedOrigin = await post(editorToken, 'https://unknown.example');
  assert.equal(deniedOrigin.status, 403);
  await deniedOrigin.body?.cancel();
  const stream = await fetch(endpoint, { headers: { Accept: 'text/event-stream' } });
  assert.equal(stream.status, 405);
  await stream.body?.cancel();

  async function connect(token: string) {
    const client = new Client({ name: 'wrighttest-http-smoke', version: '0.1.0' });
    t.after(() => client.close());
    await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    return client;
  }

  const [editor, viewer] = await Promise.all([connect(editorToken), connect(viewerToken)]);
  const tools = await editor.listTools();
  assert.equal(tools.tools.length, 32);
  assert.ok(tools.tools.some(tool => tool.name === 'create_check'));
  assert.equal(tools.tools.find(tool => tool.name === 'get_check')?.annotations?.readOnlyHint, true);
  const input = { projectId: 'project-1', name: 'Page title', url: 'https://example.com' };
  const [created, denied] = await Promise.all([
    editor.callTool({ name: 'create_check', arguments: input }),
    viewer.callTool({ name: 'create_check', arguments: input }),
  ]);
  assert.deepEqual(created.structuredContent, { id: 'check-1', ...input });
  assert.equal(denied.isError, true);
  assert.equal(savedChecks.length, 1);
  const inspected = await viewer.callTool({ name: 'get_check', arguments: { checkId: 'check-1' } });
  assert.deepEqual(inspected.structuredContent, created.structuredContent);
  const listed = await viewer.callTool({ name: 'list_checks', arguments: { projectId: 'project-1' } });
  assert.deepEqual(listed.structuredContent, { result: [{ id: 'check-1', ...input, stepsCount: 0 }] });

  activeTokens.delete(editorToken);
  await assert.rejects(editor.listTools(), /401|Unauthorized/i);
  assert.equal((await viewer.listTools()).tools.length, 32);
});
