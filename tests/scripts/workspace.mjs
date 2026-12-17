import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../../', import.meta.url));

// Windows cannot directly spawn npm.cmd without a shell. Use the invoking npm CLI.
export function npmCommand(args) {
  return process.platform === 'win32' && process.env.npm_execpath
    ? [process.execPath, [process.env.npm_execpath, ...args]]
    : ['npm', args];
}
