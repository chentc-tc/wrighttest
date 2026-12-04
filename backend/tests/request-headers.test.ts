import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { launchChromium } from '../src/utils/browser';
import { newProjectPage } from '../src/services/request-headers';

test('request headers are applied per HTTP hop, including reload, XHR, frames and redirects', async t => {
  const hits: string[][] = [];
  async function site() {
    const server = createServer((req, res) => {
      const url = new URL(req.url!, 'http://' + req.headers.host);
      hits.push([url.origin, url.pathname, String(req.headers['x-fixture'] ?? ''), String(req.headers['x-second'] ?? '')]);
      const target = url.searchParams.get('redirect');
      if (target) res.writeHead(302, { Location:target });
      else res.writeHead(200, {'Content-Type':'text/html','Cache-Control':'no-store'});
      res.end('<p>OK</p>');
    });
    await new Promise<void>(resolve => server.listen(0,'127.0.0.1',resolve));
    t.after(() => { server.close(); server.closeAllConnections(); });
    return 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  }
  const a = await site(), b = await site(), c = await site();
  const browser = await launchChromium();
  t.after(() => browser.close());
  for (const routed of [false, true]) {
    hits.length = 0;
    const context = await browser.newContext({serviceWorkers:'block'});
    if (routed) await context.route('**/*', route => route.continue());
    const page = await newProjectPage(context, [
      {origin:a, name:'X-Fixture', value:'one'}, {origin:a, name:'X-Second', value:'two'},
      {origin:c, name:'X-Fixture', value:'three'}
    ]);
    await page.goto(a+'/first');
    await page.reload();
    await page.evaluate(async other => {
      await fetch('/api',{headers:{'X-Fixture':'original'}});
      const frame = document.createElement('iframe');
      frame.src = other + '/resource';
      await new Promise<void>(resolve => { frame.onload = () => resolve(); document.body.append(frame); });
    }, b);
    await page.goto(a+'/out?redirect='+encodeURIComponent(b+'/other'));
    await page.goto(b+'/in?redirect='+encodeURIComponent(a+'/again'));
    await page.goto(a+'/change?redirect='+encodeURIComponent(c+'/third'));
    assert.equal(hits.filter(h => h[1] === '/first').length, 2);
    for (const path of ['/api','/resource','/other','/again','/third']) assert.ok(hits.some(h=>h[1]===path),path);
    for (const [origin,path,first,second] of hits) {
      assert.deepEqual([first,second],origin === a ? ['one','two'] : origin === c ? ['three',''] : ['',''],path);
    }
    await context.close();
  }
});
