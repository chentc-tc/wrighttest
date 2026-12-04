import path from 'node:path';
import fs from 'node:fs';
import type { BrowserContext, Page } from 'playwright';
import prisma from '../prisma';
import { decryptHeader } from './project-variable-crypto';

export type SiteHeader = { origin:string; name:string; value:string };

export async function loadRequestHeaders(projectId: string): Promise<SiteHeader[]> {
  const rows = await prisma.projectRequestHeader.findMany({ where:{projectId, enabled:true} });
  return rows.map(row => ({ origin:row.origin, name:row.name, value:decryptHeader(row) }));
}

// The worker runs from src or dist/src. Validation and recording use the same JS helper.
const scripts = fs.existsSync(path.resolve(__dirname, '../../scripts/site-headers.cjs'))
  ? '../../scripts' : '../../../scripts';
export const { newProjectPage } = require(path.resolve(__dirname, scripts, 'site-headers.cjs')) as {
  newProjectPage(context: BrowserContext, headers: SiteHeader[]): Promise<Page>;
};
