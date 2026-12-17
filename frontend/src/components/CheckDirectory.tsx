import { DeleteOutlined, EditOutlined, EllipsisOutlined, PlusOutlined } from '@ant-design/icons';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import axios from 'axios';
import { Button, Collapse, Empty, Input, Modal, Pagination, Dropdown, Select, Space, Table, Tag, Tooltip, Tree, message } from 'antd';
import type { DataNode } from 'antd/es/tree';
import type { ColumnsType } from 'antd/es/table';
import type { ProjectCheck } from '../types';
import { api, deleteSelectedTests, type BlockedCheck } from '../api/client';
import { AssignmentFields, blank, catalogUrl, groupChecks, selectionKey, useCatalogUpdates, useLabel, type Folder } from './catalog';
import { useProjectShell } from '../shell/ProjectShellContext';
import { ErrorState, LoadingState } from '../design-system';
import './check-directory.css';

export function CheckDirectory({ projectId, checks, writable, reload, open, columns }: {
  projectId: string; checks: ProjectCheck[]; writable: boolean; reload: () => Promise<void>;
  open: (id: string) => void; columns: (rows: ProjectCheck[]) => ColumnsType<ProjectCheck>;
}) {
  const l = useLabel();
  const { t } = useTranslation();
  const { catalog, removeChecks } = useProjectShell();
  const url = catalogUrl(projectId);
  const key = selectionKey(projectId);
  const [selected, selectModule] = useState(() => localStorage.getItem(key) || 'all');
  const current = catalog.folders.get(selected);
  const [expanded, expand] = useState<React.Key[]>(() => JSON.parse(localStorage.getItem(key + ':tree') || '[]'));
  const [groups, setGroups] = useState<string[]>(() => JSON.parse(sessionStorage.getItem(key + ':groups') || '[]'));
  const [filter, setFilter] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [picked, pick] = useState<string[]>([]);
  const [moving, setMoving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [blocked, setBlocked] = useState(new Map<string, BlockedCheck>());
  const [target, setTarget] = useState(blank);
  const [folder, setFolder] = useState<(Folder & { newParentName?: string })>();
  const [parentSearch, setParentSearch] = useState('');
  const [deleting, setDeleting] = useState<Folder>();
  const [busy, setBusy] = useState(false);
  useCatalogUpdates(projectId, catalog.refresh, reload);

  // An empty, loaded catalog is the only state that should show an ungrouped table.
  if (!catalog.ready) {
    return <div className="check-directory" aria-busy={!catalog.failed}>
      {catalog.failed ? <ErrorState title={l('分类加载失败', 'Cannot load catalog')}
        retryLabel={l('重试', 'Retry')} onRetry={catalog.refresh} /> :
        <><LoadingState rows={4} /><LoadingState rows={5} /></>}
    </div>;
  }

  function choose(id: string) {
    localStorage.setItem(key, id);
    selectModule(id);
    setPage(1);
  }
  async function submit(action: () => Promise<unknown>) {
    setBusy(true);
    try {
      await action();
      await Promise.all([catalog.refresh(), reload()]);
      setFolder(undefined);
      setDeleting(undefined);
      if (moving) { setMoving(false); pick([]); }
      message.success(deleting ? l('模块已删除', 'Module deleted') :
        moving ? l('检查项已移动', 'Checks moved') :
        folder?.id ? l('模块已更新', 'Module updated') : l('模块已创建', 'Module created'));
    } catch (e) {
      const response = axios.isAxiosError(e) ? e.response : undefined;
      const details = response?.data;
      const messages: Record<string, string> = {
        'Invalid parent module': '上级模块无效，不能选择当前模块或它的子模块。',
        'Unknown module': '该模块已不存在，请刷新目录后重试。',
        'Move checks first': '请先移出该模块及其子模块中的检查项。',
        'Invalid module': '所选模块不存在，请重新选择。',
        'Invalid check selection': '所选检查项已变更，请刷新后重新选择。',
        'Invalid catalog input': '填写的内容有误，请检查模块名称和上级模块。'
      };
      const reason = details?.message || details?.error;
      const zh = details?.code === 'DUPLICATE_MODULE' ? '该位置已有同名模块，请更换名称。' :
        response?.status === 409 ? '模块目录已变更，请刷新后重试。' :
        response?.status === 403 ? '你没有修改此项目模块的权限。' :
        response?.status === 401 ? '登录已过期，请重新登录。' :
        !response ? '无法连接服务器，请检查网络后重试。' :
        messages[reason] || '操作失败，请稍后重试。';
      message.error(l(zh, typeof reason === 'string' ? reason : 'Operation failed. Please try again.'));
    } finally { setBusy(false); }
  }
  const counts = new Map<string, number>();
  for (const t of checks) for (const id of catalog.ancestors(t.moduleId)) counts.set(id, (counts.get(id) || 0) + 1);
  const create = l('新建模块','New module');
  const edit = l('编辑模块','Edit module');
  const remove = l('删除模块','Delete module');
  const cancel = l('取消','Cancel');
  const move = l('批量移动','Move selected');
  function title(label: string, count: number, module?: Folder) {
    const blocked = count > 0;
    return <div className="catalog-name">
      <span className="catalog-label" title={module ? catalog.path(module.id) : label}>{label}</span>
      <small title={l('检查项数量（含子模块）','Checks including submodules')}>{count}</small>
      {writable && <div className="catalog-actions" onClick={e => e.stopPropagation()}
        onKeyDown={e => e.stopPropagation()}>
        {module && <Dropdown trigger={['click']} placement="bottomRight" menu={{
          items: [
            { key: 'child', icon: <PlusOutlined />, label: l('新建子模块','New submodule') },
            { key: 'edit', icon: <EditOutlined />, label: edit },
            { type: 'divider' },
            { key: 'delete', icon: <DeleteOutlined />, danger: true, disabled: blocked, label: remove },
            ...(blocked ? [{ key: 'reason', disabled: true, label: l('请先移出该模块及下级的 ' + count + ' 条检查项','Move all ' + count + ' checks out of this branch first') }] : [])
          ],
          onClick: ({ key, domEvent }) => {
            domEvent.stopPropagation();
            if (key === 'child') setFolder({ id:'', name:'', parentId:module.id });
            if (key === 'edit') setFolder(module);
            if (key === 'delete' && !blocked) setDeleting(module);
          }
        }}>
          <Button size="small" type="text" aria-label={l('模块操作','Module actions') + ' · ' + label}
            icon={<EllipsisOutlined />} />
        </Dropdown>}
      </div>}
    </div>;
  }
  function tree(parent: string | null): DataNode[] {
    return catalog.modules.filter(m => m.parentId === parent).flatMap(m => {
      const children = tree(m.id);
      if (filter && !children.length && !catalog.path(m.id).toLowerCase().includes(filter.toLowerCase())) return [];
      return [{ key:m.id, title:title(m.name, counts.get(m.id) || 0, m), children }];
    });
  }
  const all = l('全部检查项','All checks');
  const uncategorized = checks.filter(t => !t.moduleId).length;
  const nodes = [{ key:'all', title:title(all, checks.length) }, ...tree(null),
    { key:'none', title:title(catalog.path(null), uncategorized) }];
  const visible = checks.filter(t => (selected === 'none' ? !t.moduleId : !current || catalog.ancestors(t.moduleId).includes(selected))
    && (!status || (t.lastRunStatus || 'NONE') === status) && catalog.matches(t, query));
  const entries = groupChecks(visible);
  const selection = new Set(picked);
  const selectedChecks = checks.filter(check => selection.has(check.id));
  const hiddenCount = picked.length - visible.filter(check => selection.has(check.id)).length;
  const stale = picked.length !== selectedChecks.length;
  async function deleteBatch() {
    if (busy || !writable || !picked.length || stale || blocked.size) return;
    setBusy(true);
    try {
      const { count } = await deleteSelectedTests(projectId, picked);
      removeChecks(picked);
      setConfirmDelete(false);
      pick([]);
      message.success(t('batchDelete.success', { total: count }));
    } catch (error) {
      const data = axios.isAxiosError<{ code?: string; blocked?: BlockedCheck[] }>(error) ? error.response?.data : undefined;
      if (data?.code === 'CHECKS_IN_USE' && data.blocked) {
        setBlocked(new Map(data.blocked.map(item => [item.id, item])));
      } else {
        message.error(data?.code === 'STALE_SELECTION' ? t('batchDelete.stale') : t('batchDelete.failed'));
      }
    } finally {
      setBusy(false);
    }
  }
  function table(rows: ProjectCheck[]) {
    return <Table<ProjectCheck> className="wt-project-checks-table" dataSource={rows} columns={columns(rows)}
      rowKey="id" scroll={{ x: 1060 }} pagination={rows.length > 30 ? {pageSize:30, showSizeChanger:false} : false}
      rowSelection={writable ? { selectedRowKeys:picked, preserveSelectedRowKeys:true,
        onChange: ids => pick(ids as string[]) } : undefined}
      rowClassName={() => 'clickable-row'} onRow={row => ({ onClick: () => open(row.id) })} />;
  }
  const newParent = folder?.newParentName;
  const parentOptions = folder ? catalog.options.filter(o => !catalog.ancestors(o.value).includes(folder.id)) : [];
  const duplicateParent = !!newParent?.trim() && catalog.modules.some(m =>
    m.parentId === folder?.parentId && m.name === newParent.trim());
  const duplicateName = folder && newParent === undefined && catalog.modules.some(m =>
    m.id !== folder.id && m.parentId === folder.parentId && m.name === folder.name.trim());
  const pathPreview = folder?.name.trim() && (newParent === undefined || newParent.trim()) && [
    folder.parentId && catalog.path(folder.parentId), newParent?.trim(), folder.name.trim()
  ].filter(Boolean).join(' / ');
  const activePage = Math.min(page, Math.max(1, Math.ceil(entries.length / 30)));
  const items = entries.slice((activePage-1)*30, activePage*30).map(([id, rows]) => {
    const passed = rows.filter(t => t.lastRunStatus === 'PASSED').length;
    const failed = rows.filter(t => t.lastRunStatus === 'FAILED').length;
    return { key:id, label:<Space wrap><strong>{catalog.path(rows[0].moduleId)}</strong><span className="catalog-muted">{rows.length}</span></Space>,
      extra:<Tooltip title={l(
        '按当前筛选结果统计，每条检查项只看最近一次运行，不限时间。重新运行后以最新状态为准。',
        'Counts matching checks by their latest run, with no time limit. Each check counts once.'
      )}>
        <Space size={8}>
          <Tag color="green">{l('通过','Passed')} {passed}</Tag>
          <Tag color={failed ? 'red' : 'default'}>{l('失败','Failed')} {failed}</Tag>
        </Space>
      </Tooltip>,
      children: table(rows) };
  });
  return <div className="check-directory">
    <aside>
      <div className="catalog-name"><strong>{l('模块目录','Modules')}</strong>
        {writable && <Button size="small" type="link" onClick={() => setFolder({ id:'', name:'', parentId:null })}>+ {create}</Button>}</div>
      <Input allowClear placeholder={l('搜索模块','Find module')} value={filter} onChange={e => setFilter(e.target.value)} />
      <div className="catalog-scroll"><Tree blockNode virtual={false} selectedKeys={[selected]} treeData={nodes} expandedKeys={filter ? catalog.modules.map(m => m.id) : expanded}
        onExpand={ids => { expand(ids); localStorage.setItem(key + ':tree',JSON.stringify(ids)); }}
        onSelect={(_, info) => choose(String(info.node.key))} /></div>
    </aside>
    <section>
      <div className="catalog-toolbar">
        <strong>{selected === 'none' ? catalog.path(null) : current ? catalog.path(selected) : all} ({visible.length})</strong>
        <Input.Search className="catalog-search" allowClear placeholder={l('搜索检查项或模块','Find check or module')} value={query}
          onChange={e => { setQuery(e.target.value); setPage(1); }} />
        <Select style={{minWidth:125}} value={status} onChange={v => { setStatus(v); setPage(1); }}
          options={['','PASSED','FAILED','NONE','RUNNING','PENDING'].map((value,i) => ({ value,
            label:[l('全部状态','All statuses'),l('通过','Passed'),l('失败','Failed'),l('尚未运行','Never run'),l('运行中','Running'),l('排队中','Pending')][i] }))} />
        {writable && picked.length > 0 && <><Button onClick={() => { setTarget(blank); setMoving(true); }}>{move} ({picked.length})</Button>
          <Button danger icon={<DeleteOutlined />} onClick={() => { setBlocked(new Map()); setConfirmDelete(true); }}>
            {t('batchDelete.action')} ({picked.length})
          </Button>
          <Button type="link" onClick={() => pick([])}>{l('清空选择','Clear selection')}</Button></>}
      </div>
      {!visible.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE}
        description={query || status ? l('没有符合筛选条件的检查项','No matching checks') : l('暂无检查项','No checks yet')} /> : !catalog.modules.length ? table(visible) :
        <Collapse items={items} destroyInactivePanel activeKey={groups} onChange={ids => {
          const next = Array.isArray(ids) ? ids : [ids]; setGroups(next); sessionStorage.setItem(key + ':groups',JSON.stringify(next));
        }} />}
      {entries.length > 30 && <Pagination style={{marginTop:14}} current={activePage} pageSize={30} total={entries.length} showSizeChanger={false} onChange={setPage} />}
    </section>
    <Modal open={!!folder} title={folder?.id ? edit : create} onCancel={() => setFolder(undefined)}
      okText={folder?.id ? l('保存','Save') : l('创建','Create')} cancelText={cancel} confirmLoading={busy}
      okButtonProps={{disabled:!folder?.name.trim() || (newParent !== undefined && !newParent.trim()) || duplicateParent || duplicateName}} onOk={() => folder && submit(async () => {
        const result = await api.post<Folder>(url + '/modules',{ ...folder, id:folder.id || undefined });
        const saved = result.data;
        setFilter('');
        choose(saved.id);
        const parents = [...new Set([...expanded, ...catalog.ancestors(folder.parentId)])];
        if (saved.parentId && !parents.includes(saved.parentId)) parents.push(saved.parentId);
        expand(parents);
        localStorage.setItem(key + ':tree', JSON.stringify(parents));
      })}>
      {folder && <div className="catalog-form">
        <div>
          <label htmlFor="catalog-parent">{newParent === undefined ? l('上级模块','Parent module') : l('新上级模块的位置','Location of new parent')}</label>
          <p>{newParent === undefined
            ? l('留空时，当前模块将直接显示在项目下。','Leave empty to place this module at the project root.')
            : l('新上级模块将建在所选位置下。留空则建在最上层。','Leave empty to create the new parent at the project root.')}</p>
          <Select id="catalog-parent" className="catalog-parent-select" allowClear
            key={newParent === undefined ? 'existing' : 'location'}
            placeholder={l('可为空或者选择上级模块','Leave empty or select a parent module')}
            showSearch={{ onSearch:setParentSearch, optionFilterProp:'label' }}
            onOpenChange={open => { if (!open) setParentSearch(''); }}
            options={newParent === undefined && parentSearch.trim() ? [...parentOptions, {
              value: '__create_parent__',
              label: l('＋ 新建上级模块','Create parent') + ' “' + parentSearch + '”',
              disabled: parentSearch.trim().length > 200
            }] : parentOptions}
            value={folder.parentId} onChange={v => {
              if (v === '__create_parent__') setFolder({...folder, newParentName:parentSearch.trim()});
              else setFolder({...folder,parentId:v ?? null});
              setParentSearch('');
            }} />
        </div>
        {newParent !== undefined && <div>
          <div className="catalog-name">
            <label htmlFor="catalog-new-parent">{l('新上级模块名称','New parent name')}</label>
            <Button type="link" size="small" onClick={() => setFolder({...folder, newParentName:undefined})}>
              {l('取消新建','Cancel new parent')}
            </Button>
          </div>
          <p>{l('保存时将同时创建这个上级模块。','The new parent will be created when you save.')}</p>
          <Input autoFocus id="catalog-new-parent" maxLength={200} value={newParent}
            status={duplicateParent ? 'error' : undefined}
            onChange={e => setFolder({...folder, newParentName:e.target.value})} />
          {duplicateParent && <div role="alert" className="catalog-duplicate">
            {l('该位置已有同名模块，请选择已有模块或更换名称。','A module with this name already exists here. Select it or enter a different name.')}
          </div>}
        </div>}
        <div>
          <label htmlFor="catalog-name">{l('模块名称','Module name')}</label>
          <p>{l('只填写当前模块的名称，同一上级下不能重名。','Enter just the module name. Sibling names must be unique.')}</p>
          <Input id="catalog-name" placeholder={l('例如：工作台','For example, Workspace')} value={folder.name}
            status={duplicateName ? 'error' : undefined} maxLength={200}
            onChange={e => setFolder({...folder,name:e.target.value})} />
          {duplicateName && <div role="alert" className="catalog-duplicate">
            {l('该位置已有同名模块，请更换名称。','A module with this name already exists here. Enter a different name.')}
          </div>}
        </div>
        {pathPreview && <div className="catalog-preview">
          <strong>{l('保存后的位置','Path after saving')}</strong>
          <div>{pathPreview}</div>
        </div>}
      </div>}
    </Modal>
    <Modal open={!!deleting} title={remove} cancelText={cancel} confirmLoading={busy}
      okText={l('确认删除','Confirm deletion')}
      okButtonProps={{ danger:true, disabled:!!deleting && counts.has(deleting.id) }}
      onCancel={() => setDeleting(undefined)} onOk={() => deleting && submit(async () => {
        await api.delete(url + '/modules/' + deleting.id);
        if (selected === deleting.id) choose(deleting.parentId ?? 'all');
      })}>
      {deleting && <>
        <p>{l('确认删除模块','Delete module')} <strong>{catalog.path(deleting.id)}</strong>？</p>
        {counts.has(deleting.id) ? <p role="alert">{l('请先移出该模块及其子模块中的检查项。','Move checks out of this branch first.')}</p> :
          catalog.modules.some(m => m.parentId === deleting.id) &&
          <p>{l('子模块将自动上移一级，同名时加序号。','Submodules will move up one level. Duplicate names will be numbered.')}</p>}
      </>}
    </Modal>
    <Modal open={writable && confirmDelete} title={t('batchDelete.title', { total: picked.length })}
      cancelText={t('common.cancel')} okText={t('batchDelete.confirm')} confirmLoading={busy}
      cancelButtonProps={{ disabled: busy }} okButtonProps={{ danger: true, disabled: stale || !picked.length || blocked.size > 0 }}
      onCancel={() => { if (!busy) setConfirmDelete(false); }} onOk={deleteBatch}>
      <p>{t('batchDelete.warning', { runs: selectedChecks.reduce((sum, check) => sum + check.runCount, 0) })}</p>
      {hiddenCount > 0 && <p><strong>{t('batchDelete.hidden', { total: hiddenCount })}</strong></p>}
      {stale && <p role="alert">{t('batchDelete.stale')}</p>}
      {blocked.size > 0 && <div role="alert">
        {t('batchDelete.blocked', { total: blocked.size })}
        {blocked.size < picked.length && <Button type="link" onClick={() => {
          pick(picked.filter(id => !blocked.has(id)));
          setBlocked(new Map());
        }}>{t('batchDelete.exclude')}</Button>}
      </div>}
      <ul className="catalog-delete-list">
        {selectedChecks.map(check => {
          const conflict = blocked.get(check.id);
          return <li key={check.id}>
            <strong>{check.name}</strong>
            <div className="catalog-muted">{catalog.path(check.moduleId)}</div>
            {conflict?.reasons.map(reason => <div key={reason} className="catalog-duplicate">
              {t(`batchDelete.reason.${reason}`, { suite: conflict.suite })}
            </div>)}
          </li>;
        })}
      </ul>
    </Modal>
    <Modal open={moving} okText={l('确认移动','Move')} cancelText={cancel} title={move + ' (' + picked.length + ')'} onCancel={() => setMoving(false)} confirmLoading={busy}
      onOk={() => submit(() => api.patch(url + '/checks',{ids:picked,...target}))}>
      <AssignmentFields catalog={catalog} value={target} onChange={setTarget} />
    </Modal>
  </div>;
}
