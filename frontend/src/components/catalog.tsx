import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Checkbox, ConfigProvider, Empty, Input, Select, Tree, message } from 'antd';
import type { DataNode } from 'antd/es/tree';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { ProjectCheck } from '../types';

export type Folder = { id: string; parentId: string | null; name: string };
export type Assignment = { moduleId: string | null };
type Catalog = { modules: Folder[] };
export const blank: Assignment = { moduleId: null };
export const catalogUrl = (id: string) => '/projects/' + id + '/catalog';
export const selectionKey = (id: string) => 'catalog:selected:' + id;

export function useLabel() {
  const { i18n } = useTranslation();
  return useCallback((zh: string, en: string) => i18n.language?.startsWith('zh') ? zh : en, [i18n.language]);
}

export function useCatalog(projectId?: string) {
  const [snapshot, setSnapshot] = useState<{ projectId: string; data: Catalog }>();
  const [failed, setFailed] = useState<string>();
  const sequence = useRef(0);
  const data = snapshot?.projectId === projectId ? snapshot?.data : undefined;
  const l = useLabel();
  const refresh = useCallback(async () => {
    if (!projectId) return;
    const request = ++sequence.current;
    try {
      const response = await api.get<Catalog>(catalogUrl(projectId));
      if (request !== sequence.current) return;
      setSnapshot({ projectId, data: response.data });
      setFailed(undefined);
    } catch {
      if (request !== sequence.current) return;
      setFailed(projectId);
      message.error(l('分类加载失败', 'Cannot load catalog'));
    }
  }, [projectId, l]);
  useEffect(() => {
    void refresh();
    return () => { sequence.current++; };
  }, [refresh]);
  return useMemo(() => {
    const modules = data?.modules ?? [];
    const folders = new Map(modules.map(m => [m.id, m]));
    function ancestors(id?: string | null) {
      const result: string[] = [];
      while (id && folders.has(id) && !result.includes(id)) {
        result.unshift(id);
        id = folders.get(id)?.parentId;
      }
      return result;
    }
    const path = (id?: string | null) => ancestors(id).map(k => folders.get(k)!.name).join(' / ') || l('未分类','Uncategorized');
    const options = modules.map(m => ({ value: m.id, label: path(m.id) }));
    function matches(t: ProjectCheck, query: string) {
      return [t.name, path(t.moduleId)].join(' ').toLowerCase().includes(query.trim().toLowerCase());
    }
    return { modules, ready: !!data, failed: !!projectId && failed === projectId, folders, refresh, ancestors, path, options, matches };
  }, [data, projectId, failed, refresh, l]);
}
export function useCatalogUpdates(projectId: string, refresh: () => Promise<void>, reload: () => Promise<void>) {
  useEffect(() => {
    let last: string | null | undefined;
    let stopped = false;
    const sync = () => { void refresh(); void reload(); };
    const check = async () => {
      if (document.hidden) return;
      try {
        const { data } = await api.get<{ revision: string | null }>(catalogUrl(projectId) + '/revision');
        if (stopped) return;
        if (last !== undefined && last !== data.revision) sync();
        last = data.revision;
      } catch { /* Keep the user's selection and retry on the next interval. */ }
    };
    void check();
    const timer = window.setInterval(check, 10000);
    window.addEventListener('focus', sync);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', sync);
    };
  }, [projectId, refresh, reload]);
}

export type Directory = ReturnType<typeof useCatalog>;

export function AssignmentFields({ catalog, value, onChange, disabled }: {
  disabled?: boolean; catalog: Directory; value: Assignment; onChange: (v: Assignment) => void;
}) {
  const l = useLabel();
  const label = l('所属模块','Module');
  return <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(185px,1fr))', gap: 16 }}>
    <div>{label}<Select disabled={disabled} aria-label={label} style={{ width:'100%', marginTop: 6 }} allowClear showSearch optionFilterProp="label"
      placeholder={l('未分类','Uncategorized')} options={catalog.options} value={value.moduleId}
      onChange={id => onChange({ moduleId: id ?? null })} /></div>
  </div>;
}

export function groupChecks(checks: ProjectCheck[]) {
  const groups = new Map<string, ProjectCheck[]>();
  for (const check of checks) {
    const key = check.moduleId ?? 'none';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(check);
  }
  return [...groups.entries()];
}

function suiteTreeHeight() {
  return Math.min(560, Math.max(200, window.innerHeight - 440));
}

export function SuitePicker({ projectId, checks, selected, onChange, reload, catalog }: {
  projectId: string; checks: ProjectCheck[]; selected: string[]; onChange: (ids: string[]) => void;
  reload: () => Promise<void>; catalog: Directory;
}) {
  const l = useLabel();
  const [query, setQuery] = useState('');
  const [only, setOnly] = useState(false);
  const [expanded, setExpanded] = useState<React.Key[]>([]);
  useCatalogUpdates(projectId, catalog.refresh, reload);
  useEffect(() => { void reload(); void catalog.refresh(); }, [reload, catalog.refresh]);
  const [treeHeight, setTreeHeight] = useState(suiteTreeHeight);
  useEffect(() => {
    const resize = () => setTreeHeight(suiteTreeHeight());
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  const chosen = new Set(selected);
  const visible = checks.filter(t => (!only || chosen.has(t.id)) && (!query || catalog.matches(t, query)));
  const keys: string[] = [];
  function checkbox(label: string, items: ProjectCheck[], leaf = false) {
    const count = items.filter(t => chosen.has(t.id)).length;
    // Label clicks focus the input after mouseup. Tree would scroll to its first node and unmount the input.
    return <Checkbox disabled={!items.length} checked={items.length > 0 && count === items.length} indeterminate={count > 0 && count < items.length}
      onFocus={e => e.stopPropagation()}
      onBlur={e => e.stopPropagation()}
      onClick={e => e.stopPropagation()} onChange={e => {
        const ids = new Set(items.map(t => t.id));
        onChange(e.target.checked ? [...new Set([...selected, ...ids])] : selected.filter(id => !ids.has(id)));
      }}>
      <span title={label} className="wt-suite-node-name">{label}</span>
      {!leaf && <span className="wt-suite-count">{count}/{items.length}</span>}
    </Checkbox>;
  }
  function leaves(items: ProjectCheck[]): DataNode[] {
    return items.map(t => ({ key:'check-' + t.id, title:checkbox(t.name, [t], true) }));
  }
  function branch(parent: string | null, items: ProjectCheck[]): DataNode[] {
    return catalog.modules.filter(m => m.parentId === parent).flatMap(m => {
      const rows = items.filter(t => catalog.ancestors(t.moduleId).includes(m.id));
      if (only && !rows.length) return [];
      const children = branch(m.id, rows);
      if (query && !rows.length && !children.length && !catalog.path(m.id).toLowerCase().includes(query.trim().toLowerCase())) return [];
      keys.push(m.id);
      return [{ key:m.id, title:checkbox(m.name, rows),
        children:[...leaves(rows.filter(t => t.moduleId === m.id)), ...children] }];
    });
  }
  const nodes = branch(null, visible);
  const rest = visible.filter(t => !t.moduleId);
  if (rest.length) {
    keys.push('none');
    nodes.push({ key:'none', title:checkbox(catalog.path(null), rest),
      children:leaves(rest) });
  }
  return <div className="wt-suite-picker">
    <div className="wt-suite-toolbar">
      <Input.Search allowClear placeholder={l('搜索模块或检查项','Search modules or checks')} value={query} onChange={e => setQuery(e.target.value)} />
      <Checkbox checked={only} onChange={e => setOnly(e.target.checked)}>{l('仅看已选','Selected only')} ({selected.length})</Checkbox>
    </div>
    {nodes.length ? <ConfigProvider theme={{ components: { Tree: { titleHeight: 34 } } }}>
      <Tree height={treeHeight} blockNode selectable={false} treeData={nodes}
      expandedKeys={query || only || !catalog.modules.length ? keys : expanded} onExpand={setExpanded} />
    </ConfigProvider> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />}
  </div>;
}
