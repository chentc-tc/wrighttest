import type { TestRun } from '../types';
import { BACKEND_URL } from './runtimeConfig';

export function backendArtifactUrl(path?: string) {
  if (!path) return undefined;
  return /^https?:\/\//i.test(path) ? path : `${BACKEND_URL}${path}`;
}

export function runArtifactPath(runId: string, kind: 'viewer' | 'download' | 'screenshot', index?: number) {
  return `/runs/${encodeURIComponent(runId)}/artifacts/${kind}${index === undefined ? '' : `/${index}`}`;
}

export function screenshotArtifacts(run: TestRun) {
  return run.screenshots.map((url, position) => ({ index: run.screenshotIndices?.[position] ?? position, url }));
}

export function screenshotSource(url: string) {
  return backendArtifactUrl(url.startsWith('/api/artifacts?ticket=') ? url : `/screenshots/${url}`);
}
