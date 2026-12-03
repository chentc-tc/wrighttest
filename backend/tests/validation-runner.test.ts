import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import test from 'node:test';
import { parseAuthStorageState } from '../src/services/auth-state-storage';
import { runValidationInSubprocess } from '../src/services/validation-runner';
import { getAvailableDevices, resolvePlaywrightDeviceName } from '../src/utils/devices';

test('validation applies the advertised desktop presets and the 1080p default', { timeout: 15_000 }, async () => {
  const html = `<!doctype html><main></main><script>
    document.querySelector('main').textContent = [innerWidth, innerHeight, devicePixelRatio].join('x');
  </script>`;
  const url = `data:text/html,${encodeURIComponent(html)}`;

  const desktop1080p = getAvailableDevices().find((device) => device.label === 'Desktop 1920 × 1080 (1080p)');
  assert.ok(desktop1080p);
  const presets = [
    [undefined, '1920x1080x1'],
    [desktop1080p.value, '1920x1080x1'],
    ['Desktop Chrome', '1280x720x1'],
    ['Desktop Chrome HiDPI', '1920x1080x2']
  ] as const;

  for (const [device, dimensions] of presets) {
    const report = await runValidationInSubprocess(url, [{
      action: 'assertVisible',
      selector: `page.getByText('${dimensions}', { exact: true })`
    }], device);

    assert.equal(report.valid, true, `${device ?? 'default'}: ${JSON.stringify(report.results)}`);
    assert.deepEqual(report.results.map((result) => result.status), ['ok']);
  }
});

test('iPhone 18 Pro presets use mobile dimensions and touch input', { timeout: 15_000 }, async () => {
  const html = `<!doctype html>
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <main></main><script>
      document.querySelector('main').textContent = [
        screen.width, screen.height, innerWidth, devicePixelRatio, navigator.maxTouchPoints > 0
      ].join(':');
    </script>`;
  const url = `data:text/html,${encodeURIComponent(html)}`;
  const presets = [
    ['iPhone 18 Pro', '402:874:402:3:true'],
    ['iPhone 18 Pro Max', '440:956:440:3:true']
  ] as const;

  for (const [device, expected] of presets) {
    assert.ok(getAvailableDevices().some(({ label, value }) => label === device && value === device));
    assert.ok(resolvePlaywrightDeviceName(device));
    const report = await runValidationInSubprocess(url, [{
      action: 'assertVisible',
      selector: `page.getByText('${expected}', { exact: true })`
    }], device);
    assert.deepEqual(report.results.map(({ status }) => status), ['ok'], JSON.stringify(report.results));
  }
});

test('authenticated validation keeps the backend event loop available', { timeout: 15_000 }, async () => {
  const server = http.createServer((request, response) => {
    if (request.url === '/session') {
      response.writeHead(request.headers.authorization === 'test-session' ? 204 : 401).end();
      return;
    }

    response.writeHead(200, { 'content-type': 'text/html' }).end(`
      <!doctype html>
      <script>
        fetch('/session', {
          headers: { authorization: localStorage.getItem('session') || '' }
        }).then((response) => {
          if (!response.ok) return;
          const link = document.createElement('a');
          link.href = '/projects';
          link.textContent = 'Projects';
          document.body.append(link);
        });
      </script>
    `);
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');

  try {
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const origin = `http://127.0.0.1:${address.port}`;
    const storageState = parseAuthStorageState({
      cookies: [],
      origins: [
        {
          origin,
          localStorage: [{ name: 'session', value: 'test-session' }]
        }
      ]
    });

    const report = await runValidationInSubprocess(
      origin,
      [
        {
          action: 'assertVisible',
          selector: "page.getByRole('link', { name: 'Projects' })"
        }
      ],
      undefined,
      storageState
    );

    assert.equal(report.valid, true);
    assert.deepEqual(report.results.map((result) => result.status), ['ok']);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});
