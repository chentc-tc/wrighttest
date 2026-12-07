import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export default defineConfig(({ mode }) => {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const env = loadEnv(mode, rootDir, '');
  const frontendPort = Number(env.FRONTEND_PORT ?? 5173);
  const backendUrl = env.VITE_BACKEND_URL ?? `http://localhost:${env.BACKEND_PORT ?? 3000}`;
  const remoteTrace = mode === 'remote-trace';
  const remote = remoteTrace ? new URL(env.WRIGHTTEST_URL) : undefined;
  if (remote && (remote.username || remote.password || remote.search || remote.hash ||
      !['http:', 'https:'].includes(remote.protocol) || !['/api', '/api/'].includes(remote.pathname))) {
    throw new Error('WRIGHTTEST_URL must be the deployed WrightTest API URL ending in /api');
  }
  const packageJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8')) as { version?: string };

  const readGitValue = (command: string) => {
    try {
      return execSync(command, { cwd: rootDir, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    } catch {
      return '';
    }
  };

  const appVersion = env.VITE_APP_VERSION || packageJson.version || '';
  const gitCommit = env.VITE_GIT_COMMIT || readGitValue('git rev-parse --short HEAD');
  const buildDate = env.VITE_BUILD_DATE || new Date().toISOString();
  const appEnvironment = env.VITE_APP_ENV || (mode === 'development' ? 'local' : mode);

  return {
    envDir: rootDir,
    plugins: [react()],
    define: {
      ...(remoteTrace && { 'import.meta.env.VITE_BACKEND_URL': JSON.stringify('/api') }),
      'import.meta.env.VITE_APP_VERSION': JSON.stringify(appVersion),
      'import.meta.env.VITE_GIT_COMMIT': JSON.stringify(gitCommit),
      'import.meta.env.VITE_BUILD_DATE': JSON.stringify(buildDate),
      'import.meta.env.VITE_APP_ENV': JSON.stringify(appEnvironment)
    },
    server: {
      host: remoteTrace || env.WRIGHTTEST_RECORDING_CONTAINER?.trim() ? '127.0.0.1' : undefined,
      strictPort: remoteTrace,
      port: frontendPort,
      proxy: {
        '/api': {
          target: remote?.origin ?? backendUrl,
          changeOrigin: true
        },
        '/health': {
          target: backendUrl,
          changeOrigin: true
        }
      }
    }
  };
});
