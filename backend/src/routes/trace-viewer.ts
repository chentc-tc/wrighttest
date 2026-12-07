import type { FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import path from 'node:path';

export async function registerTraceViewer(app: FastifyInstance, origins: string[]) {
  const root = path.join(path.dirname(require.resolve('playwright-core/package.json')), 'lib/vite/traceViewer');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const bootstrap = html.replace(
    /<script type="module" crossorigin src="(\.\/index\.[\w-]+\.js)"><\/script>/,
    '<script defer data-native="$1" src="./wrighttest.js"></script>'
  );
  if (bootstrap === html) throw new Error('Unexpected Playwright trace viewer entry point');
  const backend = [path.resolve(__dirname, '../..'), path.resolve(__dirname, '../../..')]
    .find(dir => fs.existsSync(path.join(dir, 'trace-viewer.js')));
  if (!backend) throw new Error('Missing trace-viewer.js');
  const script = fs.readFileSync(path.join(backend, 'trace-viewer.js'));
  const zip = fs.readFileSync(path.resolve(path.dirname(require.resolve('fflate')), '../umd/index.js'));
  const policy = "frame-ancestors " + ["'self'", ...origins].join(' ');
  for (const prefix of ['/trace-viewer/', '/api/trace-viewer/']) {
    app.get(prefix.slice(0, -1), async (req, reply) => {
      const query = req.url.indexOf('?');
      return reply.redirect(prefix + (query < 0 ? '' : req.url.slice(query)), 302);
    });
    for (const suffix of ['', 'index.html']) {
      app.get(prefix + suffix, async (_, reply) => reply
        .header('Content-Security-Policy', policy)
        .header('Referrer-Policy', 'no-referrer')
        .header('Cache-Control', 'no-store')
        .type('text/html; charset=utf-8').send(bootstrap));
    }
    app.get(prefix + 'wrighttest.js', async (_, reply) => reply.type('application/javascript').send(script));
    app.get(prefix + 'fflate.js', async (_, reply) => reply.type('application/javascript').send(zip));
    await app.register(fastifyStatic, {
      root, prefix, decorateReply: false, redirect: false,
      setHeaders: res => res.raw.setHeader('Content-Security-Policy', policy)
    });
  }
}
