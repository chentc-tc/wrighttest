import { createHash } from 'node:crypto';
import type { Browser } from 'playwright';
import { launchChromium } from '../utils/browser';

const IDLE_MS = 20_000;
const MAX_POOLED_PROJECTS = 4;
const MAX_CONTEXTS_PER_BROWSER = 8;
type BrowserSlot = { browser: Promise<Browser>; users: number; timer?: NodeJS.Timeout };
const browsers = new Map<string, BrowserSlot>();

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

export async function closeExecutionBrowsers() {
  const remaining = [...browsers.values()];
  browsers.clear();
  await Promise.all(remaining.map(async entry => {
    clearTimeout(entry.timer);
    await (await entry.browser).close();
  })).catch(() => undefined);
}
