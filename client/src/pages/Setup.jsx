import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, readFile } from '../api';
import { Field, Head, Loading, Select, useAction, useApi, useApp, useT } from '../ui';
import { fmtDate, inr } from '../util';

export function SetupHome() {
  const t = useT();
  const { me } = useApp();
  const { data } = useApi('/masters');
  const c = data ? data.counts : {};
  const admin = me.user.role === 'admin';
  const tile = (to, n, icon, title, sub) => (
    <Link className="stat" to={to}>{n && <div className="label">{n}</div>}<div className="val">{icon} {t(title)}</div><div className="sub">{sub}</div></Link>
  );
  return (
    <>
      <h1>{t('Setup')}</h1>
      <p className="muted">Fill these once. Steps: 1) Cities 2) Vehicle types 3) Rate chart 4) Labour 5) Vehicles 6) Companies.</p>
      <div className="grid g3">
        {tile('/setup/cities', '1', '🏙', 'Cities', `${c.cities ?? '…'} active`)}
        {tile('/setup/vtypes', '2', '🚛', 'Vehicle types', `${c.vtypes ?? '…'} active`)}
        {me.perms.rates && tile('/rates', '3', '💰', 'Rate Chart', 'City + vehicle type = charge')}
        {tile('/setup/payees', '4', '👷', 'Labour / Drivers', `${c.payees ?? '…'} active`)}
        {tile('/setup/vehicles', '5', '🚚', 'Vehicles', `${c.vehicles ?? '…'} active`)}
        {tile('/setup/companies', '6', '🏢', 'Companies (customers)', `${c.companies ?? '…'} active`)}
      </div>
      {admin && (
        <>
          <h2>Admin</h2>
          <div className="grid g3">
            {tile('/users', null, '👥', 'Users', 'Logins and rights')}
            {tile('/reports/activity', null, '📜', 'Activity log', 'Who changed what, when')}
            {tile('/recycle', null, '🗑', 'Recycle Bin', 'Restore deleted entries')}
            {tile('/settings', null, '⚙', 'Settings', 'Business details, backup, sample data')}
            {tile('/import', null, '📥', 'Import from Excel', 'Bring old spreadsheet data')}
          </div>
        </>
      )}
    </>
  );
}

export function MasterList() {
  const t = useT();
  const { kind } = useParams();
  const { me } = useApp();
  const { data, error } = useApi(`/masters/${kind}`);
  if (!data) return <Loading error={error} />;
  const admin = me.user.role === 'admin';
  return (
    <>
      <Head title={t(data.title)}>
        {(admin || me.perms.masters_add) && <Link className="btn" to={`/setup/${kind}/new`}>➕ Add</Link>}
        <Link className="btn light" to="/setup">{t('Back')}</Link>
      </Head>
      <div className="tbl-wrap"><table><tbody>
        <tr>{data.fields.map(([n, label]) => <th key={n}>{t(label.split(' (')[0])}</th>)}
          {kind === 'payees' && <th className="num">{t('Pending now')}</th>}<th>{t('Status')}</th><th /></tr>
        {data.rows.map((r) => (
          <tr key={r.id} style={{ opacity: r.active ? 1 : 0.5 }}>
            {data.fields.map(([n, , typ]) => (
              <td key={n} className={typ === 'textarea' ? 'wrap' : ''}>{data.opts[typ] ? data.opts[typ][r[n]] || '' : r[n] || ''}</td>
            ))}
            {kind === 'payees' && <td className="num"><Link to={`/labour/${r.id}`}>{inr(r.pending)}</Link></td>}
            <td>{r.active ? 'Active' : 'Disabled'}</td>
            <td>{admin && <Link to={`/setup/${kind}/${r.id}`}>{t('Edit')}</Link>}</td>
          </tr>
        ))}
        {!data.rows.length && <tr><td colSpan={9} className="empty">Nothing added yet. Click "Add".</td></tr>}
      </tbody></table></div>
    </>
  );
}

export function MasterForm() {
  const t = useT();
  const { kind, id } = useParams();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const back = sp.get('back');
  const { data, error } = useApi(`/masters/${kind}`);
  const { data: L } = useApi('/lists');
  const [row, setRow] = useState(null);
  const [run, busy] = useAction();
  useEffect(() => {
    if (!data) return;
    const found = id ? data.rows.find((r) => String(r.id) === id) : null;
    setRow(found ? { ...found } : { active: 1 });
  }, [data, id]);
  if (!data || !L || !row) return <Loading error={error} />;
  const set = (k) => (v) => setRow((r) => ({ ...r, [k]: v?.target ? v.target.value : v }));
  const save = (e) => {
    e.preventDefault();
    run(() => api(id ? `/masters/${kind}/${id}` : `/masters/${kind}`, { method: id ? 'PUT' : 'POST', body: row }),
      () => nav(back && back.startsWith('/') ? back : `/setup/${kind}`));
  };
  return (
    <div className="card form">
      <h1>{id ? 'Edit' : 'Add'} — {t(data.title)}</h1>
      <form onSubmit={save}>
        {data.fields.map(([name, label, typ, req], i) => (
          <Field key={name} label={label} hint={req ? null : '(optional)'}>
            {typ === 'textarea' ? <textarea rows={3} value={row[name] || ''} onChange={set(name)} />
              : typ === 'vtypes' ? (
                <>
                  <Select value={row[name] ?? ''} onChange={set(name)} required={req} options={L.vtypes.map((o) => [o.id, o.name])} />
                  {!L.vtypes.length && <p className="flash error">First add a vehicle type in Setup → Vehicle types.</p>}
                </>
              )
                : typ === 'payees' ? <Select blank="-- none --" value={row[name] ?? ''} onChange={set(name)} options={L.payees.map((o) => [o.id, o.name])} />
                  : <input type={typ} value={row[name] || ''} onChange={set(name)} required={req} autoFocus={i === 0} />}
          </Field>
        ))}
        {id && <label className="check"><input type="checkbox" checked={!!row.active} onChange={(e) => set('active')(e.target.checked ? 1 : 0)} /> Active (untick to hide it from lists)</label>}
        <p><button className="btn full" disabled={busy}>{t('Save')}</button></p>
      </form>
    </div>
  );
}

export function Rates() {
  const t = useT();
  const { data, error, reload } = useApi('/rates');
  const [vals, setVals] = useState(null);
  const [run, busy] = useAction();
  useEffect(() => { if (data) setVals(Object.fromEntries(Object.entries(data.rates).map(([k, v]) => [k, String(v)]))); }, [data]);
  if (!data || !vals) return <Loading error={error} />;
  return (
    <>
      <h1>{t('Rate Chart')}</h1>
      <p className="muted">Type the fixed charge for each city and vehicle type. Leave empty if not used. When you change a rate, old trips keep their old charge.</p>
      {(!data.cities.length || !data.vtypes.length) && <div className="flash error">First add <Link to="/setup/cities">cities</Link> and <Link to="/setup/vtypes">vehicle types</Link>.</div>}
      <form onSubmit={(e) => { e.preventDefault(); run(() => api('/rates', { method: 'PUT', body: { rates: vals } }), reload); }}>
        <div className="tbl-wrap"><table><tbody>
          <tr><th>{t('City')} ↓ / {t('Vehicle')} →</th>{data.vtypes.map((v) => <th key={v.id}>{v.name}</th>)}</tr>
          {data.cities.map((c) => (
            <tr key={c.id}><td><b>{c.name}</b></td>
              {data.vtypes.map((v) => {
                const k = `${c.id}_${v.id}`;
                return <td key={k}><input inputMode="decimal" placeholder="₹" style={{ minWidth: 100 }} value={vals[k] || ''} onChange={(e) => setVals({ ...vals, [k]: e.target.value })} /></td>;
              })}
            </tr>
          ))}
        </tbody></table></div>
        <p><button className="btn full" style={{ maxWidth: 400 }} disabled={busy}>{t('Save')}</button></p>
      </form>
    </>
  );
}

export function Users() {
  const t = useT();
  const { data, error } = useApi('/users');
  if (!data) return <Loading error={error} />;
  return (
    <>
      <Head title={t('Users')}><Link className="btn" to="/users/new">➕ Add user</Link></Head>
      <div className="tbl-wrap"><table><tbody>
        <tr><th>{t('Username')}</th><th>{t('Name')}</th><th>Role</th><th>{t('Status')}</th><th /></tr>
        {data.rows.map((u) => (
          <tr key={u.id}><td><b>{u.username}</b></td><td>{u.name || ''}</td><td>{u.role === 'admin' ? 'Admin' : 'Billing User'}</td>
            <td>{u.active ? 'Active' : 'Disabled'}</td><td><Link to={`/users/${u.id}`}>{t('Edit')} / rights</Link></td></tr>
        ))}
      </tbody></table></div>
    </>
  );
}

export function UserForm() {
  const t = useT();
  const { id } = useParams();
  const { me } = useApp();
  const nav = useNavigate();
  const { data, error } = useApi('/users');
  const [u, setU] = useState(null);
  const [run, busy] = useAction();
  useEffect(() => {
    if (!data) return;
    const found = id ? data.rows.find((x) => String(x.id) === id) : null;
    const defaults = Object.fromEntries(me.permissions.map(([k, , d]) => [k, d]));
    setU(found ? { ...found, password: '', perms: JSON.parse(found.perms || '{}') }
      : { username: '', name: '', password: '', role: 'billing', active: 1, perms: defaults });
  }, [data, id, me.permissions]);
  if (!data || !u) return <Loading error={error} />;
  const save = (e) => { e.preventDefault(); run(() => api(id ? `/users/${id}` : '/users', { method: id ? 'PUT' : 'POST', body: u }), () => nav('/users')); };
  return (
    <div className="card form">
      <h1>{id ? `Edit user ${u.username}` : 'Add user'}</h1>
      <form onSubmit={save}>
        <div className="row2">
          <Field label={t('Username')}><input value={u.username} onChange={(e) => setU({ ...u, username: e.target.value })} autoCapitalize="none" required /></Field>
          <Field label={t('Name')}><input value={u.name || ''} onChange={(e) => setU({ ...u, name: e.target.value })} /></Field>
        </div>
        <Field label={t('Password')} hint={id ? '(leave empty to keep the same; user must change it at next login)' : null}>
          <input value={u.password} onChange={(e) => setU({ ...u, password: e.target.value })} autoComplete="new-password" required={!id} />
        </Field>
        <Field label="Role">
          <Select blank={null} value={u.role} onChange={(v) => setU({ ...u, role: v })}
            options={[['billing', 'Billing User (office staff)'], ['admin', 'Admin (full control)']]} />
        </Field>
        {u.role !== 'admin' && (
          <>
            <h2>Rights for this Billing User</h2>
            <p className="muted">Tick what this person is allowed to do.</p>
            {me.permissions.map(([k, label, , adminOnly]) => (
              <label key={k} className="check" style={{ opacity: adminOnly ? 0.5 : 1 }}>
                <input type="checkbox" disabled={adminOnly} checked={!adminOnly && !!u.perms[k]}
                  onChange={(e) => setU({ ...u, perms: { ...u.perms, [k]: e.target.checked } })} /> {label}{adminOnly ? ' (Admin only)' : ''}
              </label>
            ))}
          </>
        )}
        <label className="check"><input type="checkbox" checked={!!u.active} onChange={(e) => setU({ ...u, active: e.target.checked ? 1 : 0 })} /> Active (untick to block login)</label>
        <p><button className="btn full" disabled={busy}>{t('Save')}</button></p>
      </form>
    </div>
  );
}

export function Recycle() {
  const t = useT();
  const { data, error, reload } = useApi('/recycle');
  const [run] = useAction();
  if (!data) return <Loading error={error} />;
  const acts = (kind, id) => (
    <>
      <button className="btn sm green" onClick={() => run(() => api(`/recycle/${kind}/${id}/restore`, { method: 'POST' }), reload)}>Restore</button>{' '}
      <button className="btn sm red" onClick={() => window.confirm('Delete for ever? This cannot be undone.')
        && run(() => api(`/recycle/${kind}/${id}/purge`, { method: 'POST' }), reload)}>Delete for ever</button>
    </>
  );
  const empty = (n) => <tr><td colSpan={n} className="empty">Empty</td></tr>;
  return (
    <>
      <h1>{t('Recycle Bin')}</h1>
      <p className="muted">Deleted entries stay here. Only Admin can restore them or delete them for ever.</p>
      <h2>{t('Trips')}</h2>
      <div className="tbl-wrap"><table><tbody>
        <tr><th>{t('LR No')}</th><th>{t('Date')}</th><th>{t('Labour / Driver')}</th><th className="num">{t('Charge')}</th><th /></tr>
        {data.trips.map((r) => <tr key={r.id}><td>{r.lr_no}</td><td>{fmtDate(r.date)}</td><td>{r.payee}</td><td className="num">{inr(r.charge)}</td><td>{acts('trips', r.id)}</td></tr>)}
        {!data.trips.length && empty(5)}
      </tbody></table></div>
      <h2>{t('Payments')}</h2>
      <div className="tbl-wrap"><table><tbody>
        <tr><th>{t('Date')}</th><th>{t('Labour / Driver')}</th><th>{t('Mode')}</th><th className="num">{t('Amount')}</th><th /></tr>
        {data.payments.map((r) => <tr key={r.id}><td>{fmtDate(r.date)}</td><td>{r.payee}</td><td>{r.mode}</td><td className="num">{inr(r.amount)}</td><td>{acts('payments', r.id)}</td></tr>)}
        {!data.payments.length && empty(5)}
      </tbody></table></div>
      <h2>{t('Bills')}</h2>
      <div className="tbl-wrap"><table><tbody>
        <tr><th>{t('Bill No')}</th><th>{t('Date')}</th><th>{t('Company')}</th><th /></tr>
        {data.bills.map((r) => <tr key={r.id}><td>{r.bill_no}</td><td>{fmtDate(r.date)}</td><td>{r.company}</td><td>{acts('bills', r.id)}</td></tr>)}
        {!data.bills.length && empty(4)}
      </tbody></table></div>
      <h2>Payments received from companies</h2>
      <div className="tbl-wrap"><table><tbody>
        <tr><th>{t('Date')}</th><th>{t('Bill No')}</th><th className="num">{t('Amount')}</th><th /></tr>
        {data.receipts.map((r) => <tr key={r.id}><td>{fmtDate(r.date)}</td><td>{r.bill_no}</td><td className="num">{inr(r.amount)}</td><td>{acts('receipts', r.id)}</td></tr>)}
        {!data.receipts.length && empty(4)}
      </tbody></table></div>
    </>
  );
}

export function Settings() {
  const t = useT();
  const { reloadMe } = useApp();
  const nav = useNavigate();
  const { data, error, reload } = useApi('/settings');
  const [s, setS] = useState(null);
  const [confirm, setConfirm] = useState('');
  const [file, setFile] = useState(null);
  const [run, busy] = useAction();
  useEffect(() => { if (data) setS(data.settings); }, [data]);
  if (!data || !s) return <Loading error={error} />;
  const inp = (k) => ({ value: s[k] || '', onChange: (e) => setS({ ...s, [k]: e.target.value }) });
  return (
    <>
      <h1>{t('Settings')}</h1>
      <form className="card form" onSubmit={(e) => { e.preventDefault(); run(() => api('/settings', { method: 'PUT', body: s }), () => { reload(); reloadMe(); }); }}>
        <h2 style={{ marginTop: 0 }}>Business details (printed on bills)</h2>
        <Field label="Business name"><input {...inp('business_name')} /></Field>
        <Field label="Address"><textarea rows={3} {...inp('business_address')} /></Field>
        <div className="row2">
          <Field label="Phone"><input {...inp('business_phone')} /></Field>
          <Field label="GSTIN" hint="(optional)"><input {...inp('business_gst')} /></Field>
        </div>
        <Field label="Bank details for customers" hint="(printed on bill)"><textarea rows={3} placeholder="Canara Bank, A/c No ..., IFSC ..." {...inp('bank_details')} /></Field>
        <div className="row2">
          <Field label="Bill number starts with"><input {...inp('bill_prefix')} /></Field>
          <Field label="Next bill number"><input inputMode="numeric" {...inp('bill_next')} /></Field>
        </div>
        <Field label="Line at bottom of bill"><input {...inp('bill_footer')} /></Field>
        <Field label="Payment modes" hint="(separate with comma)"><input {...inp('payment_modes')} /></Field>
        <p><button className="btn full" disabled={busy}>{t('Save')}</button></p>
      </form>

      <div className="card form">
        <h2 style={{ marginTop: 0 }}>💾 Backup</h2>
        <p>A backup copy is saved <b>automatically every day</b> in:<br /><code style={{ wordBreak: 'break-all' }}>{data.backup_dir}</code></p>
        <p className="muted">Tip: once a week, also download a backup and keep it on a pen drive or Google Drive.</p>
        <p><a className="btn green" href="/api/backup">⬇ Download backup now</a></p>
        {data.backups.length > 0 && <p className="muted">Latest: {data.backups.join(', ')}</p>}
        <Field label="Restore from a backup file (.db)"><input type="file" accept=".db" onChange={(e) => setFile(e.target.files[0] || null)} /></Field>
        <p><button className="btn light" disabled={!file || busy} onClick={async () => {
          if (!window.confirm('Restore this backup? Current data will be replaced (a copy of current data is kept).')) return;
          const f = await readFile(file);
          run(() => api('/backup/restore', { method: 'POST', body: f }), () => window.location.assign('/'));
        }}>Restore backup</button></p>
      </div>

      <div className="card form">
        <h2 style={{ marginTop: 0 }}>🎓 Practice</h2>
        {data.empty ? (
          <>
            <p>Load sample cities, vehicles, labour, companies and trips to learn the software.</p>
            <button className="btn" disabled={busy} onClick={() => run(() => api('/demo', { method: 'POST' }), () => nav('/'))}>Load sample data</button>
          </>
        ) : <p className="muted">Sample data can be loaded only when there are no trips.</p>}
        <div style={{ marginTop: 18 }}>
          <Field label={<>Start fresh (erase everything after practice) — type <b>DELETE</b></>}>
            <input value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="DELETE" />
          </Field>
          <p><button className="btn red" disabled={busy} onClick={() => {
            if (!window.confirm('Erase ALL trips, payments, bills and setup? Users and settings stay. A backup is saved first.')) return;
            run(() => api('/erase', { method: 'POST', body: { confirm } }), () => { setConfirm(''); reload(); });
          }}>Erase all data</button></p>
        </div>
      </div>
    </>
  );
}

export function Import() {
  const [file, setFile] = useState(null);
  const [result, setResult] = useState(null);
  const [run, busy] = useAction();
  const go = async (e) => {
    e.preventDefault();
    if (!file) return;
    const f = await readFile(file);
    run(() => api('/import', { method: 'POST', body: f }), setResult);
  };
  return (
    <div className="card form">
      <h1>📥 Import from Excel</h1>
      <p>Bring your old spreadsheet data (one time). The file can be <b>.xlsx</b> or <b>.csv</b>. The first row must have column names.</p>
      <p><a className="btn light" href="/api/import/template">⬇ Download sample file</a></p>
      <div className="info">
        <b>Needed columns:</b> LR No, Date, Vehicle No, City, Labour, Charge<br />
        <b>Optional:</b> Vehicle Type, Phone, Company, Paid, Goods, Bill No, Bill Amount<br />
        New cities, vehicles, labour and companies are created automatically. LR numbers that already exist are skipped.
        Rows with the same Bill No become one company bill.
      </div>
      <form onSubmit={go}>
        <Field label="Choose file"><input type="file" accept=".xlsx,.csv" required onChange={(e) => setFile(e.target.files[0] || null)} /></Field>
        <p><button className="btn full" disabled={busy}>{busy ? 'Importing…' : 'Import'}</button></p>
      </form>
      {result && (
        <>
          <div className="flash ok">Done: {result.added} trips added, {result.skipped} skipped (already there), {result.bills} bills.</div>
          {result.errors.length > 0 && <div className="flash error">{result.errors.slice(0, 30).map((e) => <div key={e}>{e}</div>)}</div>}
          <p className="muted">After import, check <Link to="/setup">Setup</Link>: set vehicle types and the rate chart for new vehicles.</p>
        </>
      )}
    </div>
  );
}
