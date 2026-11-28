import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, qs } from '../api';
import { Badge, Field, Head, Loading, QuickChips, Select, useAction, useApi, useApp, useT } from '../ui';
import { fmtDate, inr, num, today } from '../util';
import { useFilters } from './Trips';

export function Bills() {
  const t = useT();
  const { me } = useApp();
  const { draft, set, apply, query } = useFilters();
  const { data, error } = useApi('/bills' + query);
  const { data: L } = useApi('/lists');
  return (
    <>
      <Head title={t('Company Bills')}>{me.perms.bill_add && <Link className="btn" to="/bills/new">🧾 {t('New Bill')}</Link>}</Head>
      <form className="card filters" onSubmit={(e) => { e.preventDefault(); apply(); }}>
        {L && <Field label={t('Company')}><Select blank="All" value={draft.company} onChange={set('company')} options={L.companies.map((c) => [c.id, c.name])} /></Field>}
        <Field label={t('From')}><input type="date" value={draft.from || ''} onChange={set('from')} /></Field>
        <Field label={t('To')}><input type="date" value={draft.to || ''} onChange={set('to')} /></Field>
        <Field label={t('Status')}><Select blank="All" value={draft.state} onChange={set('state')} options={['Unpaid', 'Partly paid', 'Paid', 'Cancelled'].map((s) => [s, t(s)])} /></Field>
        <div><button className="btn">{t('Show')}</button></div>
      </form>
      {!data ? <Loading error={error} /> : (
        <>
          <p className="muted">{t('Total')} {inr(data.tot.total)} · {t('Received')} {inr(data.tot.received)} · {t('Outstanding')} <b>{inr(data.tot.due)}</b></p>
          <div className="tbl-wrap"><table><tbody>
            <tr><th>{t('Bill No')}</th><th>{t('Date')}</th><th>{t('Company')}</th><th className="num">{t('Total')}</th>
              <th className="num">{t('Received')}</th><th className="num">{t('Outstanding')}</th><th>{t('Status')}</th></tr>
            {data.rows.map((b) => (
              <tr key={b.id}><td><Link to={`/bills/${b.id}`}><b>{b.bill_no}</b></Link></td><td>{fmtDate(b.date)}</td><td>{b.company}</td>
                <td className="num">{inr(b.total)}</td><td className="num">{inr(b.received)}</td>
                <td className={`num ${b.due > 0 ? 'pos' : ''}`}>{inr(b.due)}</td><td><Badge s={b.state} /></td></tr>
            ))}
            {!data.rows.length && <tr><td colSpan={7} className="empty">No bills yet.</td></tr>}
          </tbody></table></div>
        </>
      )}
    </>
  );
}

export function BillForm() {
  const t = useT();
  const { id } = useParams();
  const { me } = useApp();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const company = sp.get('company') || '';
  const start = sp.get('from') || '', end = sp.get('to') || '';
  const { data: L } = useApi('/lists');
  // For edit we first need the bill's company
  const [editCompany, setEditCompany] = useState(null);
  useEffect(() => { if (id) api(`/bills/${id}`).then((r) => setEditCompany(String(r.bill.company_id))); }, [id]);
  const cid = id ? editCompany : company;
  const { data: U, error: uErr } = useApi(cid ? `/bills/unbilled${qs({ company: cid, from: start, to: end, bill: id })}` : null);
  const [range, setRange] = useState({ from: start, to: end });
  const [ticks, setTicks] = useState({});
  const [amts, setAmts] = useState({});
  const [form, setForm] = useState({ date: today(), gst_rate: '0', igst: false, note: '' });
  const [run, busy] = useAction();

  useEffect(() => {
    if (!U) return;
    const tk = {}; const am = {};
    for (const x of U.trips) {
      const inb = U.in_bill && x.id in U.in_bill;
      tk[x.id] = id ? inb : true;
      am[x.id] = String(inb ? U.in_bill[x.id] : x.charge);
    }
    setTicks(tk); setAmts(am);
    if (U.bill) setForm({ date: U.bill.date, gst_rate: String(U.bill.gst_rate || 0), igst: !!U.bill.igst, note: U.bill.note || '' });
  }, [U, id]);

  const go = (extra) => setSp(Object.fromEntries(Object.entries({ company, ...range, ...extra }).filter(([, v]) => v)));
  const chosen = U ? U.trips.filter((x) => ticks[x.id]) : [];
  const sub = chosen.reduce((a, x) => a + num(amts[x.id]), 0);
  const gst = sub * num(form.gst_rate) / 100;
  const allOn = U && U.trips.length > 0 && chosen.length === U.trips.length;

  const save = () => run(() => api(id ? `/bills/${id}` : '/bills', {
    method: id ? 'PUT' : 'POST',
    body: { ...form, company_id: cid, items: chosen.map((x) => ({ trip_id: x.id, amount: amts[x.id] })) },
  }), (r) => nav(`/bills/${r.id}`));

  return (
    <>
      <h1>{id ? `${t('Edit')} ${U ? U.preview_no : ''}` : t('New Bill')}</h1>
      {!id && (
        <form className="card filters" onSubmit={(e) => { e.preventDefault(); go(); }}>
          <div style={{ flex: '2 1 240px' }}>
            <label>1. {t('Company')}</label>
            {L && <Select value={company} blank="-- choose company --" onChange={(v) => go({ company: v })} options={L.companies.map((c) => [c.id, c.name])} />}
          </div>
          <Field label={t('From')} hint="(trip date)"><input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></Field>
          <Field label={t('To')}><input type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></Field>
          <div><button className="btn">{t('Show')}</button></div>
          {company && <QuickChips onPick={(a, b) => { setRange({ from: a, to: b }); go({ from: a, to: b }); }} />}
        </form>
      )}
      {cid && !U && <Loading error={uErr} />}
      {U && U.company && (
        <form className="card" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <h2 style={{ marginTop: 0 }}>2. Tick the LRs for this bill <span className="muted" style={{ fontSize: '.9rem' }}>({U.trips.length} LRs not billed yet — {U.company.name})</span></h2>
          {U.trips.length ? (
            <>
              <label className="check"><input type="checkbox" checked={allOn} onChange={(e) => setTicks(Object.fromEntries(U.trips.map((x) => [x.id, e.target.checked])))} /> Select all</label>
              <div className="tbl-wrap"><table><tbody>
                <tr><th /><th>{t('LR No')}</th><th>{t('Date')}</th><th>{t('City')}</th><th>{t('Vehicle No')}</th><th>{t('Goods')}</th><th className="num">Bill {t('Amount')} (₹)</th></tr>
                {U.trips.map((x) => (
                  <tr key={x.id}>
                    <td><input type="checkbox" checked={!!ticks[x.id]} onChange={(e) => setTicks({ ...ticks, [x.id]: e.target.checked })} /></td>
                    <td>{x.lr_no}</td><td>{fmtDate(x.date)}</td><td>{x.city}</td><td>{x.vnumber}</td><td>{x.goods || ''}</td>
                    <td className="num"><input inputMode="decimal" style={{ width: 110, padding: 7, textAlign: 'right' }} value={amts[x.id] ?? ''}
                      onChange={(e) => setAmts({ ...amts, [x.id]: e.target.value })} /></td>
                  </tr>
                ))}
              </tbody></table></div>
              <p className="muted" style={{ fontSize: '.85rem' }}>Amount fills from the trip charge. Change it if the company rate is different.</p>
              <h2>3. Bill details</h2>
              <div className="grid g3">
                <Field label="Bill date"><input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></Field>
                <Field label="GST %"><Select blank={null} value={form.gst_rate} onChange={(v) => setForm({ ...form, gst_rate: v })}
                  options={me.gst_rates.map((r) => [String(r), `${r}%${r === 0 ? ' (No GST)' : ''}`])} /></Field>
                <div><label className="check" style={{ marginTop: 38 }}><input type="checkbox" checked={form.igst} onChange={(e) => setForm({ ...form, igst: e.target.checked })} /> IGST (other state company)</label></div>
              </div>
              <Field label={t('Note')} hint="(optional, printed on bill)"><input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field>
              <div className="charge-box" style={{ marginTop: 16 }}>
                Bill No <b style={{ fontSize: '1rem', color: 'inherit' }}>{U.preview_no}</b> · LRs: <b style={{ fontSize: '1rem', color: 'inherit' }}>{chosen.length}</b> ·
                Sub-total: <b style={{ fontSize: '1rem', color: 'inherit' }}>{inr(sub, true)}</b> · GST: <b style={{ fontSize: '1rem', color: 'inherit' }}>{inr(gst, true)}</b><br />
                {t('Total')}: <b>{inr(sub + gst, true)}</b>
              </div>
              <p><button className="btn full" disabled={busy}>✔ {id ? 'Save bill' : 'Create bill'}</button></p>
            </>
          ) : <div className="empty">All LRs of this company are already billed (or none in these dates).</div>}
        </form>
      )}
    </>
  );
}

export function BillView() {
  const t = useT();
  const { id } = useParams();
  const { me } = useApp();
  const nav = useNavigate();
  const { data, error, reload } = useApi(`/bills/${id}`);
  const [r, setR] = useState(null);
  const [run, busy] = useAction();
  useEffect(() => { if (data) setR({ amount: String(data.amt.due), date: today(), mode: me.pay_modes[0] || '', ref: '' }); }, [data, me.pay_modes]);
  if (!data || !r) return <Loading error={error} />;
  const { bill: b, company: c, items, amt, recs } = data;
  const S = me.settings;
  const P = me.perms;
  const act = (msg, fn, done = reload) => { if (!msg || window.confirm(msg)) run(fn, done); };
  return (
    <>
      <div className="btns no-print">
        <Link className="btn light" to="/bills">← {t('Bills')}</Link>
        <button className="btn" onClick={() => window.print()}>🖨 {t('Print / PDF')}</button>
        <a className="btn wa" href={data.share} target="_blank" rel="noreferrer">📲 WhatsApp</a>
        <a className="btn light" href={data.mail}>✉ Email</a>
        {P.bill_edit && b.status === 'active' && <Link className="btn light" to={`/bills/${b.id}/edit`}>{t('Edit')}</Link>}
      </div>
      {b.status === 'cancelled' && <div className="flash error">This bill is CANCELLED.</div>}
      <div className="invoice">
        <div className="inv-head">
          <div>
            <h2>{S.business_name}</h2>
            <div style={{ whiteSpace: 'pre-line' }}>{S.business_address}</div>
            {S.business_phone && <div>Phone: {S.business_phone}</div>}
            {S.business_gst && <div>GSTIN: <b>{S.business_gst}</b></div>}
          </div>
          <div className="inv-title">{b.gst_rate ? 'TAX INVOICE' : 'BILL'}
            <div style={{ fontSize: '.95rem', fontWeight: 400, letterSpacing: 0 }}>No: <b>{b.bill_no}</b><br />Date: <b>{fmtDate(b.date)}</b></div>
          </div>
        </div>
        <div className="inv-meta">
          <div><div className="muted">Bill to</div><b>{c.name}</b>
            <div style={{ whiteSpace: 'pre-line' }}>{c.address || ''}</div>
            {c.gst && <div>GSTIN: {c.gst}</div>}
            {c.phone && <div>Phone: {c.phone}</div>}
          </div>
        </div>
        <div style={{ overflowX: 'auto' }}><table><tbody>
          <tr><th>#</th><th>{t('LR No')}</th><th>{t('Date')}</th><th>{t('City')}</th><th>{t('Vehicle')}</th><th>{t('Goods')}</th><th className="num">{t('Amount')}</th></tr>
          {items.map((i, n) => (
            <tr key={i.tid}><td>{n + 1}</td><td>{i.lr_no}</td><td>{fmtDate(i.date)}</td><td>{i.city}</td><td>{i.vnumber}</td><td>{i.goods || ''}</td>
              <td className="num">{inr(i.amount, true)}</td></tr>
          ))}
        </tbody></table></div>
        <table className="inv-tot"><tbody>
          <tr><td>Sub-total</td><td className="num">{inr(amt.subtotal, true)}</td></tr>
          {b.gst_rate > 0 && (b.igst
            ? <tr><td>IGST {b.gst_rate}%</td><td className="num">{inr(amt.gst, true)}</td></tr>
            : <><tr><td>CGST {b.gst_rate / 2}%</td><td className="num">{inr(amt.gst / 2, true)}</td></tr>
              <tr><td>SGST {b.gst_rate / 2}%</td><td className="num">{inr(amt.gst / 2, true)}</td></tr></>)}
          <tr className="grand"><td>{t('Total')}</td><td className="num">{inr(amt.total, true)}</td></tr>
        </tbody></table>
        <p><b>{data.words}</b></p>
        {b.note && <p>{b.note}</p>}
        {S.bank_details && <p><span className="muted">Bank details:</span><br /><span style={{ whiteSpace: 'pre-line' }}>{S.bank_details}</span></p>}
        <p className="muted">{S.bill_footer}</p>
        <div className="sign">For <b>{S.business_name}</b><br /><br /><br />Authorised signature</div>
      </div>

      <div className="card no-print" style={{ maxWidth: 850, margin: '16px auto' }}>
        <h2 style={{ marginTop: 0 }}>Payments received from company</h2>
        <p>{t('Total')} {inr(amt.total)} · {t('Received')} <b className="neg">{inr(amt.received)}</b> · {t('Outstanding')} <b className="pos">{inr(amt.due)}</b></p>
        {recs.length > 0 && (
          <div className="tbl-wrap"><table><tbody>
            <tr><th>{t('Date')}</th><th>{t('Mode')}</th><th>UTR</th><th>{t('Note')}</th><th className="num">{t('Amount')}</th><th /></tr>
            {recs.map((x) => (
              <tr key={x.id}><td>{fmtDate(x.date)}</td><td>{x.mode}</td><td>{x.ref || ''}</td><td>{x.note || ''}</td><td className="num">{inr(x.amount)}</td>
                <td>{P.bill_edit && <button className="btn sm light" onClick={() => act('Delete this received payment?', () => api(`/receipts/${x.id}`, { method: 'DELETE' }))}>🗑</button>}</td></tr>
            ))}
          </tbody></table></div>
        )}
        {b.status === 'active' && amt.due > 0 && P.bill_add && (
          <form onSubmit={(e) => { e.preventDefault(); act(null, () => api(`/bills/${b.id}/receipts`, { method: 'POST', body: r })); }}>
            <div className="grid g4">
              <Field label={`${t('Amount')} (₹)`}><input inputMode="decimal" value={r.amount} onChange={(e) => setR({ ...r, amount: e.target.value })} required /></Field>
              <Field label={t('Date')}><input type="date" value={r.date} onChange={(e) => setR({ ...r, date: e.target.value })} /></Field>
              <Field label={t('Mode')}><Select blank={null} value={r.mode} onChange={(v) => setR({ ...r, mode: v })} options={me.pay_modes.map((m) => [m, m])} /></Field>
              <Field label="UTR / Cheque No"><input value={r.ref} onChange={(e) => setR({ ...r, ref: e.target.value })} /></Field>
            </div>
            <p><button className="btn green" disabled={busy}>✔ Save payment received</button></p>
          </form>
        )}
        <div className="btns">
          {P.bill_edit && b.status === 'active' && <button className="btn sm red" onClick={() => act(`Cancel bill ${b.bill_no}? Its LRs can then be billed again.`, () => api(`/bills/${b.id}/cancel`, { method: 'POST' }))}>Cancel bill</button>}
          {me.user.role === 'admin' && <button className="btn sm light" onClick={() => act(`Delete bill ${b.bill_no}? It goes to the recycle bin.`, () => api(`/bills/${b.id}`, { method: 'DELETE' }), () => nav('/bills'))}>🗑 {t('Delete')}</button>}
        </div>
      </div>
    </>
  );
}
