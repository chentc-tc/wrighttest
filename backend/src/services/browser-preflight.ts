import { StepSchema } from '../schemas/test.schema';
import type { Locator, Page } from 'playwright';
import { z } from 'zod';
import { browserAssertionActions, type Step } from '../types/step';
import { isSafeLocator, resolveLocator } from '../utils/locator';
import { VariableContext } from '../utils/variable-context';
import { BrowserAssertionMismatch, runBrowserAssertion } from './browser-assertion';

export class BrowserSessionError extends Error {
  constructor(message: string, readonly statusCode = 400) { super(message); }
}

const selector = z.string().trim().min(1).max(500);
const confirm = z.boolean().optional();
const timeoutMs = z.number().int().min(100).max(10_000).optional();
const delta = z.number().int().min(-10000).max(10000).default(0);
const uploadLimit = 5 * 1024 * 1024;
export const preflightSchema = z.discriminatedUnion('operation', [
  z.strictObject({ operation: z.literal('export_steps'), includeFileContent: z.boolean().optional() }),
  z.strictObject({ operation: z.literal('replay_steps'), steps: z.array(StepSchema).min(1).max(100), confirmedSideEffect: confirm }),
  z.strictObject({ operation: z.literal('validate_steps'), steps: z.array(StepSchema).min(1).max(100) }),
  z.strictObject({ operation: z.literal('capture_value'), selector: selector.optional(), captureSource: z.enum(['text','input','count','url','attribute']),
    attributeName: z.string().min(1).max(256).optional(), saveAs: z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/), replace: z.boolean().optional() }),
  z.strictObject({ operation: z.literal('wait_for_url'), urlContains: z.string().min(1).max(2048), timeoutMs }),
  z.strictObject({ operation: z.literal('wait_for_response'), urlContains: z.string().min(1).max(2048), status: z.number().int().min(100).max(599).optional(), timeoutMs }),
  z.strictObject({ operation: z.literal('handle_dialog'), decision: z.enum(['accept','dismiss']), promptText: z.string().max(500).optional(), confirmedSideEffect: confirm }),
  z.strictObject({ operation: z.literal('switch_frame'), selector: selector.optional() }),
  z.strictObject({ operation: z.literal('press'), selector: selector.optional(), key: z.string().trim().min(1).max(80), confirmedSideEffect: confirm }),
  z.strictObject({ operation: z.literal('hover'), selector }),
  z.strictObject({ operation: z.literal('scroll'), selector: selector.optional(), deltaX: delta, deltaY: delta }),
  z.strictObject({ operation: z.literal('upload_file'), selector, confirmedSideEffect: z.literal(true),
    fileName: z.string().min(1).max(200).regex(/^[^/\\:\x00-\x1f]+$/).refine(s => s !== '.' && s !== '..'),
    mimeType: z.string().max(128).regex(/^[\w.+-]+\/[\w.+-]+$/).default('application/octet-stream'),
    contentBase64: z.string().max(Math.ceil(uploadLimit / 3) * 4).base64() }),
  z.strictObject({ operation: z.literal('download'), selector, timeoutMs, confirmedSideEffect: confirm }),
  z.strictObject({ operation: z.literal('list_tabs'), minTabs: z.number().int().min(1).max(12).optional(), timeoutMs }),
  z.strictObject({ operation: z.literal('switch_tab'), tabId: z.string().uuid() }),
  z.strictObject({ operation: z.literal('close_tab'), tabId: z.string().uuid() }),
  z.strictObject({ operation: z.literal('get_text'), selector }),
  z.strictObject({ operation: z.literal('assert'), assertion: z.enum(browserAssertionActions), selector: selector.optional(),
    expected: z.string().max(4096).optional(), exact: z.boolean().optional(), timeoutMs }),
  z.strictObject({ operation: z.literal('inspect_selector'), selector })
]);
export type Preflight = z.infer<typeof preflightSchema>;

// Only literal locator arguments are accepted by interactive sessions.
const literal = String.raw`(?:"(?:[^"\\\r\n]|\\.)*"|'(?:[^'\\\r\n]|\\.)*')`;
const option = String.raw`(?:name\s*:\s*${literal}|exact\s*:\s*(?:true|false))`;
const locatorSyntax = new RegExp(String.raw`^page\.\w+\(\s*${literal}\s*(?:,\s*\{\s*${option}(?:\s*,\s*${option})?\s*\}\s*)?\)(?:\.(?:first\(\)|last\(\)|nth\(\d+\)))?$`);
export function assertSafeLocator(value: string) {
  if (value.length > 500 || !isSafeLocator(value) || !locatorSyntax.test(value.trim())) {
    throw new BrowserSessionError('Use a literal Playwright locator such as page.getByRole("button", { name: "Search" }) or page.locator("#id")');
  }
}

export async function unique(locator: Locator) {
  const count = await locator.count();
  if (count !== 1) throw new BrowserSessionError(`Locator must match exactly one element; found ${count}`, count > 1 ? 409 : 404);
  return locator;
}

export async function inspectSelector(page: Page, locator: Locator) {
  const count = await locator.count();
  const candidates = await locator.evaluateAll(nodes => nodes.slice(0, 5).map(node => {
    const testId = node.getAttribute('data-testid');
    const label = node.getAttribute('aria-label');
    const result: string[] = [];
    if (testId) result.push('page.getByTestId(' + JSON.stringify(testId) + ')');
    if (node.id) result.push('page.locator(' + JSON.stringify('#' + CSS.escape(node.id)) + ')');
    if (label) result.push('page.getByLabel(' + JSON.stringify(label) + ', { exact: true })');
    if (!result.length && node.parentElement) {
      const path: string[] = [];
      for (let el: Element | null = node; el?.parentElement && path.length < 8; el = el.parentElement) {
        path.unshift(CSS.escape(el.localName) + ':nth-child(' + (Array.from(el.parentElement.children).indexOf(el) + 1) + ')');
        if (el.parentElement.id) { path.unshift('#' + CSS.escape(el.parentElement.id)); break; }
      }
      result.push('page.locator(' + JSON.stringify(path.join(' > ')) + ')');
    }
    return result;
  }));
  const selectorCandidates: string[] = [];
  for (const [index, options] of candidates.entries()) {
    for (const candidate of options) {
      if (candidate.length > 500 || !locatorSyntax.test(candidate)) continue;
      const other = resolveLocator(page, candidate);
      if (await other.count() === 1 && await locator.nth(index).and(other).count() === 1) selectorCandidates.push(candidate);
    }
  }
  return { count, unique: count === 1, selectorCandidates, truncated: count > candidates.length };
}

export async function checkAssertion(page: Page, input: Extract<Preflight, { operation: 'assert' }>) {
  const { assertion: action, selector, expected, exact, timeoutMs } = input;
  const pageLevel = action === 'assertURL' || action === 'assertTitle';
  if (pageLevel === Boolean(selector)) throw new BrowserSessionError(pageLevel ? 'Omit selector for URL and title' : 'A selector is required');
  if (!['assertVisible', 'assertHidden', 'assertChecked'].includes(action) && expected === undefined) throw new BrowserSessionError('Expected value required');
  if (action === 'assertCount' && !/^\d{1,9}$/.test(expected!)) throw new BrowserSessionError('Expected count must be a nonnegative integer');
  const step = { action, selector, expected, options: { exact, timeout: timeoutMs ?? 5000 } } satisfies Step;
  try {
    await runBrowserAssertion(page, step, new VariableContext(), new Set());
    return { passed: true, recordedStep: step };
  } catch (error) {
    if (!(error instanceof BrowserAssertionMismatch)) throw error;
    const actual = action === 'assertValue' || action === 'assertURL' ? undefined : error.actual;
    return { passed: false, expected: error.expected, actual, reason: error.message };
  }
}
