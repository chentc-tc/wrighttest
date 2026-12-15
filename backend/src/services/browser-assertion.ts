import type { Frame, Locator, Page } from 'playwright';
import type { BrowserAssertionAction, Step } from '../types/step';
import { resolveLocator } from '../utils/locator';
import { isSecretVariableName, type VariableContext } from '../utils/variable-context';

type AssertionValue = string | number | boolean;
type TextMatcher = { string?: string; regexSource?: string; regexFlags?: string; normalizeWhiteSpace?: boolean; matchSubstring?: boolean };

// Playwright 1.61's public expect() formats infrastructure errors and mismatches alike.
// Its locator/frame comparison retains the timeout flag and the last value from the same retry.
type ExpectTarget = {
  _expect(expression: string, options: {
    timeout: number;
    expectedText?: TextMatcher[];
    expectedNumber?: number;
    expectedValue?: { checked: undefined; indeterminate: undefined };
  }): Promise<{ matches: boolean; timedOut?: boolean; received?: { value?: unknown }; errorMessage?: string }>;
};

export class BrowserAssertionMismatch extends Error {
  constructor(
    readonly expected: AssertionValue,
    readonly actual: AssertionValue | null,
    readonly actualUnavailableReason?: string
  ) {
    super('Browser assertion did not match before its timeout.');
  }
}

// Explicit local test setting. Access to results still requires project membership.
export const rawBrowserEvidence = () => process.env.WRIGHTTEST_RAW_BROWSER_EVIDENCE === '1';

export const SENSITIVE_BROWSER_FIELDS = [
  'input[type=password]', 'input[type=hidden]', 'input[autocomplete$=password]', 'input[autocomplete=one-time-code]', '[data-sensitive]',
  ...['id', 'name', 'data-testid', 'aria-label'].flatMap(attribute =>
    ['password', 'passwd', 'secret', 'token', 'credential', 'api-key', 'apikey', 'authorization', 'cookie', 'otp'].map(value => `[${attribute}*="${value}" i]`))
].join(',');

const signedParameter = /signature|^sig$|^x-amz-|^x-goog-|^ticket$/i;

export function redactBrowserEvidence(value: string, variables?: VariableContext) {
  if (rawBrowserEvidence()) return value;
  return (variables ? variables.redact(value) : value).replace(/https?:\/\/[^\s"'<>]+/gi, candidate => {
    try {
      const url = new URL(candidate);
      if (url.username || url.password || [...url.searchParams.keys()].some(key =>
        isSecretVariableName(key) || signedParameter.test(key))) return `${url.origin}${url.pathname}?[redacted]`;
      if (url.hash && /[=?]/.test(url.hash)) return `${url.origin}${url.pathname}${url.search}#[redacted]`;
    } catch { /* An assertion may contain a URL pattern instead of a URL. */ }
    return candidate;
  });
}

export function isSensitiveAssertion(step: Step) {
  return Boolean(step.secret || (step.selector && isSecretVariableName(step.selector)));
}

// Match the actual browser node, including a fill through a label or a fallback locator.
// Only inspect identity and field metadata here. The matcher supplies the recorded value.
export async function isSensitiveTarget(target: Locator, fills: ReadonlySet<Locator>) {
  try {
    for (const fill of fills) {
      if (fill.page() !== target.page()) continue;
      const nodes = await fill.elementHandles();
      try {
        const sameControl = await target.evaluateAll((targets, filled) => {
          return targets.some(node => {
            const targetControl = node instanceof HTMLLabelElement ? node.control ?? node : node;
            return filled.some(input => targetControl.contains(input instanceof HTMLLabelElement ? input.control ?? input : input));
          });
        }, nodes);
        if (sameControl) return true;
      } finally {
        await Promise.all(nodes.map(node => node.dispose()));
      }
    }
    return await target.evaluateAll((nodes, selectors) => {
      if (nodes.length !== 1) return true;
      const node = nodes[0];
      const control = node instanceof HTMLLabelElement ? node.control : node.closest('label')?.control;
      return Boolean(node.closest(selectors) || node.querySelector(selectors) || control?.closest(selectors));
    }, SENSITIVE_BROWSER_FIELDS);
  } catch {
    // A detached frame or changed document cannot establish that the target is safe.
    return true;
  }
}

export async function browserScreenshotMasks(page: Page, step: Step, variables: VariableContext, fills: ReadonlySet<Locator>) {
  if (rawBrowserEvidence()) return [];
  const secrets = [...new Set(variables.getSecretValues())];
  const mask = [...fills].filter(locator => locator.page() === page);
  for (const frame of page.frames()) {
    mask.push(frame.locator(SENSITIVE_BROWSER_FIELDS));
    for (const value of secrets) mask.push(frame.getByText(value, { exact: !fills.size && value.length < 3 }));
    if (!fills.size || !secrets.length) continue;

    // An app may copy the fill into another control's live value, invisible to getByText.
    // Compare in the worker so no secret list is sent to page scripts or third-party frames.
    const controls = frame.locator('input:not([type=password]):not([type=hidden]), textarea');
    const displayed = await controls.evaluateAll(nodes => nodes.map(node =>
      node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement ? node.value : ''
    ));
    displayed.forEach((value, index) => {
      if (secrets.some(secret => value.includes(secret))) mask.push(controls.nth(index));
    });
  }
  if (step.action !== 'fill' && isSensitiveAssertion(step)) {
    mask.push(step.selector ? resolveLocator(page, step.selector) : page.locator('body'));
  }
  return mask;
}

const withheldComparison = {
  expected: '[redacted]',
  actual: null,
  actualUnavailableReason: 'Sensitive assertion evidence was withheld.'
} as const;

// Earlier workers hid the fill target but did not identify later aliases or echoes.
// Do not infer historical sensitivity from a potentially edited Check.
export function legacySensitiveFillIndex(results: unknown) {
  if (rawBrowserEvidence() || !Array.isArray(results)) return -1;
  return results.findIndex(step => step?.action === 'fill' && step.sensitiveFill === undefined &&
    (step.target === '[redacted]' || step.secret === true));
}

export function withholdLegacyEvidence(result: Record<string, unknown>) {
  const hasComparison = typeof result.actual === 'string' || typeof result.expected === 'string';
  return {
    index: result.index,
    action: result.action,
    status: result.status,
    durationMs: result.durationMs,
    failureMode: result.failureMode,
    continued: result.continued,
    target: '[redacted]',
    ...(hasComparison ? withheldComparison : {}),
    error: result.error ? 'Sensitive historical diagnostics were withheld.' : null,
    screenshot: null,
    ...(result.screenshot || result.screenshotError ? { screenshotError: 'Sensitive historical screenshot was withheld.' } : {})
  };
}

function textMatcher(value: string | RegExp, normalizeWhiteSpace = false, matchSubstring = false): TextMatcher[] {
  return [{
    ...(typeof value === 'string' ? { string: value } : { regexSource: value.source, regexFlags: value.flags }),
    normalizeWhiteSpace,
    matchSubstring
  }];
}

function assertionPattern(value: string) {
  try {
    return new RegExp(value);
  } catch {
    throw new Error('Invalid browser assertion pattern.');
  }
}

export async function runBrowserAssertion(page: Page, step: Step & { action: BrowserAssertionAction }, variables: VariableContext, fills: ReadonlySet<Locator>) {
  const { action } = step;
  const timeout = step.options?.timeout ?? 10_000;
  const exact = step.options?.exact;
  const value = step.expected ?? '';
  let locator: Locator | undefined;
  let target: Locator | Frame = page.mainFrame();
  if (action !== 'assertURL' && action !== 'assertTitle') {
    locator = resolveLocator(page, step.selector!);
    if (step.options?.nth !== undefined && action !== 'assertCount') locator = locator.nth(step.options.nth);
    target = locator;
  }

  let expression: string;
  let expected: AssertionValue = value;
  let options: Omit<Parameters<ExpectTarget['_expect']>[1], 'timeout'> = {};
  switch (action) {
    case 'assertVisible': expression = 'to.be.visible'; expected = true; break;
    case 'assertHidden': expression = 'to.be.hidden'; expected = false; break;
    case 'assertChecked':
      expression = 'to.be.checked'; expected = true;
      options = { expectedValue: { checked: undefined, indeterminate: undefined } };
      break;
    case 'assertCount':
      expression = 'to.have.count'; expected = Number(value);
      if (!Number.isFinite(expected)) throw new Error('Expected count must be numeric.');
      options = { expectedNumber: expected };
      break;
    case 'assertText':
      expression = 'to.have.text';
      options = { expectedText: textMatcher(exact ? new RegExp(`^${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) : value, true, !exact) };
      break;
    case 'assertValue': expression = 'to.have.value'; options = { expectedText: textMatcher(value) }; break;
    case 'assertURL':
      expression = 'to.have.url';
      options = { expectedText: textMatcher(exact ? (URL.canParse(value) ? new URL(value).href : value) : assertionPattern(value)) };
      break;
    case 'assertTitle': expression = 'to.have.title'; options = { expectedText: textMatcher(exact ? value : assertionPattern(value), true) }; break;
  }

  const result = await (target as unknown as ExpectTarget)._expect(expression, { timeout, ...options });
  if (result.matches) {
    if (!rawBrowserEvidence()) return;
    const received = result.received?.value;
    const actual = typeof received === 'string' || typeof received === 'number' || typeof received === 'boolean' ? received : null;
    return { expected, actual, ...(actual === null ? { actualUnavailableReason: 'Matcher returned no value.' } : {}) };
  }
  const missingTarget = Boolean(locator && result.errorMessage === 'Error: element(s) not found');
  const received = result.received?.value;
  const observed = typeof received === 'string' || typeof received === 'number' || typeof received === 'boolean';
  if (!result.timedOut || (result.errorMessage && !missingTarget) || (!observed && !missingTarget)) {
    if (result.errorMessage?.includes('strict mode violation')) throw new Error('Browser assertion locator matched multiple elements in strict mode.');
    if (result.errorMessage) throw new Error('Browser assertion could not evaluate its locator or target.');
    throw new Error('Browser assertion was interrupted before a comparison completed.');
  }

  let actual = observed ? received : null;
  if (action === 'assertVisible' || action === 'assertHidden') actual = received === 'visible';
  if (action === 'assertChecked' && !missingTarget) actual = received === 'checked' ? true : received === 'unchecked' ? false : null;

  if (rawBrowserEvidence()) {
    throw new BrowserAssertionMismatch(expected, actual, actual === null ? 'No comparable value was recorded.' : undefined);
  }
  const sensitiveTarget = !missingTarget && locator && (action === 'assertText' || action === 'assertValue') &&
    await isSensitiveTarget(locator, fills);
  const sensitiveUrlPattern = action === 'assertURL' && (isSecretVariableName(value) || /(?:sig(?:nature)?|ticket|x-amz-[a-z-]+|x-goog-[a-z-]+)=/i.test(value));
  const echoedSecret = [expected, actual].some(item => typeof item === 'string' && variables.redact(item) !== item);
  if (isSensitiveAssertion(step) || sensitiveUrlPattern || sensitiveTarget || echoedSecret) {
    throw new BrowserAssertionMismatch(withheldComparison.expected, null, withheldComparison.actualUnavailableReason);
  }
  const safe = (item: AssertionValue) => typeof item === 'string' ? redactBrowserEvidence(item, variables).slice(0, 4096) : item;
  throw new BrowserAssertionMismatch(safe(expected), actual === null ? null : safe(actual), actual === null ? 'No comparable value was recorded.' : undefined);
}
