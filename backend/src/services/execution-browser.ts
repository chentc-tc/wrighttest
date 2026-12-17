import { casePayload, evidenceField } from './case-policy';
import { createHash } from 'node:crypto';
import { expect } from '@playwright/test';
import type { Request, Browser, BrowserContext, CDPSession, Page } from 'playwright';
import { launchChromium } from '../utils/browser';
import { resolveLocator } from '../utils/locator';
import type { ManagedTarget } from './run-execution';
import type { SiteHeader } from './request-headers';

const IDLE_MS = 20_000;
const MAX_POOLED_PROJECTS = 4;
const MAX_PARKED_PAGES = 8;
const MAX_CONTEXTS_PER_BROWSER = 8;
type BrowserSlot = { browser: Promise<Browser>; users: number; timer?: NodeJS.Timeout };
const browsers = new Map<string, BrowserSlot>();
const parked = new Map<string, { session: ManagedPage; runId: string; timer: NodeJS.Timeout }>();

export async function acquireBrowser(projectId: string, reuse: boolean, launch = launchChromium) {
  let slot = reuse ? browsers.get(projectId) : undefined;
  if (slot && slot.users >= MAX_CONTEXTS_PER_BROWSER) {
    const browser = await launch();
    return { browser, reused: false, release: () => browser.close() };
  }
  const reused = Boolean(slot);
  if (!slot && reuse && browsers.size < MAX_POOLED_PROJECTS) {
    slot = { browser: launch(), users: 0 };
    browsers.set(projectId, slot);
    const created = slot;
    const forget = () => { if (browsers.get(projectId) === created) browsers.delete(projectId); };
    void slot.browser.then(browser => browser.on('disconnected', forget), forget);
  }
  if (!slot) {
    const browser = await launch();
    return { browser, reused: false, release: () => browser.close() };
  }
  const entry = slot;
  clearTimeout(entry.timer);
  entry.users++;
  const browser = await entry.browser;
  let released = false;
  return {
    browser,
    reused,
    async release(destroy = false) {
      if (!released) entry.users--;
      if (released && !destroy) return;
      released = true;
      if (destroy) {
        if (browsers.get(projectId) === entry) browsers.delete(projectId);
        await browser.close();
      } else if (entry.users === 0) {
        entry.timer = setTimeout(() => {
          if (browsers.get(projectId) === entry) browsers.delete(projectId);
          void browser.close().catch(() => undefined);
        }, IDLE_MS);
        entry.timer.unref();
      }
    }
  };
}

export type BrowserHandle = Awaited<ReturnType<typeof acquireBrowser>>;

export function pageCompatibilityKey(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export class ResourceCleanError extends Error {}

export class ManagedPage {
  page!: Page;
  private cdp?: CDPSession;
  private storage?: string;
  private validatePermit?: () => Promise<void>;
  private writes = false;
  private parked = false;
  private navigating = false;
  private pendingWrites = new Set<Promise<void>>();
  private fault?: Error;
  private scopedHeaders: Record<string, string> = {};
  attemptedWrite = false;

  constructor(readonly context: BrowserContext, readonly browser: BrowserHandle, private target: ManagedTarget) {}

  private cookie?: string;
  private expectedMarker?: string;

  private async caseEvidence(path: string) {
    const url = new URL(this.target.url).origin + path;
    const response = await this.context.request.get(url, {
      headers: { 'cache-control': 'no-store' }, maxRedirects: 0, timeout: 4000
    });
    try {
      if (!response.ok() || response.headers()['set-cookie'] ||
          !/^application\/json(?:;|$)/i.test(response.headers()['content-type'] ?? '')) {
        throw new Error('Case evidence or immutable session unavailable.');
      }
      return await response.json() as unknown;
    } finally {
      await response.dispose();
    }
  }

  private async checkSession() {
    const state = await this.context.storageState({ indexedDB: true });
    const [cookie] = state.cookies;
    if (state.origins.length || state.cookies.length !== 1 || cookie.name !== this.target.policy?.cookie || !cookie.httpOnly ||
        cookie.domain !== new URL(this.target.url).hostname || cookie.path !== '/' ||
        !cookie.value || (cookie.expires > 0 && cookie.expires <= Date.now() / 1000) ||
        (this.cookie && this.cookie !== pageCompatibilityKey(cookie))) {
      throw new Error('Case session must use one immutable, host-scoped HttpOnly cookie.');
    }
    if (this.page && this.page.url() === this.target.url &&
        await this.page.evaluate(() => sessionStorage.length > 0)) {
      throw new Error('Unexpected case session storage.');
    }
    this.cookie = pageCompatibilityKey(cookie);
  }

  private async caseRequest(request: Request, url: URL, write: boolean) {
    const { id, policy } = this.target;
    if (!policy || this.fault || (write && this.pendingWrites.size > 1) || url.username || url.password ||
        request.headers().authorization || request.headers()['x-http-method-override']) {
      throw new Error('Unsupported case request.');
    }
    const path = url.pathname + url.search;
    if (!write) {
      const pagePath = this.target.url.split('#')[0];
      if (request.method() !== 'GET' || request.postDataBuffer() ||
          !(url.href === pagePath || path === policy.detail.path || path === policy.identity.path || policy.reads.includes(path))) {
        throw new Error('Unexpected case read.');
      }
      await this.checkSession();
      return this.context.request.get(url.href, { maxRedirects: 0, timeout: 15_000 });
    }
    if (!/^application\/json(?:;\s*charset=utf-8)?$/i.test(request.headers()['content-type'] ?? '')) {
      throw new Error('Expected JSON case request.');
    }
    const data = casePayload(policy, request.method(), path, request.postData() ?? '', id);
    await this.verifyIdentity();
    await this.verifyReadiness(false);
    await this.validatePermit?.();
    await this.checkSession();
    if (this.fault || !this.writes || this.parked) throw new Error('Case writes disabled.');
    this.attemptedWrite = true;
    return this.context.request.fetch(url.href, {
      method: request.method(), data, headers: { 'content-type': 'application/json' }, maxRedirects: 0, timeout: 15_000
    });
  }

  async initialize(headers: SiteHeader[]) {
    const origin = new URL(this.target.url).origin;
    if (this.target.caseIsolation) await this.checkSession();
    this.scopedHeaders = Object.fromEntries(headers.filter(rule => rule.origin === origin).map(rule => [rule.name.toLowerCase(), rule.value]));
    await this.context.routeWebSocket('**/*', ws => {
      if (this.target.caseIsolation) this.fault ??= new Error('Case sockets are unavailable.');
      void ws.close().catch(() => undefined);
    });
    await this.context.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const write = !['GET', 'HEAD', 'OPTIONS'].includes(request.method());
      const expectedNavigation = this.navigating && url.href === (this.target.caseIsolation ? this.target.url.split('#')[0] : this.target.url);
      const scopedWrite = this.writes && (Boolean(this.target.policy) || /^\/[A-Za-z0-9_/-]+$/.test(url.pathname) && !url.pathname.includes('//') &&
        (url.pathname === this.target.writePrefix || url.pathname.startsWith(this.target.writePrefix + '/')));
      if (this.parked || url.origin !== origin || (request.isNavigationRequest() && !expectedNavigation) || (write && !scopedWrite)) {
        if (!this.parked && (this.target.caseIsolation || write || request.isNavigationRequest())) this.fault ??= new Error('Browser request was outside the verified resource scope.');
        await route.abort().catch(() => undefined);
        return;
      }
      const forward = async () => {
        try {
          if (request.isNavigationRequest() || write) await this.validatePermit?.();
          if (write && !this.target.caseIsolation) this.attemptedWrite = true;
          // A redirect must never carry a write or navigation to an unverified target.
          const response = this.target.caseIsolation
            ? await this.caseRequest(request, url, write)
            : await route.fetch({ headers: { ...request.headers(), ...this.scopedHeaders }, maxRedirects: 0, timeout: 15_000 });
          try {
            if (this.target.caseIsolation && response.headers()['set-cookie']) throw new Error('Session rotation blocked.');
            if (response.status() >= 300 && response.status() < 400 && response.status() !== 304) {
              throw new Error('Redirects are unavailable in a resource-guarded Check.');
            }
            if (write && !response.ok()) this.fault ??= new Error('A resource write returned an unsuccessful response.');
            await route.fulfill({ response });
          } finally {
            await response.dispose();
          }
        } catch {
          if (this.target.caseIsolation || write || request.isNavigationRequest()) this.fault ??= new Error('Could not forward a verified resource request.');
          await route.abort().catch(() => undefined);
        }
      };
      const pending = forward();
      if (write) this.pendingWrites.add(pending);
      try {
        await pending;
      } finally {
        this.pendingWrites.delete(pending);
      }
    });
    this.page = await this.context.newPage();
  }

  async enter(validatePermit: () => Promise<void>) {
    this.validatePermit = validatePermit;
    if (this.parked) {
      await this.cdp!.send('Page.setWebLifecycleState', { state: 'active' });
      this.parked = false;
    }
  }

  async verifyIdentity() {
    if (this.fault) throw this.fault;
    if (this.page.url() !== this.target.url || this.context.pages().length !== 1 || this.page.frames().length !== 1) {
      throw new Error('Browser page is outside the verified target.');
    }
    if (this.target.policy?.detail.marker && !this.expectedMarker) await this.verifyReadiness(true);
    const marker = resolveLocator(this.page, this.target.identitySelector);
    await expect(marker).toBeVisible({ timeout: 4_000 });
    if ((await marker.textContent({ timeout: 1_000 }))?.trim() !== (this.expectedMarker ?? this.target.id)) {
      throw new Error('Page resource identity does not match the selected Test Data.');
    }
  }

  async navigate(timeout?: number) {
    this.navigating = true;
    try {
      await this.page.goto(this.target.url, { waitUntil: 'domcontentloaded', timeout: timeout ?? 30_000 });
    } finally {
      this.navigating = false;
    }
  }

  async verifyClean() {
    this.writes = false;
    await Promise.all(this.pendingWrites);
    await this.verifyIdentity();
    try {
      await expect(resolveLocator(this.page, this.target.cleanSelector)).toBeVisible({ timeout: 4_000 });
    } catch {
      throw new ResourceCleanError('The target resource did not reach its declared clean state.');
    }
    if (this.fault) throw this.fault;
    await this.verifyReadiness(true);
  }

  async verifyReadiness(requireClean: boolean) {
    if (this.target.policy) {
      const { identity, detail } = this.target.policy;
      await this.validatePermit?.();
      await this.checkSession();
      const user = await this.caseEvidence(identity.path);
      if (evidenceField(user, identity.account) !== this.target.accountId) throw new Error('Unexpected authenticated account.');
      const record = await this.caseEvidence(detail.path);
      if (evidenceField(record, detail.id) !== this.target.id) throw new Error('Unexpected canonical case.');
      if (detail.marker) {
        const marker = evidenceField(record, detail.marker);
        if (typeof marker !== 'string' || !marker.trim() || (this.expectedMarker && this.expectedMarker !== marker)) {
          throw new Error('Invalid or changed server case marker.');
        }
        this.expectedMarker = marker;
      }
      const state = evidenceField(record, detail.clean);
      if (state === undefined || (requireClean && state !== detail.cleanValue)) {
        throw new ResourceCleanError('Case did not reach the approved server state.');
      }
      await this.checkSession();
      return;
    }
    if (this.target.readinessUrl) {
      await this.validatePermit?.();
      const response = await this.context.request.get(this.target.readinessUrl, {
        headers: this.scopedHeaders, maxRedirects: 0, timeout: 4_000
      });
      try {
        if (!response.ok()) throw new Error('Resource readiness or authentication could not be verified.');
        const result = await response.json() as { resourceId?: string; accountId?: string; clean?: boolean };
        if (result.resourceId !== this.target.id || (this.target.accountId && result.accountId !== this.target.accountId)) {
          throw new Error('Readiness endpoint returned a different resource or account.');
        }
        if (requireClean && result.clean !== true) throw new ResourceCleanError('Readiness endpoint did not confirm clean state.');
      } finally {
        await response.dispose();
      }
    }
  }

  allowWrites() {
    this.writes = true;
  }

  async storageKey() {
    return pageCompatibilityKey({
      state: await this.context.storageState({ indexedDB: true }),
      session: await this.page.evaluate(() => Object.entries(sessionStorage).sort())
    });
  }

  async recordStorage() {
    this.storage = await this.storageKey();
  }

  async park() {
    if (this.fault || !this.storage || (await this.storageKey()) !== this.storage) return false;
    this.parked = true;
    this.validatePermit = undefined;
    this.cdp ??= await this.context.newCDPSession(this.page);
    await this.cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
    this.attemptedWrite = false;
    return true;
  }

  async close() {
    this.parked = true;
    this.writes = false;
    await Promise.all(this.pendingWrites);
    try {
      await this.context.close();
      await this.browser.release();
    } catch (error) {
      await this.browser.release(true).catch(() => undefined);
      throw error;
    }
  }
}

export async function takeParkedPage(key: string, previousRunId?: string) {
  const entry = parked.get(key);
  if (!entry) return;
  clearTimeout(entry.timer);
  parked.delete(key);
  if (entry.runId === previousRunId && entry.session.browser.browser.isConnected() && !entry.session.page.isClosed()) {
    return entry.session;
  }
  await entry.session.close().catch(() => undefined);
}

export async function keepParkedPage(key: string, runId: string, session: ManagedPage) {
  if (parked.size >= MAX_PARKED_PAGES || !(await session.park())) return false;
  const timer = setTimeout(() => {
    parked.delete(key);
    void session.close().catch(() => undefined);
  }, IDLE_MS);
  timer.unref();
  parked.set(key, { session, runId, timer });
  return true;
}

export async function closeExecutionBrowsers() {
  const pages = [...parked.values()];
  parked.clear();
  for (const { timer, session } of pages) {
    clearTimeout(timer);
    await session.close().catch(() => undefined);
  }
  const remaining = [...browsers.values()];
  browsers.clear();
  await Promise.all(remaining.map(async entry => {
    clearTimeout(entry.timer);
    await (await entry.browser).close();
  })).catch(() => undefined);
}
