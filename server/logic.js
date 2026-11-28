// Money calculations: what is paid, what is pending, reports.
const { all, one, today } = require('./db');

const PAY_TYPES = [['advance', 'Advance'], ['part', 'Part payment'], ['final', 'Final settlement']];
const PAY_TYPE_LABEL = Object.fromEntries(PAY_TYPES);

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function inr(v, decimals) {
  const n = Number(v) || 0;
  const s = Math.abs(n).toLocaleString('en-IN', {
    minimumFractionDigits: decimals ? 2 : 0, maximumFractionDigits: 2,
  });
  return (n < 0 ? '-' : '') + '₹' + s;
}

function fmtDate(s) {
  if (!s) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : s;
}

function monthRange(m) {
  let y, mo;
  const mm = /^(\d{4})-(\d{2})/.exec(m || '');
  if (mm) { y = +mm[1]; mo = +mm[2]; } else { const d = new Date(); y = d.getFullYear(); mo = d.getMonth() + 1; }
  const last = new Date(y, mo, 0).getDate();
  const p = (n) => String(n).padStart(2, '0');
  return [`${y}-${p(mo)}-01`, `${y}-${p(mo)}-${p(last)}`];
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve',
  'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function words(n) {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : '');
  if (n < 1000) return ONES[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' + words(n % 100) : '');
  for (const [div, name] of [[10000000, 'Crore'], [100000, 'Lakh'], [1000, 'Thousand']]) {
    if (n >= div) return words(Math.floor(n / div)) + ' ' + name + (n % div ? ' ' + words(n % div) : '');
  }
  return '';
}
function amountWords(v) {
  v = round2(v);
  const rupees = Math.floor(v);
  const paise = Math.round((v - rupees) * 100);
  let s = 'Rupees ' + (rupees ? words(rupees) : 'Zero');
  if (paise) s += ' and ' + words(paise) + ' Paise';
  return s + ' Only';
}

function waLink(phone, text) {
  let digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 10) digits = '91' + digits;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/* How much of each trip is paid.
   Payments made on an LR go to that LR first. Advances / settlements without an LR
   (and anything extra paid on an LR) are adjusted against the person's oldest unpaid trips. */
function allocation() {
  const trips = all('SELECT id,payee_id,charge FROM trips WHERE deleted=0 ORDER BY date,id');
  const tmap = new Map(trips.map((t) => [t.id, t]));
  const paid = new Map();
  const pool = new Map();
  const add = (m, k, v) => m.set(k, (m.get(k) || 0) + v);
  for (const p of all('SELECT payee_id,trip_id,amount FROM payments WHERE deleted=0')) {
    const t = tmap.get(p.trip_id);
    if (t && t.payee_id === p.payee_id) add(paid, t.id, p.amount);
    else add(pool, p.payee_id, p.amount);
  }
  for (const t of trips) {
    const pd = paid.get(t.id) || 0;
    if (pd > (t.charge || 0)) { add(pool, t.payee_id, pd - (t.charge || 0)); paid.set(t.id, t.charge || 0); }
  }
  for (const t of trips) {
    const need = (t.charge || 0) - (paid.get(t.id) || 0);
    const avail = pool.get(t.payee_id) || 0;
    if (need > 0 && avail > 0) {
      const take = Math.min(need, avail);
      add(paid, t.id, take);
      pool.set(t.payee_id, avail - take);
    }
  }
  return { paid, pool };
}

function tripStatus(charge, paid) {
  if (paid >= (charge || 0) - 0.005) return 'Fully paid';
  if (paid > 0) return 'Partly paid';
  return 'Unpaid';
}

/* {payee_id: [charges, paid, tripCount]} within a date window */
function payeeTotals({ upto, before, start, end } = {}) {
  const cond = []; const args = [];
  if (upto) { cond.push('date<=?'); args.push(upto); }
  if (before) { cond.push('date<?'); args.push(before); }
  if (start) { cond.push('date>=?'); args.push(start); }
  if (end) { cond.push('date<=?'); args.push(end); }
  const w = cond.length ? ' AND ' + cond.join(' AND ') : '';
  const res = {};
  const get = (id) => (res[id] = res[id] || [0, 0, 0]);
  for (const r of all(`SELECT payee_id, SUM(charge) s, COUNT(*) c FROM trips WHERE deleted=0${w} GROUP BY payee_id`, ...args)) {
    get(r.payee_id)[0] = r.s || 0; get(r.payee_id)[2] = r.c;
  }
  for (const r of all(`SELECT payee_id, SUM(amount) s FROM payments WHERE deleted=0${w} GROUP BY payee_id`, ...args)) {
    get(r.payee_id)[1] = r.s || 0;
  }
  return res;
}

function payeeBalance(pid) {
  const t = payeeTotals()[pid] || [0, 0, 0];
  return round2(t[0] - t[1]);
}

const TRIP_SQL = `SELECT t.*, v.name vname, v.number vnumber, vt.name vtype, c.name city, p.name payee, p.phone pphone,
  co.name company,
  (SELECT b.bill_no FROM bill_items bi JOIN bills b ON b.id=bi.bill_id
     WHERE bi.trip_id=t.id AND b.deleted=0 AND b.status='active' LIMIT 1) bill_no
  FROM trips t LEFT JOIN vehicles v ON v.id=t.vehicle_id LEFT JOIN vehicle_types vt ON vt.id=v.type_id
  LEFT JOIN cities c ON c.id=t.city_id LEFT JOIN payees p ON p.id=t.payee_id
  LEFT JOIN companies co ON co.id=t.company_id`;

function tripsWithPaid(where = 't.deleted=0', args = [], order = 't.date DESC, t.id DESC', limit = null) {
  const { paid } = allocation();
  const sql = `${TRIP_SQL} WHERE ${where} ORDER BY ${order}` + (limit ? ` LIMIT ${Number(limit)}` : '');
  return all(sql, ...args).map((r) => {
    const pd = round2(paid.get(r.id) || 0);
    return { ...r, paid: pd, balance: round2((r.charge || 0) - pd), status: tripStatus(r.charge, pd) };
  });
}

function billAmounts(billId) {
  const b = one('SELECT * FROM bills WHERE id=?', billId);
  const sub = one('SELECT COALESCE(SUM(amount),0) s FROM bill_items WHERE bill_id=?', billId).s;
  const gst = round2(sub * (b.gst_rate || 0) / 100);
  const total = round2(sub + gst);
  const received = one('SELECT COALESCE(SUM(amount),0) s FROM receipts WHERE bill_id=? AND deleted=0', billId).s;
  return { subtotal: sub, gst, total, received, due: b.status === 'active' ? round2(total - received) : 0 };
}

function billsList(where = 'b.deleted=0', args = []) {
  return all(`SELECT b.*, c.name company, c.phone cphone, c.email cemail FROM bills b
              LEFT JOIN companies c ON c.id=b.company_id WHERE ${where} ORDER BY b.date DESC, b.id DESC`, ...args)
    .map((b) => {
      const a = billAmounts(b.id);
      let state = 'Unpaid';
      if (b.status === 'cancelled') state = 'Cancelled';
      else if (a.due <= 0.005) state = 'Paid';
      else if (a.received > 0) state = 'Partly paid';
      return { ...b, ...a, state };
    });
}

function settlementRows(month) {
  const [start, end] = monthRange(month);
  const before = payeeTotals({ before: start });
  const during = payeeTotals({ start, end });
  const nowT = payeeTotals();
  const rows = [];
  for (const p of all('SELECT * FROM payees ORDER BY name')) {
    const b = before[p.id] || [0, 0, 0], d = during[p.id] || [0, 0, 0], n = nowT[p.id] || [0, 0, 0];
    const carry = round2(b[0] - b[1]);
    const pending = round2(carry + d[0] - d[1]);
    const dueNow = round2(n[0] - n[1]);
    if (!(d[2] || d[1] || Math.abs(carry) > 0.005 || Math.abs(dueNow) > 0.005)) continue;
    rows.push({ id: p.id, name: p.name, phone: p.phone, carry, trips: d[2], charges: d[0], paid: d[1], pending, due_now: dueNow });
  }
  return { start, end, rows };
}

function payeeStatement(pid, start, end) {
  const tb = start ? (payeeTotals({ before: start })[pid] || [0, 0, 0]) : [0, 0, 0];
  const opening = round2(tb[0] - tb[1]);
  let cond = ''; const args = [pid];
  if (start) { cond += ' AND X.date>=?'; args.push(start); }
  if (end) { cond += ' AND X.date<=?'; args.push(end); }
  const entries = [];
  for (const t of all(`SELECT t.id, t.date, t.lr_no, t.charge, c.name city, v.number vnumber FROM trips t
      LEFT JOIN cities c ON c.id=t.city_id LEFT JOIN vehicles v ON v.id=t.vehicle_id
      WHERE t.deleted=0 AND t.payee_id=?${cond.replace(/X\./g, 't.')}`, ...args)) {
    entries.push({ date: t.date, sort: 0, id: t.id, lr_no: t.lr_no, trip_id: t.id,
      details: `Trip to ${t.city || ''} (${t.vnumber || ''})`, charge: t.charge || 0, paid: 0, mode: '', type: '', ref: '' });
  }
  for (const p of all(`SELECT p.*, t.lr_no FROM payments p LEFT JOIN trips t ON t.id=p.trip_id
      WHERE p.deleted=0 AND p.payee_id=?${cond.replace(/X\./g, 'p.')}`, ...args)) {
    entries.push({ date: p.date, sort: 1, id: p.id, lr_no: p.lr_no || '', trip_id: p.trip_id, details: p.note || '',
      charge: 0, paid: p.amount, mode: p.mode, type: PAY_TYPE_LABEL[p.type] || p.type, ref: p.ref || '', receipt: p.receipt });
  }
  entries.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.sort - b.sort || a.id - b.id));
  let bal = opening;
  for (const e of entries) { bal = round2(bal + e.charge - e.paid); e.balance = bal; }
  return { opening, entries, closing: bal };
}

const REPORTS = [
  ['daily', 'Daily summary', 'Trips, payments made and received for each day'],
  ['credit_debit', 'Credit / Debit report', 'All money in (from companies) and money out (to labour)'],
  ['modes', 'Payment mode report', 'Totals by PhonePe, Canara Bank, cash - to match with bank statements'],
  ['trips', 'Trip report', 'All LRs with vehicle, city, charge, paid, balance'],
  ['vehicles', 'Vehicle-wise report', 'Trips and payments per vehicle'],
  ['cities', 'City-wise report', 'Number of trips and amount per city'],
  ['ledger', 'Labour / payee ledger', 'Per person: trips, advances, payments, pending'],
  ['pending', 'Pending payments to labour', 'Everyone with an unpaid balance, highest first'],
  ['advances', 'Advance report', 'Advances given and how much is not yet adjusted'],
  ['settlement', 'Month-end settlement report', 'Monthly settlement summary for all payees'],
  ['companies', 'Company billing report', 'Bills raised, received and outstanding per company'],
  ['activity', 'Activity log', 'Who added, edited or deleted what (Admin only)'],
];

const sum = (rows, i) => round2(rows.reduce((a, r) => a + (Number(r[i]) || 0), 0));

/* Returns { cols, rows, totals, money: [column indexes that are money] } */
function buildReport(key, start, end) {
  const w = (alias) => {
    const c = [`${alias}.deleted=0`]; const a = [];
    if (start) { c.push(`${alias}.date>=?`); a.push(start); }
    if (end) { c.push(`${alias}.date<=?`); a.push(end); }
    return [c.join(' AND '), a];
  };
  const [WT, AT] = w('t'), [WP, AP] = w('p'), [WR, AR] = w('r');

  if (key === 'daily') {
    const days = {};
    const g = (d) => (days[d] = days[d] || [0, 0, 0, 0]);
    for (const r of all(`SELECT t.date d, COUNT(*) n, SUM(charge) s FROM trips t WHERE ${WT} GROUP BY t.date`, ...AT)) { g(r.d)[0] = r.n; g(r.d)[1] = r.s || 0; }
    for (const r of all(`SELECT p.date d, SUM(amount) s FROM payments p WHERE ${WP} GROUP BY p.date`, ...AP)) g(r.d)[2] = r.s || 0;
    for (const r of all(`SELECT r.date d, SUM(r.amount) s FROM receipts r JOIN bills b ON b.id=r.bill_id WHERE b.deleted=0 AND ${WR} GROUP BY r.date`, ...AR)) g(r.d)[3] = r.s || 0;
    const rows = Object.keys(days).sort().reverse().map((d) => [fmtDate(d), ...days[d]]);
    return { cols: ['Date', 'Trips', 'Trip charges', 'Paid to labour', 'Received from companies'], rows,
      totals: ['Total', sum(rows, 1), sum(rows, 2), sum(rows, 3), sum(rows, 4)], money: [2, 3, 4] };
  }
  if (key === 'credit_debit') {
    const ent = [];
    for (const p of all(`SELECT p.*, py.name n FROM payments p LEFT JOIN payees py ON py.id=p.payee_id WHERE ${WP}`, ...AP)) {
      ent.push([p.date, 1, 'Paid out', p.n, p.mode, p.ref || '', 0, p.amount]);
    }
    for (const r of all(`SELECT r.*, c.name n, b.bill_no FROM receipts r JOIN bills b ON b.id=r.bill_id
        LEFT JOIN companies c ON c.id=b.company_id WHERE b.deleted=0 AND ${WR}`, ...AR)) {
      ent.push([r.date, 0, 'Received', `${r.n} (${r.bill_no})`, r.mode, r.ref || '', r.amount, 0]);
    }
    ent.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]));
    let bal = 0;
    const rows = ent.map((e) => { bal += e[6] - e[7]; return [fmtDate(e[0]), e[2], e[3], e[4], e[5], e[6], e[7], round2(bal)]; });
    return { cols: ['Date', 'Type', 'Party', 'Mode', 'Ref / UTR', 'Money in', 'Money out', 'Running balance'], rows,
      totals: ['Total', '', '', '', '', sum(rows, 5), sum(rows, 6), round2(bal)], money: [5, 6, 7] };
  }
  if (key === 'modes') {
    const m = {};
    const g = (k) => (m[k || '-'] = m[k || '-'] || [0, 0, 0, 0]);
    for (const r of all(`SELECT mode, COUNT(*) n, SUM(amount) s FROM payments p WHERE ${WP} GROUP BY mode`, ...AP)) { g(r.mode)[0] = r.n; g(r.mode)[1] = r.s || 0; }
    for (const r of all(`SELECT r.mode, COUNT(*) n, SUM(r.amount) s FROM receipts r JOIN bills b ON b.id=r.bill_id WHERE b.deleted=0 AND ${WR} GROUP BY r.mode`, ...AR)) { g(r.mode)[2] = r.n; g(r.mode)[3] = r.s || 0; }
    const rows = Object.keys(m).sort().map((k) => [k, ...m[k]]);
    return { cols: ['Payment mode', 'Payments made (count)', 'Paid out', 'Received (count)', 'Received in'], rows,
      totals: ['Total', sum(rows, 1), sum(rows, 2), sum(rows, 3), sum(rows, 4)], money: [2, 4] };
  }
  if (key === 'trips') {
    const rows = tripsWithPaid(WT, AT, 't.date, t.id').map((t) => [t.lr_no, fmtDate(t.date), t.vname, t.vnumber, t.city,
      t.payee, t.company || '', t.charge, t.paid, t.balance, t.status, t.bill_no || '']);
    return { cols: ['LR No', 'Date', 'Vehicle', 'Vehicle No', 'City', 'Labour / Driver', 'Company', 'Charge', 'Paid', 'Balance', 'Status', 'Bill No'],
      rows, totals: ['Total', '', '', '', '', '', '', sum(rows, 7), sum(rows, 8), sum(rows, 9), '', ''], money: [7, 8, 9] };
  }
  if (key === 'vehicles') {
    const g = {};
    for (const t of tripsWithPaid(WT, AT)) {
      const v = (g[t.vehicle_id] = g[t.vehicle_id] || [t.vname, t.vnumber, t.vtype, 0, 0, 0]);
      v[3] += 1; v[4] += t.charge || 0; v[5] += t.paid;
    }
    const rows = Object.values(g).map((v) => [...v, round2(v[4] - v[5])]).sort((a, b) => b[4] - a[4]);
    return { cols: ['Vehicle', 'Number', 'Type', 'Trips', 'Charges', 'Paid', 'Balance'], rows,
      totals: ['Total', '', '', sum(rows, 3), sum(rows, 4), sum(rows, 5), sum(rows, 6)], money: [4, 5, 6] };
  }
  if (key === 'cities') {
    const rows = all(`SELECT c.name n, COUNT(*) c, SUM(t.charge) s FROM trips t LEFT JOIN cities c ON c.id=t.city_id
                      WHERE ${WT} GROUP BY t.city_id ORDER BY c DESC`, ...AT).map((r) => [r.n || '-', r.c, r.s || 0]);
    return { cols: ['City', 'Trips', 'Amount'], rows, totals: ['Total', sum(rows, 1), sum(rows, 2)], money: [2] };
  }
  if (key === 'ledger') {
    const per = {};
    const g = (id) => (per[id] = per[id] || { trips: 0, charges: 0, advance: 0, part: 0, final: 0 });
    for (const r of all(`SELECT payee_id, COUNT(*) n, SUM(charge) s FROM trips t WHERE ${WT} GROUP BY payee_id`, ...AT)) { g(r.payee_id).trips = r.n; g(r.payee_id).charges = r.s || 0; }
    for (const r of all(`SELECT payee_id, type, SUM(amount) s FROM payments p WHERE ${WP} GROUP BY payee_id, type`, ...AP)) {
      g(r.payee_id)[['advance', 'part', 'final'].includes(r.type) ? r.type : 'part'] += r.s || 0;
    }
    const bal = end ? payeeTotals({ upto: end }) : payeeTotals();
    const names = Object.fromEntries(all('SELECT id,name,phone FROM payees').map((p) => [p.id, p]));
    const rows = Object.entries(per).map(([pid, v]) => {
      const b = bal[pid] || [0, 0, 0]; const n = names[pid] || { name: '-', phone: '' };
      return [n.name, n.phone || '', v.trips, v.charges, v.advance, v.part, v.final, v.advance + v.part + v.final, round2(b[0] - b[1])];
    }).sort((a, b) => a[0].localeCompare(b[0]));
    return { cols: ['Name', 'Phone', 'Trips', 'Trip charges', 'Advances', 'Part payments', 'Final settlements', 'Total paid', 'Pending (as on end date)'],
      rows, totals: ['Total', '', sum(rows, 2), sum(rows, 3), sum(rows, 4), sum(rows, 5), sum(rows, 6), sum(rows, 7), sum(rows, 8)], money: [3, 4, 5, 6, 7, 8] };
  }
  if (key === 'pending') {
    const bal = end ? payeeTotals({ upto: end }) : payeeTotals();
    const rows = [];
    for (const p of all('SELECT * FROM payees')) {
      const b = bal[p.id] || [0, 0, 0];
      if (b[0] - b[1] > 0.005) rows.push([p.name, p.phone || '', b[2], b[0], b[1], round2(b[0] - b[1])]);
    }
    rows.sort((a, b) => b[5] - a[5]);
    return { cols: ['Name', 'Phone', 'Total trips', 'Total charges', 'Total paid', 'Pending'], rows,
      totals: ['Total', '', sum(rows, 2), sum(rows, 3), sum(rows, 4), sum(rows, 5)], money: [3, 4, 5] };
  }
  if (key === 'advances') {
    const { pool } = allocation();
    const rows = []; const seen = new Set();
    for (const r of all(`SELECT p.payee_id, py.name, py.phone, COUNT(*) n, SUM(p.amount) s FROM payments p
        LEFT JOIN payees py ON py.id=p.payee_id WHERE ${WP} AND p.type='advance' GROUP BY p.payee_id`, ...AP)) {
      seen.add(r.payee_id);
      rows.push([r.name, r.phone || '', r.n, r.s || 0, round2(pool.get(r.payee_id) || 0)]);
    }
    for (const [pid, amt] of pool) {
      if (amt > 0.005 && !seen.has(pid)) {
        const p = one('SELECT name, phone FROM payees WHERE id=?', pid);
        if (p) rows.push([p.name, p.phone || '', 0, 0, round2(amt)]);
      }
    }
    rows.sort((a, b) => b[4] - a[4]);
    return { cols: ['Name', 'Phone', 'Advances given (count)', 'Advances given', 'Not yet adjusted (today)'], rows,
      totals: ['Total', '', sum(rows, 2), sum(rows, 3), sum(rows, 4)], money: [3, 4] };
  }
  if (key === 'settlement') {
    const { rows: sr } = settlementRows((start || today()).slice(0, 7));
    const rows = sr.map((r) => [r.name, r.phone || '', r.carry, r.trips, r.charges, r.paid, r.pending, r.due_now]);
    return { cols: ['Name', 'Phone', 'Carry forward', 'Trips', 'Trip charges', 'Paid in month', 'Pending at month end', 'Due today'],
      rows, totals: ['Total', '', ...[2, 3, 4, 5, 6, 7].map((i) => sum(rows, i))], money: [2, 4, 5, 6, 7] };
  }
  if (key === 'companies') {
    const cond = ["b.deleted=0", "b.status='active'"]; const args = [];
    if (start) { cond.push('b.date>=?'); args.push(start); }
    if (end) { cond.push('b.date<=?'); args.push(end); }
    const per = {};
    for (const b of billsList(cond.join(' AND '), args)) {
      const v = (per[b.company || '-'] = per[b.company || '-'] || [0, 0, 0, 0]);
      v[0] += 1; v[1] += b.total; v[2] += b.received; v[3] += b.due;
    }
    const rows = Object.keys(per).sort().map((k) => [k, ...per[k]]);
    return { cols: ['Company', 'Bills', 'Billed', 'Received', 'Outstanding'], rows,
      totals: ['Total', sum(rows, 1), sum(rows, 2), sum(rows, 3), sum(rows, 4)], money: [2, 3, 4] };
  }
  if (key === 'activity') {
    const cond = []; const args = [];
    if (start) { cond.push('at>=?'); args.push(start); }
    if (end) { cond.push('at<=?'); args.push(end + ' 23:59:59'); }
    const rows = all(`SELECT * FROM activity ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''} ORDER BY id DESC LIMIT 2000`, ...args)
      .map((r) => [r.at.slice(0, 16), r.username, r.action, r.details || '']);
    return { cols: ['When', 'User', 'What', 'Details'], rows, totals: null, money: [] };
  }
  return null;
}

module.exports = {
  PAY_TYPES, PAY_TYPE_LABEL, round2, inr, fmtDate, monthRange, amountWords, waLink, allocation, tripStatus,
  payeeTotals, payeeBalance, tripsWithPaid, billAmounts, billsList, settlementRows, payeeStatement, REPORTS, buildReport,
};
