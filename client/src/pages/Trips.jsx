import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, qs } from '../api';
import { Badge, Field, Head, Loading, Money, Select, TripTable, useAction, useApi, useApp, useT } from '../ui';
import { fmtDate, inr } from '../util';

// Filters kept in the address bar, so Back works and links can be shared.
export function useFilters() {
  const [sp, setSp] = useSearchParams();
  const f = Object.fromEntries(sp.entries());
  const [draft, setDraft] = useState(f);
  useEffect(() => { setDraft(Object.fromEntries(sp.entries())); }, [sp]);
  const set = (k) => (v) => setDraft((d) => ({ ...d, [k]: v?.target ? v.target.value : v }));
  const apply = (extra) => setSp(Object.fromEntries(Object.entries({ ...draft, ...extra }).filter(([, v]) => v)));
  return { f, draft, set, apply, query: qs(f) };
}

export function Trips() {
  const t = useT();
  const { me } = useApp();
  const { f, draft, set, apply, query } = useFilters();
  const { data, error } = useApi('/trips' + query);
  const { data: L } = useApi('/lists');
  const rows = data ? data.rows : [];
  const sum = (k) => rows.reduce((a, r) => a + (r[k] || 0), 0);
  return (
    <>
      <Head title={t('Trips')}>{me.perms.trip_add && <Link className="btn" to="/trips/new">➕ {t('New Trip')}</Link>}</Head>
      <form className="card filters" onSubmit={(e) => { e.preventDefault(); apply(); }}>
        <Field label={t('From')}><input type="date" value={draft.from || ''} onChange={set('from')} /></Field>
        <Field label={t('To')}><input type="date" value={draft.to || ''} onChange={set('to')} /></Field>
        {L && <>
          <Field label={t('City')}><Select blank="All" value={draft.city} onChange={set('city')} options={L.cities.map((c) => [c.id, c.name])} /></Field>
          <Field label={t('Vehicle')}><Select blank="All" value={draft.vehicle} onChange={set('vehicle')} options={L.vehicles.map((v) => [v.id, v.number])} /></Field>
          <Field label={t('Labour / Driver')}><Select blank="All" value={draft.payee} onChange={set('payee')} options={L.payees.map((p) => [p.id, p.name])} /></Field>
        </>}
        <Field label={t('Status')}><Select blank="All" value={draft.status} onChange={set('status')} options={['Unpaid', 'Partly paid', 'Fully paid'].map((s) => [s, t(s)])} /></Field>
        <div><button className="btn">{t('Show')}</button></div>
      </form>
      {!data ? <Loading error={error} /> : (
        <>
          <p className="muted">{rows.length} trips · {t('Charge')} {inr(sum('charge'))} · {t('Paid')} {inr(sum('paid'))} · {t('Balance')} {inr(sum('balance'))}
            {!f.from && !f.q && rows.length >= 300 && ' (latest 300 — choose dates to see more)'}</p>
          <TripTable rows={rows} />
        </>
      )}
    </>
  );
}

export function TripForm() {
  const t = useT();
  const { id } = useParams();
  const { me, flash } = useApp();
  const nav = useNavigate();
  const isAdmin = me.user.role === 'admin';
  const { data: L, error } = useApi('/lists');
  const [old, setOld] = useState(null);
  const [d, setD] = useState(null);
  const [run, busy] = useAction();

  useEffect(() => {
    if (id) {
      api(`/trips/${id}`).then((r) => {
        const x = r.trip;
        setOld(x);
        setD({ lr_no: x.lr_no, date: x.date, vehicle_id: String(x.vehicle_id), payee_id: String(x.payee_id), city_id: String(x.city_id),
          company_id: x.company_id ? String(x.company_id) : '', goods: x.goods || '', note: x.note || '', charge: String(x.charge ?? '') });
      }).catch((e) => flash(e.message, 'error'));
    } else {
      api('/trips/next-lr').then((r) => setD({ lr_no: r.lr_no, date: r.date, vehicle_id: '', payee_id: '', city_id: '', company_id: '',
        goods: '', note: '', charge: '', advance: '', advance_mode: me.pay_modes[0] || 'Cash' }));
    }
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k) => (v) => setD((x) => ({ ...x, [k]: v?.target ? v.target.value : v }));

  // Charge from the rate chart for chosen city + vehicle type
  const rate = useMemo(() => {
    if (!L || !d || !d.vehicle_id || !d.city_id) return undefined;
    const v = L.vehicles.find((x) => String(x.id) === d.vehicle_id);
    if (!v) return undefined;
    const r = L.rates[`${d.city_id}_${v.type_id}`];
    return r === undefined ? null : r;
  }, [L, d]);
  const sameAsSaved = old && d && String(old.vehicle_id) === d.vehicle_id && String(old.city_id) === d.city_id;

  const chooseVehicle = (v) => {
    const veh = L.vehicles.find((x) => String(x.id) === v);
    setD((x) => {
      const n = { ...x, vehicle_id: v };
      if (veh && veh.payee_id && !x.payee_id) n.payee_id = String(veh.payee_id);
      if (isAdmin) n.charge = '';
      return n;
    });
  };
  const chooseCity = (c) => setD((x) => ({ ...x, city_id: c, charge: isAdmin ? '' : x.charge }));

  if (!L || !d) return <Loading error={error} />;

  let shown; let note; let missing = false;
  if (isAdmin && d.charge !== '') { shown = inr(d.charge); note = sameAsSaved && Number(d.charge) === old.charge ? '(saved rate)' : '(set by Admin)'; }
  else if (sameAsSaved) { shown = inr(old.charge); note = '(saved rate)'; }
  else if (rate === undefined) { shown = '—'; note = 'choose vehicle and city'; }
  else if (rate === null) { shown = 'No rate'; note = 'Admin must set the rate for this city + vehicle type'; missing = true; }
  else { shown = inr(rate); note = '(from rate chart)'; }

  const save = (another) => run(
    () => api(id ? `/trips/${id}` : '/trips', { method: id ? 'PUT' : 'POST', body: d }),
    (r) => {
      if (another) {
        api('/trips/next-lr').then((x) => setD((o) => ({ ...o, lr_no: x.lr_no, goods: '', note: '', advance: '', charge: '' })));
        window.scrollTo(0, 0);
      } else nav(`/trips/${r.id}`);
    },
  );

  return (
    <div className="card form">
      <h1>{id ? `${t('Edit')} ${old ? old.lr_no : ''}` : t('New Trip (LR)')}</h1>
      <form onSubmit={(e) => { e.preventDefault(); save(false); }}>
        <div className="row2">
          <Field label={t('LR No')}><input value={d.lr_no} onChange={set('lr_no')} required /></Field>
          <Field label={t('Date')}><input type="date" value={d.date} onChange={set('date')} required /></Field>
        </div>
        <Field label={t('Vehicle')} hint={me.perms.masters_add ? <Link to="/setup/vehicles/new?back=/trips/new">+ add new</Link> : null}>
          <Select value={d.vehicle_id} onChange={chooseVehicle} required
            options={L.vehicles.map((v) => [v.id, `${v.number}${v.name && v.name !== v.number ? ' · ' + v.name : ''} (${v.tname || ''})`])} />
        </Field>
        <Field label={t('City')}><Select value={d.city_id} onChange={chooseCity} required options={L.cities.map((c) => [c.id, c.name])} /></Field>
        <Field label={t('Labour / Driver')} hint={<>(who gets paid) {me.perms.masters_add && <Link to="/setup/payees/new?back=/trips/new">+ add new</Link>}</>}>
          <Select value={d.payee_id} onChange={set('payee_id')} required options={L.payees.map((p) => [p.id, `${p.name} ${p.phone || ''}`])} />
        </Field>
        <Field label={t('Company')} hint="(customer, for billing)">
          <Select blank="-- none --" value={d.company_id} onChange={set('company_id')} options={L.companies.map((c) => [c.id, c.name])} />
        </Field>
        <div className={`charge-box ${missing ? 'missing' : ''}`}>{t('Charge')}: <b>{shown}</b> <span className="muted">{note}</span></div>
        {isAdmin && (
          <Field label={t('Charge')} hint="(fills from rate chart; Admin can change)">
            <input inputMode="decimal" value={d.charge} placeholder={rate ? String(rate) : sameAsSaved ? String(old.charge) : ''} onChange={set('charge')} />
          </Field>
        )}
        <Field label={t('Goods')} hint="(optional)"><input value={d.goods} onChange={set('goods')} /></Field>
        <Field label={t('Note')} hint="(optional)"><input value={d.note} onChange={set('note')} /></Field>
        {!id && me.perms.pay_add && (
          <div className="info" style={{ marginTop: 16 }}>
            <b>{t('Advance paid now (petrol etc.)')}</b> <span className="hint">— leave empty if nothing paid</span>
            <div className="row2">
              <Field label={t('Amount')}><input inputMode="decimal" placeholder="0" value={d.advance} onChange={set('advance')} /></Field>
              <Field label={t('Mode')}><Select blank={null} value={d.advance_mode} onChange={set('advance_mode')} options={me.pay_modes.map((m) => [m, m])} /></Field>
            </div>
          </div>
        )}
        <p className="btns">
          <button className="btn full" disabled={busy}>{t('Save Trip')}</button>
          {!id && <button type="button" className="btn light full" disabled={busy} onClick={() => save(true)}>{t('Save & add another')}</button>}
        </p>
      </form>
    </div>
  );
}

export function TripView() {
  const t = useT();
  const { id } = useParams();
  const { me } = useApp();
  const nav = useNavigate();
  const { data, error } = useApi(`/trips/${id}`);
  const [run] = useAction();
  if (!data) return <Loading error={error} />;
  const { trip: x, pays } = data;
  const del = () => {
    if (!window.confirm(`Delete LR ${x.lr_no}? It will go to the recycle bin.`)) return;
    run(() => api(`/trips/${id}`, { method: 'DELETE' }), () => nav('/trips'));
  };
  return (
    <>
      <Head title={<>LR {x.lr_no} <Badge s={x.status} /></>}>
        {me.perms.pay_add && x.balance > 0 && <Link className="btn green" to={`/payments/new?trip=${x.id}`}>💸 {t('Record Payment')}</Link>}
        {me.perms.trip_edit && <Link className="btn light" to={`/trips/${x.id}/edit`}>{t('Edit')}</Link>}
        <button className="btn light no-print" onClick={() => window.print()}>{t('Print / PDF')}</button>
      </Head>
      <div className="grid g2">
        <div className="card kv">
          <div>{t('Date')}</div><div><b>{fmtDate(x.date)}</b></div>
          <div>{t('Vehicle')}</div><div><b>{x.vname || ''}</b></div>
          <div>{t('Vehicle No')}</div><div><b>{x.vnumber}</b> ({x.vtype})</div>
          <div>{t('City')}</div><div><b>{x.city}</b></div>
          <div>{t('Labour / Driver')}</div><div><Link to={`/labour/${x.payee_id}`}><b>{x.payee}</b></Link> {x.pphone || ''}</div>
          <div>{t('Company')}</div><div>{x.company || '-'}</div>
          <div>{t('Goods')}</div><div>{x.goods || '-'}</div>
          {x.note && <><div>{t('Note')}</div><div>{x.note}</div></>}
          <div>{t('Bill No')}</div><div>{x.bill_no || t('Not billed yet')}</div>
        </div>
        <div className="card">
          <div className="kv">
            <div>{t('Charge')}</div><div className="big-num">{inr(x.charge)}</div>
            <div>{t('Paid')}</div><div className="big-num neg">{inr(x.paid)}</div>
            <div>{t('Balance')}</div><div className={`big-num ${x.balance > 0 ? 'pos' : ''}`}>{inr(x.balance)}</div>
          </div>
          <p className="muted" style={{ fontSize: '.85rem' }}>"Paid" includes payments on this LR, plus advances / settlements given to {x.payee} without
            an LR (adjusted against oldest trips first).</p>
        </div>
      </div>
      <h2>{t('Payments')} on this LR</h2>
      <div className="tbl-wrap"><table><tbody>
        <tr><th>{t('Date')}</th><th>{t('Type')}</th><th>{t('Mode')}</th><th>{t('Transaction / UTR No')}</th><th className="num">{t('Amount')}</th><th>{t('Note')}</th><th>By</th><th /></tr>
        {pays.map((p) => (
          <tr key={p.id}><td>{fmtDate(p.date)}</td><td>{t(typeLabel(p.type))}</td><td>{p.mode}</td><td>{p.ref || ''}</td>
            <Money v={p.amount} /><td>{p.note || ''}</td><td>{p.username || ''}</td>
            <td>{p.receipt && <a href={`/api/receipt/${p.receipt}`} target="_blank" rel="noreferrer">📎</a>}{' '}
              {me.perms.pay_edit && <Link to={`/payments/${p.id}/edit`}>{t('Edit')}</Link>}</td></tr>
        ))}
        {!pays.length && <tr><td colSpan={8} className="empty">No payment made directly on this LR.</td></tr>}
      </tbody></table></div>
      {me.perms.trip_delete && <p className="no-print" style={{ marginTop: 24 }}><button className="btn red sm" onClick={del}>🗑 {t('Delete')} LR</button></p>}
    </>
  );
}

export const typeLabel = (k) => ({ advance: 'Advance', part: 'Part payment', final: 'Final settlement' }[k] || k);
