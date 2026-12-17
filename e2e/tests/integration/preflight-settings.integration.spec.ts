import { request } from '@playwright/test';
import { apiBaseUrl, expect, openAuthenticatedPage, test } from '../support/workspace';

test('admins can persist independent preflight limits and reject stale edits', async ({ page, workspace }) => {
  test.skip(!/^wrighttest-e2e-/.test(process.env.BULLMQ_PREFIX ?? ''), 'Only change settings on a disposable instance');
  const url = '/instance/settings/browser-sessions';
  const api = workspace.adminApi;
  const original = await (await api.get(url)).json();
  const viewer = await request.newContext({
    baseURL: apiBaseUrl, extraHTTPHeaders: { Authorization: 'Bearer ' + workspace.viewer.token }
  });
  try {
    expect(original).toMatchObject({
      sessionLimit: 10, sessionUserLimit: 2, sessionIdleMinutes: 5, sessionMaxMinutes: 20
    });
    expect((await viewer.get(url)).status()).toBe(403);
    expect((await viewer.patch(url, { data: original })).status()).toBe(403);
    for (const patch of [{ sessionLimit: 0 }, { sessionUserLimit: 11 }, { sessionIdleMinutes: 21 }, { sessionMaxMinutes: 2.5 }]) {
      expect((await api.patch(url, { data: { ...original, ...patch } })).status()).toBe(400);
    }
    const runs = await (await api.get('/instance/settings/runs')).json();
    await page.route('**/localization/public', route => route.fulfill({
      headers: { 'access-control-allow-origin': '*' }, json: { activeLocale: 'zh-CN', messages: {} }
    }));
    await openAuthenticatedPage(page, workspace.owner, '/instance/language');
    const save = page.getByRole('button', { name: '保存预跑设置' });
    const total = page.getByLabel('预跑会话总上限');
    const user = page.getByLabel('单用户会话上限');
    await expect(total).toHaveValue('10');
    await user.fill('12');
    await expect(save).toBeDisabled();
    await total.fill('16');
    await user.fill('8');
    await page.getByLabel('空闲超时（分钟）').fill('25');
    await expect(save).toBeDisabled();
    await page.getByLabel('会话最长时长（分钟）').fill('30');
    await page.getByLabel('空闲超时（分钟）').fill('10');
    const saved = page.waitForResponse(r => r.url().endsWith(url) && r.request().method() === 'PATCH');
    await save.click();
    expect((await saved).status()).toBe(200);
    await page.reload();
    await expect(user).toHaveValue('8');
    await expect(total).toHaveValue('16');
    await expect(page.getByLabel('空闲超时（分钟）')).toHaveValue('10');
    await expect(page.getByLabel('会话最长时长（分钟）')).toHaveValue('30');
    expect((await api.patch(url, { data: original })).status()).toBe(409);
    expect(await (await api.get('/instance/settings/runs')).json()).toMatchObject({
      runLimit: runs.runLimit, runRevision: runs.runRevision
    });
  } finally {
    await viewer.dispose();
    const current = await (await api.get(url)).json();
    if (current.sessionRevision === original.sessionRevision + 1) {
      const restored = await api.patch(url, { data: { ...original, sessionRevision: current.sessionRevision } });
      expect(restored.ok()).toBeTruthy();
    }
  }
});
