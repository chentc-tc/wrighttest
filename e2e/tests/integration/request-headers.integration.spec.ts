import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, expect, openAuthenticatedPage, apiBaseUrl } from '../support/workspace';

test('project headers are masked, isolated and shared by validation and browser runs', async ({workspace,page}) => {
  const { adminApi:api, projectId } = workspace;
  const base = '/projects/' + projectId;
  const path = base + '/request-headers';
  const hits: string[] = [];
  const server = createServer((req,res) => {
    const marker = String(req.headers['x-demo'] ?? '');
    if (req.url === '/failure') return req.socket.destroy();
    if (req.url === '/fixture') hits.push(marker);
    res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});
    res.end(marker === 'demo-value' ? '<script>localStorage.setItem("fixture","ok")</script><h1 id="ready">OK</h1>' : 'No access');
  });
  await new Promise<void>(resolve => server.listen(0,'::1',resolve));
  const origin = 'http://[::1]:' + (server.address() as AddressInfo).port;
  const url = origin + '/fixture';
  const viewer = {Authorization:'Bearer ' + workspace.viewer.token};
  const editor = {Authorization:'Bearer ' + workspace.editor.token};
  const data = {origin, name:'X-Demo',value:'demo-value'};
  const other = await (await api.post('/projects',{data:{name:'Other headers '+ Date.now()}})).json();
  const cleanup:string[] = [];
  try {
    expect((await api.post(path,{data,headers:viewer})).status()).toBe(403);
    for (const invalid of [{origin:url},{origin:'https://*.example.test'},{name:'Cookie'},{value:'bad\r\nheader'}]) {
      expect((await api.post(path,{data:{...data,...invalid}})).status()).toBe(400);
    }
    await page.route(apiBaseUrl + '/localization/public', route => route.fulfill({
      json:{activeLocale:'zh-CN',messages:{}}, headers:{'access-control-allow-origin':'*'}
    }));
    await openAuthenticatedPage(page,workspace.editor,path);
    await expect(page.locator('.wt-shell-navigation').getByText('请求头',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:/新增请求头/}).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('目标站点').fill(origin+'/');
    await dialog.getByLabel('请求头名称').fill(data.name);
    await dialog.getByLabel('请求头值',{exact:true}).fill(data.value);
    await dialog.getByRole('button',{name:/保\s*存/}).click();
    await expect(page.getByText(data.name,{exact:true})).toBeVisible();
    const list = await (await api.get(path,{headers:viewer})).json();
    const row = list.find((r:{origin:string}) => r.origin === origin);
    expect(row).toMatchObject({name:data.name, enabled:true});
    expect(row).not.toHaveProperty('value');
    expect(row).not.toHaveProperty('encryptedValue');
    const item = path+'/'+row.id;
    cleanup.push(item);
    await page.getByRole('button',{name:/编\s*辑/}).click();
    await expect(dialog.getByLabel('请求头值',{exact:true})).toHaveValue('');
    await dialog.getByLabel('请求头值',{exact:true}).fill('changed');
    await dialog.getByRole('button',{name:/保\s*存/}).click();
    await expect(dialog).not.toBeVisible();
    expect((await api.post(path,{data:{...data,name:'x-demo'}})).status()).toBe(409);
    expect((await api.patch(item,{data:{origin:'https://example.test'}})).status()).toBe(400);
    expect((await api.delete(item,{headers:viewer})).status()).toBe(403);
    expect((await api.patch('/projects/'+other.id+'/request-headers/'+row.id,{data:{enabled:false}})).status()).toBe(404);
    const validate = (id:string) => api.post('/tests/validate',{data:{projectId:id,url,steps:[],useProjectAuthentication:false}});
    const otherValidation = await validate(other.id);
    expect(otherValidation.ok(),await otherValidation.text()).toBeTruthy();
    expect(hits.pop()).toBe('');
    await validate(projectId);
    expect(hits.pop()).toBe('changed');
    await api.patch(item,{data:{enabled:false,value:data.value},headers:editor});
    await validate(projectId);
    expect(hits.pop()).toBe('');
    expect((await api.patch(item,{data:{enabled:true},headers:editor})).ok()).toBeTruthy();
    const validation = await validate(projectId);
    expect(validation.ok(),await validation.text()).toBeTruthy();
    expect((await validation.json()).traceUrl).toBeTruthy();
    expect(hits.pop()).toBe(data.value);
    const failure = await api.post('/tests/validate',{data:{projectId,url:origin+'/failure',steps:[]}});
    const report = await failure.json();
    expect(report.valid).toBe(false);
    expect(report.traceUrl).toBeTruthy();
    expect((await api.get(report.traceUrl)).status()).toBe(200);
    const check = await (await api.post(base+'/tests',{data:{
      name:'Header fixture',url,useProjectAuthentication:false,
      steps:[{action:'goto',value:url},{action:'assertVisible',selector:'#ready'}]
    }})).json();
    expect(check.id).toBeTruthy();
    cleanup.unshift('/tests/'+check.id);
    async function passed(id:string) {
      expect(id).toBeTruthy();
      await expect.poll(async () => {
        const run = await (await api.get('/runs/'+id)).json();
        return [run.status,run.trace?.available];
      },{timeout:25000}).toEqual(['PASSED',true]);
      expect(hits.pop()).toBe(data.value);
    }
    await passed((await (await api.post('/tests/'+check.id+'/run',{data:{}})).json()).testRunId);
    const suite = await (await api.post(base+'/suites',{data:{name:'Header suite',testIds:[check.id]}})).json();
    cleanup.unshift('/suites/'+suite.id);
    const batch = await (await api.post('/suites/'+suite.id+'/run',{data:{}})).json();
    await passed(batch.jobs[0].testRunId);
    const env = await (await api.post(base+'/environments',{data:{name:'Header profile',variables:{}}})).json();
    cleanup.unshift('/environments/'+env.id);
    const auth = base+'/authentication/'+env.id;
    expect((await api.put(auth,{data:{authCheckId:check.id,enabled:true}})).ok()).toBeTruthy();
    cleanup.unshift(auth);
    await passed((await (await api.post(auth+'/refresh',{data:{}})).json()).testRunId);
    const schedule = await (await api.post(base+'/schedules',{data:{name:'Header schedule',testId:check.id,cron:'*/5 * * * * *',enabled:true}})).json();
    expect(schedule.id).toBeTruthy();
    cleanup.unshift('/schedules/'+schedule.id);
    await expect.poll(async () => (await (await api.get(base+'/schedules')).json())
      .find((s:{id:string})=>s.id===schedule.id)?.lastRunStatus,{timeout:25000}).toBe('PASSED');
    expect(hits.pop()).toBe(data.value);
    await api.delete(cleanup.shift()!);
    expect((await api.delete(item,{headers:editor})).status()).toBe(204);
    cleanup.pop();
    await validate(projectId);
    expect(hits.pop()).toBe('');
  } finally {
    for (const endpoint of cleanup) await api.delete(endpoint);
    await api.delete('/projects/'+other.id);
    server.close();
    server.closeAllConnections();
  }
});
