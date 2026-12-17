import { createServer } from 'node:http';

const port = Number(process.env.SOFT_ASSERT_FIXTURE_PORT);
if (!port) throw new Error('Set SOFT_ASSERT_FIXTURE_PORT in the isolated root .env');

const state = new Map();
createServer(async (request, response) => {
  const url = new URL(request.url, `http://127.0.0.1:${port}`);
  const sample = url.searchParams.get('sample') ?? 'default';
  if (url.pathname === '/state') {
    response.setHeader('Content-Type', 'application/json');
    if (request.method === 'POST') state.set(sample, url.searchParams.get('value'));
    return response.end(JSON.stringify({ value: state.get(sample) ?? 'clean' }));
  }
  if (url.pathname === '/expired') {
    response.statusCode = 401;
    return response.end('Synthetic session expired');
  }
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  response.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
    <title>Soft assertion fixture</title>
    <h1>浏览器检查软断言合成样例</h1>
    <button id="prepare" onclick="changeState('dirty')">准备样本</button>
    <button id="reset" onclick="changeState('clean')">复位样本</button>
    <p>样本状态 <output id="state" data-value="loading">loading</output></p>
    <dl><dt>区间</dt><dd id="range">0个月 至 0个月</dd>
      <dt>基准刑</dt><dd id="base">0个月</dd>
      <dt>拟宣告刑</dt><dd id="proposal">0个月</dd></dl>
    <p id="third-range">第三组区间</p><p id="third-base">第三组基准</p><p id="third-proposal">第三组拟宣告</p>
    <input id="value" value="observed"><input type="password" id="password" value="synthetic-password-marker">
    <input id="checked" type="checkbox"><input id="checked-on" type="checkbox" checked>
    <span class="item">one</span><span class="item">two</span><span id="hidden" hidden>hidden</span>
    <a id="expired" href="/expired">Expire session</a>
    <script>
      const sample = new URL(location.href).searchParams.get('sample') || 'default';
      async function changeState(value) {
        const query = new URLSearchParams({ sample });
        if (value) query.set('value', value);
        const state = await fetch('/state?' + query, { method: value ? 'POST' : 'GET' }).then(r => r.json());
        document.querySelector('#state').textContent = state.value;
        document.querySelector('#state').dataset.value = state.value;
      }
      changeState();
    </script></html>`);
}).listen(port, '127.0.0.1');
