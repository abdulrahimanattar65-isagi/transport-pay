// Small shared pieces used by many screens.
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from './api';
import { inr, quickRanges } from './util';
import KN from './kannada';

export const AppCtx = createContext(null);
export const useApp = () => useContext(AppCtx);

// Translate a word to Kannada when Kannada is chosen.
export function useT() {
  const { lang } = useApp();
  return useCallback((s) => (lang === 'kn' ? KN[s] || s : s), [lang]);
}

// Load data from the server; reload() fetches again.
export function useApi(path) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    if (!path) { setState({ data: null, error: null, loading: false }); return undefined; }
    setState((s) => ({ ...s, loading: true }));
    api(path).then((data) => live && setState({ data, error: null, loading: false }))
      .catch((e) => live && setState({ data: null, error: e.message, loading: false }));
    return () => { live = false; };
  }, [path, n]);
  return { ...state, reload: () => setN((x) => x + 1) };
}

export function Loading({ error }) {
  if (error) return <div className="flash error">{error}</div>;
  return <div className="empty">Loading…</div>;
}

export function Badge({ s }) {
  const t = useT();
  return <span className={`badge b-${s.split(' ')[0]}`}>{t(s)}</span>;
}

export const Money = ({ v, cls = '', d }) => <td className={`num ${cls}`}>{inr(v, d)}</td>;

export function Head({ title, children }) {
  return (
    <div className="btns">
      <h1 style={{ margin: 0, marginRight: 'auto' }}>{title}</h1>
      {children}
    </div>
  );
}

export function QuickChips({ onPick, extra }) {
  return (
    <div className="chips" style={{ flexBasis: '100%' }}>
      {quickRanges().map(([label, a, b]) => (
        <button type="button" key={label} className="chip" style={{ border: 0, cursor: 'pointer' }} onClick={() => onPick(a, b)}>{label}</button>
      ))}
      {extra}
    </div>
  );
}

// A form field with a label.
export function Field({ label, hint, children }) {
  return (
    <div>
      <label>{label} {hint && <span className="hint">{hint}</span>}</label>
      {children}
    </div>
  );
}

export function Select({ value, onChange, options, blank = '-- choose --', ...rest }) {
  return (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value)} {...rest}>
      {blank !== null && <option value="">{blank}</option>}
      {options.map((o) => <option key={o[0]} value={o[0]}>{o[1]}</option>)}
    </select>
  );
}

export function StatusBadgeOrText({ v }) {
  return ['Unpaid', 'Partly paid', 'Fully paid'].includes(v) ? <Badge s={v} /> : v;
}

export function TripTable({ rows }) {
  const t = useT();
  return (
    <div className="tbl-wrap">
      <table>
        <thead>
          <tr><th>{t('LR No')}</th><th>{t('Date')}</th><th>{t('Vehicle No')}</th><th>{t('City')}</th>
            <th>{t('Labour / Driver')}</th><th className="hide-m">{t('Company')}</th><th className="num">{t('Charge')}</th>
            <th className="num">{t('Paid')}</th><th className="num">{t('Balance')}</th><th>{t('Status')}</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td><Link to={`/trips/${r.id}`}><b>{r.lr_no}</b></Link></td>
              <td>{fmt(r.date)}</td><td>{r.vnumber}</td><td>{r.city}</td>
              <td><Link to={`/labour/${r.payee_id}`}>{r.payee}</Link></td>
              <td className="hide-m">{r.company || ''}</td>
              <Money v={r.charge} /><Money v={r.paid} /><Money v={r.balance} cls={r.balance > 0 ? 'pos' : ''} />
              <td><Badge s={r.status} /></td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={10} className="empty">No trips.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

function fmt(s) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ''); return m ? `${m[3]}-${m[2]}-${m[1]}` : s; }

// Run a server action, show the result message, then call done().
export function useAction() {
  const { flash } = useApp();
  const [busy, setBusy] = useState(false);
  const run = async (fn, done) => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await fn();
      if (r && r.message) flash(r.message, 'ok');
      if (done) done(r);
    } catch (e) {
      flash(e.message, 'error');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setBusy(false);
    }
  };
  return [run, busy];
}
