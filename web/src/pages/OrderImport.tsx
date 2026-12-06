import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { PAY_MODE, ROUTE, yen } from '../format';
import { downloadCsv, readSheetFile, readSheetText } from '../sheet';
import { Btn, Card, ErrorBox, Note, Page, Table, Tag, TextArea, useAction, useLoad } from '../ui';

interface Template { columns: { field: string; header: string; hint: string }[]; example: Record<string, string>; maxRows: number }
interface Preview {
  rows: number; errors: { row: number; message: string }[]; ignoredColumns: string[];
  orders: { key: string; customerId: number; customerName: string; group: string; payMode: string; route: string | null; rows: number[];
    items: { row: number; description: string; qty: number; listPrice: number; unitPrice: number; marginWarning: boolean }[]; total: number; needsReview: boolean }[];
}

/** 批量导入订单：上传表格 → 预览（逐行报价、列出问题）→ 确认生成 */
export function OrderImport() {
  const nav = useNavigate();
  const { data: tpl } = useLoad(() => api.get<Template>('/admin/orders-import/template'));
  const [rows, setRows] = useState<Record<string, string>[]>();
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<Preview>();
  const [created, setCreated] = useState<{ id: number; orderNo: string; customerName: string; goodsAmount: number; status: string }[]>();
  const [err, setErr] = useState<string>();
  const { run, busy } = useAction();

  const check = async (r: Record<string, string>[]) => {
    setRows(r); setPreview(undefined); setCreated(undefined); setErr(undefined);
    if (!r.length) { setErr('表格里没有数据行'); return; }
    const p = await run(() => api.post<Preview>('/admin/orders-import/preview', { rows: r }));
    if (p) setPreview(p);
  };
  const onFile = async (f?: File) => {
    if (!f) return;
    try { await check((await readSheetFile(f)).rows); } catch (e) { setErr((e as Error).message); }
  };
  const commit = async () => {
    const r = await run(() => api.post<{ created: NonNullable<typeof created> }>('/admin/orders-import', { rows }), '订单已生成');
    if (r) { setCreated(r.created); setPreview(undefined); }
  };
  const template = () => tpl && downloadCsv('订单导入模板.csv', [tpl.columns.map((c) => c.header), tpl.columns.map((c) => tpl.example[c.header] ?? '')]);

  return (
    <Page crumbs={[{ to: '/orders', label: '订单' }]} title="批量导入订单" sub="客户发来的下单表格一次录入：一行一件商品，同一客户同一分组合并成一张订单。先预览报价，确认后才生成。">
      <Card title="1. 选择表格" extra={<Btn className="btn-sm" kind="link" onClick={template}>下载模板</Btn>}>
        <div className="row-gap" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <input type="file" aria-label="选择表格文件" accept=".csv,.xlsx" onChange={(e) => onFile(e.target.files?.[0])} />
          <span className="muted small">支持 .xlsx / .csv；一次最多 {tpl?.maxRows ?? 300} 行</span>
        </div>
        <details style={{ marginTop: 10 }}>
          <summary className="small">或直接粘贴（第一行是表头）</summary>
          <TextArea aria-label="粘贴表格" rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder={tpl?.columns.map((c) => c.header).join(',')} />
          <Btn className="btn-sm" disabled={!text.trim() || busy} onClick={() => check(readSheetText(text.replace(/\t/g, ',')).rows)}>检查</Btn>
        </details>
        {tpl && <p className="small muted" style={{ margin: '10px 0 0' }}>{tpl.columns.filter((c) => c.hint).map((c) => `${c.header}：${c.hint}`).join('；')}</p>}
      </Card>
      <ErrorBox error={err} />

      {preview && (
        <Card title={`2. 预览：${preview.rows} 行 → ${preview.orders.length} 张订单`} extra={
          <Btn kind="primary" disabled={busy || preview.errors.length > 0} onClick={commit}>确认生成 {preview.orders.length} 张订单</Btn>}>
          {preview.errors.length > 0 && (
            <Note tone="err">有 {preview.errors.length} 处问题，修改表格后重新选择文件：
              <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{preview.errors.slice(0, 50).map((e, i) => <li key={i}>第 {e.row} 行：{e.message}</li>)}</ul>
            </Note>
          )}
          {preview.ignoredColumns.length > 0 && <Note tone="warn">忽略了不认识的列：{preview.ignoredColumns.join('、')}</Note>}
          {preview.orders.map((o) => (
            <div key={o.key} style={{ marginBottom: 16 }}>
              <div className="line-row">
                <span><b>{o.customerName}</b>{o.group && <span className="muted"> · 分组 {o.group}</span>} · {PAY_MODE[o.payMode]}{o.route && ` · ${ROUTE[o.route]}`} {o.needsReview && <Tag tone="amber">需财务审核</Tag>}</span>
                <b>{yen(o.total)}</b>
              </div>
              <Table rows={o.items} rowKey={(i) => i.row} cols={[
                { title: '行', render: (i) => i.row, width: 50 },
                { title: '商品', render: (i) => i.description },
                { title: '数量', align: 'right', render: (i) => i.qty },
                { title: '官网含税价', align: 'right', render: (i) => yen(i.listPrice) },
                { title: '客户单价', align: 'right', render: (i) => <>{yen(i.unitPrice)}{i.marginWarning && <> <Tag tone="amber">低于利润下限</Tag></>}</> },
              ]} />
            </div>
          ))}
        </Card>
      )}

      {created && (
        <Card title={`已生成 ${created.length} 张订单`}>
          <Table rows={created} rowKey={(o) => o.id} onRow={(o) => nav(`/orders/${o.id}`)} cols={[
            { title: '订单号', render: (o) => <Link to={`/orders/${o.id}`}>{o.orderNo}</Link> },
            { title: '客户', render: (o) => o.customerName },
            { title: '金额', align: 'right', render: (o) => yen(o.goodsAmount) },
            { title: '状态', render: (o) => (o.status === 'quoting' ? <Tag tone="amber">待审核</Tag> : <Tag tone="blue">待付款</Tag>) },
          ]} />
        </Card>
      )}
    </Page>
  );
}
