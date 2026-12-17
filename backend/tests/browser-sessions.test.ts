import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { after, test } from 'node:test';
import type { Browser, BrowserContext, LaunchOptions } from 'playwright';
import { BrowserSessionError, BrowserSessionManager, validateBrowserUrl } from '../src/services/browser-sessions';
import { isPublicAddress, PublicEgressProxy, resolvePublicAddress } from '../src/services/public-egress-proxy';
import redis from '../src/redis';
import { testQueuePrefix } from '../src/queue/queue';
import { testQueue } from '../src/queue/queue';

after(async () => {
  await testQueue.close().catch(() => undefined);
  redis.disconnect();
});

function fakeBrowserHarness(beforeNavigation?: () => Promise<void>) {
  const contexts: Array<{ closed: boolean; page: FakePage }> = [];
  const browser = {
    async newContext() {
      const page = new FakePage();
      page.beforeNavigation = beforeNavigation;
      const state = { closed: false, page };
      contexts.push(state);
      return {
        setDefaultTimeout() {},
        setDefaultNavigationTimeout() {},
        async route() {},
        on() {},
        async newCDPSession() {
          return {
            on(event:string, fn:typeof page.paused) { if (event === 'Fetch.requestPaused') page.paused = fn; },
            async send(method:string, params:{headers?:unknown}) {
              if (method === 'Fetch.continueRequest') page.sent.push(params.headers);
            }
          };
        },
        async newPage() { return page; },
        async close() { state.closed = true; }
      } as unknown as BrowserContext;
    },
    async close() {}
  } as unknown as Browser;
  return { contexts, launch: async (_options?: LaunchOptions) => browser };
}

class FakePage {
  beforeNavigation?: () => Promise<void>;
  private currentUrl = 'about:blank';
  sent: unknown[] = [];
  paused?: (event: {requestId:string;request:{url:string;headers:object}}) => Promise<void>;
  async goto(url: string) {
    await this.beforeNavigation?.();
    if (url.includes('broken')) throw new Error('navigation failed');
    await this.paused?.({requestId:'test',request:{url,headers:{}}});
    this.currentUrl = url;
  }
  url() { return this.currentUrl; }
  async title() { return 'Test page'; }
  getByLabel(label: string) { return this.locator(label); }
  getByRole(_role: string, options: { name?: string }) { return this.locator(options.name ?? ''); }
  locator(selector: string) {
    return {
      ariaSnapshot: async () => selector.includes('Delete account') ? '- button "Delete account"' : '- heading "Test page"\n- textbox "Search": value: secret form value',
      count: async () => selector.includes('Missing') ? 0 : selector.includes('Ambiguous') ? 2 : 1,
      waitFor: async () => {},
      click: async () => {},
      fill: async () => {},
      selectOption: async () => {},
      evaluate: async () => selector.includes('Password')
        ? 'password Password current-password'
        : selector.includes('Card number')
          ? 'text cardNumber'
          : 'text search'
    };
  }
}

test('browser URL validation rejects localhost, credentials, and private address literals', () => {
  assert.throws(() => validateBrowserUrl('http://localhost/admin'), /Private network/);
  assert.throws(() => validateBrowserUrl('http://127.0.0.1'), /Private network/);
  assert.throws(() => validateBrowserUrl('http://user:pass@example.com'), /HTTP\(S\)/);
  assert.equal(validateBrowserUrl('https://example.com/'), 'https://example.com/');
});

test('Node test processes use a queue prefix separate from the application worker', () => {
  assert.match(testQueuePrefix, /^wrighttest-test-/);
  assert.notEqual(testQueuePrefix, 'bull');
});

test('egress proxy classifies special IP ranges as non-public and refuses metadata IPs', async () => {
  for (const address of ['127.0.0.1', '10.0.0.1', '169.254.169.254', '192.168.0.1', '::1', 'fe80::1', '::ffff:127.0.0.1']) {
    assert.equal(isPublicAddress(address), false, `${address} must not be routable by the browser`);
  }
  assert.equal(isPublicAddress('1.1.1.1'), true);
  await assert.rejects(resolvePublicAddress('localhost'), /Private network/);
  await assert.rejects(resolvePublicAddress('169.254.169.254'), /Private network/);
});

test('egress proxy rejects private HTTP destinations at the socket boundary', async () => {
  const proxy = new PublicEgressProxy();
  const proxyAddress = new URL(await proxy.start());
  try {
    const status = await new Promise<number>((resolve, reject) => {
      const request = http.request({
        hostname: proxyAddress.hostname,
        port: Number(proxyAddress.port),
        path: 'http://169.254.169.254/latest/meta-data/',
        headers: { host: '169.254.169.254' }
      }, (response) => {
        response.resume();
        resolve(response.statusCode ?? 0);
      });
      request.once('error', reject);
      request.end();
    });
    assert.equal(status, 403);
  } finally {
    await proxy.close();
  }
});

test('egress proxy closes active client sockets during shutdown', async () => {
  const proxy = new PublicEgressProxy();
  const proxyAddress = new URL(await proxy.start());
  const client = net.createConnection({ host: proxyAddress.hostname, port: Number(proxyAddress.port) });
  try {
    await new Promise<void>((resolve, reject) => {
      client.once('connect', resolve);
      client.once('error', reject);
    });
    await proxy.close();
    if (!client.destroyed) await new Promise<void>((resolve) => client.once('close', () => resolve()));
    assert.equal(client.destroyed, true);
  } finally {
    client.destroy();
    await proxy.close();
  }
});

test('Agent session attaches project headers before first navigation and keeps them out of responses', async () => {
  const harness = fakeBrowserHarness();
  const manager = new BrowserSessionManager(harness.launch);
  try {
    const first = await manager.start('user', 'project', 'https://example.com', [
      {origin:'https://example.com',name:'X-Fixture',value:'demo-marker'}
    ]);
    const next = await manager.navigate(first.id,'user','project','https://example.org');
    assert.deepEqual(harness.contexts[0].page.sent, [[{name:'X-Fixture',value:'demo-marker'}],undefined]);
    assert.doesNotMatch(JSON.stringify([first,next]), /demo-marker/);
  } finally { await manager.closeAll(); }
});

test('sessions use separate contexts, redact form values, and enforce owner isolation', async () => {
  const harness = fakeBrowserHarness();
  const manager = new BrowserSessionManager(harness.launch);
  const first = await manager.start('user-a', 'project-a', 'https://example.com');
  const second = await manager.start('user-b', 'project-b', 'https://example.com');
  assert.notEqual(first.id, second.id);
  assert.equal(harness.contexts.length, 2);
  assert.notEqual(harness.contexts[0].page, harness.contexts[1].page);

  const snapshot = await manager.snapshot(first.id, 'user-a', 'project-a');
  assert.match(snapshot.snapshot, /value: \[redacted\]/);
  assert.doesNotMatch(snapshot.snapshot, /secret form value/);
  assert.equal(snapshot.untrustedPageContent, true);
  await assert.rejects(manager.snapshot(first.id, 'user-b', 'project-b'), (error: unknown) => error instanceof BrowserSessionError && error.statusCode === 403);

  await manager.close(first.id, 'user-a', 'project-a');
  assert.equal(harness.contexts[0].closed, true);
  assert.equal(manager.activeSessionCount, 1);
  await manager.closeAll();
  assert.equal(harness.contexts[1].closed, true);
  assert.equal(manager.activeSessionCount, 0);
});

test('idle session TTL closes its context and releases browser resources', async () => {
  const harness = fakeBrowserHarness();
  let now = Date.now();
  const manager = new BrowserSessionManager(harness.launch, () => now);
  const session = await manager.start('user-a', 'project-a', 'https://example.com');

  now += 5 * 60 * 1000;
  await manager.start('user-a', 'project-a', 'https://example.com');
  assert.equal(harness.contexts[0].closed, true);
  await assert.rejects(
    manager.snapshot(session.id, 'user-a', 'project-a'),
    /not found or expired/
  );
  await manager.closeAll();
});

test('sessions enforce per-user limits and block credential fields and unconfirmed destructive actions', async () => {
  const harness = fakeBrowserHarness();
  const manager = new BrowserSessionManager(harness.launch);
  const first = await manager.start('same-user', 'project-a', 'https://example.com');
  const second = await manager.start('same-user', 'project-a', 'https://example.com');
  await assert.rejects(manager.start('same-user', 'project-a', 'https://example.com'), (error: unknown) => error instanceof BrowserSessionError && error.statusCode === 429);
  await assert.rejects(manager.fill(first.id, 'same-user', 'project-a', "page.getByLabel('Password')", 'secret'), /credential fields is disabled/);
  await assert.rejects(manager.fill(first.id, 'same-user', 'project-a', "page.getByRole('textbox', { name: 'Card number' })", '4111111111111111'), /credential fields is disabled/);
  await assert.rejects(manager.select(first.id, 'same-user', 'project-a', "page.getByRole('textbox', { name: 'Card number' })", 'secret-choice'), /credential fields is disabled/);
  await assert.rejects(manager.click(first.id, 'same-user', 'project-a', "page.getByRole('button', { name: 'Delete account' })"), /explicit user confirmation/);
  await manager.click(first.id, 'same-user', 'project-a', "page.getByRole('button', { name: 'Delete account' })", true);
  assert.equal((await manager.snapshot(second.id, 'same-user', 'project-a')).actions.length, 1);
  await manager.closeAll();
});

test('missing and ambiguous locators fail clearly without recording a step or retrying', async () => {
  const harness = fakeBrowserHarness();
  const manager = new BrowserSessionManager(harness.launch);
  const session = await manager.start('user-a', 'project-a', 'https://example.com');

  await assert.rejects(
    manager.click(session.id, 'user-a', 'project-a', "page.getByRole('button', { name: 'Missing action' })"),
    /found 0/
  );
  await assert.rejects(
    manager.click(session.id, 'user-a', 'project-a', "page.getByRole('button', { name: 'Ambiguous action' })"),
    /found 2/
  );
  assert.deepEqual((await manager.snapshot(session.id, 'user-a', 'project-a')).actions, [{ action: 'goto', value: 'https://example.com/' }]);
  await manager.closeAll();
});

test('preflight quotas count each loading context once and honor updates across projects', async () => {
  let resume!: () => void;
  let entered!: () => void;
  const waiting = new Promise<void>(resolve => { resume = resolve; });
  const started = new Promise<void>(resolve => { entered = resolve; });
  let first = true;
  const harness = fakeBrowserHarness(async () => {
    if (!first) return;
    first = false;
    entered();
    await waiting;
  });
  const settings = { sessionLimit: 2, sessionUserLimit: 2, sessionIdleMinutes: 3, sessionMaxMinutes: 8, sessionRevision: 0 };
  const manager = new BrowserSessionManager(harness.launch, Date.now, async () => settings);
  const open = (user: string, project: string) => manager.start(user, project, 'https://example.com');
  const limited = (e: unknown) => e instanceof BrowserSessionError && e.statusCode === 429;
  const loading = open('a', 'first');
  try {
    await started;
    await open('a', 'second');
    await assert.rejects(open('b', 'first'), limited);
    settings.sessionLimit = 8;
    await assert.rejects(open('a', 'third'), limited);
    settings.sessionUserLimit = 8;
    await Promise.all(Array.from({ length: 6 }, () => open('a', 'third')));
    resume();
    const session = await loading;
    assert.equal(manager.activeSessionCount, 8);
    settings.sessionLimit = settings.sessionUserLimit = 1;
    await assert.rejects(open('b', 'first'), limited);
    await manager.snapshot(session.id, 'a', 'first');
    assert.equal(manager.activeSessionCount, 8);
  } finally {
    resume();
    await manager.closeAll();
  }
});

test('each preflight keeps its own idle timeout and absolute deadline', async () => {
  const harness = fakeBrowserHarness();
  let now = 0;
  const settings = { sessionLimit: 4, sessionUserLimit: 4, sessionIdleMinutes: 2, sessionMaxMinutes: 3, sessionRevision: 0 };
  const manager = new BrowserSessionManager(harness.launch, () => now, async () => settings);
  const open = () => manager.start('user', 'project', 'https://example.com');
  const touch = (id: string) => manager.snapshot(id, 'user', 'project');
  try {
    const active = await open();
    const idle = await open();
    settings.sessionIdleMinutes = 1;
    const recent = await open();
    now = 60_000;
    await assert.rejects(touch(recent.id), /expired/);
    await touch(active.id);
    now = 120_000;
    await assert.rejects(touch(idle.id), /expired/);
    await touch(active.id);
    now = 180_000;
    await assert.rejects(touch(active.id), /expired/);
  } finally {
    await manager.closeAll();
  }
});

test('failed startup closes its context and does not leave a live session', async () => {
  const harness = fakeBrowserHarness();
  const manager = new BrowserSessionManager(harness.launch);
  await assert.rejects(manager.start('user-a', 'project-a', 'https://broken.example'));
  assert.equal(manager.activeSessionCount, 0);
  assert.equal(harness.contexts[0].closed, true);
  await manager.closeAll();
});
