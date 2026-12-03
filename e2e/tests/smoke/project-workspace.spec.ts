import { expect, openAuthenticatedPage, test } from '../support/workspace';

test('registered project routes survive refresh and Suites supports Back/Forward', async ({ page, workspace }) => {
  const projectNavigation = page.locator('.wt-shell-navigation').first();
  await openAuthenticatedPage(page, workspace.owner, `/projects/${workspace.projectId}/overview`);
  await expect(page.locator('.wt-app-shell__project-switcher .ant-select')).toBeVisible();
  await expect(page.getByRole('heading', { name: workspace.projectName })).toHaveCount(0);
  await expect(page.getByRole('link', { name: workspace.projectName })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Overview' })).toHaveClass(/active/);
  await expect(page.getByText('Pass rate', { exact: true })).toBeVisible();

  await page.reload();
  await expect(page).toHaveURL(new RegExp(`/projects/${workspace.projectId}/overview$`));
  await expect(page.getByRole('link', { name: 'Overview' })).toHaveClass(/active/);

  await projectNavigation.getByRole('link', { name: 'Checks' }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${workspace.projectId}/checks$`));
  await expect(page.getByRole('link', { name: workspace.checkName })).toBeVisible();
  await expect(page.getByText('Pass rate', { exact: true })).toHaveCount(0);

  await projectNavigation.getByRole('link', { name: 'Runs', exact: true }).click();
  await expect(page.getByText('Recent results', { exact: true })).toBeVisible();

  await projectNavigation.getByRole('link', { name: 'Schedules' }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${workspace.projectId}/schedules$`));

  await projectNavigation.getByRole('link', { name: 'Environments' }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${workspace.projectId}/environments$`));

  await projectNavigation.getByRole('link', { name: 'Authentication' }).click();
  await expect(page.getByText('Create an environment before configuring reusable authentication.')).toBeVisible();

  await projectNavigation.getByRole('link', { name: 'Alerts' }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${workspace.projectId}/alerts$`));

  await projectNavigation.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByText('Project settings', { exact: true })).toBeVisible();

  await projectNavigation.getByRole('link', { name: 'Members' }).click();
  await expect(page.getByText('Project members', { exact: true })).toBeVisible();

  await page.goto(`/projects/${workspace.projectId}/overview`);
  await projectNavigation.getByRole('link', { name: 'Suites' }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${workspace.projectId}/suites$`));
  await expect(page.getByRole('heading', { name: 'Suites', level: 1 })).toBeVisible();
  await expect(page.getByText('Reusable groups of checks that can be run together.')).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/projects/${workspace.projectId}/overview$`));
  await page.goForward();
  await expect(page).toHaveURL(new RegExp(`/projects/${workspace.projectId}/suites$`));
});

test('project switcher changes project context and URL', async ({ page, workspace }) => {
  const projectName = `Switcher project ${Date.now()}`;
  const response = await workspace.adminApi.post('/projects', { data: { name: projectName } });
  expect(response.ok()).toBeTruthy();
  const created = await response.json() as { id: string };

  try {
    await openAuthenticatedPage(page, workspace.owner, `/projects/${workspace.projectId}/checks`);
    await page.locator('.wt-app-shell__project-switcher .ant-select').click();
    await page.getByText(projectName, { exact: true }).last().click();
    await expect(page).toHaveURL(new RegExp(`/projects/${created.id}/checks$`));
    await expect(page.getByRole('link', { name: projectName })).toBeVisible();
  } finally {
    await workspace.adminApi.delete(`/projects/${created.id}`);
  }
});

test('legacy and unknown project routes resolve predictably', async ({ page, workspace }) => {
  await openAuthenticatedPage(page, workspace.owner, `/projects/${workspace.projectId}`);
  await expect(page).toHaveURL(new RegExp(`/projects/${workspace.projectId}/checks$`));

  await page.goto(`/projects/${workspace.projectId}/notifications`);
  await expect(page).toHaveURL(new RegExp(`/projects/${workspace.projectId}/alerts$`));

  await page.goto(`/projects/${workspace.projectId}/missing-section`);
  await expect(page.getByText('Page not found', { exact: true })).toBeVisible();
});

test('checks can be reordered and new checks append to the saved order', async ({ page, workspace }) => {
  const projectPath = `/projects/${workspace.projectId}/checks`;
  const testsPath = `/projects/${workspace.projectId}/tests`;
  const checkLinks = page.locator('.wt-project-checks-table tbody').getByRole('link');
  const createdIds: string[] = [];
  const createCheck = async (name: string) => {
    const url = 'data:text/html,<title>Check ordering fixture</title>';
    const response = await workspace.adminApi.post(testsPath, {
      data: { name, url, steps: [{ action: 'goto', value: url }] }
    });
    expect(response.ok()).toBeTruthy();
    createdIds.push(((await response.json()) as { id: string }).id);
  };

  try {
    await createCheck('Module 02');
    await createCheck('Module 03');
    await openAuthenticatedPage(page, workspace.owner, projectPath);
    await expect(checkLinks).toHaveText([workspace.checkName, 'Module 02', 'Module 03']);

    const handle = page.getByRole('button', { name: 'Move Module 03' });
    const firstRow = page.getByRole('row').filter({
      has: page.getByRole('link', { name: workspace.checkName, exact: true })
    });
    const secondRow = page.getByRole('row').filter({ has: page.getByRole('link', { name: 'Module 02', exact: true }) });
    const sourceRow = handle.locator('xpath=ancestor::tr');
    const preview = page.locator('.wt-order-preview');
    const gap = page.locator('.wt-order-gap');
    await handle.hover();
    const firstBounds = await firstRow.boundingBox();
    expect(firstBounds).not.toBeNull();
    const secondBounds = await secondRow.boundingBox();
    const sourceHeight = (await sourceRow.boundingBox())!.height;
    const target = { x: firstBounds!.x + 24, y: firstBounds!.y + 8 };

    await page.mouse.down();
    await page.mouse.move(target.x, target.y, { steps: 8 });
    await expect(preview).toBeVisible();
    await expect(preview).toContainText('Module 03');
    await expect(sourceRow).toHaveCSS('opacity', '0');
    await expect(gap).toBeVisible();
    expect((await gap.boundingBox())!.height).toBeCloseTo(sourceHeight);
    await expect.poll(async () => (await firstRow.boundingBox())!.y).toBeCloseTo(firstBounds!.y + sourceHeight);
    await expect.poll(async () => (await secondRow.boundingBox())!.y).toBeCloseTo(secondBounds!.y + sourceHeight);
    const previewStart = await preview.boundingBox();
    await page.mouse.move(target.x + 16, target.y);
    await expect.poll(async () => (await preview.boundingBox())!.x).toBeCloseTo(previewStart!.x + 16);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(preview).toHaveCount(0);
    await expect(checkLinks).toHaveText([workspace.checkName, 'Module 02', 'Module 03']);

    await handle.hover();
    await page.mouse.down();
    await page.mouse.move(target.x, target.y, { steps: 8 });
    await expect(gap).toBeVisible();
    await page.mouse.up();
    await expect(checkLinks).toHaveText(['Module 03', workspace.checkName, 'Module 02']);
    await expect(preview).toHaveCount(0);

    await page.reload();
    await expect(checkLinks).toHaveText(['Module 03', workspace.checkName, 'Module 02']);
    await createCheck('Module 04');
    await page.reload();
    await expect(checkLinks).toHaveText(['Module 03', workspace.checkName, 'Module 02', 'Module 04']);

    await handle.press('ArrowDown');
    await expect(checkLinks).toHaveText([workspace.checkName, 'Module 03', 'Module 02', 'Module 04']);
    await openAuthenticatedPage(page, workspace.viewer, projectPath);
    await expect(checkLinks).toHaveText([workspace.checkName, 'Module 03', 'Module 02', 'Module 04']);
    await expect(page.getByRole('button', { name: /^Move / })).toHaveCount(0);
  } finally {
    for (const id of createdIds) await workspace.adminApi.delete(`/tests/${id}`);
  }
});

test('check opens in the editor and its fields can be edited without saving', async ({ page, workspace }) => {
  await openAuthenticatedPage(page, workspace.owner, `/projects/${workspace.projectId}/checks`);
  await page.getByRole('link', { name: workspace.checkName }).click();

  await expect(page).toHaveURL(new RegExp(`/tests/${workspace.checkId}/edit$`));
  await expect(page.getByRole('heading', { name: 'Edit Check' })).toBeVisible();

  await page.setViewportSize({ width: 1073, height: 802 });
  const stepsHeaderTitle = page.locator('.wt-editor-steps-card > .ant-card-head .ant-card-head-title');
  const stepsHeaderWidth = await stepsHeaderTitle.evaluate((element) => element.getBoundingClientRect().width);
  expect(stepsHeaderWidth).toBeGreaterThan(300);

  for (const width of [320, 375, 390, 768]) {
    await page.setViewportSize({ width, height: 844 });
    const documentWidths = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      content: document.documentElement.scrollWidth
    }));
    expect(documentWidths.content, `check editor overflows at ${width}px`).toBeLessThanOrEqual(documentWidths.viewport);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  const testDataDescription = page.getByText(
    'Define scenario variables used anywhere in your browser flow, including inputs and expected results.',
    { exact: true }
  );
  await expect(testDataDescription).toBeVisible();
  const descriptionLayout = await testDataDescription.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    return {
      right: bounds.right,
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth,
      lineHeight: Number.parseFloat(getComputedStyle(element).lineHeight)
    };
  });
  expect(descriptionLayout.right).toBeLessThanOrEqual(390);
  expect(descriptionLayout.scrollWidth).toBeLessThanOrEqual(descriptionLayout.clientWidth);
  expect(descriptionLayout.lineHeight).toBeGreaterThan(0);

  const stepCard = page.locator('.wt-editor-step-card').first();
  await expect(stepCard.getByRole('button', { name: 'Collapse step' })).toHaveAttribute('aria-expanded', 'true');
  await stepCard.getByRole('button', { name: 'Collapse step' }).click();
  await expect(stepCard.locator('.wt-step-editor-row')).toHaveCount(0);
  await expect(stepCard.locator('.wt-editor-step-card__summary')).toBeVisible();
  await stepCard.getByRole('button', { name: 'Expand step' }).click();
  await expect(stepCard.locator('.wt-step-editor-row')).toBeVisible();
  if (process.env.PHASE7_SCREENSHOT_DIR) {
    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    await fs.mkdir(process.env.PHASE7_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(process.env.PHASE7_SCREENSHOT_DIR, 'check-editor-mobile.png'), fullPage: true, animations: 'disabled' });
  }

  const checkName = page.getByLabel('Check name');
  const startUrl = page.getByLabel('Start URL');
  await expect(checkName).toHaveValue(workspace.checkName);
  await expect(startUrl).toHaveValue(/WrightTest E2E/);

  await checkName.fill(`${workspace.checkName} draft`);
  await expect(checkName).toHaveValue(`${workspace.checkName} draft`);
  await expect(page.getByRole('button', { name: 'Save changes' }).first()).toBeEnabled();
});

test('checks display desktop and mobile icons based on the device profile', async ({ page, workspace }) => {
  const fixtures = [
    { name: 'Explicit desktop 1080p', device: 'Desktop Chrome 1080p', label: 'Desktop · 1080p', title: '1920 × 1080 · 1×' },
    { name: 'Explicit desktop 720p', device: 'Desktop Chrome', label: 'Desktop · 720p', title: '1280 × 720 · 1×' },
    { name: 'Explicit desktop HiDPI', device: 'Desktop Chrome HiDPI', label: 'Desktop · HiDPI', title: '1920 × 1080 · 2×' },
    { name: 'Explicit mobile', device: 'iPhone 15' }
  ];
  const createdIds: string[] = [];
  const rowFor = (name: string) => page.getByRole('row').filter({
    has: page.getByRole('link', { name, exact: true })
  });
  const deviceBadge = (name: string, label: string) => rowFor(name).locator('.ant-tag').filter({ hasText: label });

  try {
    const url = 'data:text/html,<title>Device icon fixture</title>';
    for (const { name, device } of fixtures) {
      const response = await workspace.adminApi.post(`/projects/${workspace.projectId}/tests`, {
        data: { name, device, url, steps: [{ action: 'goto', value: url }] }
      });
      expect(response.ok()).toBeTruthy();
      createdIds.push(((await response.json()) as { id: string }).id);
    }

    await page.setViewportSize({ width: 1440, height: 900 });
    await openAuthenticatedPage(page, workspace.owner, `/projects/${workspace.projectId}/checks`);
    const defaultBadge = deviceBadge(workspace.checkName, 'Desktop · 1080p');
    await expect(defaultBadge.locator('.anticon-desktop')).toBeVisible();
    await expect(defaultBadge).toHaveAttribute('title', '1920 × 1080 · 1×');

    for (const { name, label, title } of fixtures) {
      if (!label || !title) continue;
      const badge = deviceBadge(name, label);
      await expect(badge.locator('.anticon-desktop')).toBeVisible();
      await expect(badge).toHaveAttribute('title', title);
      await expect(rowFor(name).locator('.anticon-mobile')).toHaveCount(0);
    }
    const mobile = deviceBadge('Explicit mobile', 'iPhone 15');
    await expect(mobile.locator('.anticon-mobile')).toBeVisible();
  } finally {
    for (const id of createdIds) await workspace.adminApi.delete(`/tests/${id}`);
  }
});

test('check steps can be dragged, cancelled, and saved in their new order', async ({ page, workspace }) => {
  const url = 'data:text/html,' + encodeURIComponent('<title>Step ordering fixture</title>');
  const created = await workspace.adminApi.post(`/projects/${workspace.projectId}/tests`, {
    data: {
      name: 'Step ordering fixture',
      url,
      steps: [
        { action: 'goto', value: url },
        { action: 'assertTitle', expected: 'Step ordering fixture' },
        { action: 'assertURL', expected: url }
      ]
    }
  });
  expect(created.ok()).toBeTruthy();
  const { id } = await created.json() as { id: string };
  const editPath = `/tests/${id}/edit`;
  const steps = page.locator('.wt-editor-step-list > [data-step-index]');
  const preview = page.locator('.wt-order-preview');
  const readActions = async () => {
    const stored = await workspace.adminApi.get(`/tests/${id}`);
    expect(stored.ok()).toBeTruthy();
    return ((await stored.json()) as { steps: Array<{ action: string }> }).steps.map(({ action }) => action);
  };

  try {
    await page.setViewportSize({ width: 1280, height: 1000 });
    await openAuthenticatedPage(page, workspace.owner, editPath);
    await expect(steps).toHaveCount(3);
    await steps.nth(2).getByRole('button', { name: 'Collapse step' }).click();
    const handle = page.getByRole('button', { name: 'Move step 3', exact: true });
    const dragToSecond = async () => {
      await handle.hover();
      const bounds = (await steps.nth(1).boundingBox())!;
      const sourceHeight = (await steps.nth(2).boundingBox())!.height;
      await page.mouse.down();
      await page.mouse.move(bounds.x + 20, bounds.y + 10, { steps: 8 });
      await expect(preview).toBeVisible();
      await expect(preview).toContainText('Assert URL');
      await expect(page.locator('.wt-order-gap')).toBeVisible();
      await expect.poll(async () => (await steps.nth(1).boundingBox())!.y).toBeGreaterThan(bounds.y + sourceHeight);
    };

    await dragToSecond();
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(preview).toHaveCount(0);
    await expect(steps.nth(1)).toContainText('Assert title');

    await dragToSecond();
    await page.mouse.up();
    await expect(steps.nth(1)).toContainText('Assert URL');
    await expect(steps.nth(1).getByRole('button', { name: 'Expand step' })).toBeVisible();
    await expect(steps.nth(2)).toContainText('Assert title');
    expect(await readActions()).toEqual(['goto', 'assertTitle', 'assertURL']);

    const save = page.getByRole('button', { name: 'Save changes', exact: true });
    await expect(save).toBeEnabled();
    await save.click();
    await expect(page).toHaveURL(new RegExp(`/projects/${workspace.projectId}/checks$`));
    expect(await readActions()).toEqual(['goto', 'assertURL', 'assertTitle']);
    await page.goto(editPath);
    await expect(steps.nth(1)).toContainText('Assert URL');
    await expect(steps.nth(2)).toContainText('Assert title');
  } finally {
    await workspace.adminApi.delete(`/tests/${id}`);
  }
});
