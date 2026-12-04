import { apiBaseUrl, expect, openAuthenticatedPage, test } from '../support/workspace';

test('manual catalog, filtering and suite selection keep membership explicit', async ({page, workspace}) => {
  page.setDefaultTimeout(8000);
  const api = workspace.adminApi;
  const project = await api.post('/projects', {data:{name:'Catalog ' + Date.now()}});
  expect(project.ok()).toBeTruthy();
  const base = '/projects/' + (await project.json()).id;
  const create = async (name: string, moduleId?: string) => {
    const res = await api.post(base + '/tests', { data:{name, moduleId, url:'https://example.test'} });
    expect(res.ok()).toBeTruthy();
    return (await res.json()).id as string;
  };
  try {
    const first = await create('#893 First');
    const second = await create('#893 Second');
    const suite = await api.post(base + '/suites', {data:{ name:'Fixed', executionMode:'SEQUENTIAL', testIds:[second,first] }});
    expect(suite.ok()).toBeTruthy();
    const add = async (path: string, data: object) => {
      const res = await api.post(base + '/catalog/' + path, { data });
      expect(res.ok()).toBeTruthy();
      return res.json();
    };
    const root = await add('modules', { name:'Desk', parentId:null });
    const notes = await add('modules', { name:'Notes', parentId:root.id });
    const assign = await api.patch(base + '/catalog/checks', {data:{ids:[first,second],moduleId:root.id}});
    expect(assign.ok()).toBeTruthy();
    const catalog = await (await api.get(base + '/catalog')).json();
    expect(catalog.modules).toHaveLength(2);
    expect(catalog).not.toHaveProperty('cases');
    expect((await api.post(base + '/catalog/cases',{data:{}})).status()).toBe(404);
    expect((await api.delete(base + '/catalog/modules/' + root.id)).status()).toBe(400);
    await add('modules', { name:'Login', parentId:null });
    const archive = await add('modules', { name:'Archive', parentId:null });
    const leaf = await add('modules', { name:'Desk', parentId:archive.id });
    const nested = await add('modules', { name:'Nested', parentId:leaf.id });
    const revision = await api.get(base + '/catalog/revision');
    expect(revision.ok()).toBeTruthy();
    const before = await revision.json();
    const third = await create('Newly added', root.id);
    expect(await (await api.get(base + '/catalog/revision')).json()).not.toEqual(before);
    const paged = await api.get(base + '/catalog/checks?size=2&moduleId=' + root.id);
    expect(await paged.json()).toMatchObject({total:3,items:[{id:first},{id:second}]});
    const foreign = await api.patch('/projects/' + workspace.projectId + '/catalog/checks', {
      data:{ids:[workspace.checkId], moduleId:root.id}
    });
    expect(foreign.status()).toBe(400);
    const child = catalog.modules.find((m: { name:string }) => m.name === 'Notes');
    const cycle = await api.post(base + '/catalog/modules', {data:{id:root.id,name:'Desk',parentId:child.id}});
    expect(cycle.status()).toBe(400);
    const move = async (ids: string[], moduleId: string) => {
      const response = await api.patch(base + '/catalog/checks',{data:{ids,moduleId}});
      expect(response.ok()).toBeTruthy();
    };
    await move([first,second,third], child.id);
    expect((await api.delete(base + '/catalog/modules/' + root.id)).status()).toBe(400);
    await move([first,second,third], root.id);
    const suites = await (await api.get(base + '/suites')).json();
    expect(suites[0].testIds).toEqual([second,first]);
    expect(suites[0].executionConfig.orderedTestIds).toEqual([second,first]);
    const snapshot = await (await api.get(base + '?compact=1')).json();
    const extra = Array.from({length:1000}, (_, i) => ({
      ...snapshot.tests[0], id:'extra-' + i, name:'Load fixture ' + i, moduleId:root.id
    }));
    await page.route(apiBaseUrl + base + '?compact=1', route => route.fulfill({
      json:{...snapshot,tests:[...snapshot.tests,...extra]},
      headers:{'access-control-allow-origin':'*','access-control-allow-headers':'authorization,content-type'}
    }));
    // Hold the directory response to catch a transient flat list before groups are ready.
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route(apiBaseUrl + base + '/catalog', async route => {
      await gate;
      await route.continue();
    });
    await openAuthenticatedPage(page, workspace.owner, base + '/checks');
    try {
      await expect(page.locator('.check-directory')).toBeVisible();
      await expect(page.locator('.wt-project-checks-table')).toHaveCount(0, {timeout:1000});
      await expect(page.getByRole('button',{name:/New Check/i})).toBeVisible();
    } finally {
      release();
    }
    await page.setViewportSize({width:2480,height:1280});
    const directory = page.locator('.check-directory');
    await expect(directory).toBeVisible();
    expect((await directory.boundingBox())!.width).toBeGreaterThan(1900);
    await expect(directory.locator('input[type=file]')).toHaveCount(0);
    await expect(directory.locator('aside').getByRole('checkbox')).toHaveCount(0);
    const actions = (name: string) => page.getByRole('button', {name:'Module actions · ' + name, exact:true});
    await expect(actions('Login')).toBeVisible();
    await directory.getByText('Login',{exact:true}).click();
    await expect(directory.getByText('No checks yet')).toBeVisible();
    await page.reload();
    await expect(directory.locator('.catalog-toolbar strong')).toHaveText('Login (0)');
    await directory.getByText('All checks',{exact:true}).click();
    await expect(actions('Login')).toBeVisible();
    const findModule = directory.getByPlaceholder('Find module');
    await findModule.fill('Notes');
    await expect(actions('Notes')).toBeVisible();
    await expect(actions('Login')).toHaveCount(0);
    await findModule.clear();
    await expect(actions('Login')).toBeVisible();
    const modal = page.getByRole('dialog');
    const openNew = () => directory.getByRole('button', {name:/New module/}).click();
    await openNew();
    await expect(modal.getByRole('button',{name:'New parent module'})).toHaveCount(0);
    await modal.locator('#catalog-parent').fill('Desk');
    await page.getByText('Create parent “Desk”',{exact:true}).click();
    await modal.getByLabel('Module name', {exact:true}).fill('Draft');
    await expect(modal.getByRole('alert')).toContainText('already exists');
    await expect(modal.getByRole('button',{name:'Create',exact:true})).toBeDisabled();
    await modal.getByLabel('New parent name').fill('Cancelled parent');
    await modal.getByRole('button',{name:'Cancel',exact:true}).click();
    await openNew();
    await modal.locator('#catalog-parent').fill('Custom parent');
    await page.getByText('Create parent “Custom parent”',{exact:true}).click();
    await expect(modal.getByLabel('New parent name')).toHaveValue('Custom parent');
    await modal.getByLabel('Module name',{exact:true}).fill('Custom child');
    await expect(modal.getByText('Custom parent / Custom child',{exact:true})).toBeVisible();
    await modal.getByRole('button',{name:'Create',exact:true}).click();
    await expect(actions('Custom child')).toBeVisible();
    await actions('Custom child').click();
    await page.getByRole('menuitem',{name:/Edit module/}).click();
    await expect(modal.getByRole('button',{name:'New parent module'})).toHaveCount(0);
    await modal.locator('#catalog-parent').fill('Intermediate');
    await page.getByText('Create parent “Intermediate”',{exact:true}).click();
    await expect(modal.getByText('Custom parent / Intermediate / Custom child',{exact:true})).toBeVisible();
    await modal.getByRole('button',{name:'Save'}).click();
    await expect(actions('Intermediate')).toBeVisible();
    const saved = await (await api.get(base + '/catalog')).json();
    const parentOf = (name: string) => saved.modules.find((m: {name:string}) => m.name === name);
    expect(parentOf('Cancelled parent')).toBeUndefined();
    expect(parentOf('Intermediate').parentId).toBe(parentOf('Custom parent').id);
    expect(parentOf('Custom child').parentId).toBe(parentOf('Intermediate').id);
    await directory.getByText('All checks',{exact:true}).click();
    await actions('Desk').click();
    await expect(page.getByRole('menuitem',{name:/Delete module/})).toHaveAttribute('aria-disabled','true');
    await page.getByRole('menuitem',{name:/New submodule/}).click();
    await expect(modal.locator('.ant-select').getByTitle('Desk',{exact:true})).toBeVisible();
    await modal.getByLabel('Module name').fill('Temporary');
    await modal.getByRole('button',{name:'Create'}).click();
    await expect(actions('Temporary')).toBeVisible();
    await directory.getByText('All checks',{exact:true}).click();
    await actions('Temporary').click();
    await page.getByRole('menuitem',{name:/Edit module/}).click();
    await expect(modal.getByLabel('Module name')).toHaveValue('Temporary');
    await modal.getByLabel('Module name').fill('Renamed');
    await modal.getByRole('button',{name:'Save'}).click();
    await expect(actions('Renamed')).toBeVisible();
    await directory.getByText('All checks',{exact:true}).click();
    await actions('Renamed').click();
    await page.getByRole('menuitem',{name:/Delete module/}).click();
    await expect(modal.getByText('Desk / Renamed')).toBeVisible();
    await modal.getByRole('button',{name:'Confirm deletion'}).click();
    await expect(actions('Renamed')).toHaveCount(0);
    await expect(directory.locator('.catalog-toolbar strong')).toContainText('All checks');
    await directory.getByText('Login',{exact:true}).click();
    await expect(directory.getByText('No checks yet')).toBeVisible();
    await actions('Login').click();
    await page.getByRole('menuitem',{name:/Delete module/}).click();
    await expect(modal.getByRole('checkbox')).toHaveCount(0);
    await expect(modal.getByRole('combobox')).toHaveCount(0);
    await modal.getByRole('button',{name:'Confirm deletion'}).click();
    await expect(actions('Login')).toHaveCount(0);
    await actions('Archive').click();
    await page.getByRole('menuitem',{name:/Delete module/}).click();
    await expect(modal.getByText(/Submodules will move up/)).toBeVisible();
    await modal.getByRole('button',{name:'Confirm deletion'}).click();
    await expect(actions('Archive')).toHaveCount(0);
    const moved = await (await api.get(base + '/catalog')).json();
    expect(moved.modules).toContainEqual(expect.objectContaining({id:leaf.id,parentId:null,name:'Desk (2)'}));
    expect(moved.modules).toContainEqual(expect.objectContaining({id:nested.id,parentId:leaf.id}));
    const search = page.getByPlaceholder('Find check or module');
    await search.fill('Load fixture 999');
    await directory.locator('.ant-collapse-header').getByText('Desk',{exact:true}).click();
    await expect(page.getByRole('link',{name:'Load fixture 999'})).toBeVisible();
    expect(await directory.locator('.ant-table-content').first().evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThan(2);
    await search.clear();
    await expect(page.getByRole('link',{name:'Newly added'})).toBeVisible();
    const table = directory.locator('.wt-project-checks-table').first();
    const allBox = table.locator('thead .ant-checkbox').first();
    const rowBox = table.locator('tbody .ant-table-row .ant-checkbox').first();
    for (const box of [allBox,rowBox]) await expect(box).toHaveCSS('border-top-color','rgb(0, 0, 0)');
    await rowBox.click();
    await expect(rowBox.locator('input')).toBeChecked();
    await expect(allBox).toHaveClass(/ant-checkbox-indeterminate/);
    await expect(allBox).toHaveCSS('border-top-color','rgb(0, 0, 0)');
    await rowBox.click();
    await directory.locator('.ant-collapse-extra').first().hover();
    await expect(page.getByRole('tooltip')).toContainText('latest run');
    let releaseCheck!: () => void;
    const checkGate = new Promise<void>(resolve => { releaseCheck = resolve; });
    await page.route(apiBaseUrl + '/tests/' + third, async route => {
      await checkGate;
      await route.continue();
    });
    await page.getByRole('link',{name:'Newly added'}).click();
    try {
      await expect(page.locator('.wt-test-editor-page .wt-loading-state')).toBeVisible();
      await expect(page.getByLabel('Check name')).not.toBeVisible();
      await expect(page.locator('.wt-shell-navigation').getByRole('link',{name:'Checks',exact:true})).toBeVisible();
    } finally {
      releaseCheck();
    }
    await expect(page.getByLabel('Check name')).toHaveValue('Newly added');
    await page.locator('.wt-shell-navigation').getByRole('link',{name:'Checks',exact:true}).click();
    await expect(page.getByRole('link',{name:'Newly added'})).toBeVisible();
    await page.route(apiBaseUrl + base + '/suites', route => route.continue());
    await page.goto('/projects');
    const projectsTable = page.locator('.wt-surface-page .ant-table-content').first();
    await expect(projectsTable.locator('tbody .ant-table-row').first()).toBeVisible();
    expect(await projectsTable.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await page.goto(base + '/suites');
    await page.getByRole('button',{name:/Edit/}).click();
    const dialog = page.getByRole('dialog');
    const input = dialog.getByPlaceholder('Search modules or checks');
    await expect(input).toBeVisible();
    expect(await page.locator('.wt-suites').evaluate(el => el.clientWidth)).toBeGreaterThan(1900);
    expect(await dialog.evaluate(el => el.clientWidth)).toBeGreaterThan(1000);
    expect(await input.evaluate(el => el.clientWidth)).toBeGreaterThan(500);
    await expect(dialog.locator('.wt-suite-toolbar .ant-checkbox')).toHaveCSS('border-top-color','rgb(0, 0, 0)');
    await input.fill('Notes');
    const emptyModule = dialog.getByRole('checkbox',{name:/Notes/});
    await expect(emptyModule).toBeDisabled();
    await expect(dialog.locator('.ant-tree .ant-checkbox-disabled').first()).not.toHaveCSS('border-top-color','rgb(0, 0, 0)');
    await expect(emptyModule).not.toBeChecked();
    await input.fill('Desk');
    await expect(dialog.getByRole('checkbox',{name:'Newly added'})).not.toBeChecked();
    await expect(dialog.getByRole('checkbox',{name:'#893 First'})).toBeChecked();
    for (const box of ['.ant-checkbox-indeterminate', '.ant-checkbox-checked', '.ant-checkbox:not(.ant-checkbox-checked):not(.ant-checkbox-indeterminate):not(.ant-checkbox-disabled)']) {
      await expect(dialog.locator('.ant-tree ' + box).first()).toHaveCSS('border-top-color','rgb(0, 0, 0)');
    }
    await page.setViewportSize({width: 760, height: 700});
    await expect.poll(() => dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await page.setViewportSize({width:2480,height:1280});
    await input.fill('Newly added');
    const deskBox = dialog.getByRole('checkbox',{name:/Desk/});
    await expect(deskBox).toHaveAccessibleName('Desk 0/1');
    await deskBox.click();
    await expect(deskBox).toBeChecked();
    await input.clear();
    await input.fill('Desk');
    await expect(dialog.getByRole('checkbox',{name:'Newly added'})).toBeChecked();
    await expect(dialog.getByRole('checkbox',{name:'#893 Second'})).toBeChecked();
    expect((await (await api.get(base + '/suites')).json())[0].testIds).toEqual([second,first]);

    // Change only this page's locale, leaving the instance settings untouched.
    await page.route(apiBaseUrl + '/localization/public', route => route.fulfill({
      json:{activeLocale:'zh-CN',messages:{'project.checks':'检查项'}},
      headers:{'access-control-allow-origin':'*'}
    }));
    await page.goto(base + '/checks');
    await directory.getByRole('button',{name:/新建模块/}).click();
    await expect(modal.getByText('可为空或者选择上级模块',{exact:true})).toBeVisible();
    await expect(modal.getByRole('button',{name:/新建上级模块/})).toHaveCount(0);
    await modal.locator('#catalog-name').fill('Desk');
    await expect(modal.getByRole('alert')).toHaveText('该位置已有同名模块，请更换名称。');
    await modal.locator('#catalog-name').fill('冲突测试');
    await add('modules', {name:'冲突测试',parentId:null});
    await modal.getByRole('button',{name:/创\s*建$/,exact:true}).last().click();
    await expect(page.locator('.ant-message-error')).toHaveText('该位置已有同名模块，请更换名称。');
    await modal.locator('#catalog-name').fill('中文提示测试');
    await modal.getByRole('button',{name:/创\s*建$/}).last().click();
    await expect(page.locator('.ant-message-success')).toHaveText('模块已创建');
  } finally {
    await api.delete(base);
  }
});
