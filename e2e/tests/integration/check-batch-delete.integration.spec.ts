import { expect, openAuthenticatedPage, test } from '../support/workspace';

test('batch deletion previews hidden selections, cancels and excludes checks in use', async ({ page, workspace }) => {
  const { adminApi, projectId } = workspace;
  const prefix = 'Batch-' + Date.now();
  const ids: string[] = [];
  let suiteId: string | undefined;
  try {
    for (const suffix of ['A', 'B', 'C']) {
      const response = await adminApi.post(`/projects/${projectId}/tests`, {
        data: { name: prefix + suffix, url: 'https://fixture.test/', steps: [{ action: 'goto', value: 'https://fixture.test/' }] }
      });
      expect(response.ok()).toBeTruthy();
      ids.push((await response.json()).id);
    }
    const suite = await adminApi.post(`/projects/${projectId}/suites`, {
      data: { name: prefix, testIds: [ids[2]], executionMode: 'INDEPENDENT' }
    });
    expect(suite.ok()).toBeTruthy();
    suiteId = (await suite.json()).id;
    await page.route('**/localization/public', route => route.fulfill({
      headers: { 'access-control-allow-origin': '*' }, json: { activeLocale: 'zh-CN', messages: {} }
    }));
    await openAuthenticatedPage(page, workspace.owner, `/projects/${projectId}/checks`);
    const directory = page.locator('.check-directory');
    await directory.getByText('全部检查项', { exact: true }).click();
    const search = directory.getByPlaceholder('搜索检查项或模块');
    await search.fill(prefix);
    const collapsed = directory.locator('.ant-collapse-header[aria-expanded="false"]');
    if (await collapsed.count()) await collapsed.first().click();
    const row = (id: string) => directory.locator('tr[data-row-key="' + id + '"]');
    for (const id of ids) await row(id).getByRole('checkbox').check();
    await search.fill(prefix + 'A');
    const trigger = directory.getByRole('button', { name: /批量删除/ });
    await trigger.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('其中 2 项不在当前筛选结果中');
    await expect(dialog.getByRole('listitem')).toHaveCount(3);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await trigger.click();
    const confirm = dialog.getByRole('button', { name: '确认删除' });
    await confirm.click();
    await expect(dialog).toContainText('套件「' + prefix + '」正在使用');
    await expect(confirm).toBeDisabled();
    await dialog.getByRole('button', { name: '取消勾选占用项' }).click();
    await expect(dialog.getByRole('listitem')).toHaveCount(2);
    await confirm.click();
    await expect(dialog).toBeHidden();
    await expect(trigger).toHaveCount(0);
    await search.fill(prefix);
    await expect(row(ids[2])).toBeVisible();
    for (const id of ids.slice(0, 2)) {
      await expect(row(id)).toHaveCount(0);
      expect((await adminApi.get('/tests/' + id)).status()).toBe(404);
    }
  } finally {
    if (suiteId) await adminApi.delete('/suites/' + suiteId);
    for (const id of ids) await adminApi.delete('/tests/' + id);
  }
});
