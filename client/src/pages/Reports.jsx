import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { qs } from '../api';
import { Field, Head, Loading, QuickChips, StatusBadgeOrText, useApi, useApp, useT } from '../ui';
import { fmtDate, inr } from '../util';

export function Reports() {
  const t = useT();
  const { me } = useApp();
  if (!me.perms.reports_view) return <div className="flash error">You do not have permission for this. Please ask Admin.</div>;
  return (
    <>
      <h1>{t('Reports')}</h1>
      <div className="grid g3">
        {me.reports.filter(([k]) => k !== 'activity' || me.user.role === 'admin').map(([key, title, desc]) => (
          <Link key={key} className="stat" to={`/reports/${key}`}>
            <div style={{ fontWeight: 700, fontSize: '1.05rem' }}>{t(title)}</div><div className="sub">{desc}</div>
          </Link>
        ))}
      </div>
    </>
  );
}

export function Report() {
  const t = useT();
  const { key } = useParams();
  const { me } = useApp();
  const [sp, setSp] = useSearchParams();
  const q = { from: sp.get('from') || '', to: sp.get('to') || '' };
  const { data, error } = useApi(`/reports/${key}` + qs(q));
  const [f, setF] = useState(q);
  useEffect(() => { if (data) setF({ from: key === 'settlement' ? data.start.slice(0, 7) : data.start, to: data.end }); }, [data, key]);
  const go = (a, b) => setSp(Object.fromEntries(Object.entries({ from: a, to: b }).filter(([, v]) => v)));
  if (!data) return <Loading error={error} />;
  const money = new Set(data.money);
  const cell = (v, i) => {
    if (money.has(i)) return <td key={i} className="num">{inr(v)}</td>;
    if (typeof v === 'number') return <td key={i} className="num">{v}</td>;
    return <td key={i} className={String(v).length > 40 ? 'wrap' : ''}><StatusBadgeOrText v={v} /></td>;
  };
  return (
    <>
      <div className="print-only"><h2>{me.settings.business_name}</h2></div>
      <Head title={t(data.title)}>
        <button className="btn light" onClick={() => window.print()}>{t('Print / PDF')}</button>
        {me.perms.reports_export && <a className="btn green" href={`/api/reports/${key}${qs({ from: data.start, to: data.end, export: 'xlsx' })}`}>⬇ {t('Download Excel')}</a>}
        <Link className="btn light" to="/reports">{t('Back')}</Link>
      </Head>
      <form className="card filters" onSubmit={(e) => { e.preventDefault(); go(f.from, key === 'settlement' ? '' : f.to); }}>
        {key === 'settlement' ? (
          <Field label={t('Month')}><input type="month" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
        ) : (
          <>
            <Field label={t('From')}><input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
            <Field label={t('To')}><input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
          </>
        )}
        <div><button className="btn">{t('Show')}</button></div>
        {key !== 'settlement' && <QuickChips onPick={go} />}
      </form>
      <p className="muted">{data.start || data.end ? `${fmtDate(data.start) || 'Start'} to ${fmtDate(data.end) || 'today'}` : 'As of today'} · {data.rows.length} rows</p>
      <div className="tbl-wrap"><table><tbody>
        <tr>{data.cols.map((c, i) => <th key={c} className={money.has(i) || (data.rows[0] && typeof data.rows[0][i] === 'number') ? 'num' : ''}>{t(c)}</th>)}</tr>
        {data.rows.map((r, n) => <tr key={n}>{r.map(cell)}</tr>)}
        {!data.rows.length && <tr><td colSpan={data.cols.length} className="empty">Nothing to show for these dates.</td></tr>}
        {data.totals && data.rows.length > 0 && (
          <tr className="total">{data.totals.map((v, i) => (money.has(i) ? <td key={i} className="num">{inr(v)}</td>
            : typeof v === 'number' ? <td key={i} className="num">{v}</td> : <td key={i}>{v ? t(v) : ''}</td>))}</tr>
        )}
      </tbody></table></div>
    </>
  );
}
