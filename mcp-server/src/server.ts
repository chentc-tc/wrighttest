import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WrightTestApi } from './api.js';
import { registerBrowserTools } from './browser-tools.js';
import { registerWrightTestTools } from './tools.js';

export function createWrightTestServer(api: WrightTestApi) {
  const server = new McpServer({ name: 'wrighttest', version: '0.1.0' }, { maxToolInputElements: 10_000 });
  registerWrightTestTools(server, api);
  registerBrowserTools(server, api);
  return server;
}
