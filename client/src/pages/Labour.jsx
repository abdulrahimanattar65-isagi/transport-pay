import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { qs } from '../api';
import { Field, Head, Loading, QuickChips, useApi, useApp, useT } from '../ui';
import { fmtDate, inr } from '../util';

export function PayeeList() {
  const t = useT();
  const { me } = useApp();
  const [sp, setSp] = useSearchParams();
  const term = sp.get('q') || '';
  const [q, setQ] = useState(term);
  const { data, error } = useApi('/payees' + qs({ q: term }));
  return (
    <>
      <h1>{t('Payment history')} — {t('Labour / Drivers')}</h1>
      <form className="search-big card" onSubmit={(e) => { e.preventDefault(); setSp(q ? { q } : {}); }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`🔍 ${t('Name')} / ${t('Phone')}`} autoFocus />
        <button className="btn">{t('Search')}</button>
      </form>
      {!data ? <Loading error={error} /> : (
        <div className="tbl-wrap"><table><tbody>
          <tr><th>{t('Name')}</th><th>{t('Phone')}</th><th className="num">Trips</th><th className="num">{t('Total')}</th>
            <th className="num">{t('Paid')}</th><th className="num">{t('Pending now')}</th><th /></tr>
          {data.rows.map((p) => (
            <tr key={p.id}><td><Link to={`/labour/${p.id}`}><b>{p.name}</b></Link></td><td>{p.phone || ''}</td>
              <td className="num">{p.trips}</td><td className="num">{inr(p.charges)}</td><td className="num">{inr(p.paid)}</td>
              <td className={`num ${p.pending > 0 ? 'pos' : p.pending < 0 ? 'neg' : ''}`}>{inr(p.pending)}</td>
              <td><Link className="btn sm light" to={`/labour/${p.id}`}>{t('Statement')}</Link>{' '}
                {me.perms.pay_add && <Link className="btn sm green" to={`/payments/new?payee=${p.id}`}>{t('Pay Labour')}</Link>}</td></tr>
          ))}
          {!data.rows.length && <tr><td colSpan={7} className="empty">No labour / drivers found.</td></tr>}
        </tbody></table></div>
      )}
    </>
  );
}

export function Statement() {
  const t = useT();
  const { id } = useParams();
  const { me } = useApp();
  const [sp, setSp] = useSearchParams();
  const start = sp.get('from') || '', end = sp.get('to') || '';
  const [f, setF] = useState({ from: start, to: end });
  const { data, error } = useApi(`/payees/${id}/statement` + qs({ from: start, to: end }));
  const go = (a, b) => { setF({ from: a, to: b }); setSp(Object.fromEntries(Object.entries({ from: a, to: b }).filter(([, v]) => v))); };
  if (!data) return <Loading error={error} />;
  const p = data.payee;
  return (
    <>
      <div className="print-only"><h2>{me.settings.business_name}</h2></div>
      <Head title={<>{p.name} <span className="muted" style={{ fontSize: '1rem' }}>{p.phone || ''}</span></>}>
        {me.perms.pay_add && <Link className="btn green" to={`/payments/new?payee=${p.id}`}>💸 {t('Pay Labour')}</Link>}
        {p.phone && <a className="btn wa" href={data.share} target="_blank" rel="noreferrer">📲 {t('Share on WhatsApp')}</a>}
        <button className="btn light" onClick={() => window.print()}>{t('Print / PDF')}</button>
      </Head>
      <form className="card filters" onSubmit={(e) => { e.preventDefault(); go(f.from, f.to); }}>
        <Field label={t('From')}><input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
        <Field label={t('To')}><input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
        <div><button className="btn">{t('Show')}</button></div>
        <QuickChips onPick={go} extra={<button type="button" className="chip" style={{ border: 0, cursor: 'pointer' }} onClick={() => go('', '')}>All time</button>} />
      </form>
      <div className="grid g4" style={{ marginBottom: 14 }}>
        <div className="stat"><div className="label">Trips</div><div className="val">{data.trips_n}</div><div className="sub">{inr(data.total_charge)}</div></div>
        <div className="stat good"><div className="label">{t('Paid')}</div><div className="val">{inr(data.total_paid)}</div><div className="sub">in this period</div></div>
        <div className="stat warn"><div className="label">{t('Pending now')}</div><div className="val">{inr(data.current)}</div>
          <div className="sub">{data.current < 0 ? `${t('Extra advance')} — will be adjusted in next trips` : 'as of today'}</div></div>
        {(p.upi || p.bank) && <div className="stat"><div className="label">UPI / Bank</div><div style={{ fontWeight: 600 }}>{p.upi || ''}</div><div className="sub">{p.bank || ''}</div></div>}
      </div>
      <div className="tbl-wrap"><table><tbody>
        <tr><th>{t('Date')}</th><th>{t('LR No')}</th><th>Details</th><th className="num">Trip {t('Charge')}</th><th className="num">{t('Paid')}</th>
          <th>{t('Mode')}</th><th>{t('Type')}</th><th>UTR</th><th className="num">{t('Balance')}</th></tr>
        {start && <tr><td>{fmtDate(start)}</td><td /><td><i>{t('Carry forward')}</i></td><td /><td /><td /><td /><td /><td className="num"><b>{inr(data.opening)}</b></td></tr>}
        {data.entries.map((e) => (
          <tr key={`${e.sort}-${e.id}`}>
            <td>{fmtDate(e.date)}</td>
            <td>{e.trip_id ? <Link to={`/trips/${e.trip_id}`}>{e.lr_no}</Link> : ''}</td>
            <td className="wrap">{e.details}{e.receipt && <> <a className="no-print" href={`/api/receipt/${e.receipt}`} target="_blank" rel="noreferrer">📎</a></>}</td>
            <td className="num">{e.charge ? inr(e.charge) : ''}</td>
            <td className="num neg">{e.paid ? inr(e.paid) : ''}</td>
            <td>{e.mode}</td><td>{e.type ? t(e.type) : ''}</td><td>{e.ref}</td>
            <td className="num"><b>{inr(e.balance)}</b></td>
          </tr>
        ))}
        {!data.entries.length && <tr><td colSpan={9} className="empty">No entries in this period.</td></tr>}
        <tr className="total"><td colSpan={3}>{t('Total')}</td><td className="num">{inr(data.total_charge)}</td><td className="num">{inr(data.total_paid)}</td>
          <td colSpan={3} /><td className="num">{inr(data.closing)}</td></tr>
      </tbody></table></div>
    </>
  );
}
