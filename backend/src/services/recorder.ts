import type { SiteHeader } from './request-headers';
import '../setup-playwright-env';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { v4 as uuidv4 } from 'uuid';
import { chromium, devices, firefox, webkit } from 'playwright';
import { resolveBrowserUrl } from '../utils/runtime-url';
import { resolveDeviceConfig, resolvePlaywrightDeviceName } from '../utils/devices';
import { deriveSelectorCandidates } from '../utils/selector-variants';
import type { Step } from '../types/step';
import type { AuthStorageState } from './auth-state-storage';

interface RecordingSession {
  id: string;
  process: ChildProcess;
  inDocker: boolean;
  outputFile: string;
  storageFile?: string;
  startUrl: string;
  projectId: string;
  userId: string;
  status: 'active' | 'stopped';
}

const sessions = new Map<string, RecordingSession>();
const TMP_DIR = path.join(os.tmpdir(), 'wrighttest-codegen');
const PLAYWRIGHT_CLI = require.resolve('@playwright/test/cli');
const execFileAsync = promisify(execFile);
let startingRecording = false;
const BACKEND_DIR = fs.existsSync(path.resolve(process.cwd(), 'src', 'index.ts'))
  ? process.cwd()
  : path.resolve(process.cwd(), 'backend');

function getBrowserExecutablePath(browserType: 'chromium' | 'firefox' | 'webkit') {
  switch (browserType) {
    case 'chromium':
      return chromium.executablePath();
    case 'firefox':
      return firefox.executablePath();
    case 'webkit':
      return webkit.executablePath();
    default:
      return chromium.executablePath();
  }
}

function extractStringLiteral(value: string): string | null {
  const trimmed = value.trim();
  const match = trimmed.match(/^(['"`])([\s\S]*)\1$/);
  if (!match) return null;
  return match[2]
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/\\"/g, '"')
    .replace(/\\'/g, "'")
    .replace(/\\\\/g, '\\');
}

function extractFirstStringArgument(argumentsText: string): string | null {
  const match = argumentsText.match(/(['"`])([\s\S]*?)\1/);
  if (!match) return null;
  return extractStringLiteral(match[0]);
}

function parseCodegenLine(trimmed: string): Step | null {
  const gotoMatch = trimmed.match(/^await\s+page\.goto\(([\s\S]+?)\);?$/);
  if (gotoMatch) {
    const url = extractFirstStringArgument(gotoMatch[1]);
    if (!url) return null;
    return { action: 'goto', value: url };
  }

  const keyboardPressMatch = trimmed.match(/^await\s+page\.keyboard\.press\((.+)\);?$/);
  if (keyboardPressMatch) {
    const key = extractFirstStringArgument(keyboardPressMatch[1]);
    if (!key) return null;
    return { action: 'keyboardPress', value: key };
  }

  const actionMatch = trimmed.match(
    /^await\s+(.+?)\.(click|fill|press|selectOption|check|uncheck)\(([\s\S]*?)\);?$/
  );
  if (!actionMatch) return null;

  const selector = actionMatch[1].replace(/\.$/, '');
  const method = actionMatch[2];
  const args = actionMatch[3].trim();

  if (method === 'click' || method === 'check' || method === 'uncheck') {
    return {
      action: 'click',
      selector,
      selectorCandidates: deriveSelectorCandidates(selector)
    };
  }

  if (method === 'fill') {
    const value = extractFirstStringArgument(args);
    if (!value) return null;
    return { action: 'fill', selector, value };
  }

  if (method === 'press') {
    const key = extractFirstStringArgument(args);
    if (!key) return null;
    return { action: 'press', selector, value: key };
  }

  if (method === 'selectOption') {
    const value = extractFirstStringArgument(args);
    if (!value) return null;
    return { action: 'selectOption', selector, value };
  }

  const expectURLMatch = trimmed.match(/^await\s+expect\(page\)\.toHaveURL\(([\s\S]+?)\);?$/);
  if (expectURLMatch) {
    const expected = extractFirstStringArgument(expectURLMatch[1]);
    if (!expected) return null;
    return { action: 'assertURL', expected };
  }

  const expectTitleMatch = trimmed.match(/^await\s+expect\(page\)\.toHaveTitle\(([\s\S]+?)\);?$/);
  if (expectTitleMatch) {
    const expected = extractFirstStringArgument(expectTitleMatch[1]);
    if (!expected) return null;
    return { action: 'assertTitle', expected };
  }

  const expectVisibleMatch = trimmed.match(/^await\s+expect\((page\..+?)\)\.toBeVisible\(([\s\S]*?)\);?$/);
  if (expectVisibleMatch) {
    return { action: 'assertVisible', selector: expectVisibleMatch[1] };
  }

  const expectHiddenMatch = trimmed.match(/^await\s+expect\((page\..+?)\)\.toBeHidden\(([\s\S]*?)\);?$/);
  if (expectHiddenMatch) {
    return { action: 'assertHidden', selector: expectHiddenMatch[1] };
  }

  const expectTextMatch = trimmed.match(/^await\s+expect\((page\..+?)\)\.toHaveText\(([\s\S]+?)\);?$/);
  if (expectTextMatch) {
    const expected = extractFirstStringArgument(expectTextMatch[2]);
    if (!expected) return null;
    return {
      action: 'assertText',
      selector: expectTextMatch[1],
      expected,
      options: { exact: true }
    };
  }

  const containTextMatch = trimmed.match(/^await\s+expect\((page\..+?)\)\.toContainText\(([\s\S]+?)\);?$/);
  if (containTextMatch) {
    const expected = extractFirstStringArgument(containTextMatch[2]);
    if (!expected) return null;
    return {
      action: 'assertText',
      selector: containTextMatch[1],
      expected,
      options: { exact: false }
    };
  }

  const valueMatch = trimmed.match(/^await\s+expect\((page\..+?)\)\.toHaveValue\(([\s\S]+?)\);?$/);
  if (valueMatch) {
    const expected = extractFirstStringArgument(valueMatch[2]);
    if (!expected) return null;
    return { action: 'assertValue', selector: valueMatch[1], expected };
  }

  const checkedMatch = trimmed.match(/^await\s+expect\((page\..+?)\)\.toBeChecked\(([\s\S]*?)\);?$/);
  if (checkedMatch) {
    return { action: 'assertChecked', selector: checkedMatch[1] };
  }

  const countMatch = trimmed.match(/^await\s+expect\((page\..+?)\)\.toHaveCount\(([\s\S]+?)\);?$/);
  if (countMatch) {
    const expected = extractFirstStringArgument(countMatch[2]) ?? countMatch[2].trim();
    if (!expected) return null;
    return { action: 'assertCount', selector: countMatch[1], expected };
  }

  return null;
}

export function parseCodegenOutput(code: string): Step[] {
  const steps: Step[] = [];

  for (const line of code.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('await ')) continue;

    const step = parseCodegenLine(trimmed);
    if (step) {
      steps.push(step);
    }
  }

  return steps;
}

function hasProcessExited(proc: ChildProcess): boolean {
  return proc.exitCode !== null || proc.signalCode !== null;
}

async function waitForProcessExit(proc: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (hasProcessExited(proc)) return true;

  return new Promise<boolean>((resolve) => {
    const onExit = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      proc.off('exit', onExit);
      resolve(false);
    }, timeoutMs);
    proc.once('exit', onExit);
  });
}

function waitForRecordingReady(proc: ChildProcess, outputFile: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const finish = (error?: Error) => {
      clearInterval(poll);
      clearTimeout(timeout);
      proc.off('error', onError);
      proc.off('exit', onExit);
      if (error) reject(error);
      else resolve();
    };
    const onError = (error: Error) => finish(error);
    const onExit = () => finish(new Error('The Playwright browser exited before recording was ready. Check the backend log for details.'));
    // Codegen writes this file after the browser and recorder have initialized.
    const poll = setInterval(() => {
      if (fs.existsSync(outputFile)) finish();
    }, 100);
    const timeout = setTimeout(() => {
      finish(new Error('Timed out waiting for the Playwright browser to start recording.'));
    }, 15_000);
    proc.once('error', onError);
    proc.once('exit', onExit);
  });
}

function logProcessOutput(id: string, streamName: 'stdout' | 'stderr', chunk: Buffer | string) {
  const text = chunk.toString();
  if (!text.trim()) return;
  console.log(`[Codegen ${id} ${streamName}] ${text.trimEnd()}`);
}

async function terminateProcessGroup(proc: ChildProcess): Promise<void> {
  if (!proc.pid || hasProcessExited(proc)) return;

  if (process.platform === 'win32') {
    // Give Codegen time to flush the last action before terminating the browser process tree.
    await delay(250);
    if (hasProcessExited(proc)) return;
    try {
      await execFileAsync('taskkill.exe', ['/pid', String(proc.pid), '/t', '/f'], {
        windowsHide: true,
        timeout: 3000
      });
    } catch {
      if (!hasProcessExited(proc)) proc.kill();
    }
    await waitForProcessExit(proc, 1500);
    return;
  }

  const signals: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGKILL'];

  for (const signal of signals) {
    try {
      process.kill(-proc.pid, signal);
    } catch {
      try {
        proc.kill(signal);
      } catch {
        // Ignore and move on to the next signal.
      }
    }

    if (await waitForProcessExit(proc, 1500)) return;
  }
}

async function stopRecordingProcess(proc: ChildProcess, inDocker: boolean): Promise<void> {
  if (!inDocker) return terminateProcessGroup(proc);
  if (hasProcessExited(proc)) return;

  // The launcher in the recorder container closes Codegen when Docker's stdin ends.
  proc.stdin?.end();
  if (!(await waitForProcessExit(proc, 6000))) {
    proc.kill();
    await waitForProcessExit(proc, 1500);
  }
}

async function stopActiveSessions() {
  const activeSessions = Array.from(sessions.values());
  await Promise.all(activeSessions.map(async (session) => {
    sessions.delete(session.id);
    await stopRecordingProcess(session.process, session.inDocker);
    await Promise.all([
      fsPromises.rm(session.outputFile, { force: true }),
      session.storageFile ? fsPromises.rm(session.storageFile, { force: true }) : Promise.resolve()
    ]);
  }));
}

async function assertRecordingBrowserAvailable(device?: string) {
  const browserType = device && device in devices ? devices[device].defaultBrowserType : 'chromium';

  try {
    await fsPromises.access(getBrowserExecutablePath(browserType));
  } catch {
    const installHelp = browserType === 'firefox'
      ? 'Install Playwright Firefox or choose a Chromium-based desktop preset.'
      : 'Run "npm run setup" from the WrightTest directory.';
    throw new Error(`Playwright ${browserType} is required for recording. ${installHelp}`);
  }
}

function resolveDockerRecordingUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)) {
      parsed.hostname = 'host.docker.internal';
      return parsed.toString();
    }
  } catch {
    // Let Codegen handle URLs supplied without a scheme.
  }
  return url;
}

export async function startRecording(
  startUrl: string,
  device?: string,
  projectId?: string,
  userId?: string,
  storageState?: AuthStorageState,
  headers: SiteHeader[] = []
): Promise<string> {
  if (startingRecording) throw new Error('A recording is already starting.');
  startingRecording = true;

  const id = uuidv4();
  const recorderContainer = process.env.WRIGHTTEST_RECORDING_CONTAINER?.trim();
  const inDocker = Boolean(recorderContainer);
  const recordingDir = inDocker ? path.join(BACKEND_DIR, 'recordings') : TMP_DIR;
  const outputFile = path.join(recordingDir, `${id}.ts`);
  const storageFile = storageState && !headers.length ? path.join(recordingDir, `${id}.storage.json`) : undefined;
  const deviceName = resolvePlaywrightDeviceName(device);
  let proc: ChildProcess | undefined;

  try {
    await fsPromises.mkdir(recordingDir, { recursive: true, mode: 0o700 });
    if (process.platform !== 'win32') await fsPromises.chmod(recordingDir, 0o700);
    if (!inDocker) await assertRecordingBrowserAvailable(headers.length ? undefined : deviceName);
    await stopActiveSessions();

    const resolvedUrl = resolveBrowserUrl(startUrl);
    const browserUrl = inDocker ? resolveDockerRecordingUrl(resolvedUrl) : resolvedUrl;
    const browserOutputFile = inDocker ? `/recordings/${id}.ts` : outputFile;
    const deviceArgs = deviceName ? ['--device', deviceName] : [];
    const { viewport } = resolveDeviceConfig(device);
    const viewportArgs = viewport ? ['--viewport-size', `${viewport.width},${viewport.height}`] : [];
    const storageArgs = storageFile
      ? ['--load-storage', inDocker ? `/recordings/${id}.storage.json` : storageFile]
      : [];
    if (storageFile) {
      await fsPromises.writeFile(storageFile, JSON.stringify(storageState), {
        encoding: 'utf8',
        mode: 0o600,
        flag: 'wx'
      });
    }

    const codegenArgs = [
      'codegen', '--browser', 'chromium',
      ...deviceArgs, ...viewportArgs, ...storageArgs,
      '--output', browserOutputFile, '--', browserUrl
    ];
    const command = headers.length
      ? ['scripts/record-with-headers.cjs']
      : inDocker ? ['scripts/run-docker-recording.cjs', ...codegenArgs] : [PLAYWRIGHT_CLI, ...codegenArgs];
    const args = recorderContainer
      ? ['exec', '-i', '-w', '/app/backend', recorderContainer, 'node', ...command]
      : command;
    proc = spawn(inDocker ? 'docker' : process.execPath, args, {
      cwd: BACKEND_DIR,
      stdio: 'pipe',
      detached: !inDocker,
      windowsHide: true
    });
    proc.stdout?.on('data', (chunk) => logProcessOutput(id, 'stdout', chunk));
    proc.stderr?.on('data', (chunk) => logProcessOutput(id, 'stderr', chunk));
    proc.on('error', (error) => console.error(`[Codegen ${id}]`, error));
    proc.stdin?.on('error', (error) => console.error(`[Codegen ${id} stdin]`, error));
    if (headers.length) {
      proc.stdin?.write(JSON.stringify({
        url:browserUrl, outputFile:browserOutputFile, deviceConfig:resolveDeviceConfig(device),
        device:deviceName, storageState, headers
      }) + '\n');
    }
    await waitForRecordingReady(proc, outputFile);

    const session: RecordingSession = {
      id,
      process: proc,
      inDocker,
      outputFile,
      storageFile,
      startUrl: resolvedUrl,
      projectId: projectId ?? '',
      userId: userId ?? '',
      status: 'active'
    };
    proc.once('exit', () => {
      session.status = 'stopped';
      if (storageFile) {
        void fsPromises.rm(storageFile, { force: true }).catch((error) => console.warn(`[Codegen ${id}]`, error));
      }
    });
    sessions.set(id, session);
    return id;
  } catch (error) {
    if (proc) await stopRecordingProcess(proc, inDocker);
    await Promise.all([
      fsPromises.rm(outputFile, { force: true }),
      storageFile ? fsPromises.rm(storageFile, { force: true }) : Promise.resolve()
    ]);
    throw error;
  } finally {
    startingRecording = false;
  }
}

export async function stopRecording(id: string): Promise<Step[]> {
  const session = sessions.get(id);
  if (!session) {
    throw new Error(`Session ${id} not found`);
  }

  sessions.delete(id);
  await stopRecordingProcess(session.process, session.inDocker);

  let steps: Step[] = [];
  try {
    const code = await fsPromises.readFile(session.outputFile, 'utf-8');
    steps = parseCodegenOutput(code);
  } catch (error) {
    console.warn(`[Codegen ${id}] Output file not found or unreadable:`, error);
  } finally {
    await Promise.all([
      fsPromises.rm(session.outputFile, { force: true }),
      session.storageFile ? fsPromises.rm(session.storageFile, { force: true }) : Promise.resolve()
    ]);
  }

  return steps;
}

export function getRecordingStatus(id: string) {
  const session = sessions.get(id);
  if (!session) return null;

  return {
    id: session.id,
    status: session.status,
    startUrl: session.startUrl,
    outputFile: session.outputFile,
    projectId: session.projectId,
    userId: session.userId
  };
}
