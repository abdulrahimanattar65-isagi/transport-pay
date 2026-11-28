// Sample data so staff can practise. Admin can erase it from Settings before going live.
const { run, now, today } = require('./db');

function load(uid) {
  const ts = now();
  const cities = {};
  for (const n of ['Dharwad', 'Hubli', 'Belgaum']) cities[n] = run('INSERT INTO cities(name) VALUES(?)', n);
  const types = {};
  for (const n of ['Tata Ace', '407 Truck']) types[n] = run('INSERT INTO vehicle_types(name) VALUES(?)', n);
  const rate = {
    'Dharwad|Tata Ace': 500, 'Hubli|Tata Ace': 600, 'Belgaum|Tata Ace': 800,
    'Dharwad|407 Truck': 900, 'Hubli|407 Truck': 1000, 'Belgaum|407 Truck': 1300,
  };
  for (const [k, a] of Object.entries(rate)) {
    const [c, t] = k.split('|');
    run('INSERT INTO rates(city_id,type_id,amount,updated_at) VALUES(?,?,?,?)', cities[c], types[t], a, ts);
  }
  const payees = {};
  for (const [n, ph] of [['Ramesh', '9876500001'], ['Suresh', '9876500002'], ['Mahesh', '9876500003']]) {
    payees[n] = run('INSERT INTO payees(name,phone,upi) VALUES(?,?,?)', n, ph, ph + '@ybl');
  }
  const vehicles = [];
  for (const [num, nm, t, p] of [['KA-25-AB-1234', 'Tata Ace 1', 'Tata Ace', 'Ramesh'],
    ['KA-25-CD-5678', 'Tata Ace 2', 'Tata Ace', 'Suresh'], ['KA-22-EF-9012', '407 Big', '407 Truck', 'Mahesh']]) {
    const vid = run('INSERT INTO vehicles(number,name,type_id,payee_id,owner_name,phone) VALUES(?,?,?,?,?,?)', num, nm, types[t], payees[p], 'Self', '');
    vehicles.push([vid, t, payees[p]]);
  }
  const comps = [];
  for (const [n, gst, ph] of [['Sri Balaji Traders', '29ABCDE1234F1Z5', '9876511111'], ['Karnataka Steels', '', '9876522222']]) {
    comps.push(run('INSERT INTO companies(name,address,gst,contact,phone) VALUES(?,?,?,?,?)', n, 'Main Road, Dharwad', gst, 'Manager', ph));
  }
  let seed = 7;
  const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const t0 = new Date(); const start = new Date(t0.getFullYear(), t0.getMonth() - 1, 1);
  const end = today();
  let lr = 1001;
  for (let d = new Date(start); ; d.setDate(d.getDate() + 1)) {
    const ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (ds > end) break;
    const n = 1 + Math.floor(rnd() * 3);
    for (let i = 0; i < n; i++) {
      const [vid, t, pid] = pick(vehicles);
      const c = pick(Object.keys(cities));
      const charge = rate[`${c}|${t}`];
      const tid = run(`INSERT INTO trips(lr_no,date,vehicle_id,payee_id,city_id,company_id,goods,charge,created_by,created_at)
                       VALUES(?,?,?,?,?,?,?,?,?,?)`, `LR-${lr++}`, ds, vid, pid, cities[c], pick(comps), 'Goods', charge, uid, ts);
      if (rnd() < 0.6) {
        run(`INSERT INTO payments(payee_id,trip_id,date,amount,mode,type,note,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)`,
          pid, tid, ds, Math.floor(charge / 2), 'PhonePe', 'advance', 'Petrol at loading', uid, ts);
      }
    }
  }
}

module.exports = { load };
