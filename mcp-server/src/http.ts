import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { WrightTestApi, WrightTestApiError } from './api.js';
import { createWrightTestServer } from './server.js';

type Options = {
  backendUrl: string;
  publicUrl: URL;
  allowedOrigins?: string[];
};

function sendJson(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
}

export function createWrightTestHttpServer({ backendUrl, publicUrl, allowedOrigins = [] }: Options) {
  // Validate the deployment's fixed backend URL before accepting requests.
  new WrightTestApi(backendUrl, '');
  const allowed = new Set([publicUrl.origin, ...allowedOrigins]);

  function unauthorized(response: ServerResponse) {
    response.setHeader('WWW-Authenticate', 'Bearer');
    sendJson(response, 401, { error: 'Unauthorized' });
  }

  async function handle(request: IncomingMessage, response: ServerResponse) {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Vary', 'Origin');
    const origin = request.headers.origin;
    if (origin !== undefined && !allowed.has(origin)) {
      return sendJson(response, 403, { error: 'Origin not allowed' });
    }
    if (origin) {
      response.setHeader('Access-Control-Allow-Origin', origin);
      response.setHeader('Access-Control-Expose-Headers', 'WWW-Authenticate');
    }

    const path = request.url?.split('?', 1)[0];
    if (path !== publicUrl.pathname) {
      return sendJson(response, 404, { error: 'Not found' });
    }
    if (request.method === 'OPTIONS') {
      response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, MCP-Protocol-Version, Last-Event-ID');
      return response.writeHead(204).end();
    }
    if (request.method !== 'POST') {
      response.setHeader('Allow', 'POST, OPTIONS');
      return sendJson(response, 405, { error: 'Method not allowed' });
    }

    const token = request.headers.authorization?.match(/^Bearer +(\S+)$/i)?.[1];
    if (!token || !/^wtm_[A-Za-z0-9_-]{43}$/.test(token)) return unauthorized(response);
    const api = new WrightTestApi(backendUrl, token, fetch, publicUrl.origin);
    try {
      await api.request('/auth/me', { signal: AbortSignal.timeout(5000) });
    } catch (error) {
      if (error instanceof WrightTestApiError && error.status === 401) return unauthorized(response);
      throw error;
    }

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    const server = createWrightTestServer(api);
    response.once('close', () => void server.close().catch(() => {}));
    await server.connect(transport);
    await transport.handleRequest(request, response);
  }

  return createServer({ headersTimeout: 10_000, requestTimeout: 15_000 }, (request, response) => {
    void handle(request, response).catch(() => {
      if (response.destroyed) return;
      if (response.headersSent) response.destroy();
      else sendJson(response, 503, { error: 'WrightTest MCP service unavailable' });
    });
  });
}
