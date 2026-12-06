import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, qs } from '../api';
import { useAuth } from '../auth';
import { CUSTOMER_TYPE, dt, ORDER_STATUS, PAY_MODE, ROUTE, yen } from '../format';
import { Btn, Card, ErrorBox, Input, Page, Select, StatusTag, Table, Tag, useLoad } from '../ui';

export interface OrderRow {
  id: number; orderNo: string; status: string; customerId: number; customerName: string; customerType: string; channel: string;
  currency: string; goodsAmount: number; shippingFee: number; paidJpy: number; payMode: string; route: string | null;
  needsReview: boolean; createdAt: string; itemCount: number; firstItem: string | null;
}

export function Orders() {
  const nav = useNavigate();
  const { can } = useAuth();
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const { data, error } = useLoad(() => api.get<OrderRow[]>(`/admin/orders${qs({ status, q: query })}`), [status, query]);

  return (
    <Page title="订单" sub="最近 500 张；点击行查看详情" actions={can('cs', 'wholesale_manager') && <><Btn onClick={() => nav('/orders/import')}>批量导入</Btn><Btn kind="primary" onClick={() => nav('/orders/new')}>+ 新建订单</Btn></>}>
      <Card>
        <form className="filters" style={{ marginBottom: 12 }} onSubmit={(e) => { e.preventDefault(); setQuery(q.trim()); }}>
          <Select aria-label="状态" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="全部状态"
            options={Object.entries(ORDER_STATUS).map(([k, [l]]) => [k, l])} />
          <Input type="search" placeholder="订单号 / 客户名" aria-label="搜索" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 220 }} />
          <Btn type="submit">搜索</Btn>
        </form>
        <ErrorBox error={error} />
        <Table<OrderRow>
          rows={data}
          rowKey={(o) => o.id}
          onRow={(o) => nav(`/orders/${o.id}`)}
          rowClass={(o) => (o.status === 'quoting' ? 'warn' : undefined)}
          cols={[
            { title: '订单号', render: (o) => <b>{o.orderNo}</b> },
            { title: '状态', render: (o) => <StatusTag map={ORDER_STATUS} value={o.status} /> },
            { title: '客户', render: (o) => <>{o.customerName} <span className="muted">· {CUSTOMER_TYPE[o.customerType]}</span></> },
            { title: '商品', render: (o) => <>{o.firstItem ?? '—'}{o.itemCount > 1 && <span className="muted"> 等 {o.itemCount} 件</span>}</> },
            { title: '商品金额', align: 'right', render: (o) => yen(o.goodsAmount) },
            { title: '邮费', align: 'right', render: (o) => (o.shippingFee ? yen(o.shippingFee) : <span className="muted">未定</span>) },
            { title: '已收', align: 'right', render: (o) => yen(o.paidJpy) },
            { title: '付款', render: (o) => (o.payMode === 'credit' ? <Tag tone="purple">授信</Tag> : PAY_MODE[o.payMode]) },
            { title: '发货方式', render: (o) => (o.route ? ROUTE[o.route] : '—') },
            { title: '下单时间', render: (o) => dt(o.createdAt) },
          ]}
        />
      </Card>
    </Page>
  );
}
