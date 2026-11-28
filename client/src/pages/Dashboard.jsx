import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Loading, TripTable, useApi, useApp, useT } from '../ui';
import { inr } from '../util';

export default function Dashboard() {
  const t = useT();
  const { me } = useApp();
  const { data: s, error } = useApi('/dashboard');
  const [q, setQ] = useState('');
  const nav = useNavigate();
  const P = me.perms;
  return (
    <>
      {s && s.setup_needed && me.user.role === 'admin' && (
        <div className="flash error">👋 First time? Go to <Link to="/setup">Setup</Link> and add cities, vehicle types, vehicles,
          labour and the rate chart. Or load <Link to="/settings">sample data</Link> to practise.</div>
      )}
      <form className="search-big card" onSubmit={(e) => { e.preventDefault(); nav(`/search?q=${encodeURIComponent(q)}`); }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={'🔍 ' + t('LR No, vehicle number or labour name')} autoComplete="off" />
        <button className="btn">{t('Search')}</button>
      </form>
      <div className="actions">
        {P.trip_add && <Link className="big" to="/trips/new"><span className="ic">➕</span>{t('New Trip (LR)')}</Link>}
        {P.pay_add && <Link className="big green" to="/payments/new"><span className="ic">💸</span>{t('Pay Labour')}</Link>}
        <Link className="big orange" to="/settlement"><span className="ic">📅</span>{t('Month-End Settlement')}</Link>
        {P.bill_add && <Link className="big purple" to="/bills/new"><span className="ic">🧾</span>{t('New Bill')}</Link>}
        <Link className="big gray" to="/labour"><span className="ic">👷</span>{t('Payment history')}</Link>
      </div>
      {!s ? <Loading error={error} /> : (
        <>
          <div className="grid g4" style={{ marginBottom: 16 }}>
            <Link className="stat" to={`/trips?from=${s.today}&to=${s.today}`}>
              <div className="label">{t("Today's trips")}</div><div className="val">{s.trips_today.n}</div>
              <div className="sub">{inr(s.trips_today.s)}</div></Link>
            <Link className="stat" to={`/payments?from=${s.today}&to=${s.today}`}>
              <div className="label">{t('Paid today')}</div><div className="val">{inr(s.paid_today.s)}</div>
              <div className="sub">{s.paid_today.n} payments · received {inr(s.recv_today)}</div></Link>
            <Link className="stat warn" to="/settlement">
              <div className="label">{t('Pending to labour')}</div><div className="val">{inr(s.pending_labour)}</div>
              <div className="sub">to pay</div></Link>
            <Link className="stat warn" to="/bills?state=Unpaid">
              <div className="label">{t('Pending from companies')}</div><div className="val">{inr(s.pending_company)}</div>
              <div className="sub">{s.unbilled} LRs {t('Not billed yet')}</div></Link>
          </div>
          <h2>{t('Recent trips')}</h2>
          <TripTable rows={s.recent} />
        </>
      )}
    </>
  );
}
