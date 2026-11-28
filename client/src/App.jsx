import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { api } from './api';
import { AppCtx, useApp, useT } from './ui';
import Dashboard from './pages/Dashboard';
import Search from './pages/Search';
import { Trips, TripForm, TripView } from './pages/Trips';
import { Payments, PaymentForm } from './pages/Payments';
import { PayeeList, Statement } from './pages/Labour';
import { Settlement, SettlementPayee } from './pages/Settlement';
import { Bills, BillForm, BillView } from './pages/Bills';
import { Reports, Report } from './pages/Reports';
import { SetupHome, MasterList, MasterForm, Rates, Users, UserForm, Recycle, Settings, Import } from './pages/Setup';

function Login({ onDone }) {
  const t = useT();
  const { lang, setLang } = useApp();
  const [u, setU] = useState('');
  const [p, setP] = useState('');
  const [err, setErr] = useState('');
  const [name, setName] = useState('');
  useEffect(() => { api('/public').then((d) => setName(d.business_name)).catch(() => {}); }, []);
  const submit = async (e) => {
    e.preventDefault();
    try { await api('/login', { method: 'POST', body: { username: u, password: p } }); onDone(); } catch (x) { setErr(t(x.message)); }
  };
  return (
    <div className="wrap">
      <form className="card form" style={{ maxWidth: 420, margin: '40px auto' }} onSubmit={submit}>
        <div style={{ textAlign: 'center', fontSize: '3rem' }}>🚚</div>
        <h1 style={{ textAlign: 'center' }}>{name}</h1>
        {err && <div className="flash error">{err}</div>}
        <label>{t('Username')}</label>
        <input value={u} onChange={(e) => setU(e.target.value)} autoFocus autoCapitalize="none" autoComplete="username" required />
        <label>{t('Password')}</label>
        <input type="password" value={p} onChange={(e) => setP(e.target.value)} autoComplete="current-password" required />
        <p><button className="btn full">{t('Login')}</button></p>
        <p style={{ textAlign: 'center' }}>
          <a href="#" onClick={(e) => { e.preventDefault(); setLang(lang === 'kn' ? 'en' : 'kn'); }}>{lang === 'kn' ? 'English' : 'ಕನ್ನಡ'}</a>
        </p>
      </form>
    </div>
  );
}

function ChangePassword({ onDone }) {
  const t = useT();
  const { me, flash } = useApp();
  const [f, setF] = useState({ old: '', new: '', again: '' });
  const [err, setErr] = useState('');
  const nav = useNavigate();
  const submit = async (e) => {
    e.preventDefault();
    try {
      const r = await api('/password', { method: 'POST', body: f });
      flash(r.message, 'ok'); await onDone(); nav('/');
    } catch (x) { setErr(x.message); }
  };
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <form className="card form" onSubmit={submit}>
      <h1>{t('Change password')}</h1>
      {me.user.must_change && <div className="info">Please set your own new password before you start.</div>}
      {err && <div className="flash error">{err}</div>}
      <label>Current password</label><input type="password" value={f.old} onChange={set('old')} required />
      <label>New password</label><input type="password" value={f.new} onChange={set('new')} required />
      <label>New password again</label><input type="password" value={f.again} onChange={set('again')} required />
      <p><button className="btn full">{t('Save')}</button></p>
    </form>
  );
}

function Layout({ children, onLogout }) {
  const t = useT();
  const { me, lang, setLang, messages } = useApp();
  const s = me.settings;
  const nav = [
    ['/', 'Home', true], ['/trips', 'Trips'], ['/payments', 'Payments'], ['/labour', 'Labour'],
    ['/settlement', 'Month-End'], ['/bills', 'Bills'],
    ...(me.perms.reports_view ? [['/reports', 'Reports']] : []), ['/setup', 'Setup'],
  ];
  return (
    <>
      <div className="top no-print"><div className="inner">
        <Link className="brand" to="/">🚚 {s.business_name}</Link>
        <a className="small" href="#" onClick={(e) => { e.preventDefault(); setLang(lang === 'kn' ? 'en' : 'kn'); }}>{lang === 'kn' ? 'English' : 'ಕನ್ನಡ'}</a>
        <Link className="small" to="/password">👤 {me.user.username}</Link>
        <a className="small" href="#" onClick={(e) => { e.preventDefault(); onLogout(); }}>{t('Logout')}</a>
      </div></div>
      <div className="nav no-print"><div className="inner">
        {nav.map(([to, label, end]) => (
          <NavLink key={to} to={to} end={end} className={({ isActive }) => (isActive ? 'on' : '')}>{t(label)}</NavLink>
        ))}
      </div></div>
      <div className="wrap">
        {messages.map((m) => <div key={m.id} className={`flash ${m.type}`}>{t(m.text)}</div>)}
        {children}
      </div>
    </>
  );
}

export default function App() {
  const [me, setMe] = useState(undefined);
  const [lang, setLangState] = useState(() => { try { return localStorage.getItem('tp-lang') || 'en'; } catch { return 'en'; } });
  const [messages, setMessages] = useState([]);
  const location = useLocation();

  const loadMe = useCallback(() => api('/me').then((d) => setMe(d.user ? d : null)).catch(() => setMe(null)), []);
  useEffect(() => { loadMe(); }, [loadMe]);
  useEffect(() => {
    const out = () => setMe(null);
    const mc = () => loadMe();
    window.addEventListener('tp-logout', out);
    window.addEventListener('tp-must-change', mc);
    return () => { window.removeEventListener('tp-logout', out); window.removeEventListener('tp-must-change', mc); };
  }, [loadMe]);

  // Messages stay for one screen change, then disappear.
  const [msgPath, setMsgPath] = useState(location.pathname + location.search);
  useEffect(() => {
    const p = location.pathname + location.search;
    if (p !== msgPath) {
      setMessages((ms) => ms.filter((m) => m.sticky).map((m) => ({ ...m, sticky: false })));
      setMsgPath(p);
    }
  }, [location, msgPath]);

  const flash = useCallback((text, type = 'ok') => {
    // Success messages usually come just before moving to another screen, so keep them for it.
    setMessages([{ id: Date.now() + Math.random(), text, type, sticky: type !== 'error' }]);
  }, []);
  const setLang = (l) => { setLangState(l); try { localStorage.setItem('tp-lang', l); } catch { /* ignore */ } };

  const ctx = useMemo(() => ({ me, lang, setLang, flash, messages, reloadMe: loadMe }), [me, lang, flash, messages, loadMe]);

  const logout = async () => { try { await api('/logout', { method: 'POST' }); } catch { /* ignore */ } setMe(null); };

  if (me === undefined) return <div className="empty">Loading…</div>;
  if (!me) return <AppCtx.Provider value={ctx}><Login onDone={loadMe} /></AppCtx.Provider>;

  return (
    <AppCtx.Provider value={ctx}>
      <Layout onLogout={logout}>
        {me.user.must_change ? (
          <Routes><Route path="*" element={<ChangePassword onDone={loadMe} />} /></Routes>
        ) : (
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/password" element={<ChangePassword onDone={loadMe} />} />
            <Route path="/search" element={<Search />} />
            <Route path="/trips" element={<Trips />} />
            <Route path="/trips/new" element={<TripForm />} />
            <Route path="/trips/:id" element={<TripView />} />
            <Route path="/trips/:id/edit" element={<TripForm />} />
            <Route path="/payments" element={<Payments />} />
            <Route path="/payments/new" element={<PaymentForm />} />
            <Route path="/payments/:id/edit" element={<PaymentForm />} />
            <Route path="/labour" element={<PayeeList />} />
            <Route path="/labour/:id" element={<Statement />} />
            <Route path="/settlement" element={<Settlement />} />
            <Route path="/settlement/:pid" element={<SettlementPayee />} />
            <Route path="/bills" element={<Bills />} />
            <Route path="/bills/new" element={<BillForm />} />
            <Route path="/bills/:id" element={<BillView />} />
            <Route path="/bills/:id/edit" element={<BillForm />} />
            <Route path="/reports" element={<Reports />} />
            <Route path="/reports/:key" element={<Report />} />
            <Route path="/setup" element={<SetupHome />} />
            <Route path="/setup/:kind" element={<MasterList />} />
            <Route path="/setup/:kind/new" element={<MasterForm />} />
            <Route path="/setup/:kind/:id" element={<MasterForm />} />
            <Route path="/rates" element={<Rates />} />
            <Route path="/users" element={<Users />} />
            <Route path="/users/new" element={<UserForm />} />
            <Route path="/users/:id" element={<UserForm />} />
            <Route path="/recycle" element={<Recycle />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/import" element={<Import />} />
            <Route path="*" element={<Navigate to="/" />} />
          </Routes>
        )}
      </Layout>
    </AppCtx.Provider>
  );
}
