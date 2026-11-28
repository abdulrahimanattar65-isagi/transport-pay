import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, readFile } from '../api';
import { Field, Head, Loading, Select, useAction, useApi, useApp, useT } from '../ui';
import { fmtDate, inr, today } from '../util';
import { typeLabel, useFilters } from './Trips';

export function Payments() {
  const t = useT();
  const { me } = useApp();
  const { draft, set, apply, query } = useFilters();
  const { data, error } = useApi('/payments' + query);
  const { data: L } = useApi('/lists');
  const rows = data ? data.rows : [];
  return (
    <>
      <Head title={t('Payments')}>{me.perms.pay_add && <Link className="btn green" to="/payments/new">💸 {t('Pay Labour')}</Link>}</Head>
      <form className="card filters" onSubmit={(e) => { e.preventDefault(); apply(); }}>
        <Field label={t('From')}><input type="date" value={draft.from || ''} onChange={set('from')} /></Field>
        <Field label={t('To')}><input type="date" value={draft.to || ''} onChange={set('to')} /></Field>
        {L && <Field label={t('Labour / Driver')}><Select blank="All" value={draft.payee} onChange={set('payee')} options={L.payees.map((p) => [p.id, p.name])} /></Field>}
        <Field label={t('Mode')}><Select blank="All" value={draft.mode} onChange={set('mode')} options={me.pay_modes.map((m) => [m, m])} /></Field>
        <div><button className="btn">{t('Show')}</button></div>
      </form>
      {!data ? <Loading error={error} /> : (
        <>
          <p className="muted">{rows.length} payments · {t('Total')} <b>{inr(rows.reduce((a, r) => a + r.amount, 0))}</b></p>
          <div className="tbl-wrap"><table><tbody>
            <tr><th>{t('Date')}</th><th>{t('Labour / Driver')}</th><th>{t('LR No')}</th><th>{t('Type')}</th><th>{t('Mode')}</th>
              <th>{t('Transaction / UTR No')}</th><th className="num">{t('Amount')}</th><th>{t('Note')}</th><th>By</th><th /></tr>
            {rows.map((p) => (
              <tr key={p.id}><td>{fmtDate(p.date)}</td><td><Link to={`/labour/${p.payee_id}`}>{p.payee}</Link></td>
                <td>{p.trip_id ? <Link to={`/trips/${p.trip_id}`}>{p.lr_no}</Link> : ''}</td>
                <td>{t(typeLabel(p.type))}</td><td>{p.mode}</td><td>{p.ref || ''}</td>
                <td className="num"><b>{inr(p.amount)}</b></td><td className="wrap">{p.note || ''}</td><td>{p.username || ''}</td>
                <td>{p.receipt && <a href={`/api/receipt/${p.receipt}`} target="_blank" rel="noreferrer" title="Receipt">📎</a>}{' '}
                  {me.perms.pay_edit && <Link to={`/payments/${p.id}/edit`}>{t('Edit')}</Link>}</td></tr>
            ))}
            {!rows.length && <tr><td colSpan={10} className="empty">No payments.</td></tr>}
          </tbody></table></div>
        </>
      )}
    </>
  );
}

export function PaymentForm() {
  const t = useT();
  const { id } = useParams();
  const [sp] = useSearchParams();
  const { me, flash } = useApp();
  const nav = useNavigate();
  const { data: L, error } = useApi('/lists');
  const [trip, setTrip] = useState(null);
  const [old, setOld] = useState(null);
  const [d, setD] = useState(null);
  const [file, setFile] = useState(null);
  const [run, busy] = useAction();
  const tripParam = sp.get('trip');

  useEffect(() => {
    (async () => {
      try {
        if (id) {
          const { payment: p } = await api(`/payments/${id}`);
          setOld(p);
          setD({ payee_id: String(p.payee_id), amount: String(p.amount), date: p.date, mode: p.mode, type: p.type,
            lr_no: p.lr_no || '', ref: p.ref || '', note: p.note || '' });
          return;
        }
        let tr = null;
        if (tripParam) { tr = (await api(`/trips/${tripParam}`)).trip; setTrip(tr); }
        setD({ payee_id: tr ? String(tr.payee_id) : sp.get('payee') || '', amount: sp.get('amount') || '', date: today(),
          mode: me.pay_modes[0] || '', type: sp.get('type') || (tr ? 'advance' : 'part'), lr_no: tr ? tr.lr_no : '', ref: '', note: '' });
      } catch (e) { flash(e.message, 'error'); }
    })();
  }, [id, tripParam]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!L || !d) return <Loading error={error} />;
  const set = (k) => (v) => setD((x) => ({ ...x, [k]: v?.target ? v.target.value : v }));
  const bal = d.payee_id ? L.balances[d.payee_id] || 0 : null;

  const save = async () => {
    const body = { ...d };
    if (file) body.receipt = await readFile(file);
    run(() => api(id ? `/payments/${id}` : '/payments', { method: id ? 'PUT' : 'POST', body }),
      (r) => nav(r.trip_id ? `/trips/${r.trip_id}` : `/labour/${r.payee_id}`));
  };
  const del = () => {
    if (!window.confirm('Delete this payment? It will go to the recycle bin.')) return;
    run(() => api(`/payments/${id}`, { method: 'DELETE' }), () => nav('/payments'));
  };

  return (
    <div className="card form">
      <h1>{id ? t('Edit') : t('Record Payment')}</h1>
      {trip && <div className="info">LR <b>{trip.lr_no}</b> · {fmtDate(trip.date)} · {t('Charge')} {inr(trip.charge)} · {t('Balance')} <b>{inr(trip.balance)}</b></div>}
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label={t('Who was paid?')}>
          <Select value={d.payee_id} onChange={set('payee_id')} required disabled={!!trip} options={L.payees.map((p) => [p.id, `${p.name} ${p.phone || ''}`])} />
        </Field>
        {bal !== null && (
          <div className="charge-box" style={{ background: bal > 0 ? 'var(--orange-bg)' : undefined }}>
            {bal < 0 ? <>{t('Extra advance')}: <b>{inr(-bal)}</b></> : <>{t('Pending now')}: <b style={{ color: bal > 0 ? 'var(--orange)' : undefined }}>{inr(bal)}</b></>}
          </div>
        )}
        <div className="row2">
          <Field label={`${t('Amount')} (₹)`}><input inputMode="decimal" value={d.amount} onChange={set('amount')} required autoFocus /></Field>
          <Field label={t('Date')}><input type="date" value={d.date} onChange={set('date')} required /></Field>
        </div>
        <label>{t('Payment mode')}</label>
        <div className="chips">
          {me.pay_modes.map((m) => (
            <label key={m} className="chip" style={{ margin: 0, cursor: 'pointer', background: d.mode === m ? 'var(--blue)' : undefined, color: d.mode === m ? '#fff' : undefined }}>
              <input type="radio" name="mode" value={m} checked={d.mode === m} onChange={() => set('mode')(m)} style={{ width: 'auto', height: 'auto' }} /> {m}
            </label>
          ))}
        </div>
        <Field label={t('Type')}><Select blank={null} value={d.type} onChange={set('type')} options={me.pay_types.map(([k, l]) => [k, t(l)])} /></Field>
        <Field label={t('LR No')} hint="(optional — leave empty for advance before trip or month-end payment)">
          <input value={d.lr_no} onChange={set('lr_no')} readOnly={!!trip} />
        </Field>
        <Field label={t('Transaction / UTR No')} hint="(optional)"><input value={d.ref} onChange={set('ref')} /></Field>
        <Field label={t('Note')} hint="(optional)"><input value={d.note} onChange={set('note')} /></Field>
        <Field label={t('Receipt photo')} hint="(optional — PhonePe / bank screenshot)">
          <input type="file" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files[0] || null)} />
        </Field>
        {old && old.receipt && <p><a href={`/api/receipt/${old.receipt}`} target="_blank" rel="noreferrer">📎 current receipt</a></p>}
        <p><button className="btn green full" disabled={busy}>✔ {t('Save Payment')}</button></p>
      </form>
      {id && me.perms.pay_edit && <button className="btn red sm" onClick={del}>🗑 {t('Delete')}</button>}
    </div>
  );
}

export function PayFinalForm({ payee, amount, month, onDone }) {
  // Used on the month-end screen: one-step final payment.
  const t = useT();
  const { me } = useApp();
  const [d, setD] = useState({ amount: String(amount), date: today(), mode: me.pay_modes[0] || '', ref: '' });
  const [file, setFile] = useState(null);
  const [run, busy] = useAction();
  const set = (k) => (e) => setD({ ...d, [k]: e.target.value });
  const save = async (e) => {
    e.preventDefault();
    const body = { ...d, payee_id: payee.id, type: 'final', note: `Month-end settlement ${month}` };
    if (file) body.receipt = await readFile(file);
    run(() => api('/payments', { method: 'POST', body }), onDone);
  };
  return (
    <div className="card no-print" style={{ border: '2px solid var(--green)' }}>
      <h2 style={{ marginTop: 0 }}>💸 Pay final settlement</h2>
      <form onSubmit={save}>
        <div className="grid g3">
          <Field label={`${t('Amount')} (₹)`}><input inputMode="decimal" value={d.amount} onChange={set('amount')} required /></Field>
          <Field label={t('Date')}><input type="date" value={d.date} onChange={set('date')} required /></Field>
          <Field label={t('Payment mode')}><Select blank={null} value={d.mode} onChange={(v) => setD({ ...d, mode: v })} options={me.pay_modes.map((m) => [m, m])} /></Field>
          <Field label={t('Transaction / UTR No')}><input value={d.ref} onChange={set('ref')} /></Field>
          <Field label={t('Receipt photo')}><input type="file" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files[0] || null)} /></Field>
        </div>
        <p><button className="btn green full" disabled={busy}>✔ Pay &amp; mark all trips paid</button></p>
      </form>
    </div>
  );
}

