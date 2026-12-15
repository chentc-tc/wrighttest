import type { BrowserContext, Page } from 'playwright';
import type { Step } from '../types/step';
import { resolveLocator } from '../utils/locator';
import path from 'node:path';
import fs from 'node:fs';

const source = '../../scripts/browser-actions.cjs';
export interface BrowserRuntime {
  run(page: Page, step: Step): Promise<{ page?: Page; [key: string]: unknown }>;
  raw(page: Page): Page;
  scoped(page: Page): Page;
  finish(): Promise<void>;
  resetResponses(): void;
  dispose(): void;
}
const library = require(path.resolve(__dirname, fs.existsSync(path.resolve(__dirname, source)) ? source : '../' + source)) as {
  actions: Set<string>;
  validate(step: Step): string | undefined;
  createRuntime(context: BrowserContext, resolve: typeof resolveLocator): BrowserRuntime;
};
export const extendedActions = library.actions;
export const validateBrowserAction = library.validate;
export const browserRuntime = (context: BrowserContext) => library.createRuntime(context, resolveLocator);
