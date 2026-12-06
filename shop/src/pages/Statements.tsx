import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { day, dt, PAYMENT_METHOD, STATEMENT_STATUS, yen } from '../format';
import { Statement } from '../types';
import { Empty, ErrorBox, StatusTag, useLoad } from '../ui';

export function Statements() {
  const nav = useNavigate();
  const { me } = useAuth();
  const { data, error } = useLoad(() => api.get<Statement[]>('/shop/statements'));
  const outstanding = data?.reduce((s, x) => s + x.outstanding, 0) ?? 0;
  return (
    <div className="page">
      <div className="page-head"><div><h1>对账单</h1><p className="muted">授信订单发货后按期出账；付款到账后自动冲抵对应订单并释放额度</p></div></div>
      <div className="stats">
        <div className="stat"><span>未结金额</span><b>{yen(outstanding)}</b></div>
        <div className="stat"><span>授信额度</span><b>{yen(me?.credit.creditLimit)}</b></div>
        <div className="stat"><span>可用额度</span><b>{yen(me?.credit.available)}</b></div>
      </div>
      <ErrorBox error={error} />
      {data?.length === 0 && <Empty>还没有对账单。</Empty>}
      <div className="panel list">
        {data?.map((s) => (
          <button type="button" key={s.id} className="order-row" onClick={() => nav(`/statements/${s.id}`)}>
            <span className="order-main"><b>{s.settlementNo}</b><span className="muted">{s.periodFrom} ~ {s.periodTo}</span></span>
            <span className="order-amt"><b>{yen(s.amount)}</b><span className="muted">未结 {yen(s.outstanding)}</span></span>
            <StatusTag map={STATEMENT_STATUS} value={s.status} />
          </button>
        ))}
      </div>
    </div>
  );
}

export function StatementDetail() {
  const id = Number(useParams().id);
  const { data: s, error } = useLoad(() => api.get<Statement>(`/shop/statements/${id}`), [id]);
  if (error) return <div className="page"><ErrorBox error={error} /><p><Link to="/statements">← 返回对账单</Link></p></div>;
  if (!s) return <div className="page muted">加载中…</div>;
  return (
    <div className="page">
      <div className="crumbs"><Link to="/statements">对账单</Link> / <span>{s.settlementNo}</span></div>
      <div className="page-head"><div><h1>{s.settlementNo} <StatusTag map={STATEMENT_STATUS} value={s.status} /></h1><p className="muted">期间 {s.periodFrom} ~ {s.periodTo}{s.confirmedAt ? ` · ${day(s.confirmedAt)} 出账` : ''}</p></div></div>
      <div className="stats">
        <div className="stat"><span>应付</span><b>{yen(s.amount)}</b></div>
        <div className="stat"><span>已付</span><b>{yen(s.paidAmount)}</b></div>
        <div className="stat"><span>未结</span><b>{yen(s.outstanding)}</b></div>
      </div>
      <div className="panel">
        <h2>明细</h2>
        <div className="tbl-wrap"><table className="tbl">
          <thead><tr><th>项目</th><th className="r">金额（日元）</th></tr></thead>
          <tbody>
            {s.lines?.map((l) => <tr key={l.id}><td>{l.orderId ? <Link to={`/orders/${l.orderId}`}>{l.description}</Link> : l.description}</td><td className="r">{yen(l.amount)}</td></tr>)}
            <tr className="total"><td>合计</td><td className="r"><b>{yen(s.amount)}</b></td></tr>
          </tbody>
        </table></div>
      </div>
      {!!s.payments?.length && (
        <div className="panel">
          <h2>付款记录</h2>
          <div className="tbl-wrap"><table className="tbl">
            <thead><tr><th>时间</th><th>方式</th><th>备注</th><th className="r">金额</th></tr></thead>
            <tbody>{s.payments.map((p) => <tr key={p.id}><td>{dt(p.paidAt)}</td><td>{PAYMENT_METHOD[p.method] ?? p.method}</td><td>{p.reference ?? '—'}</td><td className="r">{yen(p.amount)}</td></tr>)}</tbody>
          </table></div>
        </div>
      )}
    </div>
  );
}
