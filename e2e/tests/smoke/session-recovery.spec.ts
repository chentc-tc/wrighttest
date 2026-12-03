import { expect, test, type Page } from '@playwright/test';
import { apiBaseUrl } from '../../support/workspace-state';

const account = { userId: 'session-recovery', email: 'session-recovery@example.test', canCreateProject: false, isSystemAdmin: false };
const sessionToken = 'session-recovery-fixture';
const locale = {
  activeLocale: 'zh-CN',
  messages: {
    'auth.welcome': '\u6b22\u8fce\u56de\u6765',
    'dashboard.title': '\u4eea\u8868\u76d8',
    'dashboard.totalRuns': '\u8fd0\u884c\u603b\u6570'
  }
};
const dashboard = {
  summary: { total: 0, passed: 0, failed: 0, passRate: 0, avgDurationMs: 0, activeFailures: 0, flakyChecks: 0 },
  chart: [], activeIssues: [], recentRuns: [], flakyChecks: []
};

async function mockPlatform(page: Page) {
  const status = { session: 200, locale: 200, dashboard: 200, projects: 200 };
  const apiOrigin = new URL(apiBaseUrl).origin;
  await page.route((url) => url.origin === apiOrigin, async (route) => {
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'authorization,content-type'
    };
    if (route.request().method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers });
    }
    const path = new URL(route.request().url()).pathname;
    if (path === '/auth/change-password') {
      return route.fulfill({ status: 401, headers, json: { error: 'Current password is incorrect' } });
    }
    const replies: Record<string, [number, unknown]> = {
      '/auth/me': [status.session, account],
      '/localization/public': [status.locale, locale],
      '/projects': [status.projects, []],
      '/dashboard': [status.dashboard, dashboard]
    };
    const [code, body] = replies[path] ?? [404, {}];
    return route.fulfill({
      status: code,
      headers,
      json: code === 200 ? body : {
        error: code === 401 ? 'Unauthorized' : 'Request unavailable'
      }
    });
  });
  await page.addInitScript(({ token, email }) => {
    // Seed a synthetic session on the first visit, not on retries or redirects.
    if (sessionStorage.getItem('session-recovery-fixture')) return;
    localStorage.setItem('wt_token', token);
    localStorage.setItem('wt_email', email);
    sessionStorage.setItem('session-recovery-fixture', '1');
  }, { token: sessionToken, email: account.email });
  return status;
}

test('transient session and locale failures preserve Chinese and allow retry', async ({ page }) => {
  const status = await mockPlatform(page);
  await page.goto('/dashboard');
  await expect(page.getByText(locale.messages['dashboard.totalRuns'], { exact: true })).toBeVisible();

  status.session = 429;
  status.locale = 503;
  await page.reload();
  await expect(page.getByText(/Your session could not be verified/)).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
  await expect(page).toHaveURL(/\/dashboard$/);
  expect(await page.evaluate(() => Boolean(localStorage.getItem('wt_token')))).toBe(true);

  status.session = 200;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: locale.messages['dashboard.title'] })).toBeVisible();
  await expect(page.getByText(locale.messages['dashboard.totalRuns'], { exact: true })).toBeVisible();
});

test('dashboard errors are retryable without waiting for the project list', async ({ page }) => {
  const status = await mockPlatform(page);
  status.projects = 503;
  status.dashboard = 503;
  await page.goto('/dashboard');
  await expect(page.getByText(/The dashboard could not be loaded/)).toBeVisible();
  await expect(page.getByText('Loading dashboard...')).toBeHidden();

  status.dashboard = 200;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText(locale.messages['dashboard.totalRuns'], { exact: true })).toBeVisible();
});

test('project loads once and keeps the workspace visible while recovering from rate limits', async ({ page }) => {
  await mockPlatform(page);
  const apiOrigin = new URL(apiBaseUrl).origin;
  const projectName = 'Recovery project';
  const project = {
    id: 'project-recovery-fixture', name: projectName, createdAt: '2026-01-01T00:00:00Z',
    currentUserRole: 'OWNER', tests: [], summary: {}
  };
  const projectPath = `/projects/${project.id}`;
  let applyLocale = () => {};
  const localeReady = new Promise<void>((resolve) => { applyLocale = resolve; });
  const attempts: number[] = [];
  let throttleNextLoad = true;

  await page.route((url) => url.origin === apiOrigin && url.pathname === '/localization/public', async (route) => {
    await localeReady;
    await route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*' },
      json: { activeLocale: 'en', messages: { 'project.overview': 'Localized project overview' } }
    });
  });
  await page.route((url) => url.origin === apiOrigin && url.pathname === projectPath, async (route) => {
    const method = route.request().method();
    const headers = { 'access-control-allow-origin': '*' };
    if (method === 'OPTIONS') {
      return route.fulfill({
        status: 204,
        headers: { ...headers, 'access-control-allow-methods': 'GET, PATCH', 'access-control-allow-headers': 'authorization,content-type' }
      });
    }
    if (method === 'PATCH') {
      project.name = (route.request().postDataJSON() as { name: string }).name;
      throttleNextLoad = true;
      return route.fulfill({ status: 200, headers, json: project });
    }
    if (method !== 'GET') return route.fallback();
    attempts.push(Date.now());
    if (throttleNextLoad) {
      throttleNextLoad = false;
      return route.fulfill({
        status: 429,
        headers: { ...headers, 'access-control-expose-headers': 'Retry-After', 'retry-after': '2' },
        json: { error: 'Rate limit exceeded' }
      });
    }
    await route.fulfill({ status: 200, headers, json: project });
  });

  try {
    await page.goto(`${projectPath}/overview`);
    const rateLimitNotice = page.getByText('Too many requests. Retrying in 2 s.', { exact: true });
    await expect(rateLimitNotice).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: projectName })).toBeVisible();
    expect(attempts).toHaveLength(2);
    expect(attempts[1] - attempts[0]).toBeGreaterThanOrEqual(2000);

    applyLocale();
    await expect(page.getByRole('heading', { name: 'Localized project overview' })).toBeVisible();
    expect(attempts).toHaveLength(2);

    await page.getByRole('link', { name: 'Settings', exact: true }).click();
    const nameInput = page.getByPlaceholder('Project name', { exact: true });
    const renamedProject = 'Renamed recovery project';
    await expect(nameInput).toHaveValue(projectName);
    await nameInput.fill(renamedProject);
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(rateLimitNotice).toBeVisible();
    await expect(nameInput).toHaveValue(renamedProject);
    await expect(page.getByRole('link', { name: projectName })).toBeVisible();
    await expect(page.getByRole('link', { name: renamedProject })).toBeVisible();
    expect(attempts).toHaveLength(4);
    expect(attempts[3] - attempts[2]).toBeGreaterThanOrEqual(2000);
  } finally {
    applyLocale();
  }
});

test('invalid credentials only log out when the session itself is rejected', async ({ page }) => {
  const status = await mockPlatform(page);
  await page.goto('/dashboard');
  await expect(page.getByText(locale.messages['dashboard.totalRuns'], { exact: true })).toBeVisible();

  await page.locator('.wt-app-shell__account button').last().click();
  await page.getByRole('menuitem', { name: 'Change password' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Current password', { exact: true }).fill('synthetic-wrong-password');
  await dialog.getByLabel('New password', { exact: true }).fill('synthetic-new-password');
  await dialog.getByLabel('Confirm new password', { exact: true }).fill('synthetic-new-password');
  await dialog.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByText('Current password is incorrect', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/dashboard$/);

  status.dashboard = 401;
  status.locale = 503;
  await page.reload();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: locale.messages['auth.welcome'] })).toBeVisible();
  expect(await page.evaluate(() => Boolean(localStorage.getItem('wt_token')))).toBe(false);
});
