import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { WrightTestApi } from './api.js';
import { createWrightTestServer } from './server.js';

function requiredEnvironment(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

async function main() {
  const api = new WrightTestApi(
    requiredEnvironment('WRIGHTTEST_URL'),
    requiredEnvironment('WRIGHTTEST_API_TOKEN')
  );
  const server = createWrightTestServer(api);
  await server.connect(new StdioServerTransport());
}

main().catch(() => {
  // Keep stdout reserved for MCP JSON-RPC messages and never log credentials.
  console.error('WrightTest MCP server failed to start. Check WRIGHTTEST_URL and WRIGHTTEST_API_TOKEN.');
  process.exitCode = 1;
});
