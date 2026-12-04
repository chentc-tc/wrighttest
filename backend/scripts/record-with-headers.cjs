// Playwright's CLI cannot scope headers by origin. Use its recorder on an
// initialized Chromium context. Keep the input pipe open for Docker stop.
const { chromium } = require('playwright');
const { createInterface } = require('node:readline');
const { newProjectPage } = require('./site-headers.cjs');

const input = createInterface({ input:process.stdin });
let browser;
let stopping = false;
async function stop() {
  stopping = true;
  await browser?.close().catch(() => {});
  input.close();
  process.stdin.destroy();
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
input.once('close', () => { if (!stopping) void stop(); });
input.once('line', line => {
  start(JSON.parse(line)).catch(async () => {
    console.error('Could not start the project browser recorder.');
    process.exitCode = 1;
    await stop();
  });
});

async function start({ url, headers, outputFile, deviceConfig, device, storageState }) {
  const launchOptions = { headless:false };
  browser = await chromium.launch(launchOptions);
  if (stopping) return stop();
  browser.once('disconnected', () => { input.close(); process.stdin.destroy(); });
  const contextOptions = { ...deviceConfig, serviceWorkers:'block' };
  const context = await browser.newContext({ ...contextOptions, storageState });
  // Same recorder API as the pinned Playwright codegen CLI. Never include
  // header values or authentication state in generated source.
  await context._enableRecorder({
    language:'playwright-test', launchOptions, contextOptions, device,
    mode:'recording', outputFile, handleSIGINT:false
  });
  const page = await newProjectPage(context, headers);
  page.on('close', () => { if (!context.pages().length) void stop(); });
  await page.goto(url, { waitUntil:'domcontentloaded' });
}
