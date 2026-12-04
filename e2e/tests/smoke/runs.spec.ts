import { apiBaseUrl, expect, openAuthenticatedPage, test } from '../support/workspace';

test('Runs opens a run result and both routes support refresh and browser history', async ({ page, workspace }) => {
  const runId = 'e2e-ui-run';
  const startedAt = new Date().toISOString();
  const finishedAt = new Date(Date.now() + 1_200).toISOString();
  const apiOrigin = new URL(apiBaseUrl).origin;

  await page.route(
    (url) => url.origin === apiOrigin && url.pathname === '/runs',
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          runs: [{
            runId,
            testId: workspace.checkId,
            checkName: workspace.checkName,
            projectId: workspace.projectId,
            projectName: workspace.projectName,
            status: 'PASSED',
            durationMs: 1_200,
            startedAt,
            trigger: 'Manual',
            scheduleName: null,
            environmentId: null
          }],
          total: 1,
          days: 30,
          limit: 20,
          summary: {
            total: 1,
            passed: 1,
            failed: 0,
            passRate: 100,
            avgDurationMs: 1_200,
            slowestRun: null
          }
        })
      });
    }
  );

  await page.route(
    (url) => url.origin === apiOrigin && url.pathname === `/runs/${runId}`,
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: runId,
          status: 'PASSED',
          startedAt,
          finishedAt,
          durationMs: 1_200,
          screenshots: [],
          currentStep: 1,
          totalSteps: 1,
          testId: workspace.checkId,
          trace: { available: false, reason: 'Synthetic UI smoke run' },
          stepResults: [{
            index: 0,
            action: 'assertTitle',
            target: 'WrightTest E2E',
            status: 'passed',
            durationMs: 50
          }],
          test: {
            id: workspace.checkId,
            name: workspace.checkName,
            url: 'data:text/html,<title>WrightTest E2E</title>',
            device: null,
            environmentId: null,
            useProjectAuthentication: false,
            steps: [
              { action: 'goto', value: 'data:text/html,<title>WrightTest E2E</title>' },
              { action: 'assertTitle', expected: 'WrightTest E2E' }
            ],
            testData: [],
            projectId: workspace.projectId,
            createdAt: startedAt,
            project: {
              id: workspace.projectId,
              name: workspace.projectName,
              createdAt: startedAt
            }
          },
          environment: null,
          schedule: null
        })
      });
    }
  );

  await page.setViewportSize({ width: 1073, height: 802 });
  await openAuthenticatedPage(page, workspace.owner, '/runs');
  await expect(page.getByRole('heading', { name: 'Runs', exact: true })).toBeVisible();
  await expect(page.getByText(workspace.checkName)).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Started' })).toBeHidden();
  await expect(page.getByRole('columnheader', { name: 'Trigger' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Open result' })).toBeVisible();
  const documentWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(documentWidth).toBeLessThanOrEqual(1073);

  await page.getByRole('button', { name: 'Open result' }).click();
  await expect(page).toHaveURL(new RegExp(`/runs/${runId}$`));
  await expect(page.getByRole('heading', { name: 'Run details' })).toBeVisible();
  await expect(page.getByText('Step results')).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Run details' })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/runs$/);
  await page.goForward();
  await expect(page).toHaveURL(new RegExp(`/runs/${runId}$`));
});

test('Playwright colors are removed before parsing historical run and step errors', async ({ page, workspace }) => {
  const id = 'e2e-colored-assertion';
  const error = [
    '\u001b[2mexpect(\u001b[22m\u001b[31mlocator\u001b[39m).toBeHidden() failed',
    'Expected: \u001b[32mhidden\u001b[39m',
    'Received: \u001b[1;31mvisible\u001b[0m',
    'Timeout: 5000ms',
    '定位 [data-test="弹窗"]'
  ].join('\n');
  await page.route(apiBaseUrl + '/runs/' + id, route => route.fulfill({ json: {
    id, status: 'FAILED', error, startedAt: new Date().toISOString(), durationMs: 5000,
    screenshots: [], currentStep: 1, totalSteps: 1, testId: workspace.checkId,
    stepResults: [{ index: 0, action: 'assertHidden', target: '弹窗', status: 'failed', durationMs: 5000, error }],
    test: {
      id: workspace.checkId, name: workspace.checkName, url: 'https://example.test',
      steps: [{ action: 'assertHidden', selector: '弹窗' }], projectId: workspace.projectId,
      project: { id: workspace.projectId, name: workspace.projectName }
    }
  } }));
  await openAuthenticatedPage(page, workspace.owner, '/runs/' + id);
  await expect(page.getByText('expect(locator).toBeHidden() failed', { exact: true })).toHaveCount(2);
  for (const value of ['hidden', 'visible', '5000ms']) {
    await expect(page.getByText(value, { exact: true }).first()).toBeVisible();
  }
  await page.getByText('Show raw error').click();
  await expect(page.locator('.ant-collapse').getByText('定位 [data-test="弹窗"]')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/\u001b|\u009b/);
  await expect(page.locator('.wt-run-step-mobile-cards')).toContainText('expect(locator).toBeHidden() failed');
});
