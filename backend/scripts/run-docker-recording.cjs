const { spawn } = require('node:child_process');

const child = spawn(process.execPath, [
  require.resolve('@playwright/test/cli'),
  ...process.argv.slice(2)
], {
  detached: true,
  stdio: ['ignore', 'inherit', 'inherit']
});

let stopTimer;
function stop() {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null || stopTimer) return;
  child.kill('SIGINT');
  stopTimer = setTimeout(() => {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  }, 4000);
}

process.stdin.on('end', stop);
process.stdin.resume();
process.on('SIGTERM', stop);
child.on('error', (error) => console.error(error));
child.on('close', (code, signal) => {
  clearTimeout(stopTimer);
  process.stdin.destroy();
  process.exitCode = code ?? (signal ? 1 : 0);
});
