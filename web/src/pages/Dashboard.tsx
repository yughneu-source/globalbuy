import { Link, useNavigate } from 'react-router-dom';
import { api, download } from '../api';
import { useAuth } from '../auth';
import { AFTER_SALE_TYPE } from './AfterSales';
import { dt, duration, minutesFromNow, pct, RECEIPT_FLAG, yen, yenMan } from '../format';
import { Btn, Card, ErrorBox, Page, Stat, Table, Tag, useAction, useLoad } from '../ui';

type Action =
  | { kind: 'task_overdue'; refId: number; no: string; description: string; buyerName: string | null; deadline: string }
  | { kind: 'receipt_flagged'; refId: number; no: string | null; description: string; flags: string[]; diff: number | null }
  | { kind: 'directed_waiting'; refId: number; no: string; description: string; budget: number }
  | { kind: 'credit_request'; refId: number; no: string; customerName: string; currentLimit: number; requestedLimit: number }
  | { kind: 'order_review'; refId: number; no: string; description: string; customerName: string; margin: number | null }
  | { kind: 'qc_failed'; refId: number; no: string; description: string; note: string | null }
  | { kind: 'after_sale'; refId: number; no: string; type: string; status: string; description: string; customerName: string }
  | { kind: 'refund_pending'; refId: number; no: string; amount: number; reason: string; customerName: string }
  | { kind: 'credit_high'; refId: number; no: null; customerName: string; used: number; limit: number }
  | { kind: 'statement_overdue'; refId: number; no: string; customerName: string; outstanding: number; days: number }
  | { kind: 'task_unclaimed'; refId: number; no: string; description: string; createdAt: string }
  | { kind: 'followup_due'; refId: number; customerId: number; no: null; customerName: string; content: string; nextAt: string }
  | { kind: 'shipment_docs'; refId: number; no: string; shippedAt: string; missingExport: boolean; missingTracking: boolean; itemCount: number };

interface Summary {
  date: string; period: string;
  todayOrders: { total: number; wholesale: number; retail: number; overseas: number };
  tasks: { waiting: number; waitingDirected: number; overdue: number; timeoutToday: number; onDutyBuyers: number };
  receipts: { pending: number; flagged: number };
  inbound: { pending: number; today: number };
  tax: { ready: number; missingExport: number; missingOther: number; total: number };
  procurementToday: Record<'A' | 'B' | 'C', number>;
  buyers: { active: number; onDuty: number };
  ordersToReview: number; openDemands: number;
  actions: Action[];
}

/** 日本时间某天是星期几（中午 12 点 JST 在 UTC 仍是同一天） */
const weekday = (d: string) => '日一二三四五六'[new Date(`${d}T12:00:00+09:00`).getUTCDay()];

export function Dashboard() {
  const { can } = useAuth();
  const nav = useNavigate();
  const { data: d, error } = useLoad(() => api.get<Summary>('/admin/dashboard'));
  const { run } = useAction();

  const describe = (a: Action): [string, 'red' | 'amber' | 'blue', string, string, string] => {
    switch (a.kind) {
      case 'task_overdue': return ['任务超时', 'red', a.description, `买手 ${a.buyerName ?? '—'} 已超时 ${duration(-minutesFromNow(a.deadline))}`, '改派'];
      case 'receipt_flagged': return ['凭证有问题', 'amber', a.description,
        [a.flags.map((f) => RECEIPT_FLAG[f] ?? f).join('、'), a.diff && a.diff > 0 ? `超预算 ${yen(a.diff)}` : ''].filter(Boolean).join(' · '), '核验'];
      case 'directed_waiting': return ['C 类待定向', 'blue', a.description, `预算 ${yen(a.budget)}，需 4 级以上买手`, '指派'];
      case 'order_review': return ['利润低于下限', 'amber', a.description, a.margin === null ? a.customerName : `${a.customerName} · 预估净利 ${pct(a.margin)}`, '审核'];
      case 'credit_request': return ['授信待审批', 'blue', a.customerName, `${yen(a.currentLimit)} → ${yen(a.requestedLimit)}`, '审批'];
      case 'qc_failed': return ['质检不合格', 'red', a.description, a.note ?? '入库质检未通过', '处理'];
      case 'after_sale': return a.status === 'awaiting_return'
        ? ['等待退货', 'blue', a.description, `${a.customerName} · 收到退货后登记`, '登记']
        : ['售后待处理', 'amber', a.description, `${a.customerName} · ${AFTER_SALE_TYPE[a.type] ?? a.type}`, '处理'];
      case 'refund_pending': return ['待退款', 'amber', a.customerName, `${yen(a.amount)} · ${a.reason}`, '退款'];
      case 'credit_high': return ['授信快用完', 'amber', a.customerName, `已用 ${yen(a.used)} / 额度 ${yen(a.limit)}（${pct(a.used / a.limit, 0)}）`, '查看'];
      case 'statement_overdue': return ['对账单逾期', 'red', a.customerName, `未收 ${yen(a.outstanding)}，账期结束已 ${a.days} 天`, '催款'];
      case 'task_unclaimed': return ['无人抢单', 'amber', a.description, `发布已 ${duration(-minutesFromNow(a.createdAt))}，建议指派`, '指派'];
      case 'followup_due': return ['客户跟进到期', 'blue', a.customerName, `${a.nextAt} · ${a.content.length > 40 ? `${a.content.slice(0, 40)}…` : a.content}`, '跟进'];
      case 'shipment_docs': return ['缺出口单据', 'red', `${a.itemCount} 件商品`,
        `${dt(a.shippedAt)} 发货，未登记${[a.missingExport && '出口许可书', a.missingTracking && '运单号'].filter(Boolean).join('、')}`, '补录'];
    }
  };
  const go = (a: Action) => {
    if (a.kind === 'task_overdue' || a.kind === 'directed_waiting' || a.kind === 'task_unclaimed') nav(`/dispatch?task=${a.refId}`);
    else if (a.kind === 'receipt_flagged') nav('/receipts');
    else if (a.kind === 'order_review') nav(`/orders/${a.refId}`);
    else if (a.kind === 'credit_request') nav('/credit-requests');
    else if (a.kind === 'followup_due') nav(`/customers/${a.customerId}`);
    else if (a.kind === 'credit_high') nav(`/customers/${a.refId}`);
    else if (a.kind === 'statement_overdue') nav(`/settlements/${a.refId}`);
    else if (a.kind === 'qc_failed') nav('/after-sales?tab=qc');
    else if (a.kind === 'after_sale') nav('/after-sales');
    else if (a.kind === 'refund_pending') nav('/after-sales?tab=refunds');
    else nav(`/warehouse?tab=shipments&shipment=${a.refId}`);
  };

  if (error) return <Page title="工作台"><ErrorBox error={error} /></Page>;
  const t = d?.tax;
  return (
    <Page
      title="工作台"
      sub={d ? `${d.date.replace(/^(\d+)-(\d+)-(\d+)$/, (_, y, m, dd) => `${y}年${+m}月${+dd}日`)}（${weekday(d.date)}）· 东京` : '加载中…'}
      actions={<>
        {can('finance') && d && <Btn onClick={() => run(() => download(`/admin/tax-ledger/export?period=${d.period}`, `tax-ledger-${d.period}.csv`))}>导出退税明细</Btn>}
        {can('cs', 'wholesale_manager') && <Btn kind="primary" onClick={() => nav('/orders/new')}>+ 新建订单</Btn>}
      </>}
    >
      <section className="stats">
        <Stat label="今日订单" value={d?.todayOrders.total ?? '—'} sub={d && `同行 ${d.todayOrders.wholesale} · 零售 ${d.todayOrders.retail} · 海外 ${d.todayOrders.overseas}`} />
        <Stat label="待派单" value={d?.tasks.waiting ?? '—'} tone="amber" sub={d && `其中 C 类定向 ${d.tasks.waitingDirected}`} />
        <Stat label="超时任务" value={d?.tasks.overdue ?? '—'} tone="red" sub={d && `需改派 · 今日已超时关闭 ${d.tasks.timeoutToday}`} />
        <Stat label="待核验凭证" value={d?.receipts.pending ?? '—'} sub={d && `有问题 ${d.receipts.flagged}`} />
        <Stat label="待入库" value={d?.inbound.pending ?? '—'} sub={d && `今日已入库 ${d.inbound.today}`} />
        <Stat label="本月退税（在途）" value={t ? yenMan(t.total) : '—'} sub={t && `单据齐全 ${t.total ? Math.round((t.ready / t.total) * 100) : 0}%`} />
      </section>

      <div className="cols">
        <Card className="grow2" title="需要马上处理" extra={can('purchase_lead') && <Link to="/dispatch" className="small">去派单看板 →</Link>}>
          <Table<Action>
            rows={d?.actions}
            rowKey={(a) => `${a.kind}-${a.refId}`}
            empty="没有待处理事项"
            onRow={go}
            cols={[
              { title: '类型', render: (a) => { const [l, tone] = describe(a); return <Tag tone={tone}>{l}</Tag>; } },
              { title: '单号', render: (a) => a.no ?? '—' },
              { title: '商品', render: (a) => describe(a)[2] },
              { title: '说明', render: (a) => describe(a)[3] },
              { title: '操作', render: (a) => <Btn kind="link">{describe(a)[4]}</Btn> },
            ]}
          />
        </Card>

        <div className="grow1 stack">
          <Card title={`本月退税台账（${d?.period ?? ''}）`}>
            {t && (
              <>
                <div className="bar">
                  <div style={{ flex: t.ready, background: '#2563EB' }} />
                  <div style={{ flex: t.missingOther, background: '#F59E0B' }} />
                  <div style={{ flex: t.missingExport, background: '#DC2626' }} />
                </div>
                <div style={{ marginTop: 14 }}>
                  <div className="line-row"><span><span className="dot" style={{ background: '#2563EB' }} />单据齐全，可申报</span><b>{yenMan(t.ready)}</b></div>
                  <div className="line-row"><span><span className="dot" style={{ background: '#F59E0B' }} />缺凭证 / 入库 / 运单</span><b>{yenMan(t.missingOther)}</b></div>
                  <div className="line-row"><span><span className="dot" style={{ background: '#DC2626' }} />缺出口许可书</span><b>{yenMan(t.missingExport)}</b></div>
                </div>
              </>
            )}
          </Card>
          <Card title="今日采购方式">
            {d && (
              <>
                <div className="line-row"><span>A 类 · 官网下单</span><b>{d.procurementToday.A}</b></div>
                <div className="line-row"><span>B 类 · 门店买手</span><b>{d.procurementToday.B}</b></div>
                <div className="line-row"><span>C 类 · 配货定向</span><b>{d.procurementToday.C}</b></div>
                <div className="line-row muted"><span>执行中买手 / 在岗买手</span><b style={{ color: 'var(--text)' }}>{d.buyers.onDuty} / {d.buyers.active}</b></div>
                <div className="line-row muted"><span>待处理需求单</span><b style={{ color: 'var(--text)' }}>{d.openDemands}</b></div>
              </>
            )}
          </Card>
        </div>
      </div>
    </Page>
  );
}
