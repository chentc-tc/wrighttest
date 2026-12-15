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

export const SENSITIVE_BROWSER_FIELDS = [
  'input[type=password]', 'input[type=hidden]', 'input[autocomplete$=password]', 'input[autocomplete=one-time-code]', '[data-sensitive]',
  ...['id', 'name', 'data-testid', 'aria-label'].flatMap(attribute =>
    ['password', 'passwd', 'secret', 'token', 'credential', 'api-key', 'apikey', 'authorization', 'cookie', 'otp'].map(value => `[${attribute}*="${value}" i]`))
].join(',');

const signedParameter = /signature|^sig$|^x-amz-|^x-goog-|^ticket$/i;

export function redactBrowserEvidence(value: string, variables?: VariableContext) {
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

export async function runBrowserAssertion(page: Page, step: Step & { action: BrowserAssertionAction }, variables: VariableContext) {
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
  if (result.matches) return;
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

  // Inspect only sensitivity metadata, never re-read the value used by the comparison.
  const sensitiveTarget = locator && (action === 'assertText' || action === 'assertValue') && await locator.evaluateAll((nodes, selectors) => {
    if (nodes.length !== 1) return true;
    const node = nodes[0];
    const control = node instanceof HTMLLabelElement ? node.control : node.closest('label')?.control;
    return Boolean(node.closest(selectors) || node.querySelector(selectors) || control?.closest(selectors));
  }, SENSITIVE_BROWSER_FIELDS).catch(() => true);
  const sensitiveUrlPattern = action === 'assertURL' && (isSecretVariableName(value) || /(?:sig(?:nature)?|ticket|x-amz-[a-z-]+|x-goog-[a-z-]+)=/i.test(value));
  const sensitive = isSensitiveAssertion(step) || sensitiveUrlPattern || (!missingTarget && sensitiveTarget);
  if (sensitive) throw new BrowserAssertionMismatch('[redacted]', null, 'Sensitive assertion evidence was withheld.');
  const safe = (item: AssertionValue) => typeof item === 'string' ? redactBrowserEvidence(item, variables).slice(0, 4096) : item;
  throw new BrowserAssertionMismatch(safe(expected), actual === null ? null : safe(actual), actual === null ? 'No comparable value was recorded.' : undefined);
}
