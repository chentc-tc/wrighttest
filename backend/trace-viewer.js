// Loaded from both viewer prefixes. Keep the trace and its ticket on this origin.
(() => {
  const entry = document.currentScript.dataset.native;
  const root = document.getElementById('root');
  const raw = new URLSearchParams(location.search).get('trace');
  let started = false;
  async function fallback() {
    if (started || root.childElementCount) return;
    started = true;
    const panel = document.createElement('main');
    document.body.append(panel);
    panel.innerHTML = `
      <style>
        #wt-replay {position:fixed;inset:0;overflow:auto;background:#f7f8fa;color:#172b40;
          padding:16px;font:14px/1.5 system-ui;display:flex;flex-direction:column;gap:12px}
        #wt-replay nav:not([hidden]) {display:flex;flex-wrap:wrap;align-items:center;gap:12px}
        #wt-replay select {max-width:100%;padding:6px}
        #wt-replay input[type=range] {flex:1;min-width:100px}
        #wt-replay img {min-height:0;object-fit:contain;flex:1;width:100%}
        #wt-replay a {color:#1262bc}
      </style>
      <nav><strong>Playwright Trace · 兼容回放</strong><a hidden download="trace.zip">下载 Trace</a>
      <label>打开本地 Trace <input type="file" accept=".zip"></label></nav>
      <div>当前浏览器无法启动原生查看器。这里显示实际录屏帧，完整 DOM 快照请用 HTTPS 或本机 Playwright 打开。</div>
      <div role="status">正在读取 Trace…</div>
      <select aria-label="动作" hidden></select>
      <nav hidden><button>播放</button><input type="range" min="0" value="0" aria-label="时间轴"><output></output></nav>
      <img hidden alt="Trace 录屏帧">`;
    panel.id = 'wt-replay';
    const find = selector => panel.querySelector(selector);
    const status = find('[role=status]'), image = find('img'), range = find('[type=range]');
    const actions = find('select'), play = find('button');
    const library = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.onload = resolve;
      script.onerror = () => reject(new Error('回放组件加载失败，请刷新页面。'));
      script.src = './fflate.js';
      document.head.append(script);
    });
    let generation = 0, timer, picture;
    function stop() { clearTimeout(timer); play.textContent = '播放'; timer = undefined; }
    async function open(source) {
      const current = ++generation;
      stop();
      actions.onchange = range.oninput = play.onclick = null;
      actions.hidden = image.hidden = range.parentElement.hidden = true;
      actions.replaceChildren();
      URL.revokeObjectURL(picture);
      status.textContent = '正在读取 Trace…';
      try {
        const [buffer] = await Promise.all([source, library]);
        if (current !== generation) return;
        let size = 0;
        const files = fflate.unzipSync(new Uint8Array(buffer), { filter(file) {
          if (!/\.trace$|^resources\/[^/]+\.jpe?g$/i.test(file.name)) return false;
          size += file.originalSize;
          if (size > 256 * 1024 * 1024) throw new Error('Trace 过大，请下载后使用本机 Playwright 打开。');
          return true;
        }});
        const frames = [], calls = new Map();
        for (const [name, bytes] of Object.entries(files)) {
          if (!name.endsWith('.trace')) continue;
          for (const line of fflate.strFromU8(bytes).split('\n')) {
            if (!line.trim()) continue;
            const item = JSON.parse(line);
            if (item.type === 'screencast-frame' && files['resources/' + item.sha1]) frames.push(item);
            if (item.type === 'before') calls.set(item.callId, item);
            if (item.type === 'after' && calls.has(item.callId)) {
              const call = calls.get(item.callId);
              call.endTime = item.endTime;
              call.failed = Boolean(item.error);
            }
          }
        }
        frames.sort((a,b) => a.timestamp - b.timestamp);
        const list = [...calls.values()].sort((a,b) => a.startTime - b.startTime);
        for (const [index, call] of list.entries()) {
          const label = /^Step \d+ · \w+$/.test(call.title) ? call.title : call.class + '.' + call.method;
          actions.add(new Option((index + 1) + '. ' + label +
            (call.failed ? ' · 失败' : ''), String(index)));
        }
        actions.hidden = !list.length;
        status.textContent = list.length + ' 个动作 · ' + frames.length + ' 帧';
        if (!frames.length) {
          status.textContent += '。未找到录屏帧，请下载后查看原生快照。';
          return;
        }
        range.max = String(frames.length - 1);
        image.hidden = range.parentElement.hidden = false;
        function show(i) {
          range.value = String(i);
          const frame = frames[i];
          URL.revokeObjectURL(picture);
          picture = URL.createObjectURL(new Blob([files['resources/' + frame.sha1]], {type:'image/jpeg'}));
          image.src = picture;
          find('output').textContent = (i + 1) + ' / ' + frames.length + ' · ' +
            ((frame.timestamp - frames[0].timestamp) / 1000).toFixed(2) + ' s';
        }
        actions.onchange = () => {
          stop();
          const call = list[actions.selectedIndex];
          const index = frames.findIndex(f => f.timestamp >= (call.endTime ?? call.startTime));
          show(index < 0 ? frames.length - 1 : index);
        };
        range.oninput = () => { stop(); show(Number(range.value)); };
        play.onclick = () => {
          if (timer) return stop();
          play.textContent = '暂停';
          function tick(i) {
            show(i);
            if (i === frames.length - 1) return stop();
            timer = setTimeout(() => tick(i + 1), Math.max(16, frames[i+1].timestamp - frames[i].timestamp));
          }
          tick(Number(range.value) === frames.length - 1 ? 0 : Number(range.value));
        };
        show(0);
      } catch (error) {
        if (current === generation) status.textContent = '无法读取 Trace，请从运行详情重新打开。' + error.message;
      }
    }
    find('[type=file]').onchange = event => {
      const file = event.target.files[0];
      if (file) void open(file.arrayBuffer());
    };
    if (!raw || !raw.startsWith('/api/artifacts?ticket=')) {
      status.textContent = '请选择本地 Trace ZIP 文件。';
      return;
    }
    find('a').href = raw;
    find('a').hidden = false;
    void open(fetch(raw, {redirect:'error', cache:'no-store'}).then(response => {
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.arrayBuffer();
    }));
  }
  try {
    if (!window.isSecureContext || !navigator.serviceWorker) return void fallback();
    const timeout = setTimeout(fallback, 12000);
    const observer = new MutationObserver(() => {
      if (root.childElementCount) {
        clearTimeout(timeout);
        observer.disconnect();
        document.getElementById('wt-replay')?.remove();
      }
    });
    observer.observe(root, {childList:true});
    import(entry).catch(fallback);
  } catch { void fallback(); }
})();
