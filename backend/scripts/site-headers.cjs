// Chromium Fetch overrides apply to one hop only. Playwright route.continue({headers})
// would carry these headers across redirects, including to unrelated origins.
async function newProjectPage(context, rules = []) {
  if (!rules.length) return context.newPage();
  const byOrigin = new Map();
  for (const { origin, name, value } of rules) {
    if (!byOrigin.has(origin)) byOrigin.set(origin, new Map());
    byOrigin.get(origin).set(name.toLowerCase(), { name, value });
  }
  async function attach(page) {
    const session = await context.newCDPSession(page);
    session.on('Fetch.requestPaused', async ({ requestId, request }) => {
      try {
        const scoped = byOrigin.get(new URL(request.url).origin);
        if (!scoped) {
          await session.send('Fetch.continueRequest', { requestId });
          return;
        }
        const headers = Object.entries(request.headers)
          .filter(([name]) => !scoped.has(name.toLowerCase()))
          .map(([name, value]) => ({ name, value }));
        headers.push(...scoped.values());
        await session.send('Fetch.continueRequest', { requestId, headers });
      } catch {
        await session.send('Fetch.failRequest', { requestId, errorReason:'Failed' }).catch(() => {});
      }
    });
    await session.send('Fetch.enable', { patterns: [
      {urlPattern:'https://*', requestStage:'Request'}, {urlPattern:'http://*', requestStage:'Request'}
    ] });
  }
  const page = await context.newPage();
  await attach(page);
  context.on('page', other => {
    if (other !== page) void attach(other).catch(() => other.close().catch(() => {}));
  });
  return page;
}
module.exports = { newProjectPage };
