import type { Page } from 'playwright';
import type { HttpExecutionSummary } from './http-request';
import type { SqlExecutionSummary } from './database-connections';
import type { Step } from '../types/step';

export function isResultScreenshot(action: Step['action']) {
  return action === 'httpRequest' || action === 'executeSql' || action === 'assertDatabaseResult';
}

/** Render outside the checked page so a following browser step keeps its DOM and navigation. */
export async function renderStepResult(page: Page, result: {
  step: number;
  action: Step['action'];
  durationMs: number;
  http?: HttpExecutionSummary;
  database?: SqlExecutionSummary;
  error?: string;
}) {
  const { step, action, durationMs, http, database, error } = result;
  const lines = [`Step ${step} · ${action}`, `${error ? 'Failed' : 'Passed'} · ${durationMs} ms`];
  if (http) {
    lines.push(`${http.method} · HTTP ${http.status}`);
    for (const assertion of http.assertions) {
      lines.push(`${assertion.passed ? 'Passed' : 'Failed'} · ${assertion.type} · ${assertion.message}`);
    }
  }
  if (database) {
    lines.push(`Rows returned: ${database.rowCount}${database.rowLimitReached ? '+' : ''}`);
    if (database.affectedRows !== undefined) lines.push(`Rows affected: ${database.affectedRows}`);
    if (database.assertion) lines.push(`${database.assertion.passed ? 'Passed' : 'Failed'} · ${database.assertion.type}`);
  }
  if (error) lines.push(error);
  const content = lines.join('\n').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  await page.setContent(`<!doctype html><meta charset="utf-8"><title>Step result screenshot</title>
    <style>body{margin:32px;color:#172339;background:white;font:18px/1.5 system-ui,sans-serif}
    h1{font-size:24px}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}</style>
    <h1>步骤结果截图 / Step result screenshot</h1><pre>${content}</pre>`);
}
