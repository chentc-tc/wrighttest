import { randomUUID } from 'node:crypto';
import { PrismaClient, type Prisma } from '@prisma/client';
import { expect, openAuthenticatedPage, test } from '../support/workspace';

test('project history opens individual runs and paginates older results for a viewer', async ({ page, workspace }) => {
  const db = new PrismaClient();
  const prefix = randomUUID();
  const checkName = 'Repeated check';
  const project = await db.project.create({
    data: {
      name: `Run history ${prefix}`,
      members: { create: { email: workspace.viewer.email, role: 'VIEWER', user: { connect: { email: workspace.viewer.email } } } },
      tests: { create: { name: checkName, url: 'about:blank' } }
    },
    include: { tests: { select: { id: true } } }
  });
  const otherRunId = `${prefix}-other`;
  try {
    const baseTime = Date.now() - 45 * 24 * 60 * 60 * 1000;
    const runs = Array.from({ length: 501 }, (_, i): Prisma.TestRunCreateManyInput => ({
      id: `${prefix}-${String(i).padStart(3, '0')}`,
      testId: project.tests[0].id,
      startedAt: new Date(baseTime + Math.floor(i / 2) * 1000),
      status: i % 2 === 0 ? 'FAILED' : 'PASSED',
      durationMs: i + 1
    }));
    await db.testRun.createMany({ data: [...runs, { id: otherRunId, testId: workspace.checkId, status: 'PASSED' }] });

    const path = `/projects/${project.id}/runs`;
    const viewerHeaders = { Authorization: `Bearer ${workspace.viewer.token}` };
    const lastPage = await workspace.adminApi.get('/runs', {
      headers: viewerHeaders, params: { projectId: project.id, days: 0, limit: 20, offset: 500 }
    });
    expect(lastPage.ok()).toBeTruthy();
    expect(await lastPage.json()).toMatchObject({
      total: 501,
      runs: [{ runId: runs[0].id, projectId: project.id }],
      summary: { total: 501, passed: 250, failed: 251, avgDurationMs: 251, slowestRun: { runId: runs[500].id } }
    });

    await openAuthenticatedPage(page, workspace.viewer, path);
    const rows = page.locator('tbody tr[data-row-key]');
    await expect(rows).toHaveCount(20);
    await expect(rows.nth(0)).toContainText('Failed');
    await expect(rows.nth(1)).toContainText('Passed');
    await expect(rows.getByRole('link', { name: checkName, exact: true })).toHaveCount(20);
    await expect(rows.nth(1).getByRole('link', { name: 'Open result' })).toHaveAttribute('href', `/runs/${runs[499].id}`);
    const openLatest = rows.nth(0).getByRole('link', { name: 'Open result' });
    await expect(openLatest).toHaveCSS('border-top-style', 'solid');
    await expect(openLatest).not.toHaveCSS('border-top-width', '0px');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole('columnheader', { name: 'Started', exact: true })).toBeHidden();
    await expect(rows.nth(0).locator('time')).toBeInViewport();
    await expect(openLatest).toBeInViewport({ ratio: 1 });
    await openLatest.click();
    await expect(page).toHaveURL(new RegExp(`/runs/${runs[500].id}$`));
    await expect(page.getByRole('heading', { name: 'Run details' })).toBeVisible();
    await page.goBack();

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByTitle('26', { exact: true }).click();
    await expect(rows).toHaveCount(1);
    await rows.getByRole('link', { name: 'Open result' }).click();
    await expect(page).toHaveURL(new RegExp(`/runs/${runs[0].id}$`));
    await page.goBack();
    await page.reload();
    await expect(page).toHaveURL(new RegExp(`/projects/${project.id}/runs\\?page=26$`));
    await expect(rows.getByRole('link', { name: 'Open result' })).toHaveAttribute('href', `/runs/${runs[0].id}`);
  } finally {
    await db.testRun.deleteMany({ where: { id: otherRunId } });
    await db.project.delete({ where: { id: project.id } });
    await db.$disconnect();
  }
});
