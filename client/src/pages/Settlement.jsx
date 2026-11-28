import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Badge, Field, Head, Loading, useApi, useApp, useT } from '../ui';
import { fmtDate, inr, thisMonth } from '../util';
import { PayFinalForm } from './Payments';
import { typeLabel } from './Trips';

export function Settlement() {
  const t = useT();
  const { me } = useApp();
  const [sp, setSp] = useSearchParams();
  const month = sp.get('month') || thisMonth();
  const [m, setM] = useState(month);
  const { data, error } = useApi(`/settlement?month=${month}`);
  return (
    <>
      <div className="print-only"><h2>{me.settings.business_name}</h2></div>
      <Head title={t('Month-End Settlement')}><button className="btn light" onClick={() => window.print()}>{t('Print / PDF')}</button></Head>
      <form className="card filters" onSubmit={(e) => { e.preventDefault(); setSp({ month: m }); }}>
        <Field label={t('Month')}><input type="month" value={m} onChange={(e) => setM(e.target.value)} /></Field>
        <div><button className="btn">{t('Show')}</button></div>
      </form>
      {!data ? <Loading error={error} /> : (
        <>
          <p className="muted">{fmtDate(data.start)} to {fmtDate(data.end)}. Click <b>{t('Pay now')}</b> to see trip-wise details and record the final
            payment in one step. Unpaid balance carries forward automatically.</p>
          <div className="tbl-wrap"><table><tbody>
            <tr><th>{t('Name')}</th><th className="num">{t('Carry forward')}</th><th className="num">Trips</th><th className="num">Trip charges</th>
              <th className="num">{t('Paid')} (advance + part)</th><th className="num">{t('Pending')} at month end</th><th className="num">{t('Due today')}</th><th className="no-print" /></tr>
            {data.rows.map((r) => (
              <tr key={r.id}>
                <td><Link to={`/settlement/${r.id}?month=${month}`}><b>{r.name}</b></Link></td>
                <td className="num">{inr(r.carry)}</td><td className="num">{r.trips}</td><td className="num">{inr(r.charges)}</td>
                <td className="num">{inr(r.paid)}</td><td className={`num ${r.pending > 0 ? 'pos' : ''}`}><b>{inr(r.pending)}</b></td>
                <td className={`num ${r.due_now > 0 ? 'pos' : 'neg'}`}>{inr(r.due_now)}</td>
                <td className="no-print">{r.due_now > 0
                  ? <Link className="btn sm green" to={`/settlement/${r.id}?month=${month}`}>{t('Pay now')}</Link>
                  : <span className="badge b-Paid">✔ Settled</span>}</td>
              </tr>
            ))}
            {!data.rows.length && <tr><td colSpan={8} className="empty">No trips or payments in this month.</td></tr>}
            <tr className="total"><td>{t('Total')}</td><td className="num">{inr(data.tot.carry)}</td><td className="num">{data.tot.trips}</td>
              <td className="num">{inr(data.tot.charges)}</td><td className="num">{inr(data.tot.paid)}</td><td className="num">{inr(data.tot.pending)}</td>
              <td className="num">{inr(data.tot.due_now)}</td><td className="no-print" /></tr>
          </tbody></table></div>
        </>
      )}
    </>
  );
}

export function SettlementPayee() {
  const t = useT();
  const { pid } = useParams();
  const { me } = useApp();
  const [sp] = useSearchParams();
  const month = sp.get('month') || thisMonth();
  const { data, error, reload } = useApi(`/settlement/${pid}?month=${month}`);
  if (!data) return <Loading error={error} />;
  const d = data;
  return (
    <>
      <div className="print-only"><h2>{me.settings.business_name}</h2></div>
      <Head title={`${d.payee.name} — ${month}`}>
        {d.payee.phone && <a className="btn wa" href={d.share} target="_blank" rel="noreferrer">📲 {t('Share on WhatsApp')}</a>}
        <button className="btn light" onClick={() => window.print()}>{t('Print / PDF')}</button>
        <Link className="btn light" to={`/settlement?month=${month}`}>{t('Back')}</Link>
      </Head>
      <div className="grid g4" style={{ marginBottom: 14 }}>
        <div className="stat"><div className="label">{t('Carry forward')}</div><div className="val">{inr(d.carry)}</div></div>
        <div className="stat"><div className="label">{d.trips.length} trips</div><div className="val">{inr(d.charges)}</div></div>
        <div className="stat good"><div className="label">{t('Paid')} this month</div><div className="val">{inr(d.paid)}</div></div>
        <div className="stat warn"><div className="label">{t('Pending')} at month end</div><div className="val">{inr(d.pending)}</div>
          {Math.abs(d.due_now - d.pending) > 0.005 && <div className="sub">{t('Due today')}: {inr(d.due_now)}</div>}</div>
      </div>
      {d.due_now > 0 && me.perms.pay_add && <PayFinalForm key={d.due_now} payee={d.payee} amount={d.due_now} month={month} onDone={reload} />}
      {d.due_now <= 0 && <div className="flash ok">✔ Fully settled. Nothing pending.</div>}
      <h2>Trips in {month}</h2>
      <div className="tbl-wrap"><table><tbody>
        <tr><th>{t('LR No')}</th><th>{t('Date')}</th><th>{t('Vehicle No')}</th><th>{t('City')}</th><th className="num">{t('Charge')}</th>
          <th className="num">{t('Paid')}</th><th className="num">{t('Balance')}</th><th>{t('Status')}</th></tr>
        {d.trips.map((x) => (
          <tr key={x.id}><td><Link to={`/trips/${x.id}`}>{x.lr_no}</Link></td><td>{fmtDate(x.date)}</td><td>{x.vnumber}</td><td>{x.city}</td>
            <td className="num">{inr(x.charge)}</td><td className="num">{inr(x.paid)}</td><td className="num">{inr(x.balance)}</td><td><Badge s={x.status} /></td></tr>
        ))}
        {!d.trips.length && <tr><td colSpan={8} className="empty">No trips.</td></tr>}
      </tbody></table></div>
      <h2>{t('Payments')} in {month}</h2>
      <div className="tbl-wrap"><table><tbody>
        <tr><th>{t('Date')}</th><th>{t('LR No')}</th><th>{t('Type')}</th><th>{t('Mode')}</th><th>UTR</th><th className="num">{t('Amount')}</th></tr>
        {d.pays.map((p) => (
          <tr key={p.id}><td>{fmtDate(p.date)}</td><td>{p.lr_no || ''}</td><td>{t(typeLabel(p.type))}</td><td>{p.mode}</td><td>{p.ref || ''}</td><td className="num">{inr(p.amount)}</td></tr>
        ))}
        {!d.pays.length && <tr><td colSpan={6} className="empty">No payments.</td></tr>}
      </tbody></table></div>
    </>
  );
}
