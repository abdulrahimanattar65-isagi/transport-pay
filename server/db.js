// Database: SQLite built into Node.js (no extra install, nothing to compile).
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');

const BASE = path.join(__dirname, '..');
const DATA = process.env.TP_DATA || path.join(BASE, 'data');
const RECEIPTS = path.join(DATA, 'receipts');
const BACKUPS = path.join(DATA, 'backups');
const DB_PATH = path.join(DATA, 'transport.db');
for (const d of [DATA, RECEIPTS, BACKUPS]) fs.mkdirSync(d, { recursive: true });

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT UNIQUE, name TEXT,
  password TEXT, role TEXT, perms TEXT, active INTEGER DEFAULT 1, must_change INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS cities(id INTEGER PRIMARY KEY, name TEXT, active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS vehicle_types(id INTEGER PRIMARY KEY, name TEXT, active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS vehicles(id INTEGER PRIMARY KEY, name TEXT, number TEXT, type_id INTEGER,
  owner_name TEXT, phone TEXT, payee_id INTEGER, active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS rates(id INTEGER PRIMARY KEY, city_id INTEGER, type_id INTEGER, amount REAL,
  updated_at TEXT, UNIQUE(city_id, type_id));
CREATE TABLE IF NOT EXISTS payees(id INTEGER PRIMARY KEY, name TEXT, phone TEXT, upi TEXT, bank TEXT,
  active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS companies(id INTEGER PRIMARY KEY, name TEXT, address TEXT, gst TEXT,
  contact TEXT, phone TEXT, email TEXT, active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS trips(id INTEGER PRIMARY KEY, lr_no TEXT, date TEXT, vehicle_id INTEGER,
  payee_id INTEGER, city_id INTEGER, company_id INTEGER, goods TEXT, charge REAL, note TEXT,
  deleted INTEGER DEFAULT 0, created_by INTEGER, created_at TEXT);
CREATE INDEX IF NOT EXISTS ix_trips_lr ON trips(lr_no);
CREATE INDEX IF NOT EXISTS ix_trips_date ON trips(date);
CREATE TABLE IF NOT EXISTS payments(id INTEGER PRIMARY KEY, payee_id INTEGER, trip_id INTEGER,
  date TEXT, amount REAL, mode TEXT, ref TEXT, type TEXT, note TEXT, receipt TEXT,
  deleted INTEGER DEFAULT 0, created_by INTEGER, created_at TEXT);
CREATE INDEX IF NOT EXISTS ix_pay_payee ON payments(payee_id);
CREATE TABLE IF NOT EXISTS bills(id INTEGER PRIMARY KEY, bill_no TEXT, date TEXT, company_id INTEGER,
  gst_rate REAL DEFAULT 0, igst INTEGER DEFAULT 0, note TEXT, status TEXT DEFAULT 'active',
  deleted INTEGER DEFAULT 0, created_by INTEGER, created_at TEXT);
CREATE TABLE IF NOT EXISTS bill_items(id INTEGER PRIMARY KEY, bill_id INTEGER, trip_id INTEGER, amount REAL);
CREATE TABLE IF NOT EXISTS receipts(id INTEGER PRIMARY KEY, bill_id INTEGER, date TEXT, amount REAL,
  mode TEXT, ref TEXT, note TEXT, deleted INTEGER DEFAULT 0, created_by INTEGER, created_at TEXT);
CREATE TABLE IF NOT EXISTS activity(id INTEGER PRIMARY KEY, at TEXT, user_id INTEGER, username TEXT,
  action TEXT, details TEXT);
`;

const DEFAULT_SETTINGS = {
  business_name: 'My Transport Company',
  business_address: '',
  business_phone: '',
  business_gst: '',
  bank_details: '',
  bill_prefix: 'INV-',
  bill_next: '1',
  bill_footer: 'Thank you for your business.',
  payment_modes: 'PhonePe,Canara Bank,Cash,Other',
};

let db = null;

function open() {
  db = new DatabaseSync(DB_PATH);
  db.exec(SCHEMA);
  const ins = db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) ins.run(k, v);
  if (!db.prepare('SELECT 1 FROM users').get()) {
    db.prepare('INSERT INTO users(username,name,password,role,perms,must_change) VALUES(?,?,?,?,?,1)')
      .run('admin', 'Admin', bcrypt.hashSync('admin123', 10), 'admin', '{}');
  }
}

function close() {
  if (db) db.close();
  db = null;
}

const clean = (args) => args.map((a) => (a === undefined ? null : a));
const all = (sql, ...args) => db.prepare(sql).all(...clean(args)).map((r) => ({ ...r }));
const one = (sql, ...args) => {
  const r = db.prepare(sql).get(...clean(args));
  return r ? { ...r } : null;
};
const run = (sql, ...args) => {
  const r = db.prepare(sql).run(...clean(args));
  return Number(r.lastInsertRowid);
};
const exec = (sql) => db.exec(sql);

function setting(key) {
  const r = one('SELECT value FROM settings WHERE key=?', key);
  return r ? r.value : DEFAULT_SETTINGS[key] ?? '';
}
function allSettings() {
  const s = { ...DEFAULT_SETTINGS };
  for (const r of all('SELECT key,value FROM settings')) s[r.key] = r.value;
  return s;
}
function setSetting(key, value) {
  run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, String(value));
}

function backupTo(file) {
  if (fs.existsSync(file)) fs.unlinkSync(file);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
}

// One automatic backup per day, keep the last 60.
function autoBackup() {
  const target = path.join(BACKUPS, `backup-${today()}.db`);
  if (fs.existsSync(target)) return;
  try {
    backupTo(target);
    const files = fs.readdirSync(BACKUPS).filter((f) => f.startsWith('backup-')).sort();
    for (const f of files.slice(0, -60)) fs.unlinkSync(path.join(BACKUPS, f));
  } catch (e) {
    console.log('Backup failed:', e.message);
  }
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function now() {
  const d = new Date();
  return `${today()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

module.exports = {
  open, close, all, one, run, exec, setting, allSettings, setSetting, backupTo, autoBackup,
  today, now, DATA, RECEIPTS, BACKUPS, DB_PATH, DEFAULT_SETTINGS,
};
