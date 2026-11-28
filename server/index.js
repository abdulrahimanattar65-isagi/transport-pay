/*
  TransportPay - Express server.
  Start:  npm start      then open  http://localhost:5000
*/
process.removeAllListeners('warning'); // hide the "SQLite is experimental" notice
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('./db');
const L = require('./logic');
const { writeXlsx, readXlsx } = require('./xlsx');

const { all, one, run, setting, today, now } = db;
const { inr, fmtDate, round2 } = L;
db.open();

const PERMISSIONS = [
  // key, label, default for billing user, admin-only
  ['trip_add', 'Add new LR / trip', true, false],
  ['trip_edit', 'Edit an LR / trip', false, false],
  ['trip_delete', 'Delete an LR / trip', false, false],
  ['pay_add', 'Record a payment or advance', true, false],
  ['pay_edit', 'Edit or delete a payment', false, false],
  ['bill_add', 'Create company bill', true, false],
  ['bill_edit', 'Edit or cancel a company bill', false, false],
  ['reports_view', 'View reports', false, false],
  ['reports_export', 'Export / download reports', false, false],
  ['masters_add', 'Add vehicles, labour and companies', false, false],
  ['rates', 'Change city or vehicle rates', false, true],
  ['users', 'Manage users', false, true],
];
const GST_RATES = [0, 5, 12, 18];

const MASTERS = {
  cities: { title: 'Cities', table: 'cities', order: 'name', fields: [['name', 'City name', 'text', true]] },
  vtypes: { title: 'Vehicle types', table: 'vehicle_types', order: 'name',
    fields: [['name', 'Vehicle type (e.g. Tata Ace, 407, 10 wheeler)', 'text', true]] },
  vehicles: { title: 'Vehicles', table: 'vehicles', order: 'number', fields: [
    ['number', 'Vehicle number (e.g. KA-25-AB-1234)', 'text', true],
    ['name', 'Vehicle name', 'text', false],
    ['type_id', 'Vehicle type', 'vtypes', true],
    ['payee_id', 'Usual labour / driver (fills automatically in trip)', 'payees', false],
    ['owner_name', 'Owner name', 'text', false],
    ['phone', 'Owner / driver phone', 'tel', false]] },
  payees: { title: 'Labour / Drivers', table: 'payees', order: 'name', fields: [
    ['name', 'Name', 'text', true], ['phone', 'Phone (for WhatsApp)', 'tel', false],
    ['upi', 'UPI ID / PhonePe number', 'text', false], ['bank', 'Bank account details', 'text', false]] },
  companies: { title: 'Companies (customers)', table: 'companies', order: 'name', fields: [
    ['name', 'Company name', 'text', true], ['address', 'Address', 'textarea', false],
    ['gst', 'GST number (if any)', 'text', false], ['contact', 'Contact person', 'text', false],
    ['phone', 'Phone (for WhatsApp)', 'tel', false], ['email', 'Email', 'email', false]] },
};

// ---------------------------------------------------------------- helpers
const toNum = (v) => {
  const n = parseFloat(String(v ?? '').replace(/[,₹\s]/g, ''));
  return Number.isFinite(n) ? round2(n) : 0;
};
const str = (v) => (v === undefined || v === null ? '' : String(v).trim());
const payModes = () => setting('payment_modes').split(',').map((s) => s.trim()).filter(Boolean);

class UserError extends Error {}
const fail = (msg) => { throw new UserError(msg); };

function log(req, action, details = '') {
  const u = req.user;
  run('INSERT INTO activity(at,user_id,username,action,details) VALUES(?,?,?,?,?)',
    now(), u ? u.id : null, u ? u.username : '-', action, details);
}

// ---------------------------------------------------------------- login sessions (signed cookie)
const secretFile = path.join(db.DATA, 'secret.key');
if (!fs.existsSync(secretFile)) fs.writeFileSync(secretFile, crypto.randomBytes(32).toString('hex'));
const SECRET = fs.readFileSync(secretFile, 'utf8').trim();
const COOKIE = 'tp_session';
const sign = (s) => crypto.createHmac('sha256', SECRET).update(s).digest('hex');

function makeToken(uid) {
  const body = `${uid}.${Date.now() + 30 * 24 * 3600 * 1000}`;
  return `${body}.${sign(body)}`;
}
function readToken(tok) {
  const parts = String(tok || '').split('.');
  if (parts.length !== 3) return null;
  const body = `${parts[0]}.${parts[1]}`;
  const sig = sign(body);
  if (sig.length !== parts[2].length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(parts[2]))) return null;
  if (Number(parts[1]) < Date.now()) return null;
  return Number(parts[0]);
}
function getCookie(req, name) {
  for (const c of (req.headers.cookie || '').split(';')) {
    const [k, ...v] = c.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}
const setCookie = (res, value, maxAge) => res.setHeader('Set-Cookie',
  `${COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`);

function isAdmin(u) { return !!u && u.role === 'admin'; }
function can(u, perm) {
  if (!u) return false;
  if (u.role === 'admin') return true;
  const p = PERMISSIONS.find((x) => x[0] === perm);
  if (p && p[3]) return false;
  try { return !!JSON.parse(u.perms || '{}')[perm]; } catch { return false; }
}
function userPerms(u) {
  return Object.fromEntries(PERMISSIONS.map(([k]) => [k, can(u, k)]));
}
const need = (perm) => (req, res, next) => {
  if (perm === 'admin' ? isAdmin(req.user) : can(req.user, perm)) return next();
  res.status(403).json({ error: perm === 'admin' ? 'Only Admin can do this.' : 'You do not have permission for this. Please ask Admin.' });
};

// ---------------------------------------------------------------- app
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '25mb' }));

app.use('/api', (req, res, next) => {
  db.autoBackup();
  // Simple protection against other websites posting to this app
  if (req.method !== 'GET' && req.headers['x-requested-with'] !== 'TransportPay') {
    return res.status(403).json({ error: 'Bad request' });
  }
  const uid = readToken(getCookie(req, COOKIE));
  req.user = uid ? one('SELECT * FROM users WHERE id=? AND active=1', uid) : null;
  if (req.path === '/login' || req.path === '/public') return next();
  if (req.path === '/me' && !req.user) return res.json({ user: null });
  if (!req.user) return res.status(401).json({ error: 'Please log in.' });
  if (req.user.must_change && !['/password', '/me', '/logout'].includes(req.path)) {
    return res.status(403).json({ error: 'Please set a new password first.', must_change: true });
  }
  next();
});

const api = express.Router();
app.use('/api', api);

// ---------------- auth
api.get('/public', (req, res) => res.json({ business_name: setting('business_name') }));

api.post('/login', (req, res) => {
  const u = one('SELECT * FROM users WHERE username=? AND active=1', str(req.body.username).toLowerCase());
  if (!u || !bcrypt.compareSync(String(req.body.password || ''), u.password)) {
    return res.status(400).json({ error: 'Wrong username or password.' });
  }
  setCookie(res, makeToken(u.id), 30 * 24 * 3600);
  req.user = u;
  log(req, 'Logged in');
  res.json({ ok: true });
});

api.post('/logout', (req, res) => { setCookie(res, '', 0); res.json({ ok: true }); });

api.get('/me', (req, res) => {
  const u = req.user;
  res.json({
    user: { id: u.id, username: u.username, name: u.name, role: u.role, must_change: !!u.must_change },
    perms: userPerms(u),
    settings: db.allSettings(),
    pay_modes: payModes(),
    permissions: PERMISSIONS,
    gst_rates: GST_RATES,
    pay_types: L.PAY_TYPES,
    reports: L.REPORTS,
  });
});

api.post('/password', (req, res) => {
  const { old, new: nw, again } = req.body;
  if (!bcrypt.compareSync(String(old || ''), req.user.password)) fail('Current password is wrong.');
  if (String(nw || '').length < 4) fail('New password must be at least 4 characters.');
  if (nw !== again) fail('The two new passwords do not match.');
  run('UPDATE users SET password=?, must_change=0 WHERE id=?', bcrypt.hashSync(nw, 10), req.user.id);
  log(req, 'Changed own password');
  res.json({ ok: true, message: 'Password changed.' });
});

// ---------------- lists used by forms
function lists() {
  return {
    cities: all('SELECT * FROM cities WHERE active=1 ORDER BY name'),
    vtypes: all('SELECT * FROM vehicle_types WHERE active=1 ORDER BY name'),
    vehicles: all(`SELECT v.*, vt.name tname FROM vehicles v LEFT JOIN vehicle_types vt ON vt.id=v.type_id
                   WHERE v.active=1 ORDER BY v.number`),
    payees: all('SELECT * FROM payees WHERE active=1 ORDER BY name'),
    companies: all('SELECT * FROM companies WHERE active=1 ORDER BY name'),
  };
}
const ratesMap = () => Object.fromEntries(all('SELECT * FROM rates').map((r) => [`${r.city_id}_${r.type_id}`, r.amount]));
const balances = () => Object.fromEntries(Object.entries(L.payeeTotals()).map(([k, v]) => [k, round2(v[0] - v[1])]));

api.get('/lists', (req, res) => res.json({ ...lists(), rates: ratesMap(), balances: balances() }));

// ---------------- dashboard & search
api.get('/dashboard', (req, res) => {
  const t = today();
  const totals = L.payeeTotals();
  const pendingLabour = Object.values(totals).reduce((a, [c, p]) => a + Math.max(0, c - p), 0);
  const bills = L.billsList("b.deleted=0 AND b.status='active'");
  res.json({
    trips_today: one('SELECT COUNT(*) n, COALESCE(SUM(charge),0) s FROM trips WHERE deleted=0 AND date=?', t),
    paid_today: one('SELECT COUNT(*) n, COALESCE(SUM(amount),0) s FROM payments WHERE deleted=0 AND date=?', t),
    recv_today: one('SELECT COALESCE(SUM(amount),0) s FROM receipts WHERE deleted=0 AND date=?', t).s,
    pending_labour: round2(pendingLabour),
    pending_company: round2(bills.reduce((a, b) => a + (b.due > 0 ? b.due : 0), 0)),
    unbilled: one(`SELECT COUNT(*) n FROM trips t WHERE t.deleted=0 AND t.company_id IS NOT NULL AND NOT EXISTS
      (SELECT 1 FROM bill_items bi JOIN bills b ON b.id=bi.bill_id WHERE bi.trip_id=t.id AND b.deleted=0 AND b.status='active')`).n,
    recent: L.tripsWithPaid('t.deleted=0', [], 't.date DESC, t.id DESC', 8),
    setup_needed: !one('SELECT 1 FROM rates LIMIT 1'),
    today: t,
  });
});

api.get('/search', (req, res) => {
  const term = str(req.query.q);
  if (!term) return res.json({ trips: [], payees: [] });
  const like = `%${term}%`;
  const compact = `%${term.replace(/[-\s]/g, '')}%`;
  const trips = L.tripsWithPaid(
    "t.deleted=0 AND (t.lr_no LIKE ? OR v.number LIKE ? OR REPLACE(v.number,'-','') LIKE ? OR p.name LIKE ?)",
    [like, like, compact, like], 't.date DESC, t.id DESC', 100);
  const totals = L.payeeTotals();
  const payees = all('SELECT * FROM payees WHERE name LIKE ? OR phone LIKE ? ORDER BY name', like, like)
    .map((p) => ({ ...p, pending: round2((totals[p.id] || [0, 0])[0] - (totals[p.id] || [0, 0])[1]) }));
  const exact = trips.filter((t) => t.lr_no.toLowerCase() === term.toLowerCase());
  res.json({ trips, payees, exact: exact.length === 1 && trips.length === 1 ? exact[0].id : null });
});

// ---------------- trips
function nextLr() {
  const last = one('SELECT lr_no FROM trips ORDER BY id DESC LIMIT 1');
  if (!last) return 'LR-1001';
  const m = /^(.*?)(\d+)$/.exec(last.lr_no);
  if (!m) return '';
  const cand = m[1] + String(Number(m[2]) + 1).padStart(m[2].length, '0');
  return one('SELECT 1 FROM trips WHERE lr_no=? AND deleted=0', cand) ? '' : cand;
}
function lookupRate(cityId, vehicleId) {
  const v = one('SELECT type_id FROM vehicles WHERE id=?', vehicleId);
  if (!v) return null;
  const r = one('SELECT amount FROM rates WHERE city_id=? AND type_id=?', cityId, v.type_id);
  return r ? r.amount : null;
}

api.get('/trips', (req, res) => {
  const f = req.query; const cond = ['t.deleted=0']; const args = [];
  if (f.from) { cond.push('t.date>=?'); args.push(f.from); }
  if (f.to) { cond.push('t.date<=?'); args.push(f.to); }
  for (const [k, col] of [['city', 't.city_id'], ['vehicle', 't.vehicle_id'], ['payee', 't.payee_id'], ['company', 't.company_id']]) {
    if (f[k]) { cond.push(`${col}=?`); args.push(f[k]); }
  }
  if (f.q) { cond.push('(t.lr_no LIKE ? OR v.number LIKE ? OR p.name LIKE ?)'); args.push(`%${f.q}%`, `%${f.q}%`, `%${f.q}%`); }
  let rows = L.tripsWithPaid(cond.join(' AND '), args, 't.date DESC, t.id DESC', f.from || f.q ? null : 300);
  if (f.status) rows = rows.filter((r) => r.status === f.status);
  res.json({ rows });
});

api.get('/trips/next-lr', (req, res) => res.json({ lr_no: nextLr(), date: today() }));

api.get('/trips/:id', (req, res) => {
  const [t] = L.tripsWithPaid('t.id=?', [req.params.id]);
  if (!t) return res.status(404).json({ error: 'Trip not found.' });
  const pays = all(`SELECT p.*, u.username FROM payments p LEFT JOIN users u ON u.id=p.created_by
                    WHERE trip_id=? AND deleted=0 ORDER BY date,id`, t.id);
  res.json({ trip: t, pays });
});

function saveTrip(req, old) {
  const b = req.body;
  const d = Object.fromEntries(['lr_no', 'date', 'vehicle_id', 'payee_id', 'city_id', 'company_id', 'goods', 'note', 'charge']
    .map((k) => [k, str(b[k])]));
  if (!d.lr_no) fail('LR No is required.');
  if (one('SELECT 1 FROM trips WHERE lr_no=? AND deleted=0 AND id!=?', d.lr_no, old ? old.id : 0)) fail(`This LR No already exists. (${d.lr_no})`);
  for (const [k, label] of [['date', 'Date'], ['vehicle_id', 'Vehicle'], ['payee_id', 'Labour / Driver'], ['city_id', 'City']]) {
    if (!d[k]) fail(`${label} is required.`);
  }
  let charge;
  if (isAdmin(req.user) && d.charge !== '') charge = toNum(d.charge);
  else if (old && String(old.city_id) === d.city_id && String(old.vehicle_id) === d.vehicle_id) charge = old.charge; // keep old rate
  else charge = lookupRate(d.city_id, d.vehicle_id);
  if (charge === null || charge === undefined) fail('No rate is set for this city and vehicle type. Please ask Admin to set the rate.');
  const vals = [d.lr_no, d.date, d.vehicle_id, d.payee_id, d.city_id, d.company_id || null, d.goods, charge, d.note];
  let id;
  if (old) {
    run('UPDATE trips SET lr_no=?,date=?,vehicle_id=?,payee_id=?,city_id=?,company_id=?,goods=?,charge=?,note=? WHERE id=?', ...vals, old.id);
    log(req, 'Edited trip', `${d.lr_no} charge ${inr(charge)}` + (old.charge !== charge ? ` (was ${inr(old.charge)})` : ''));
    id = old.id;
  } else {
    id = run(`INSERT INTO trips(lr_no,date,vehicle_id,payee_id,city_id,company_id,goods,charge,note,created_by,created_at)
              VALUES(?,?,?,?,?,?,?,?,?,?,?)`, ...vals, req.user.id, now());
    log(req, 'Added trip', `${d.lr_no} charge ${inr(charge)}`);
    const adv = toNum(b.advance);
    if (adv > 0 && can(req.user, 'pay_add')) {
      run(`INSERT INTO payments(payee_id,trip_id,date,amount,mode,ref,type,note,created_by,created_at)
           VALUES(?,?,?,?,?,?,?,?,?,?)`, d.payee_id, id, d.date, adv, str(b.advance_mode) || 'Cash', '', 'advance',
      'Advance at loading', req.user.id, now());
      log(req, 'Recorded payment', `Advance ${inr(adv)} on ${d.lr_no}`);
    }
  }
  return { id, message: `Trip saved. ${d.lr_no} = ${inr(charge)}` };
}

api.post('/trips', need('trip_add'), (req, res) => res.json(saveTrip(req, null)));
api.put('/trips/:id', need('trip_edit'), (req, res) => {
  const t = one('SELECT * FROM trips WHERE id=? AND deleted=0', req.params.id);
  if (!t) return res.status(404).json({ error: 'Trip not found.' });
  res.json(saveTrip(req, t));
});
api.delete('/trips/:id', need('trip_delete'), (req, res) => {
  const t = one('SELECT * FROM trips WHERE id=?', req.params.id);
  if (!t) return res.status(404).json({ error: 'Trip not found.' });
  if (one(`SELECT 1 FROM bill_items bi JOIN bills b ON b.id=bi.bill_id
           WHERE bi.trip_id=? AND b.deleted=0 AND b.status='active'`, t.id)) {
    fail('This LR is in a company bill. Cancel or edit the bill first.');
  }
  run('UPDATE trips SET deleted=1 WHERE id=?', t.id);
  log(req, 'Deleted trip (moved to recycle bin)', t.lr_no);
  res.json({ ok: true, message: 'Trip moved to recycle bin.' });
});

// ---------------- payments
api.get('/payments', (req, res) => {
  const f = req.query; const cond = ['p.deleted=0']; const args = [];
  if (f.from) { cond.push('p.date>=?'); args.push(f.from); }
  if (f.to) { cond.push('p.date<=?'); args.push(f.to); }
  if (f.payee) { cond.push('p.payee_id=?'); args.push(f.payee); }
  if (f.mode) { cond.push('p.mode=?'); args.push(f.mode); }
  const rows = all(`SELECT p.*, py.name payee, t.lr_no, u.username FROM payments p
    LEFT JOIN payees py ON py.id=p.payee_id LEFT JOIN trips t ON t.id=p.trip_id LEFT JOIN users u ON u.id=p.created_by
    WHERE ${cond.join(' AND ')} ORDER BY p.date DESC, p.id DESC LIMIT 500`, ...args);
  res.json({ rows });
});

api.get('/payments/:id', (req, res) => {
  const p = one('SELECT p.*, t.lr_no FROM payments p LEFT JOIN trips t ON t.id=p.trip_id WHERE p.id=? AND p.deleted=0', req.params.id);
  if (!p) return res.status(404).json({ error: 'Payment not found.' });
  res.json({ payment: p });
});

function saveReceiptFile(file) {
  if (!file || !file.data) return null;
  const ext = path.extname(file.name || '').toLowerCase();
  if (!['.jpg', '.jpeg', '.png', '.webp', '.pdf', '.gif', '.heic'].includes(ext)) fail('Receipt must be a photo or PDF.');
  const name = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}${ext}`;
  fs.writeFileSync(path.join(db.RECEIPTS, name), Buffer.from(String(file.data).replace(/^data:.*?;base64,/, ''), 'base64'));
  return name;
}

function savePayment(req, old) {
  const b = req.body;
  const d = Object.fromEntries(['date', 'payee_id', 'lr_no', 'mode', 'ref', 'type', 'note'].map((k) => [k, str(b[k])]));
  const amount = toNum(b.amount);
  let tripId = null;
  if (d.lr_no) {
    const tr = one('SELECT * FROM trips WHERE lr_no=? AND deleted=0', d.lr_no);
    if (!tr) fail(`LR No not found. (${d.lr_no})`);
    tripId = tr.id;
    if (!d.payee_id) d.payee_id = String(tr.payee_id);
    else if (String(tr.payee_id) !== d.payee_id) fail('This LR belongs to a different labour / driver.');
  }
  if (!d.payee_id) fail('Please choose who was paid.');
  if (amount <= 0) fail('Amount must be more than zero.');
  if (!d.date) fail('Date is required.');
  const payee = one('SELECT name FROM payees WHERE id=?', d.payee_id);
  if (!payee) fail('Please choose who was paid.');
  const receipt = saveReceiptFile(b.receipt) || (old ? old.receipt : null);
  const vals = [d.payee_id, tripId, d.date, amount, d.mode, d.ref, d.type || 'part', d.note, receipt];
  let id;
  if (old) {
    run('UPDATE payments SET payee_id=?,trip_id=?,date=?,amount=?,mode=?,ref=?,type=?,note=?,receipt=? WHERE id=?', ...vals, old.id);
    log(req, 'Edited payment', `${payee.name} ${inr(amount)} (was ${inr(old.amount)}) ${d.mode}`);
    id = old.id;
  } else {
    id = run(`INSERT INTO payments(payee_id,trip_id,date,amount,mode,ref,type,note,receipt,created_by,created_at)
              VALUES(?,?,?,?,?,?,?,?,?,?,?)`, ...vals, req.user.id, now());
    log(req, 'Recorded payment', `${L.PAY_TYPE_LABEL[d.type] || d.type} ${inr(amount)} to ${payee.name} via ${d.mode}`
      + (d.lr_no ? ` on ${d.lr_no}` : ''));
  }
  const bal = L.payeeBalance(Number(d.payee_id));
  const msg = `Payment saved. ${payee.name}: ` + (bal > 0 ? `Pending ${inr(bal)}` : bal === 0 ? 'Nothing pending' : `Extra advance ${inr(-bal)}`);
  return { id, trip_id: tripId, payee_id: Number(d.payee_id), message: msg };
}

api.post('/payments', need('pay_add'), (req, res) => res.json(savePayment(req, null)));
api.put('/payments/:id', need('pay_edit'), (req, res) => {
  const p = one('SELECT * FROM payments WHERE id=? AND deleted=0', req.params.id);
  if (!p) return res.status(404).json({ error: 'Payment not found.' });
  res.json(savePayment(req, p));
});
api.delete('/payments/:id', need('pay_edit'), (req, res) => {
  const p = one('SELECT p.*, py.name pname FROM payments p LEFT JOIN payees py ON py.id=p.payee_id WHERE p.id=?', req.params.id);
  if (!p) return res.status(404).json({ error: 'Payment not found.' });
  run('UPDATE payments SET deleted=1 WHERE id=?', p.id);
  log(req, 'Deleted payment (moved to recycle bin)', `${p.pname} ${inr(p.amount)} on ${fmtDate(p.date)}`);
  res.json({ ok: true, message: 'Payment moved to recycle bin.' });
});

api.get('/receipt/:name', (req, res) => {
  const name = path.basename(req.params.name);
  const file = path.join(db.RECEIPTS, name);
  if (!fs.existsSync(file)) return res.status(404).end();
  res.sendFile(file);
});

// ---------------- labour / payee history
api.get('/payees', (req, res) => {
  const term = `%${str(req.query.q)}%`;
  const totals = L.payeeTotals();
  const rows = all('SELECT * FROM payees WHERE active=1 AND (name LIKE ? OR phone LIKE ?) ORDER BY name', term, term)
    .map((p) => { const t = totals[p.id] || [0, 0, 0]; return { ...p, trips: t[2], charges: t[0], paid: t[1], pending: round2(t[0] - t[1]) }; });
  res.json({ rows });
});

api.get('/payees/:id/statement', (req, res) => {
  const payee = one('SELECT * FROM payees WHERE id=?', req.params.id);
  if (!payee) return res.status(404).json({ error: 'Not found.' });
  const start = str(req.query.from), end = str(req.query.to);
  const { opening, entries, closing } = L.payeeStatement(payee.id, start, end);
  const totalCharge = round2(entries.reduce((a, e) => a + e.charge, 0));
  const totalPaid = round2(entries.reduce((a, e) => a + e.paid, 0));
  const tripsN = entries.filter((e) => e.sort === 0).length;
  const current = L.payeeBalance(payee.id);
  const lines = [`*${setting('business_name')}*`, `Payment statement for ${payee.name}`];
  if (start || end) lines.push(`Period: ${fmtDate(start) || 'start'} to ${fmtDate(end) || 'today'}`);
  lines.push(`Trips: ${tripsN}, Total: ${inr(totalCharge)}`, `Paid: ${inr(totalPaid)}`, '');
  for (const e of entries.filter((x) => x.sort === 1).slice(-15)) {
    lines.push(`${fmtDate(e.date)} - ${inr(e.paid)} by ${e.mode} (${e.type})` + (e.lr_no ? ` LR ${e.lr_no}` : ''));
  }
  lines.push('', current >= 0 ? `*Pending now: ${inr(current)}*` : `*Extra advance: ${inr(-current)}*`);
  res.json({ payee, opening, entries, closing, total_charge: totalCharge, total_paid: totalPaid, trips_n: tripsN,
    current, share: L.waLink(payee.phone, lines.join('\n')) });
});

// ---------------- month-end settlement
api.get('/settlement', (req, res) => {
  const month = str(req.query.month) || today().slice(0, 7);
  const { start, end, rows } = L.settlementRows(month);
  const tot = {};
  for (const k of ['carry', 'trips', 'charges', 'paid', 'pending', 'due_now']) tot[k] = round2(rows.reduce((a, r) => a + r[k], 0));
  res.json({ month, start, end, rows, tot });
});

api.get('/settlement/:pid', (req, res) => {
  const month = str(req.query.month) || today().slice(0, 7);
  const [start, end] = L.monthRange(month);
  const payee = one('SELECT * FROM payees WHERE id=?', req.params.pid);
  if (!payee) return res.status(404).json({ error: 'Not found.' });
  const trips = L.tripsWithPaid('t.deleted=0 AND t.payee_id=? AND t.date>=? AND t.date<=?', [payee.id, start, end], 't.date, t.id');
  const pays = all(`SELECT p.*, t.lr_no FROM payments p LEFT JOIN trips t ON t.id=p.trip_id
                    WHERE p.deleted=0 AND p.payee_id=? AND p.date>=? AND p.date<=? ORDER BY p.date, p.id`, payee.id, start, end);
  const b = L.payeeTotals({ before: start })[payee.id] || [0, 0, 0];
  const carry = round2(b[0] - b[1]);
  const charges = round2(trips.reduce((a, t) => a + (t.charge || 0), 0));
  const paid = round2(pays.reduce((a, p) => a + p.amount, 0));
  const pending = round2(carry + charges - paid);
  const dueNow = L.payeeBalance(payee.id);
  const monthName = new Date(start + 'T00:00:00').toLocaleString('en-IN', { month: 'long', year: 'numeric' });
  const text = [`*${setting('business_name')}*`, `Month-end statement: ${payee.name}`, `Month: ${monthName}`,
    `Previous balance: ${inr(carry)}`, `Trips: ${trips.length}, Total: ${inr(charges)}`, `Paid this month: ${inr(paid)}`,
    `*Pending: ${inr(pending)}*`, ...(Math.abs(dueNow - pending) > 0.005 ? [`Paid after month end. Pending now: ${inr(dueNow)}`] : [])];
  res.json({ payee, month, start, end, trips, pays, carry, charges, paid, pending, due_now: dueNow, share: L.waLink(payee.phone, text.join('\n')) });
});

// ---------------- company bills
api.get('/bills', (req, res) => {
  const f = req.query; const cond = ['b.deleted=0']; const args = [];
  if (f.company) { cond.push('b.company_id=?'); args.push(f.company); }
  if (f.from) { cond.push('b.date>=?'); args.push(f.from); }
  if (f.to) { cond.push('b.date<=?'); args.push(f.to); }
  let rows = L.billsList(cond.join(' AND '), args);
  if (f.state) rows = rows.filter((r) => r.state === f.state);
  const act = rows.filter((r) => r.status === 'active');
  const tot = Object.fromEntries(['total', 'received', 'due'].map((k) => [k, round2(act.reduce((a, r) => a + r[k], 0))]));
  res.json({ rows, tot });
});

function unbilledTrips(companyId, start, end, includeBill) {
  const cond = ['t.deleted=0', 't.company_id=?']; const args = [companyId];
  if (start) { cond.push('t.date>=?'); args.push(start); }
  if (end) { cond.push('t.date<=?'); args.push(end); }
  cond.push(`NOT EXISTS (SELECT 1 FROM bill_items bi JOIN bills b ON b.id=bi.bill_id
             WHERE bi.trip_id=t.id AND b.deleted=0 AND b.status='active' AND b.id!=?)`);
  args.push(includeBill || 0);
  return L.tripsWithPaid(cond.join(' AND '), args, 't.date, t.id');
}
function nextBillNo() {
  let n = Number(setting('bill_next')) || 1;
  while (one('SELECT 1 FROM bills WHERE bill_no=?', `${setting('bill_prefix')}${n}`)) n++;
  return [`${setting('bill_prefix')}${n}`, n];
}

api.get('/bills/unbilled', (req, res) => {
  const company = one('SELECT * FROM companies WHERE id=?', req.query.company || 0);
  const bill = req.query.bill ? one('SELECT * FROM bills WHERE id=?', req.query.bill) : null;
  const inBill = bill ? Object.fromEntries(all('SELECT * FROM bill_items WHERE bill_id=?', bill.id).map((r) => [r.trip_id, r.amount])) : {};
  res.json({
    company,
    trips: company ? unbilledTrips(company.id, str(req.query.from), str(req.query.to), bill ? bill.id : 0) : [],
    preview_no: bill ? bill.bill_no : nextBillNo()[0],
    bill, in_bill: inBill,
  });
});

function writeItems(billId, items) {
  run('DELETE FROM bill_items WHERE bill_id=?', billId);
  for (const it of items) run('INSERT INTO bill_items(bill_id,trip_id,amount) VALUES(?,?,?)', billId, it.trip_id, toNum(it.amount));
}

api.post('/bills', need('bill_add'), (req, res) => {
  const b = req.body;
  if (!b.company_id) fail('Please choose a company.');
  if (!Array.isArray(b.items) || !b.items.length) fail('Please tick at least one LR.');
  const [billNo, n] = nextBillNo();
  const id = run(`INSERT INTO bills(bill_no,date,company_id,gst_rate,igst,note,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)`,
    billNo, str(b.date) || today(), b.company_id, toNum(b.gst_rate), b.igst ? 1 : 0, str(b.note), req.user.id, now());
  writeItems(id, b.items);
  db.setSetting('bill_next', n + 1);
  log(req, 'Created company bill', `${billNo} total ${inr(L.billAmounts(id).total)}`);
  res.json({ id, message: `Bill created. ${billNo}` });
});

api.get('/bills/:id', (req, res) => {
  const b = one('SELECT * FROM bills WHERE id=? AND deleted=0', req.params.id);
  if (!b) return res.status(404).json({ error: 'Bill not found.' });
  const company = one('SELECT * FROM companies WHERE id=?', b.company_id) || {};
  const items = all(`SELECT bi.amount, t.id tid, t.lr_no, t.date, t.goods, c.name city, v.number vnumber, v.name vname
    FROM bill_items bi JOIN trips t ON t.id=bi.trip_id LEFT JOIN cities c ON c.id=t.city_id
    LEFT JOIN vehicles v ON v.id=t.vehicle_id WHERE bi.bill_id=? ORDER BY t.date, t.id`, b.id);
  const amt = L.billAmounts(b.id);
  const recs = all('SELECT * FROM receipts WHERE bill_id=? AND deleted=0 ORDER BY date,id', b.id);
  const text = [`*${setting('business_name')}*`, `Bill No: ${b.bill_no}  Date: ${fmtDate(b.date)}`, `To: ${company.name || ''}`,
    `LRs: ${items.length}`, `*Bill amount: ${inr(amt.total)}*`,
    ...(amt.received ? [`Received: ${inr(amt.received)}`, `*Balance due: ${inr(amt.due)}*`] : [])].join('\n');
  const mail = `mailto:${encodeURIComponent(company.email || '')}?subject=${encodeURIComponent(`Bill ${b.bill_no} from ${setting('business_name')}`)}`
    + `&body=${encodeURIComponent(text.replace(/\*/g, ''))}`;
  res.json({ bill: b, company, items, amt, recs, words: L.amountWords(amt.total), share: L.waLink(company.phone, text), mail });
});

api.put('/bills/:id', need('bill_edit'), (req, res) => {
  const old = one('SELECT * FROM bills WHERE id=? AND deleted=0', req.params.id);
  if (!old) return res.status(404).json({ error: 'Bill not found.' });
  if (old.status !== 'active') fail('A cancelled bill cannot be edited.');
  const b = req.body;
  if (!Array.isArray(b.items) || !b.items.length) fail('Please tick at least one LR.');
  run('UPDATE bills SET date=?, gst_rate=?, igst=?, note=? WHERE id=?', str(b.date) || old.date, toNum(b.gst_rate), b.igst ? 1 : 0, str(b.note), old.id);
  writeItems(old.id, b.items);
  log(req, 'Edited company bill', `${old.bill_no} total ${inr(L.billAmounts(old.id).total)}`);
  res.json({ id: old.id, message: 'Bill saved.' });
});

api.post('/bills/:id/cancel', need('bill_edit'), (req, res) => {
  const b = one('SELECT * FROM bills WHERE id=?', req.params.id);
  if (!b) return res.status(404).json({ error: 'Bill not found.' });
  run("UPDATE bills SET status='cancelled' WHERE id=?", b.id);
  log(req, 'Cancelled company bill', b.bill_no);
  res.json({ ok: true, message: 'Bill cancelled. Its LRs can be billed again.' });
});

api.delete('/bills/:id', need('admin'), (req, res) => {
  const b = one('SELECT * FROM bills WHERE id=?', req.params.id);
  if (!b) return res.status(404).json({ error: 'Bill not found.' });
  run('UPDATE bills SET deleted=1 WHERE id=?', b.id);
  log(req, 'Deleted company bill (moved to recycle bin)', b.bill_no);
  res.json({ ok: true, message: 'Bill moved to recycle bin.' });
});

api.post('/bills/:id/receipts', need('bill_add'), (req, res) => {
  const b = one('SELECT * FROM bills WHERE id=? AND deleted=0', req.params.id);
  if (!b) return res.status(404).json({ error: 'Bill not found.' });
  const amount = toNum(req.body.amount);
  if (amount <= 0) fail('Amount must be more than zero.');
  run('INSERT INTO receipts(bill_id,date,amount,mode,ref,note,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)',
    b.id, str(req.body.date) || today(), amount, str(req.body.mode), str(req.body.ref), str(req.body.note), req.user.id, now());
  log(req, 'Received company payment', `${b.bill_no} ${inr(amount)}`);
  res.json({ ok: true, message: 'Payment received saved.' });
});

api.delete('/receipts/:id', need('bill_edit'), (req, res) => {
  const r = one('SELECT r.*, b.bill_no FROM receipts r JOIN bills b ON b.id=r.bill_id WHERE r.id=?', req.params.id);
  if (!r) return res.status(404).json({ error: 'Not found.' });
  run('UPDATE receipts SET deleted=1 WHERE id=?', r.id);
  log(req, 'Deleted company payment (moved to recycle bin)', `${r.bill_no} ${inr(r.amount)}`);
  res.json({ ok: true, message: 'Deleted.' });
});

// ---------------- reports
function reportRange(key, q) {
  let start = str(q.from), end = str(q.to);
  if (!start && !end && key !== 'pending') [start, end] = L.monthRange(today().slice(0, 7));
  if (key === 'settlement') [start, end] = L.monthRange((start || today()).slice(0, 7));
  return [start, end];
}

api.get('/reports/:key', need('reports_view'), (req, res) => {
  const key = req.params.key;
  if (key === 'activity' && !isAdmin(req.user)) return res.status(403).json({ error: 'Only Admin can do this.' });
  const meta = L.REPORTS.find((r) => r[0] === key);
  if (!meta) return res.status(404).json({ error: 'Report not found.' });
  const [start, end] = reportRange(key, req.query);
  const rep = L.buildReport(key, start, end);
  if (req.query.export === 'xlsx') {
    if (!can(req.user, 'reports_export')) return res.status(403).json({ error: 'You do not have permission for this. Please ask Admin.' });
    log(req, 'Exported report', meta[1]);
    const buf = writeXlsx(meta[1], rep.cols, rep.rows, rep.totals);
    const fname = `${meta[1].replace(/[^\w]+/g, '_')}_${start}_${end}.xlsx`;
    res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
    res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return res.send(buf);
  }
  res.json({ key, title: meta[1], start, end, ...rep });
});

// ---------------- masters (cities, vehicles, labour, companies)
api.get('/masters', (req, res) => {
  const counts = Object.fromEntries(Object.entries(MASTERS).map(([k, m]) => [k, one(`SELECT COUNT(*) n FROM ${m.table} WHERE active=1`).n]));
  res.json({ counts });
});

api.get('/masters/:kind', (req, res) => {
  const m = MASTERS[req.params.kind];
  if (!m) return res.status(404).json({ error: 'Not found.' });
  let rows = all(`SELECT * FROM ${m.table} ORDER BY active DESC, ${m.order}`);
  if (req.params.kind === 'payees') {
    const totals = L.payeeTotals();
    rows = rows.map((r) => ({ ...r, pending: round2((totals[r.id] || [0, 0])[0] - (totals[r.id] || [0, 0])[1]) }));
  }
  const opts = {
    vtypes: Object.fromEntries(all('SELECT id,name FROM vehicle_types').map((r) => [r.id, r.name])),
    payees: Object.fromEntries(all('SELECT id,name FROM payees').map((r) => [r.id, r.name])),
  };
  res.json({ title: m.title, fields: m.fields, rows, opts });
});

function saveMaster(req, res, id) {
  const kind = req.params.kind;
  const m = MASTERS[kind];
  if (!m) return res.status(404).json({ error: 'Not found.' });
  if (!(isAdmin(req.user) || (can(req.user, 'masters_add') && !id))) return res.status(403).json({ error: 'Only Admin can do this.' });
  const row = id ? one(`SELECT * FROM ${m.table} WHERE id=?`, id) : null;
  if (id && !row) return res.status(404).json({ error: 'Not found.' });
  const vals = {}; const missing = [];
  for (const [name, label, typ, req2] of m.fields) {
    let v = str(req.body[name]);
    if (typ === 'vtypes' || typ === 'payees') v = /^\d+$/.test(v) ? Number(v) : null;
    if (name === 'number' && v) v = v.toUpperCase();
    if (req2 && !v) missing.push(label.split(' (')[0]);
    vals[name] = v;
  }
  if (missing.length) fail('Please fill: ' + missing.join(', '));
  const key = kind === 'vehicles' ? 'number' : 'name';
  if (one(`SELECT 1 FROM ${m.table} WHERE LOWER(${key})=LOWER(?) AND id!=?`, vals[key], id || 0)) fail(`This already exists. (${vals[key]})`);
  const cols = Object.keys(vals);
  let newId = id;
  if (row) {
    run(`UPDATE ${m.table} SET ${cols.map((c) => c + '=?').join(', ')}, active=? WHERE id=?`, ...Object.values(vals), req.body.active ? 1 : 0, id);
    log(req, `Edited ${m.title.toLowerCase()}`, vals.name || vals.number);
  } else {
    newId = run(`INSERT INTO ${m.table}(${cols.join(', ')}) VALUES(${cols.map(() => '?').join(', ')})`, ...Object.values(vals));
    log(req, `Added ${m.title.toLowerCase()}`, vals.name || vals.number);
  }
  res.json({ id: newId, message: 'Saved.' });
}
api.post('/masters/:kind', (req, res) => saveMaster(req, res, null));
api.put('/masters/:kind/:id', (req, res) => saveMaster(req, res, Number(req.params.id)));

// ---------------- rate chart
api.get('/rates', need('rates'), (req, res) => {
  res.json({ cities: all('SELECT * FROM cities WHERE active=1 ORDER BY name'),
    vtypes: all('SELECT * FROM vehicle_types WHERE active=1 ORDER BY name'), rates: ratesMap() });
});
api.put('/rates', need('rates'), (req, res) => {
  const cur = ratesMap(); const changes = [];
  const cities = all('SELECT * FROM cities WHERE active=1'), vtypes = all('SELECT * FROM vehicle_types WHERE active=1');
  const input = req.body.rates || {};
  for (const c of cities) for (const t of vtypes) {
    const k = `${c.id}_${t.id}`;
    const raw = str(input[k]);
    const old = cur[k];
    if (raw === '') {
      if (old !== undefined) { run('DELETE FROM rates WHERE city_id=? AND type_id=?', c.id, t.id); changes.push(`${c.name}+${t.name}: removed (was ${inr(old)})`); }
      continue;
    }
    const nw = toNum(raw);
    if (old === undefined || Math.abs(old - nw) > 0.001) {
      run(`INSERT INTO rates(city_id,type_id,amount,updated_at) VALUES(?,?,?,?)
           ON CONFLICT(city_id,type_id) DO UPDATE SET amount=excluded.amount, updated_at=excluded.updated_at`, c.id, t.id, nw, now());
      changes.push(`${c.name}+${t.name}: ${inr(nw)}` + (old !== undefined ? ` (was ${inr(old)})` : ''));
    }
  }
  if (changes.length) log(req, 'Changed rates', changes.join('; '));
  res.json({ ok: true, message: changes.length ? 'Rates saved. Old trips keep their old rate.' : 'No change.' });
});

// ---------------- users
api.get('/users', need('users'), (req, res) => {
  res.json({ rows: all('SELECT id,username,name,role,perms,active FROM users ORDER BY role, username') });
});
function saveUser(req, res, id) {
  const u = id ? one('SELECT * FROM users WHERE id=?', id) : null;
  if (id && !u) return res.status(404).json({ error: 'Not found.' });
  const b = req.body;
  const username = str(b.username).toLowerCase();
  const role = b.role === 'admin' ? 'admin' : 'billing';
  const perms = Object.fromEntries(PERMISSIONS.filter((p) => !p[3]).map(([k]) => [k, !!(b.perms || {})[k]]));
  const pw = String(b.password || '');
  const active = b.active ? 1 : 0;
  const admins = one("SELECT COUNT(*) n FROM users WHERE role='admin' AND active=1 AND id!=?", id || 0).n;
  if (!/^[a-z0-9_.]{3,}$/.test(username)) fail('Username: at least 3 letters/numbers, no spaces.');
  if (one('SELECT 1 FROM users WHERE username=? AND id!=?', username, id || 0)) fail('This username is already taken.');
  if (!u && pw.length < 4) fail('Password must be at least 4 characters.');
  if (pw && pw.length < 4) fail('Password must be at least 4 characters.');
  if (u && u.role === 'admin' && (role !== 'admin' || !active) && admins === 0) fail('There must be at least one active Admin.');
  if (u) {
    run('UPDATE users SET username=?, name=?, role=?, perms=?, active=? WHERE id=?', username, str(b.name), role, JSON.stringify(perms), active, id);
    if (pw) run('UPDATE users SET password=?, must_change=1 WHERE id=?', bcrypt.hashSync(pw, 10), id);
    log(req, 'Edited user', `${username} (${role}) rights: ${Object.keys(perms).filter((k) => perms[k]).join(', ')}`);
  } else {
    run('INSERT INTO users(username,name,password,role,perms,active,must_change) VALUES(?,?,?,?,?,?,1)',
      username, str(b.name), bcrypt.hashSync(pw, 10), role, JSON.stringify(perms), active);
    log(req, 'Added user', `${username} (${role})`);
  }
  res.json({ ok: true, message: 'Saved.' });
}
api.post('/users', need('users'), (req, res) => saveUser(req, res, null));
api.put('/users/:id', need('users'), (req, res) => saveUser(req, res, Number(req.params.id)));

// ---------------- recycle bin
const RECYCLE = { trips: 'trips', payments: 'payments', bills: 'bills', receipts: 'receipts' };
api.get('/recycle', need('admin'), (req, res) => {
  res.json({
    trips: all('SELECT t.*, p.name payee FROM trips t LEFT JOIN payees p ON p.id=t.payee_id WHERE t.deleted=1 ORDER BY t.id DESC'),
    payments: all('SELECT p.*, py.name payee FROM payments p LEFT JOIN payees py ON py.id=p.payee_id WHERE p.deleted=1 ORDER BY p.id DESC'),
    bills: all('SELECT b.*, c.name company FROM bills b LEFT JOIN companies c ON c.id=b.company_id WHERE b.deleted=1 ORDER BY b.id DESC'),
    receipts: all('SELECT r.*, b.bill_no FROM receipts r LEFT JOIN bills b ON b.id=r.bill_id WHERE r.deleted=1 ORDER BY r.id DESC'),
  });
});
api.post('/recycle/:kind/:id/:action', need('admin'), (req, res) => {
  const { kind, action } = req.params;
  const table = RECYCLE[kind];
  if (!table) return res.status(404).json({ error: 'Not found.' });
  const row = one(`SELECT * FROM ${table} WHERE id=? AND deleted=1`, req.params.id);
  if (!row) return res.status(404).json({ error: 'Not found.' });
  const label = kind === 'trips' ? row.lr_no : kind === 'bills' ? row.bill_no : inr(row.amount);
  if (action === 'restore') {
    if (kind === 'trips' && one('SELECT 1 FROM trips WHERE lr_no=? AND deleted=0', row.lr_no)) fail('Cannot restore: this LR No is used again by another trip.');
    run(`UPDATE ${table} SET deleted=0 WHERE id=?`, row.id);
    log(req, `Restored ${kind.slice(0, -1)} from recycle bin`, label);
    return res.json({ ok: true, message: 'Restored.' });
  }
  if (action === 'purge') {
    run(`DELETE FROM ${table} WHERE id=?`, row.id);
    if (kind === 'bills') { run('DELETE FROM bill_items WHERE bill_id=?', row.id); run('DELETE FROM receipts WHERE bill_id=?', row.id); }
    log(req, `Permanently deleted ${kind.slice(0, -1)}`, label);
    return res.json({ ok: true, message: 'Deleted for ever.' });
  }
  res.status(404).json({ error: 'Not found.' });
});

// ---------------- settings, backup, import, sample data
api.get('/settings', need('admin'), (req, res) => {
  const backups = fs.readdirSync(db.BACKUPS).filter((f) => f.startsWith('backup-')).sort().reverse().slice(0, 10);
  res.json({ settings: db.allSettings(), backups, backup_dir: db.BACKUPS, empty: !one('SELECT 1 FROM trips LIMIT 1') });
});
api.put('/settings', need('admin'), (req, res) => {
  for (const k of Object.keys(db.DEFAULT_SETTINGS)) if (k in req.body) db.setSetting(k, str(req.body[k]));
  log(req, 'Changed settings');
  res.json({ ok: true, message: 'Saved.' });
});

api.get('/backup', need('admin'), (req, res) => {
  const tmp = path.join(db.BACKUPS, '_download.db');
  db.backupTo(tmp);
  log(req, 'Downloaded backup');
  res.download(tmp, `transport-backup-${today()}.db`, () => fs.rmSync(tmp, { force: true }));
});

api.post('/backup/restore', need('admin'), (req, res) => {
  const data = Buffer.from(String(req.body.data || '').replace(/^data:.*?;base64,/, ''), 'base64');
  if (data.subarray(0, 15).toString() !== 'SQLite format 3') fail('This is not a valid backup file.');
  const stamp = now().replace(/[: ]/g, '-');
  db.backupTo(path.join(db.BACKUPS, `before-restore-${stamp}.db`));
  db.close();
  fs.writeFileSync(db.DB_PATH, data);
  db.open();
  setCookie(res, '', 0);
  res.json({ ok: true, message: 'Backup restored. Please log in again.' });
});

const IMPORT_COLS = {
  lr_no: ['lr no', 'lr', 'lr id', 'lr number', 'lr_no'], date: ['date', 'trip date', 'lr date'],
  vehicle: ['vehicle no', 'vehicle number', 'vehicle', 'lorry no'], vtype: ['vehicle type', 'type'],
  city: ['city', 'destination', 'to'], payee: ['labour', 'driver', 'payee', 'labour name', 'driver name'],
  phone: ['phone', 'labour phone', 'driver phone', 'mobile'], company: ['company', 'customer', 'party'],
  charge: ['charge', 'amount', 'freight', 'rate'], paid: ['paid', 'paid amount', 'advance'],
  goods: ['goods', 'goods description', 'material'], bill_no: ['bill no', 'bill number', 'invoice no', 'invoice'],
  bill_amount: ['bill amount', 'billed amount', 'company amount'],
};
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
function parseDate(v) {
  const p = (n) => String(n).padStart(2, '0');
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000);
    return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
  }
  const s = String(v).trim();
  let m;
  if ((m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(s))) return `${m[1]}-${p(m[2])}-${p(m[3])}`;
  if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/.exec(s))) {
    const y = m[3].length === 2 ? '20' + m[3] : m[3];
    return `${y}-${p(m[2])}-${p(m[1])}`;
  }
  if ((m = /^(\d{1,2})[-\s]([A-Za-z]{3})[A-Za-z]*[-\s](\d{4})/.exec(s)) && MONTHS[m[2].toLowerCase()]) {
    return `${m[3]}-${p(MONTHS[m[2].toLowerCase()])}-${p(m[1])}`;
  }
  return null;
}
function getOrCreate(table, key, value, extra = {}) {
  const r = one(`SELECT id FROM ${table} WHERE LOWER(${key})=LOWER(?)`, value);
  if (r) return r.id;
  const cols = [key, ...Object.keys(extra)];
  return run(`INSERT INTO ${table}(${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`, value, ...Object.values(extra));
}
function parseCsv(text) {
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

api.post('/import', need('admin'), (req, res) => {
  const name = String(req.body.name || '').toLowerCase();
  const data = Buffer.from(String(req.body.data || '').replace(/^data:.*?;base64,/, ''), 'base64');
  let rows;
  try {
    rows = name.endsWith('.xlsx') ? readXlsx(data) : parseCsv(data.toString('utf8').replace(/^﻿/, ''));
  } catch { fail('Could not read this file. Save it as .xlsx or .csv and try again.'); }
  if (!rows || !rows.length) fail('The file is empty.');
  const header = rows[0].map((h) => String(h).trim().toLowerCase());
  const idx = {};
  for (const [key, names] of Object.entries(IMPORT_COLS)) {
    const i = header.findIndex((h) => names.includes(h));
    if (i >= 0) idx[key] = i;
  }
  const missing = ['lr_no', 'date', 'vehicle', 'city', 'payee', 'charge'].filter((k) => !(k in idx));
  if (missing.length) fail('These columns are missing in the file: ' + missing.join(', '));
  const col = (r, k) => (idx[k] !== undefined && idx[k] < r.length ? r[idx[k]] : '');
  let added = 0, skipped = 0; const errors = [];
  const defaultType = getOrCreate('vehicle_types', 'name', 'General');
  const billsMap = new Map();
  rows.slice(1).forEach((r, i) => {
    const n = i + 2;
    if (!r.some((c) => String(c).trim())) return;
    const lr = str(col(r, 'lr_no'));
    const d = parseDate(col(r, 'date'));
    if (!lr || !d) { errors.push(`Row ${n}: LR No or date is missing/wrong`); return; }
    if (one('SELECT 1 FROM trips WHERE lr_no=? AND deleted=0', lr)) { skipped++; return; }
    const vt = str(col(r, 'vtype'));
    const typeId = vt ? getOrCreate('vehicle_types', 'name', vt) : defaultType;
    const vnum = str(col(r, 'vehicle')).toUpperCase() || 'UNKNOWN';
    const vid = getOrCreate('vehicles', 'number', vnum, { name: vnum, type_id: typeId });
    const cname = str(col(r, 'city'));
    const cid = getOrCreate('cities', 'name', cname ? cname[0].toUpperCase() + cname.slice(1) : 'Unknown');
    const pid = getOrCreate('payees', 'name', str(col(r, 'payee')) || 'Unknown', { phone: str(col(r, 'phone')) });
    const comp = str(col(r, 'company'));
    const coid = comp ? getOrCreate('companies', 'name', comp) : null;
    const charge = toNum(col(r, 'charge'));
    const tid = run(`INSERT INTO trips(lr_no,date,vehicle_id,payee_id,city_id,company_id,goods,charge,note,created_by,created_at)
                     VALUES(?,?,?,?,?,?,?,?,?,?,?)`, lr, d, vid, pid, cid, coid, str(col(r, 'goods')), charge, 'Imported', req.user.id, now());
    const paid = toNum(col(r, 'paid'));
    if (paid > 0) {
      run(`INSERT INTO payments(payee_id,trip_id,date,amount,mode,type,note,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)`,
        pid, tid, d, paid, 'Other', 'part', 'Imported', req.user.id, now());
    }
    const bno = str(col(r, 'bill_no'));
    if (bno && coid) {
      const amt = 'bill_amount' in idx && str(col(r, 'bill_amount')) ? toNum(col(r, 'bill_amount')) : charge;
      const k = `${bno}|${coid}`;
      if (!billsMap.has(k)) billsMap.set(k, { bno, coid, items: [] });
      billsMap.get(k).items.push({ tid, d, amt });
    }
    added++;
  });
  for (const { bno, coid, items } of billsMap.values()) {
    if (one('SELECT 1 FROM bills WHERE bill_no=? AND deleted=0', bno)) continue;
    const bid = run('INSERT INTO bills(bill_no,date,company_id,note,created_by,created_at) VALUES(?,?,?,?,?,?)',
      bno, items.map((x) => x.d).sort().pop(), coid, 'Imported', req.user.id, now());
    for (const it of items) run('INSERT INTO bill_items(bill_id,trip_id,amount) VALUES(?,?,?)', bid, it.tid, it.amt);
  }
  log(req, 'Imported data', `${added} trips added, ${skipped} skipped, ${billsMap.size} bills`);
  res.json({ added, skipped, errors, bills: billsMap.size });
});

api.get('/import/template', need('admin'), (req, res) => {
  const cols = ['LR No', 'Date', 'Vehicle No', 'Vehicle Type', 'City', 'Labour', 'Phone', 'Company', 'Charge', 'Paid', 'Goods', 'Bill No', 'Bill Amount'];
  const sample = [['LR-1001', '05-11-2026', 'KA-25-AB-1234', 'Tata Ace', 'Belgaum', 'Ramesh', '9876543210', 'ABC Traders', 1000, 500, 'Cement bags', 'INV-1', 1200]];
  res.setHeader('Content-Disposition', 'attachment; filename="import-template.xlsx"');
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(writeXlsx('Import', cols, sample));
});

api.post('/demo', need('admin'), (req, res) => {
  if (one('SELECT 1 FROM trips LIMIT 1')) fail('Sample data can only be loaded when there are no trips.');
  require('./demo').load(req.user.id);
  log(req, 'Loaded sample data');
  res.json({ ok: true, message: 'Sample data loaded. You can practise now.' });
});

api.post('/erase', need('admin'), (req, res) => {
  if (str(req.body.confirm).toUpperCase() !== 'DELETE') fail('Type DELETE in the box to confirm.');
  db.backupTo(path.join(db.BACKUPS, `before-erase-${now().replace(/[: ]/g, '-')}.db`));
  for (const t of ['trips', 'payments', 'bills', 'bill_items', 'receipts', 'rates', 'cities', 'vehicle_types', 'vehicles', 'payees', 'companies']) {
    run(`DELETE FROM ${t}`);
  }
  db.setSetting('bill_next', 1);
  log(req, 'Erased all business data (backup saved first)');
  res.json({ ok: true, message: 'All data erased. A backup was saved first.' });
});

api.use((req, res) => res.status(404).json({ error: 'Not found.' }));

// errors -> friendly message
app.use((err, req, res, _next) => {
  if (err instanceof UserError) return res.status(400).json({ error: err.message });
  if (err.type === 'entity.too.large') return res.status(400).json({ error: 'File is too big.' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

// ---------------- React app (built files)
const DIST = path.join(__dirname, '..', 'client', 'dist');
app.use(express.static(DIST));
app.use((req, res) => {
  const index = path.join(DIST, 'index.html');
  if (fs.existsSync(index)) res.sendFile(index);
  else res.status(500).send('The screen files are missing. Run "npm run build" first.');
});

// ---------------- start
function lanIp() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) return i.address;
  }
  return '127.0.0.1';
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 5000;
  app.listen(port, '0.0.0.0', () => {
    console.log('\n' + '='.repeat(60));
    console.log('  TransportPay is running.');
    console.log(`  On this computer open:   http://localhost:${port}`);
    console.log(`  On phone (same Wi-Fi):   http://${lanIp()}:${port}`);
    console.log('  Keep this window open. Close it to stop the software.');
    console.log('='.repeat(60) + '\n');
    if (!process.argv.includes('--no-browser')) {
      const url = `http://localhost:${port}`;
      const { exec } = require('child_process');
      const cmd = process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
      exec(cmd, () => {});
    }
  });
}

module.exports = app;
