import { expect, openAuthenticatedPage, test } from '../support/workspace';

test('the editor opens a real recorder session and imports recorded steps on stop', async ({ page, workspace }) => {
  test.skip(process.env.E2E_RECORDER !== '1', 'Set E2E_RECORDER=1 when headed browser/noVNC services are available');

  await openAuthenticatedPage(page, workspace.owner, `/tests/${workspace.checkId}/edit`);
  await expect(page.getByLabel('Start URL')).toHaveValue(/^data:text\/html,/);
  const [startResponse] = await Promise.all([
    page.waitForResponse(
      (response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/recordings/start',
      { timeout: 20_000 }
    ),
    page.getByRole('button', { name: 'Start recording', exact: true }).click()
  ]);
  expect(startResponse.ok()).toBeTruthy();
  const { sessionId } = await startResponse.json() as { sessionId: string };

  try {
    const statusResponse = await workspace.adminApi.get(`/recordings/${sessionId}`);
    expect(statusResponse.ok()).toBeTruthy();
    expect(await statusResponse.json()).toMatchObject({ status: 'active' });

    const [stopResponse] = await Promise.all([
      page.waitForResponse(
        (response) => response.request().method() === 'POST' && new URL(response.url()).pathname === `/recordings/${sessionId}/stop`
      ),
      page.getByRole('button', { name: 'Stop recording', exact: true }).click()
    ]);
    expect(stopResponse.ok()).toBeTruthy();
    expect(await stopResponse.json()).toMatchObject({
      steps: expect.arrayContaining([
        { action: 'goto', value: expect.stringContaining('<title>WrightTest E2E</title>') }
      ])
    });
    await expect(page.getByText('Recorded 1 step', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start recording', exact: true })).toBeVisible();
  } finally {
    const statusResponse = await workspace.adminApi.get(`/recordings/${sessionId}`);
    if (statusResponse.ok()) await workspace.adminApi.post(`/recordings/${sessionId}/stop`);
  }
});
