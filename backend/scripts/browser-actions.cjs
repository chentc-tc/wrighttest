const { createHash } = require('node:crypto');
const actions = new Set(['hover','scroll','uploadFile','download','switchTab','closeTab','waitForResponse','waitForURL','handleDialog','switchFrame']);

function validate(step) {
  const value = step.value || '';
  if (['hover','uploadFile','download'].includes(step.action) && !step.selector?.trim()) return 'Selector required';
  if (step.action === 'scroll' && (!/^-?\d{1,5},-?\d{1,5}$/.test(value) || !value.split(',').some(Number))) return 'Scroll requires nonzero x,y deltas';
  if (['switchTab','closeTab'].includes(step.action) && !/^\d{1,3}$/.test(value)) return 'Tab index must be zero based';
  if (step.action === 'uploadFile' && (!value || !step.fileName || /[/\\:\x00-\x1f]/.test(step.fileName) || /^\.{1,2}$/.test(step.fileName))) return 'Provide a plain file name and Base64 content or variable';
  if (step.action === 'download' && step.expected && !/^[a-f0-9]{64}$/i.test(step.expected)) return 'Expected SHA-256 must have 64 hex digits';
  if (['waitForResponse','waitForURL'].includes(step.action) && !value.trim()) return 'URL fragment required';
  if (step.action === 'waitForResponse' && step.expected && !/^[1-5]\d\d$/.test(step.expected)) return 'Expected HTTP status must be 100-599';
  if (step.action === 'handleDialog' && !['accept','dismiss'].includes(value)) return 'Choose accept or dismiss';
}

function createRuntime(context, resolve) {
  const history = [];
  const response = res => {
    let page;
    try { page = res.frame().page(); } catch { return; }
    history.push({ page, url: res.url(), status: res.status() });
    if (history.length > 150) history.shift();
  };
  context.on('response', response);
  let scope, pending;
  const raw = page => scope?.proxy === page ? scope.page : page;
  const scoped = page => scope?.page === page ? scope.proxy : page;
  const clear = () => {
    if (pending) pending.page.off('dialog', pending.listener);
    pending = undefined;
  };
  const finish = async () => {
    if (!pending) return;
    const dialog = pending;
    clear();
    if (!dialog.done) throw Error('Expected a browser dialog during the next action');
    if (!await dialog.done) throw Error('Could not handle the browser dialog');
  };
  async function run(target, step) {
    const issue = validate(step);
    if (issue) throw Error(issue);
    const page = raw(target);
    const timeout = step.options?.timeout ?? 10000;
    const value = step.value ?? '';
    const locator = step.selector ? resolve(scoped(page), step.selector) : null;
    switch (step.action) {
      case 'hover':
        await locator.hover({ timeout });
        return { hovered: true };
      case 'scroll': {
        const [x,y] = value.split(',').map(Number);
        return (locator || scoped(page).locator('html')).evaluate((node, args) => {
          const el = args.root ? node.ownerDocument.scrollingElement || node : node;
          const before = { x: el.scrollLeft, y: el.scrollTop };
          el.scrollBy({ left: args.x, top: args.y, behavior: 'instant' });
          return { before, after: { x: el.scrollLeft, y: el.scrollTop } };
        }, { x, y, root: !locator }, { timeout });
      }
      case 'uploadFile': {
        const buffer = Buffer.from(value, 'base64');
        if (buffer.length > 5 * 1024 * 1024 || buffer.toString('base64') !== value) throw Error('Expected Base64 data up to 5 MiB');
        if (!await locator.evaluate(el => el instanceof HTMLInputElement && el.type === 'file' && !el.webkitdirectory)) throw Error('A file input is required');
        await locator.setInputFiles({ name: step.fileName, mimeType: step.mimeType || 'application/octet-stream', buffer }, { timeout });
        return { fileName: step.fileName, bytes: buffer.length };
      }
      case 'download': {
        const [file] = await Promise.all([page.waitForEvent('download', { timeout }), locator.click({ timeout })]);
        const timer = setTimeout(() => { void file.cancel().catch(() => {}); }, timeout);
        try {
          const hash = createHash('sha256');
          let bytes = 0;
          for await (const chunk of await file.createReadStream()) {
            bytes += chunk.length;
            if (bytes > 20 * 1024 * 1024) throw Error('Download exceeds 20 MiB');
            hash.update(chunk);
          }
          const sha256 = hash.digest('hex');
          if (step.expected && sha256 !== step.expected.toLowerCase()) throw Error('Download SHA-256 mismatch');
          if (step.fileName && step.fileName !== file.suggestedFilename()) throw Error('Downloaded file name mismatch');
          return { fileName: file.suggestedFilename(), bytes, sha256 };
        } finally {
          clearTimeout(timer);
          await file.delete().catch(() => {});
        }
      }
      case 'switchTab':
      case 'closeTab': {
        const end = Date.now() + timeout;
        const tabs = () => context.pages().filter(p => !p.isClosed() && /^(https?:\/\/|data:|about:blank|$)/.test(p.url()));
        while (!tabs()[Number(value)] && Date.now() < end) await new Promise(done => setTimeout(done, 50));
        const tab = tabs()[Number(value)];
        if (!tab) throw Error('Tab not found');
        let active = tab;
        if (step.action === 'closeTab') {
          if (tabs().length < 2) throw Error('Cannot close the last tab');
          const opener = await tab.opener();
          await tab.close();
          active = tab !== page ? page : opener && !opener.isClosed() ? opener : tabs().at(-1);
        }
        scope = undefined;
        await active.bringToFront();
        return { page: active };
      }
      case 'switchFrame': {
        scope = undefined;
        if (!step.selector) return { page };
        const frameElement = resolve(page, step.selector);
        const handle = await frameElement.elementHandle({ timeout });
        const frame = await handle.contentFrame();
        await handle.dispose();
        if (!frame) throw Error('Select an iframe');
        const proxy = new Proxy(page, { get(target, key) {
          const owner = /^(locator|getBy\w+|mainFrame)$/.test(String(key)) ? frame : target;
          if (key === 'mainFrame') return () => frame;
          const val = owner[key];
          return typeof val === 'function' ? val.bind(owner) : val;
        } });
        scope = { page, proxy };
        return { page: proxy };
      }
      case 'waitForURL':
        await page.waitForURL(url => url.href.includes(value), { timeout, waitUntil: 'domcontentloaded' });
        return { matched: true };
      case 'waitForResponse': {
        const matches = r => r.page === page && r.url.includes(value) && (!step.expected || r.status === Number(step.expected));
        const end = Date.now() + timeout;
        for (;;) {
          const index = history.findIndex(matches);
          if (index >= 0) return { matched: true, status: history.splice(index, 1)[0].status };
          if (Date.now() >= end) throw Error('No matching response before timeout');
          await new Promise(done => setTimeout(done, 50));
        }
      }
      case 'handleDialog': {
        if (pending) throw Error('A dialog handler is already armed');
        const dialog = { page, listener: d => {
          dialog.done = (value === 'accept' ? d.accept(step.expected) : d.dismiss()).then(() => true, () => false);
        } };
        pending = dialog;
        page.once('dialog', dialog.listener);
        return { armed: true };
      }
      default: throw Error('Unsupported browser action');
    }
  }
  return { run, raw, scoped, finish, resetResponses: () => { history.length = 0; },
    dispose: () => { clear(); scope = undefined; history.length = 0; context.off?.('response', response); } };
}
module.exports = { actions, validate, createRuntime };
