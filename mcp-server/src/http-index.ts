import { createWrightTestHttpServer } from './http.js';

function httpsUrl(value: string) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('Expected an HTTPS URL without credentials, query or fragment');
  }
  return url;
}

function required(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

try {
  const port = Number(required('WRIGHTTEST_MCP_PORT'));
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid MCP port');
  const publicUrl = httpsUrl(required('WRIGHTTEST_MCP_PUBLIC_URL'));
  if (publicUrl.pathname !== '/mcp') throw new Error('MCP public URL must end in /mcp');
  const allowedOrigins = (process.env.WRIGHTTEST_MCP_ALLOWED_ORIGINS ?? '').split(',').map(value => value.trim())
    .filter(Boolean).map(value => httpsUrl(value).origin);
  const server = createWrightTestHttpServer({ backendUrl: required('WRIGHTTEST_URL'), publicUrl, allowedOrigins });
  server.on('error', () => {
    console.error('WrightTest MCP HTTP could not start listening. Check the bind address and port.');
    process.exitCode = 1;
  });
  server.listen(port, process.env.WRIGHTTEST_MCP_HOST?.trim() || '127.0.0.1', () => {
    console.error('WrightTest MCP HTTP is listening.');
  });
} catch {
  console.error('WrightTest MCP HTTP configuration is invalid. Check WRIGHTTEST_URL and the WRIGHTTEST_MCP settings.');
  process.exitCode = 1;
}
