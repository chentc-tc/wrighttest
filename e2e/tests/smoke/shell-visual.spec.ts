import path from 'node:path';
import fs from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { apiBaseUrl, expect, openAuthenticatedPage, test } from '../support/workspace';

const outputDirectory = path.resolve(process.cwd(), 'output/playwright');

async function expectNoHorizontalOverflow(page: Page) {
  const dimensions = await page.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth
  }));
  expect(dimensions.document).toBeLessThanOrEqual(dimensions.viewport);
}

async function expectRunItemToFit(item: ReturnType<Page['locator']>) {
  expect(await item.evaluate((element) => {
    const card = element.closest('.ant-card')!;
    return card.scrollWidth <= card.clientWidth && element.scrollWidth <= element.clientWidth;
  })).toBe(true);
  const dateLineCount = await item.locator('time').evaluate((time) => {
    const range = document.createRange();
    range.selectNodeContents(time);
    return range.getClientRects().length;
  });
  expect(dateLineCount).toBe(1);
}

test('AppShell and ProjectShell remain usable at foundation viewports', async ({ page, workspace }) => {
  await fs.mkdir(outputDirectory, { recursive: true });
  const createdAt = new Date().toISOString();
  const failedCheckName = `Failing check ${'LongCheckName'.repeat(20)}`;
  const errorLine = `Expected locator to be visible: ${'LongLocator'.repeat(20)}`;
  const failedRun = { id: 'visual-failed-run', error: `\u001b[31m${errorLine}\u001b[39m\nCall log: waiting for locator` };
  const projectSummary = {
    id: workspace.projectId,
    name: workspace.projectName,
    createdAt,
    updatedAt: createdAt,
    currentUserRole: 'OWNER',
    checksCount: 2,
    activeSchedulesCount: 0,
    alertChannelsCount: 0,
    alertChannelTypes: [],
    lastRunAt: createdAt,
    lastRunStatus: 'FAILED',
    passRate30d: 0,
    totalRuns30d: 1,
    passedRuns30d: 0,
    failedRuns30d: 1,
    failedChecks: 1,
    flakyChecks: 0,
    health: 'failing'
  };
  const projectWorkspace = {
    ...projectSummary,
    summary: {
      checksCount: projectSummary.checksCount,
      lastResult: projectSummary.lastRunStatus,
      lastRunAt: projectSummary.lastRunAt,
      passRate30d: projectSummary.passRate30d,
      totalRuns30d: projectSummary.totalRuns30d,
      passedRuns30d: projectSummary.passedRuns30d,
      failedRuns30d: projectSummary.failedRuns30d,
      activeSchedulesCount: 0,
      alertChannelsCount: 0,
      avgDurationMs: 1000,
      failedChecks: projectSummary.failedChecks,
      flakyChecks: 0
    },
    tests: [{
      id: workspace.checkId,
      projectId: workspace.projectId,
      name: workspace.checkName,
      url: 'data:text/html,<title>WrightTest E2E</title><main>Ready</main>',
      steps: [
        { action: 'goto', value: 'data:text/html,<title>WrightTest E2E</title><main>Ready</main>' },
        { action: 'assertTitle', expected: 'WrightTest E2E' }
      ],
      testData: [],
      device: null,
      environmentId: null,
      useProjectAuthentication: false,
      createdAt,
      runCount: 0,
      lastRunAt: null,
      lastRunStatus: null,
      lastRunDurationMs: null,
      latestRun: null,
      scheduleCount: 0,
      schedules: []
    }, {
      id: 'visual-failed-check',
      projectId: workspace.projectId,
      name: failedCheckName,
      url: 'data:text/html,<title>WrightTest E2E</title>',
      steps: [],
      testData: [],
      useProjectAuthentication: false,
      createdAt,
      runCount: 1,
      lastRunAt: createdAt,
      lastRunStatus: 'FAILED',
      lastRunDurationMs: 1000,
      latestRun: failedRun,
      scheduleCount: 0,
      schedules: []
    }],
    suites: []
  };
  const dashboardCheck = {
    testId: 'visual-failed-check',
    checkName: failedCheckName,
    projectId: workspace.projectId,
    projectName: workspace.projectName,
    environmentId: null
  };
  const dashboard = {
    summary: {
      total: 1,
      passed: 0,
      failed: 1,
      passRate: 0,
      avgDurationMs: 1000,
      activeFailures: 1,
      flakyChecks: 0
    },
    recentRuns: [{
      ...dashboardCheck,
      runId: failedRun.id,
      status: 'FAILED',
      durationMs: 1000,
      startedAt: createdAt,
      trigger: 'Schedule',
      scheduleName: 'Visual regression schedule'
    }],
    activeIssues: [{
      ...dashboardCheck,
      status: 'Failed',
      latestRunId: failedRun.id,
      latestRunAt: createdAt,
      latestFailedRunId: failedRun.id,
      latestFailedAt: createdAt,
      latestRunStatus: 'FAILED',
      errorSummary: failedRun.error.split('\n')[0],
      passedRuns: 0,
      failedRuns: 1,
      totalRuns: 1
    }],
    flakyChecks: [],
    chart: []
  };
  const apiOrigin = new URL(apiBaseUrl).origin;

  await page.route((url) => {
    if (url.origin !== apiOrigin) return false;
    return url.pathname === '/projects'
      || url.pathname === `/projects/${workspace.projectId}`
      || url.pathname === '/dashboard';
  }, async (route) => {
    const url = new URL(route.request().url());
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'authorization,content-type'
    };
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers });
      return;
    }

    const body = url.pathname === '/projects'
      ? [projectSummary]
      : url.pathname === '/dashboard'
        ? dashboard
        : projectWorkspace;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers,
      body: JSON.stringify(body)
    });
  });

  const routes = [
    { name: 'dashboard', path: '/dashboard', heading: 'Dashboard' },
    { name: 'overview', path: `/projects/${workspace.projectId}/overview`, heading: 'Overview' },
    { name: 'checks', path: `/projects/${workspace.projectId}/checks`, heading: 'Checks' },
    { name: 'suites', path: `/projects/${workspace.projectId}/suites`, heading: 'Suites' }
  ];

  const assertAndCaptureRoute = async (route: typeof routes[number], width: number) => {
    await expect(page.getByRole('heading', { name: route.heading }).first()).toBeVisible();
    await expectNoHorizontalOverflow(page);
    const surface = page.locator('.wt-surface-page .ant-card.ant-card-bordered:not(.ant-card-small)').first();
    if (await surface.count()) {
      const surfaceStyle = await surface.evaluate((element) => {
        const styles = window.getComputedStyle(element);
        return {
          borderStyle: styles.borderTopStyle,
          borderRadius: styles.borderTopLeftRadius,
          boxShadow: styles.boxShadow,
          backgroundColor: styles.backgroundColor
        };
      });
      expect(surfaceStyle).toEqual({
        borderStyle: 'solid',
        borderRadius: '12px',
        boxShadow: 'none',
        backgroundColor: 'rgb(255, 255, 255)'
      });
    }
    if (route.name !== 'dashboard') {
      const visibleProjectNavigation = page.locator('nav.wt-shell-navigation:visible');
      await expect(visibleProjectNavigation).toHaveCount(width <= 1024 ? 0 : 1);
      await expect(page.getByRole('heading', { name: workspace.projectName })).toHaveCount(0);
    }
    if (route.name === 'checks' && width === 768) {
      const checkNameWidth = await page.getByRole('link', { name: workspace.checkName }).evaluate(
        (element) => element.getBoundingClientRect().width
      );
      expect(checkNameWidth).toBeGreaterThan(120);
      await expect(page.getByRole('button', { name: 'Run' }).first()).toBeVisible();
      await expect(page.getByRole('button', { name: 'Open' }).first()).toBeVisible();
    }
    if (route.name === 'suites') {
      const emptyStateAlignment = await page.locator('.wt-empty-state__copy').evaluate((element) => {
        const styles = window.getComputedStyle(element);
        return {
          alignItems: styles.alignItems,
          textAlign: styles.textAlign
        };
      });
      expect(emptyStateAlignment).toEqual({ alignItems: 'center', textAlign: 'center' });
      const emptySurfaceStyle = await page.locator('.wt-empty-state').evaluate((element) => {
        const styles = window.getComputedStyle(element);
        return { borderStyle: styles.borderTopStyle, boxShadow: styles.boxShadow };
      });
      expect(emptySurfaceStyle).toEqual({ borderStyle: 'dashed', boxShadow: 'none' });
    }
    await page.screenshot({
      path: path.join(outputDirectory, `wrighttest-surfaces-${route.name}-${width}.png`),
      fullPage: true,
      animations: 'disabled'
    });
  };

  const navigateWithShell = async (label: string, width: number) => {
    if (width <= 1024) {
      await page.getByRole('button', { name: 'Open navigation' }).click();
      const drawer = page.getByRole('dialog');
      await expect(drawer).toBeVisible();
      await drawer.getByRole('link', { name: label, exact: true }).click();
      await expect(drawer).toHaveCount(0);
      return;
    }

    await page.getByRole('link', { name: label, exact: true }).click();
  };

  await openAuthenticatedPage(page, workspace.owner, '/dashboard');

  const attention = page.locator('.ant-card').filter({ has: page.getByText('Needs attention', { exact: true }) }).getByRole('listitem');
  const recentRun = page.locator('.ant-card').filter({ has: page.getByText('Recent runs', { exact: true }) }).getByRole('listitem');
  await expect(attention).toBeVisible();
  await expect(recentRun).toBeVisible();
  for (const width of [320, 1200, 1780]) {
    await page.setViewportSize({ width, height: 1000 });
    await expectNoHorizontalOverflow(page);
    await expectRunItemToFit(attention);
    await expectRunItemToFit(recentRun);
  }
  const dashboardError = attention.getByText(errorLine, { exact: true });
  expect(await dashboardError.textContent()).toBe(errorLine);
  await dashboardError.focus();
  await expect(page.getByRole('tooltip')).toHaveText(errorLine);
  await expect(attention.getByRole('button', { name: 'Rerun' })).toBeEnabled();
  await expect(attention.getByRole('button', { name: 'Edit check' })).toBeEnabled();
  await expect(recentRun.getByRole('button', { name: 'Open', exact: true })).toBeEnabled();

  await page.goto(routes[1].path);
  const failure = page.locator('.wt-check-run-list').getByRole('listitem');
  await expect(failure).toBeVisible();
  for (const width of [390, 1780]) {
    await page.setViewportSize({ width, height: 1000 });
    await expectNoHorizontalOverflow(page);
    await expectRunItemToFit(failure);
  }
  const errorSummary = failure.getByText(errorLine, { exact: true });
  expect(await errorSummary.textContent()).toBe(errorLine);
  await errorSummary.hover();
  const tooltip = page.getByRole('tooltip');
  await expect(tooltip).toContainText('Call log: waiting for locator');
  await expect(failure.getByRole('link', { name: 'Open result' })).toHaveAttribute('href', `/runs/${failedRun.id}`);
  await expect(failure.getByRole('button', { name: 'Rerun' })).toBeEnabled();

  for (const width of [1440, 1280, 1024, 768]) {
    await page.setViewportSize({ width, height: 1000 });
    if (!page.url().endsWith('/dashboard')) {
      await navigateWithShell('Dashboard', width);
    }
    await assertAndCaptureRoute(routes[0], width);

    await page.goto(routes[1].path);
    await assertAndCaptureRoute(routes[1], width);

    await navigateWithShell('Checks', width);
    await assertAndCaptureRoute(routes[2], width);

    await navigateWithShell('Suites', width);
    await assertAndCaptureRoute(routes[3], width);

    if (width === 768) {
      await navigateWithShell('Overview', width);
      await expect(page).toHaveURL(new RegExp(`/projects/${workspace.projectId}/overview$`));
    }
  }

  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto(`/projects/${workspace.projectId}/checks`);
  await expect(page.getByRole('button', { name: 'Open navigation' })).toBeVisible();
  await expect(page.getByText('Project section', { exact: true })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});
