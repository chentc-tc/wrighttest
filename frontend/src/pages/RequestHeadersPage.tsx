import { useEffect, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { isAxiosError } from 'axios';
import { Button, Form, Input, Modal, Popconfirm, Space, Switch, Table, Typography, message } from 'antd';
import { DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import { api } from '../api/client';
import { PageHeader, SectionCard } from '../design-system';
import type { ProjectShellOutletContext } from '../shell/ProjectShellContext';
import { useLabel } from '../components/catalog';

type Header = { id:string; origin:string; name:string; enabled:boolean };
type Draft = Omit<Header,'id'> & { value?:string };

export default function RequestHeadersPage() {
  const { project } = useOutletContext<ProjectShellOutletContext>();
  const l = useLabel();
  const url = '/projects/' + project.id + '/request-headers';
  const writable = project.currentUserRole === 'OWNER' || project.currentUserRole === 'EDITOR';
  const [rows, setRows] = useState<Header[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Header | null>();
  const [form] = Form.useForm<Draft>();
  const title = l('请求头','Request headers');
  const create = l('新增请求头','Add header');
  const cancel = l('取消','Cancel');
  const remove = l('删除','Delete');
  const originHint = l('请输入完整站点地址，只包含协议、域名和可选端口。','Enter only the scheme, host and optional port.');
  const nameHint = l('请输入有效的自定义请求头名称，不能使用浏览器保留字段。','Enter a valid custom header name. Reserved names are unavailable.');
  const valueHint = l('请输入非空的可打印 ASCII 字符，不含换行。','Enter printable ASCII characters without line breaks.');
  useEffect(() => {
    let active = true;
    setLoading(true);
    setRows([]);
    setEditing(undefined);
    api.get<Header[]>(url).then(r => { if (active) setRows(r.data); })
      .catch(() => { if (active) message.error(l('请求头加载失败，请刷新重试。','Could not load headers. Refresh to retry.')); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [url,l]);

  function open(row:Header | null) {
    setEditing(row);
    form.setFieldsValue({ origin:row?.origin ?? '', name:row?.name ?? '', enabled:row?.enabled ?? true, value:'' });
  }
  async function save(row: Header | null, input?:Partial<Draft>) {
    setBusy(true);
    try {
      const endpoint = row ? url + '/' + row.id : url;
      if (!input && row) {
        await api.delete(endpoint);
        setRows(prev => prev.filter(item => item.id !== row.id));
      } else {
        const {data} = row ? await api.patch<Header>(endpoint, input) : await api.post<Header>(endpoint, input);
        setRows(prev => [...prev.filter(item => item.id !== data.id), data].sort((a,b) =>
          a.origin.localeCompare(b.origin) || a.name.localeCompare(b.name)));
      }
      setEditing(undefined);
      message.success(input ? l('请求头已保存','Header saved') : l('请求头已删除','Header deleted'));
    } catch (err) {
      const data = isAxiosError(err) ? err.response?.data : undefined;
      const errors:Record<string,string> = {
        INVALID_HEADER: data?.field === 'origin' ? originHint : data?.field === 'name' ? nameHint : valueHint,
        DUPLICATE_HEADER:l('该站点已有同名请求头，请编辑已有配置。','This site already has a header with that name.'),
        ENCRYPTION_REQUIRED:l('服务器未配置加密密钥，请联系管理员。','Ask your administrator to configure the encryption key.'),
        REENTER_HEADER:l('更换站点或请求头名称时，请重新输入请求头值。','Re-enter the value when changing the site or header name.'),
        HEADER_CHANGED:l('配置已变更，请刷新后重试。','This configuration changed. Refresh and try again.'),
        FORBIDDEN:l('没有管理请求头的权限。','You cannot manage these headers.')
      };
      message.error(errors[data?.code] ?? l('操作失败，请稍后重试。','Operation failed. Try again.'));
    } finally { setBusy(false); }
  }

  return <Space orientation="vertical" size="large" style={{width:'100%'}}>
    <PageHeader title={title} description={l('项目内所有环境共用。保存后从下一次浏览器会话开始生效。','Shared across project environments. Changes apply to new browser sessions.')}
      actions={writable && <Button type="primary" icon={<PlusOutlined />} onClick={() => open(null)}>{create}</Button>} />
    <SectionCard title={l('站点配置','Site settings')}>
      <Typography.Paragraph type="secondary">{l('仅在协议、域名和端口完全匹配时发送。追踪文件可能包含请求头原文，请谨慎分享。','Headers are sent only to the exact scheme, host and port. Traces may contain original values. Share with care.')}</Typography.Paragraph>
      <Table<Header> rowKey="id" loading={loading} dataSource={rows} scroll={{x:720}} pagination={{hideOnSinglePage:true}}
        locale={{emptyText:l('暂无请求头','No request headers yet')}} columns={[
          { title:l('目标站点','Site'), dataIndex:'origin', ellipsis:true },
          { title:l('请求头名称','Header name'), dataIndex:'name', ellipsis:true },
          { title:l('请求头值','Value'), width:120, render:() => '••••••••' },
          { title:l('启用','Enabled'), width:105, render:(_,r) => <Switch aria-label={r.name} checked={r.enabled}
            disabled={!writable || busy} onChange={enabled => void save(r,{enabled})} /> },
          { title:l('操作','Actions'), width:192, hidden:!writable, render:(_,r) => <Space>
            <Button disabled={busy} icon={<EditOutlined />} onClick={() => open(r)}>{l('编辑','Edit')}</Button>
            <Popconfirm title={l('确认删除请求头？','Delete this header?')} description={r.origin + ' · ' + r.name}
              okText={remove} cancelText={cancel} okButtonProps={{danger:true}} onConfirm={() => save(r)}>
              <Button disabled={busy} danger icon={<DeleteOutlined />}>{remove}</Button>
            </Popconfirm>
          </Space> }
        ]} />
    </SectionCard>
    <Modal open={editing !== undefined} forceRender title={editing ? l('编辑请求头','Edit header') : create}
      okText={l('保存','Save')} cancelText={cancel} confirmLoading={busy} onOk={() => form.submit()}
      onCancel={() => { if (!busy) setEditing(undefined); }} afterClose={() => form.resetFields()}>
      <Form form={form} layout="vertical" onFinish={v => save(editing ?? null,{...v, value:v.value || undefined})}>
        <Form.Item name="origin" label={l('目标站点','Site')} extra={l('仅填站点地址，不含路径、参数或通配符。','Omit paths, query parameters and wildcards.')}
          rules={[{required:true,message:originHint}]}><Input placeholder="https://example.com" maxLength={2048} /></Form.Item>
        <Form.Item name="name" label={l('请求头名称','Header name')} rules={[{required:true, whitespace:true,message:nameHint}]}>
          <Input placeholder="X-Custom-Header" maxLength={128} /></Form.Item>
        <Form.Item name="value" label={l('请求头值','Header value')} extra={editing
          ? l('留空保留原值。修改站点或名称时需重新填写。','Leave blank to keep the value. Re-enter it if changing the site or name.')
          : l('加密保存，保存后无法查看原值。','Stored encrypted. The original value cannot be displayed after saving.')}
          rules={[{required:!editing, whitespace:true, message:valueHint}]}>
          <Input.Password autoComplete="new-password" maxLength={8192} placeholder={editing ? '••••••••' : l('请输入请求头值','Enter a value')} />
        </Form.Item>
        <Form.Item name="enabled" label={l('启用','Enabled')} valuePropName="checked"><Switch /></Form.Item>
      </Form>
    </Modal>
  </Space>;
}
