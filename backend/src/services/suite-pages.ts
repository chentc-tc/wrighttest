import type { CDPSession, Page } from 'playwright';
import type { BrowserHandle } from './execution-browser';

const MAX_PARKED_PAGES = 16;
export type SessionPage = { page: Page; browser: BrowserHandle };
type Parked = SessionPage & { nextOrder: number; fingerprint: string; timer: NodeJS.Timeout; cdp: CDPSession };
const parked = new Map<string, Parked>();

async function dispose(entry: Parked) {
  clearTimeout(entry.timer);
  await entry.page.context().close().catch(() => undefined);
  await entry.browser.release().catch(() => undefined);
}

export async function discardPage(key: string) {
  const entry = parked.get(key);
  if (!entry) return;
  parked.delete(key);
  await dispose(entry);
}

export function parkedKeys() { return [...parked.keys()]; }

export async function takeSuitePage(key: string, fingerprint: string, order: number): Promise<SessionPage | undefined> {
  const entry = parked.get(key);
  if (!entry) return;
  parked.delete(key);
  clearTimeout(entry.timer);
  if (entry.fingerprint === fingerprint && entry.nextOrder === order &&
      entry.browser.browser.isConnected() && !entry.page.isClosed()) {
    try {
      await entry.cdp.send('Page.setWebLifecycleState', { state: 'active' });
      await entry.cdp.detach();
      await entry.page.evaluate(() => document.readyState);
      return { page: entry.page, browser: entry.browser };
    } catch { /* A dead tab is replaced on demand. */ }
  }
  await dispose(entry);
}

export async function keepSuitePage(key: string, fingerprint: string, nextOrder: number,
  session: SessionPage, idleSeconds = 300) {
  const { page } = session;
  if (parked.size >= MAX_PARKED_PAGES || page.isClosed() || page.context().pages().length !== 1) return false;
  try {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
    if (parked.has(key) || parked.size >= MAX_PARKED_PAGES) return false;
    const timer = setTimeout(() => { void discardPage(key); }, idleSeconds * 1000);
    timer.unref();
    parked.set(key, { ...session, fingerprint, nextOrder, cdp, timer });
    return true;
  } catch { return false; }
}
