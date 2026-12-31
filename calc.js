/* Pure calculation + CSV helpers, ported from LubeLogger's C# helpers
   (GasHelper, ReminderHelper, VehicleLogic, ImportMapper). No DOM access. */
(function (root) {
  'use strict';
  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = () => iso(new Date());
  const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
  const addMonths = (s, n) => {
    const d = parse(s), day = d.getDate();
    d.setDate(1); d.setMonth(d.getMonth() + n);
    d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
    return iso(d);
  };
  const dayDiff = (a, b) => Math.round((parse(a) - parse(b)) / 864e5);
  const sum = (a, f) => a.reduce((t, x) => t + (Number(f(x)) || 0), 0);

  /* units: 'us' (mi, US gal, mpg) | 'uk' (mi, litres in, imperial mpg) | 'metric' (km, l/100km) */
  function fuelRows(records, units, electric) {
    const mpg = units !== 'metric';
    const sorted = records.slice().sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.mileage - b.mileage || (a.endSoc || 0) - (b.endSoc || 0));
    let prevMi = 0, prevSoc = 0, pendFuel = 0, pendMi = 0;
    return sorted.map((r, i) => {
      let used = r.fuel;
      if (electric) {
        if (i > 0) {
          const s = r.startSoc / 100, e = r.endSoc / 100, p = prevSoc / 100;
          const cap = e !== s ? r.fuel / (e - s) : 0;
          used = p > 0 ? Math.max(0, (p - s) * cap) : 0;
        }
      } else if (units === 'uk') used = r.fuel / 4.546;
      const delta = i > 0 ? Math.max(0, r.mileage - prevMi) : 0;
      let eco = 0;
      if (i > 0) {
        if (r.missed) { if (!electric) pendFuel = pendMi = 0; }
        else if (electric || (r.full && r.mileage)) {
          if (r.mileage && used > 0 && delta > 0) {
            const x = (pendMi + delta) / (pendFuel + used);
            eco = mpg ? x : 100 / x;
          }
          pendFuel = pendMi = 0;
        } else { pendFuel += used; pendMi += delta; }
      }
      if (r.mileage) prevMi = r.mileage;
      if (r.endSoc) prevSoc = r.endSoc;
      const priceQty = electric ? r.fuel : used;
      return Object.assign({}, r, {
        used, delta, eco, unitCost: priceQty > 0 ? r.cost / priceQty : 0,
        inAvg: eco > 0 || (!r.full && !r.missed) || (!r.mileage && !r.missed)
      });
    });
  }
  function fuelAverage(rows, units) {
    const inc = rows.filter(r => r.inAvg), f = sum(inc, r => r.used), m = sum(inc, r => r.delta);
    if (!f || !m) return 0;
    return units === 'metric' ? 100 / (m / f) : m / f;
  }
  /* distance per 'YYYY-MM': readings are joined up and the distance between two of them is spread evenly over the days in between */
  function monthlyDistance(records, months) {
    const byDay = {};
    records.forEach(r => { if (r.date && r.mileage > 0) byDay[r.date] = Math.max(byDay[r.date] || 0, r.mileage); });
    const pts = []; /* a reading lower than an earlier one is ignored */
    Object.keys(byDay).sort().forEach(d => { if (!pts.length || byDay[d] >= pts[pts.length - 1][1]) pts.push([d, byDay[d]]); });
    const at = d => {
      if (d <= pts[0][0]) return pts[0][1];
      const i = pts.findIndex(p => p[0] >= d); if (i < 0) return pts[pts.length - 1][1];
      const [a, b] = [pts[i - 1], pts[i]];
      return a[1] + (b[1] - a[1]) * dayDiff(d, a[0]) / dayDiff(b[0], a[0]);
    };
    return months.map(m => {
      const start = addDays(m + '-01', -1), end = addDays(addMonths(m + '-01', 1), -1);
      if (pts.length < 2 || end <= pts[0][0] || start >= pts[pts.length - 1][0]) return null;
      return at(end) - at(start);
    });
  }
  const URGENCY = ['Not Urgent', 'Urgent', 'Very Urgent', 'Past Due'];
  function reminderState(r, mileage, onDate, cfg) {
    const c = r.customThresholds ? { urgentDays: r.urgentDays, veryUrgentDays: r.veryUrgentDays, urgentDistance: r.urgentDistance, veryUrgentDistance: r.veryUrgentDistance } : cfg;
    let u = 0;
    if (r.metric !== 'Odometer' && r.date) {
      u = r.date < onDate ? 3 : r.date < addDays(onDate, c.veryUrgentDays) ? 2 : r.date < addDays(onDate, c.urgentDays) ? 1 : 0;
    }
    if (r.metric !== 'Date') {
      u = Math.max(u, r.mileage < mileage ? 3 : r.mileage < mileage + c.veryUrgentDistance ? 2 : r.mileage < mileage + c.urgentDistance ? 1 : 0);
    }
    return { urgency: u, dueDays: r.metric !== 'Odometer' && r.date ? dayDiff(r.date, onDate) : null, dueDistance: r.metric !== 'Date' ? r.mileage - mileage : null };
  }
  const step = (s, n, unit) => unit === 'Days' ? addDays(s, n) : addMonths(s, n);
  function pushReminder(r, date, mileage) {
    const out = Object.assign({}, r);
    if (r.metric !== 'Odometer') out.date = step(r.fixed ? r.date : date || r.date, r.everyTime, r.everyTimeUnit);
    if (r.metric !== 'Date') out.mileage = (r.fixed ? r.mileage : mileage || r.mileage) + r.everyDistance;
    return out;
  }
  /* returns the follow-on copies of an elapsed recurring tax; the last one keeps recurring */
  function rollTax(t, now) {
    if (!t.recurring || !(t.every > 0) || now <= step(t.date, t.every, t.everyUnit)) return [];
    const out = [];
    for (let n = 1; n < 5000; n++) {
      const last = now <= step(t.date, t.every * (n + 1), t.everyUnit);
      out.push(Object.assign({}, t, { id: undefined, date: step(t.date, t.every * n, t.everyUnit), recurring: last }));
      if (last) break;
    }
    return out;
  }

  /* ---------- CSV ---------- */
  function parseCsv(text) {
    text = text.replace(/^\uFEFF/, '');
    const rows = []; let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true;
      else if (c === ',') { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
      else cur += c;
    }
    if (cur || row.length) { row.push(cur); rows.push(row); }
    const data = rows.filter(r => r.some(x => x.trim()));
    if (!data.length) return { headers: [], rows: [] };
    const headers = data[0].map(h => h.trim());
    return { headers, rows: data.slice(1).map(r => Object.fromEntries(headers.map((h, i) => [h.toLowerCase(), (r[i] || '').trim()]))) };
  }
  const csvCell = v => { v = v == null ? '' : String(v); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const toCsv = (headers, rows) => [headers, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  function num(s) {
    if (s == null || !String(s).trim()) return 0;
    s = String(s); const neg = /^\s*\(.*\)\s*$|-/.test(s);
    s = s.replace(/[^\d.,]/g, '');
    const c = s.lastIndexOf(','), d = s.lastIndexOf('.');
    if (c > d && (d >= 0 || /,\d{1,2}$/.test(s))) s = s.replace(/\./g, '').replace(/,(?=[^,]*$)/, '.');
    s = s.replace(/,/g, '');
    const n = parseFloat(s);
    if (isNaN(n)) throw new Error('not a number');
    return neg ? -n : n;
  }
  /* decides d/m/y vs m/d/y once per file: any first part above 12 means day-first */
  const dayFirst = list => list.some(s => { const m = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-]\d{2,4}/.exec(s || ''); return m && +m[1] > 12; }) || list.some(s => /^\d{1,2}\.\d{1,2}\.\d{4}/.test(s || ''));
  function date(s, dmy) {
    s = (s || '').trim(); let y, m, d, x;
    if ((x = /^(\d{4})[\/.\-](\d{1,2})[\/.\-](\d{1,2})/.exec(s))) [, y, m, d] = x.map(Number);
    else if ((x = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})(?!\d)/.exec(s))) { x = x.map(Number); y = x[3] < 100 ? 2000 + x[3] : x[3]; m = dmy ? x[2] : x[1]; d = dmy ? x[1] : x[2]; }
    const t = new Date(y, m - 1, d);
    if (!y || t.getMonth() !== m - 1 || t.getDate() !== d) throw new Error(`date "${s}" not recognised`);
    return iso(t);
  }
  const ALIASES = {
    date: ['date', 'fuelup_date'], created: ['datecreated'], initialMileage: ['initialodometer'], mileage: ['odometer', 'odo'],
    fuel: ['gallons', 'liters', 'litres', 'consumption', 'quantity', 'fuelconsumed', 'qty'], cost: ['cost', 'total cost', 'totalcost', 'total price'],
    notes: ['notes', 'note'], price: ['price'], partial: ['partial_fuelup', 'partial tank', 'partial_fill'], full: ['isfilltofull', 'filled up'],
    description: ['description'], missed: ['missed_fuelup', 'missedfuelup', 'missed fill up', 'missed_fill'], startSoc: ['startingsoc'], endSoc: ['endingsoc'],
    supplier: ['partsupplier'], quantity: ['partquantity'], partNumber: ['partnumber'], progress: ['progress'], planType: ['type'], priority: ['priority'],
    tags: ['tags'], equipped: ['isequipped']
  };
  const yes = s => ['1', 'true', 'full', 'yes'].includes((s || '').toLowerCase());
  function csvToRecords(type, text) {
    const { rows } = parseCsv(text), errors = [], records = [];
    if (!rows.length) return { records, errors: ['The file has no data rows.'] };
    const get = (r, k) => { for (const a of ALIASES[k]) if (r[a]) return r[a]; return ''; };
    const dmy = dayFirst(rows.map(r => get(r, 'date') || get(r, 'created')));
    rows.forEach((r, i) => {
      try {
        const o = { type, notes: get(r, 'notes'), tags: get(r, 'tags').split(/\s+/).filter(Boolean), files: [] };
        const g = k => get(r, k), n = k => num(g(k));
        if (!['plan', 'equipment'].includes(type)) {
          const raw = g('date') || (r.year && r.month && r.day ? `${r.year}-${r.month}-${r.day}` : '');
          if (!raw) throw new Error('no date'); o.date = date(raw, dmy);
        }
        if (!['odometer', 'fuel'].includes(type)) o.description = g('description') || (type === 'equipment' ? '' : `Imported ${o.date || ''}`.trim());
        if (['service', 'repair', 'upgrade', 'fuel', 'odometer'].includes(type)) o.mileage = Math.trunc(n('mileage'));
        if (!['odometer', 'equipment'].includes(type)) o.cost = n('cost');
        if (type === 'odometer') o.initialMileage = Math.trunc(n('initialMileage'));
        if (type === 'tax') Object.assign(o, { recurring: false, every: 12, everyUnit: 'Months' });
        if (type === 'fuel') {
          if (!g('fuel')) throw new Error('no fuel amount');
          o.fuel = n('fuel'); if (!g('cost') && g('price')) o.cost = Math.round(o.fuel * n('price') * 1000) / 1000;
          o.full = g('full') ? yes(g('full')) : g('partial') ? g('partial') !== '1' : true;
          o.missed = yes(g('missed')); o.startSoc = g('startSoc') ? n('startSoc') : 20; o.endSoc = g('endSoc') ? n('endSoc') : 80;
        }
        if (type === 'supply') Object.assign(o, { partNumber: g('partNumber'), supplier: g('supplier'), quantity: g('quantity') ? n('quantity') : 1 });
        if (type === 'equipment') { if (!o.description) throw new Error('no description'); o.equipped = yes(g('equipped')); }
        if (type === 'plan') {
          const pick = (v, list, d) => list.find(x => x.toLowerCase() === v.toLowerCase()) || d;
          o.planType = { repairrecord: 'repair', upgraderecord: 'upgrade' }[g('planType').toLowerCase()] || 'service';
          o.priority = pick(g('priority'), ['Critical', 'Normal', 'Low'], 'Normal');
          o.progress = pick(g('progress'), ['Backlog', 'InProgress', 'Testing', 'Done'], 'Backlog');
          o.created = g('created') ? date(g('created'), dmy) : today();
        }
        const extra = Object.keys(r).filter(k => k.startsWith('extrafield_') && r[k]).map(k => `${k.slice(11)}: ${r[k]}`);
        if (extra.length) o.notes = [o.notes, ...extra].filter(Boolean).join('\n');
        records.push(o);
      } catch (e) { errors.push(`Row ${i + 2}: ${e.message}`); }
    });
    return { records, errors };
  }
  const T = r => (r.tags || []).join(' '), B = v => v ? 'True' : 'False', M = v => (Number(v) || 0).toFixed(2);
  const GEN = [['Date', 'Description', 'Cost', 'Notes', 'Odometer', 'Tags'], r => [r.date, r.description, M(r.cost), r.notes, r.mileage, T(r)]];
  const CSV = {
    service: GEN, repair: GEN, upgrade: GEN,
    fuel: [['Date', 'Odometer', 'FuelConsumed', 'Cost', 'IsFillToFull', 'MissedFuelUp', 'StartingSoc', 'EndingSoc', 'Notes', 'Tags'], r => [r.date, r.mileage, r.fuel, Number(r.cost) || 0, B(r.full), B(r.missed), r.startSoc, r.endSoc, r.notes, T(r)]],
    odometer: [['Date', 'InitialOdometer', 'Odometer', 'Notes', 'Tags'], r => [r.date, r.initialMileage, r.mileage, r.notes, T(r)]],
    tax: [['Date', 'Description', 'Cost', 'Notes', 'Tags'], r => [r.date, r.description, M(r.cost), r.notes, T(r)]],
    supply: [['Date', 'PartNumber', 'PartSupplier', 'PartQuantity', 'Description', 'Cost', 'Notes', 'Tags'], r => [r.date, r.partNumber, r.supplier, r.quantity, r.description, M(r.cost), r.notes, T(r)]],
    plan: [['DateCreated', 'DateModified', 'Description', 'Type', 'Priority', 'Progress', 'Cost', 'Notes'], r => [r.created, r.created, r.description, { service: 'ServiceRecord', repair: 'RepairRecord', upgrade: 'UpgradeRecord' }[r.planType], r.priority, r.progress, M(r.cost), r.notes]],
    equipment: [['Description', 'Notes', 'Tags', 'IsEquipped'], r => [r.description, r.notes, T(r), B(r.equipped)]]
  };
  const recordsToCsv = (type, recs) => toCsv(CSV[type][0], recs.map(CSV[type][1]));

  const api = { iso, today, parse, addDays, addMonths, dayDiff, sum, fuelRows, fuelAverage, monthlyDistance, URGENCY, reminderState, pushReminder, rollTax, parseCsv, csvToRecords, recordsToCsv, csvTypes: Object.keys(CSV), num, date };
  if (typeof module !== 'undefined') module.exports = api; else root.Calc = api;
})(this);
