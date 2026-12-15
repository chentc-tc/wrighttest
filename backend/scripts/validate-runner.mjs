import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import browserActions from './browser-actions.cjs';
import siteHeaders from './site-headers.cjs';
import { chromium } from 'playwright';

const ALLOWED_LOCATOR_PREFIXES = [
  'page.getByRole(',
  'page.getByLabel(',
  'page.getByText(',
  'page.getByPlaceholder(',
  'page.getByTestId(',
  'page.getByTitle(',
  'page.locator(',
  'page.getByAltText('
];

const PLAYWRIGHT_ERROR_HINTS = [
  {
    pattern: /intercepts pointer events/i,
    message: 'The target is blocked by another element or overlay intercepting pointer events.'
  },
  {
    pattern: /strict mode violation/i,
    message: 'The locator matched multiple elements in strict mode.'
  },
  {
    pattern: /element is not visible/i,
    message: 'The target element is not visible.'
  },
  {
    pattern: /outside of the viewport/i,
    message: 'The target element is outside of the viewport.'
  },
  {
    pattern: /element is disabled/i,
    message: 'The target element is disabled.'
  },
  {
    pattern: /detached from the DOM|frame was detached/i,
    message: 'The target element was detached before the action completed.'
  }
];

const MALFORMED_PAGE_LOCATOR_PREFIX = /^page\d+\./;
const PRIMARY_SELECTOR_WAIT_MS = 2000;
const AUTHENTICATED_SELECTOR_WAIT_MS = 5000;
const SELECTOR_POLL_INTERVAL_MS = 100;

function isSafeLocator(selector) {
  const normalized = selector.trim();
  return ALLOWED_LOCATOR_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

function resolveLocator(page, selector) {
  const normalized = selector.trim();
  if (MALFORMED_PAGE_LOCATOR_PREFIX.test(normalized)) {
    throw new Error(
      `Malformed locator rejected: "${normalized.slice(0, 80)}". Use "page." for Playwright locators, not "page1." or other variants.`
    );
  }

  if (normalized.startsWith('page.')) {
    if (!isSafeLocator(normalized)) {
      throw new Error(`Unsafe locator rejected: "${normalized.slice(0, 50)}"`);
    }
    const expression = normalized.slice('page.'.length);
    return eval(`page.${expression}`);
  }

  return page.locator(normalized);
}

async function waitForUniqueSelector(page, selector, timeoutMs = PRIMARY_SELECTOR_WAIT_MS) {
  const startedAt = Date.now();
  let lastCount = 0;

  while (Date.now() - startedAt <= timeoutMs) {
    try {
      lastCount = await resolveLocator(page, selector).count();
      if (lastCount === 1) return 1;
    } catch {
      lastCount = 0;
    }

    await page.waitForTimeout(SELECTOR_POLL_INTERVAL_MS);
  }

  return lastCount;
}

function hasUnresolvedVariables(value) {
  return typeof value === 'string' && value.includes('{{');
}

function resolveBrowserUrl(rawUrl) {
  const internalUrl = process.env.FRONTEND_INTERNAL_URL;
  if (!internalUrl) return rawUrl;

  try {
    const parsed = new URL(rawUrl);
    const isLocalhost = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (!isLocalhost) return rawUrl;

    const internal = new URL(internalUrl);
    internal.pathname = parsed.pathname;
    internal.search = parsed.search;
    internal.hash = parsed.hash;
    return internal.toString();
  } catch {
    return rawUrl;
  }
}

function escapeQuoted(value) {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function quote(value) {
  return `'${escapeQuoted(value)}'`;
}

function extractQuotedArgument(source, key) {
  const match = source.match(new RegExp(`${key}\\s*:\\s*(['"\`])([\\s\\S]*?)\\1`));
  return match?.[2] ?? null;
}

function extractFirstQuoted(source) {
  const match = source.match(/(['"`])([\s\S]*?)\1/);
  return match?.[2] ?? null;
}

function extractRoleName(selector) {
  const match = selector.match(
    /^page\.getByRole\(\s*(['"`])([^'"`]+)\1\s*,\s*\{[\s\S]*?name\s*:\s*(['"`])([\s\S]*?)\3/
  );
  if (!match) return null;
  return {
    role: match[2],
    name: match[4]
  };
}

function extractGetByText(selector) {
  const match = selector.match(/^page\.getByText\(\s*(['"`])([\s\S]*?)\1/);
  return match?.[2] ?? null;
}

function deriveSelectorCandidates(selector) {
  const normalized = selector.trim();
  const candidates = [];

  const role = extractRoleName(normalized);
  if (role?.name) {
    candidates.push(`page.getByText(${quote(role.name)})`);

    if (role.role === 'link') {
      candidates.push(`page.locator('a', { hasText: ${quote(role.name)} })`);
    }

    if (role.role === 'button') {
      candidates.push(`page.locator('button', { hasText: ${quote(role.name)} })`);
    }

    if (role.role === 'option') {
      candidates.push(`page.locator('option', { hasText: ${quote(role.name)} })`);
    }
  }

  const text = extractGetByText(normalized);
  if (text) {
    candidates.push(`page.locator('text=${text.replace(/'/g, "\\'")}')`);
    candidates.push(`page.getByText(${quote(text)})`);
  }

  const labelText = extractQuotedArgument(normalized, 'name');
  if (!role && labelText) {
    candidates.push(`page.getByText(${quote(labelText)})`);
  }

  return [...new Set(candidates.filter(Boolean))];
}

function dedupe(values) {
  return [...new Set(values.filter(Boolean))];
}

function summarizePlaywrightError(error) {
  const message = error instanceof Error ? error.message : String(error ?? 'Unknown error');
  const lines = message
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  const summary = lines[0] ?? message;
  const hint = lines
    .map((line) => PLAYWRIGHT_ERROR_HINTS.find((entry) => entry.pattern.test(line))?.message)
    .find(Boolean);

  return hint ? `${summary} Likely cause: ${hint}` : summary;
}

function stripLeadingScope(selector) {
  return selector.replace(
    /^(?:main|nav|header|footer|form|section|article|aside|dialog|\[role="navigation"\]|\[role="main"\])\s+/,
    ''
  );
}

function scopedVariants(selector) {
  const normalized = selector.trim();
  if (!normalized || normalized.startsWith('page.') || normalized.startsWith('//') || normalized.startsWith('(')) {
    return [];
  }

  const baseSelector = stripLeadingScope(normalized);
  const scopes = ['main', 'nav', 'header', 'footer', 'form', 'section', 'article', 'aside'];
  return scopes.map((scope) => `${scope} ${baseSelector}`);
}

function interpolateStep(step, variables) {
  const interpolate = (value) => {
    if (typeof value !== 'string') return value;
    return value.replace(/\{\{([^}]+)\}\}/g, (_, key) => variables[key.trim()] ?? `{{${key}}}`);
  };

  return {
    ...step,
    selector: interpolate(step.selector),
    value: interpolate(step.value),
    expected: interpolate(step.expected)
  };
}

async function performValidationAction(page, step, selector) {
  if (step.action === 'keyboardPress') {
    await page.keyboard.press(step.value ?? '');
    return;
  }

  const locator = resolveLocator(page, selector);

  switch (step.action) {
    case 'click': {
      if (step.options?.followPopup) {
        const [popup] = await Promise.all([
          page.waitForEvent('popup', { timeout: step.options.timeout ?? 30000 }),
          locator.click({ timeout: 10000 })
        ]);
        return popup;
      }
      await locator.click({ timeout: 10000 });
      await page.waitForLoadState('domcontentloaded').catch(() => undefined);
      return;
    }
    case 'fill':
      await locator.fill(step.value ?? '', { timeout: 10000 });
      return;
    case 'press':
      await locator.press(step.value ?? '', { timeout: 10000 });
      await page.waitForLoadState('domcontentloaded').catch(() => undefined);
      return;
    case 'selectOption':
      await locator.selectOption(step.value ?? '', { timeout: 10000 });
      await page.waitForLoadState('domcontentloaded').catch(() => undefined);
      return;
    case 'waitForSelector':
      await locator.waitFor({ timeout: 10000 });
      return;
    default:
      return;
  }
}

async function validateSteps(url, steps, deviceConfig, storageState, headers = []) {
  const results = [];
  const canNavigateInitialUrl = !hasUnresolvedVariables(url);
  let pageKnown = canNavigateInitialUrl;

  const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH;
  const browser = await chromium.launch({ headless: true, ...(executablePath && existsSync(executablePath) ? { executablePath } : {}) });
  const context = await browser.newContext({
    ...deviceConfig,
    ...(headers.length ? { serviceWorkers:'block' } : {}),
    ...(storageState ? { storageState } : {})
  });
  let tracePath;
  try {
    if (headers.length) {
      try {
        const dir = path.resolve(process.env.TRACES_DIR || './traces');
        await mkdir(dir, { recursive:true });
        await context.tracing.start({ screenshots:true, snapshots:true });
        tracePath = path.join(dir, 'validation-' + randomUUID() + '.zip');
      } catch { /* Validation can still run if trace storage is unavailable. */ }
    }
    let page = await siteHeaders.newProjectPage(context, headers);
    const runtime = browserActions.createRuntime(context, resolveLocator);
    if (canNavigateInitialUrl) {
      const initialTimeout = steps[0]?.action === 'goto' ? steps[0].options?.timeout : undefined;
      await page.goto(resolveBrowserUrl(url), { waitUntil: 'domcontentloaded', timeout: initialTimeout ?? 15000 });
    }

    for (const [index, step] of steps.entries()) {
      const normalizedStep = interpolateStep(step, {});
      if (index > 1 && steps[index - 2].action === 'handleDialog') await runtime.finish();
      if (['goto','click','press','keyboardPress','selectOption','fill','uploadFile'].includes(step.action)) runtime.resetResponses();
      if (browserActions.actions.has(step.action)) {
        if (!pageKnown || [step.value, step.selector, step.expected].some(v => v && hasUnresolvedVariables(v))) {
          results.push({ index, status: 'skipped', error: 'Target or variable unresolved' });
          continue;
        }
        try {
          const outcome = await runtime.run(page, normalizedStep);
          if (outcome.page) page = outcome.page;
          results.push({ index, status: 'ok', selector: step.selector });
        } catch (error) {
          results.push({ index, status: 'action_failed', error: summarizePlaywrightError(error) });
          break;
        }
        continue;
      }

      if (step.action === 'goto') {
        if (!normalizedStep.value || hasUnresolvedVariables(normalizedStep.value)) {
          pageKnown = false;
          results.push({
            index,
            status: 'skipped',
            selector: step.selector,
            error: 'Skipped until environment variables are resolved'
          });
          continue;
        }

        await page.goto(resolveBrowserUrl(normalizedStep.value), { waitUntil: 'domcontentloaded', timeout: step.options?.timeout ?? 15000 });
        pageKnown = true;
        results.push({ index, status: 'skipped' });
        continue;
      }

      if (step.action === 'assertURL' || step.action === 'assertTitle') {
        if (step.failureMode === 'continue' && !step.options?.exact && !hasUnresolvedVariables(step.expected ?? '')) {
          try {
            new RegExp(step.expected);
          } catch {
            results.push({ index, status: 'action_failed', error: 'Invalid assertion pattern.' });
            continue;
          }
        }
        if (step.expected && hasUnresolvedVariables(step.expected)) {
          results.push({ index, status: 'skipped', selector: step.selector });
          continue;
        }
        results.push({ index, status: 'skipped' });
        continue;
      }

      if (step.failureMode === 'continue' && pageKnown && step.selector && !hasUnresolvedVariables(step.selector)) {
        try {
          const locator = resolveLocator(page, step.selector);
          const target = step.action !== 'assertCount' && step.options?.nth !== undefined ? locator.nth(step.options.nth) : locator;
          const count = await target.count();
          const invalidCount = step.action === 'assertCount' && !hasUnresolvedVariables(step.expected ?? '') && !Number.isFinite(Number(step.expected));
          results.push({
            index, selector: step.selector, resolvedCount: count,
            status: invalidCount ? 'action_failed' : step.action !== 'assertCount' && count > 1 ? 'ambiguous' : 'ok',
            ...(invalidCount ? { error: 'Expected count must be numeric.' } : {})
          });
        } catch {
          results.push({ index, selector: step.selector, status: 'action_failed', error: 'Browser assertion locator could not be evaluated.' });
        }
        continue;
      }

      if (step.action === 'assertCount') {
        if (!step.expected || hasUnresolvedVariables(step.expected)) {
          results.push({ index, status: 'skipped', selector: step.selector });
          continue;
        }

        const expectedCount = Number(step.expected);
        if (Number.isNaN(expectedCount)) {
          results.push({
            index,
            status: 'not_found',
            selector: step.selector,
            resolvedCount: 0,
            error: 'assertCount requires a numeric expected value'
          });
          continue;
        }

        if (!step.selector) {
          results.push({
            index,
            status: 'not_found',
            error: 'assertCount requires a selector'
          });
          continue;
        }

        const locator = resolveLocator(page, step.selector);
        const count = await locator.count();
        if (count === expectedCount) {
          results.push({ index, status: 'ok', selector: step.selector, resolvedCount: count });
        } else {
          results.push({
            index,
            status: count > expectedCount ? 'ambiguous' : 'not_found',
            selector: step.selector,
            resolvedCount: count,
            error: `Expected ${expectedCount} elements, found ${count}`
          });
        }
        continue;
      }

      if (step.action === 'assertHidden') {
        results.push({ index, status: 'skipped', selector: step.selector });
        continue;
      }

      if (!pageKnown) {
        results.push({
          index,
          status: 'skipped',
          selector: step.selector,
          error: 'Skipped because the current page depends on unresolved variables'
        });
        continue;
      }

      if (step.action === 'keyboardPress') {
        try {
          await performValidationAction(page, normalizedStep, '');
          results.push({ index, status: 'ok' });
        } catch (error) {
          results.push({
            index,
            status: 'action_failed',
            error: summarizePlaywrightError(error)
          });
        }
        continue;
      }

      if (!step.selector) {
        results.push({ index, status: 'skipped' });
        continue;
      }

      if (hasUnresolvedVariables(step.selector)) {
        results.push({ index, status: 'skipped', selector: step.selector });
        continue;
      }

      const candidates = dedupe([
        step.selector,
        ...(step.selectorCandidates ?? []),
        ...deriveSelectorCandidates(step.selector)
      ]);
      const scopedSuggestions = scopedVariants(step.selector);
      const counts = new Map();

      counts.set(
        step.selector,
        await waitForUniqueSelector(
          page,
          step.selector,
          storageState ? AUTHENTICATED_SELECTOR_WAIT_MS : PRIMARY_SELECTOR_WAIT_MS
        )
      );

      for (const candidate of dedupe([...candidates, ...scopedSuggestions])) {
        if (candidate === step.selector) continue;
        try {
          counts.set(candidate, await resolveLocator(page, candidate).count());
        } catch {
          counts.set(candidate, 0);
        }
      }

      const count = counts.get(step.selector) ?? 0;
      const hrefCandidate = candidates.find((candidate) => candidate.includes('[href='));
      const uniqueCandidate = candidates.find((candidate) => counts.get(candidate) === 1);
      const selectedCandidate = uniqueCandidate || step.selector;

      if (count === 1) {
        try {
          page = await performValidationAction(page, normalizedStep, selectedCandidate) ?? page;
          results.push({ index, status: 'ok', selector: step.selector, resolvedCount: count });
        } catch (error) {
          results.push({
            index,
            status: 'action_failed',
            selector: step.selector,
            resolvedCount: count,
            error: summarizePlaywrightError(error)
          });
        }
        continue;
      }

      if (count === 0 && hrefCandidate) {
        const hrefCount = counts.get(hrefCandidate) ?? 0;
        if (hrefCount === 1) {
          try {
            page = await performValidationAction(page, normalizedStep, hrefCandidate) ?? page;
            results.push({ index, status: 'ok', selector: hrefCandidate, resolvedCount: hrefCount });
          } catch (error) {
            results.push({
              index,
              status: 'action_failed',
              selector: hrefCandidate,
              resolvedCount: hrefCount,
              error: summarizePlaywrightError(error)
            });
          }
          continue;
        }
      }

      if (count === 0 && scopedSuggestions.length > 0) {
        const scopedUnique = scopedSuggestions.find((candidate) => counts.get(candidate) === 1);
        if (scopedUnique) {
          try {
            page = await performValidationAction(page, normalizedStep, scopedUnique) ?? page;
            results.push({ index, status: 'ok', selector: scopedUnique, resolvedCount: 1 });
          } catch (error) {
            results.push({
              index,
              status: 'action_failed',
              selector: scopedUnique,
              resolvedCount: 1,
              error: summarizePlaywrightError(error)
            });
          }
          continue;
        }
      }

      if (count > 1 && uniqueCandidate) {
        try {
          page = await performValidationAction(page, normalizedStep, uniqueCandidate) ?? page;
          results.push({
            index,
            status: 'ok',
            selector: uniqueCandidate,
            resolvedCount: 1
          });
        } catch (error) {
          results.push({
            index,
            status: 'action_failed',
            selector: uniqueCandidate,
            resolvedCount: 1,
            error: summarizePlaywrightError(error)
          });
        }
        continue;
      }

      if (count > 1) {
        results.push({
          index,
          status: 'ambiguous',
          selector: step.selector,
          resolvedCount: count,
          suggestion: uniqueCandidate ?? candidates[0] ?? step.selector,
          error: `Found ${count} matching elements`
        });
      } else {
        results.push({
          index,
          status: 'not_found',
          selector: step.selector,
          resolvedCount: 0,
          suggestion: candidates[0] ?? step.selector,
          error: 'No matching element found'
        });
      }
    }

    try { await runtime.finish(); } catch (error) { results.push({ index: Math.max(0, steps.length - 1), status:'action_failed', error: error.message }); }
  } catch (error) {
    if (!tracePath) throw error;
    results.push({ index:results.length, status:'action_failed', error:summarizePlaywrightError(error) });
  } finally {
    if (tracePath) {
      try { await context.tracing.stop({ path:tracePath }); }
      catch { tracePath = undefined; }
    }
    await context.close().catch(() => undefined);
    await browser.close().catch(() => undefined);
  }
  const valid = results.every((result) => result.status === 'ok' || result.status === 'skipped');
  return { valid, results, tracePath };
}

async function readStdin() {
  let input = '';
  for await (const chunk of process.stdin) {
    input += chunk;
  }
  return input;
}

async function main() {
  const rawInput = await readStdin();
  const payload = JSON.parse(rawInput);
  const report = await validateSteps(payload.url, payload.steps ?? [], payload.deviceConfig, payload.storageState, payload.headers);
  process.stdout.write(JSON.stringify(report));
}

void main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(message);
  process.exitCode = 1;
});
