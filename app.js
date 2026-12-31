'use strict';
const C = Calc, $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TABS = [['dashboard', 'Dashboard', 'file-bar-graph'], ['plan', 'Planner', 'bar-chart-steps'], ['odometer', 'Odometer', 'speedometer'], ['service', 'Service Records', 'card-checklist'],
  ['repair', 'Repairs', 'exclamation-octagon'], ['upgrade', 'Upgrades', 'wrench-adjustable'], ['fuel', 'Fuel', 'fuel-pump'], ['supply', 'Supplies', 'shop'], ['tax', 'Taxes', 'currency-dollar'],
  ['note', 'Notes', 'journal-bookmark'], ['inspection', 'Inspections', 'clipboard-check'], ['equipment', 'Equipment', 'disc'], ['reminder', 'Reminders', 'bell']];
const TYPES = TABS.slice(1).map(t => t[0]);
const SINGULAR = { plan: 'Plan', odometer: 'Odometer Record', service: 'Service Record', repair: 'Repair Record', upgrade: 'Upgrade Record', fuel: 'Fuel Record', supply: 'Supply Record', tax: 'Tax Record', note: 'Note', inspection: 'Inspection', equipment: 'Equipment', reminder: 'Reminder' };
const COST_TYPES = [['service', 'Service', '#003f5c', '#4a86a8'], ['repair', 'Repairs', '#58508d', '#8f86cf'], ['upgrade', 'Upgrades', '#bc5090', '#d676ae'], ['fuel', 'Fuel', '#ff6361', '#ff6361'], ['tax', 'Taxes', '#ffa600', '#ffa600']];
const LANES = [['Backlog', 'Planned'], ['InProgress', 'Doing'], ['Testing', 'Testing'], ['Done', 'Done']];
const DEFAULTS = { theme: 'system', units: 'us', currency: 'USD', hideZero: false, descending: true, autoOdometer: true, hideSold: false, threeDecimals: false, tabs: TABS.map(t => t[0]),
  urgentDays: 30, veryUrgentDays: 7, urgentDistance: 100, veryUrgentDistance: 50, lastBackup: '' };

let vehicles = [], records = [], cfg = { ...DEFAULTS }, charts = [], ui = { tags: {}, sort: {}, q: {}, year: '' }, modal, staleData = false;

/* ---------- formatting ---------- */
const money = (v, d = 2) => new Intl.NumberFormat(undefined, { style: 'currency', currency: cfg.currency, minimumFractionDigits: d, maximumFractionDigits: d }).format(v || 0);
const cost = v => cfg.hideZero && !v ? '---' : money(v);
const fuelCost = v => cfg.hideZero && !v ? '---' : money(v, cfg.threeDecimals ? 3 : 2);
const int = v => Math.round(v || 0).toLocaleString();
const mi = v => v ? int(v) : '---';
const day = s => s ? C.parse(s).toLocaleDateString() : '';
const distUnit = v => v && v.useHours ? 'h' : cfg.units === 'metric' ? 'km' : 'mi';
const fuelUnits = v => {
  const d = distUnit(v), m = cfg.units === 'metric';
  if (v.electric) return { input: 'kWh', used: 'kWh', eco: m ? `kWh/100${d}` : `${d}/kWh` };
  return { input: cfg.units === 'us' ? 'gal' : 'l', used: cfg.units === 'us' ? 'gal' : cfg.units === 'uk' ? 'imp gal' : 'l', eco: m ? `l/100${d}` : v.useHours ? 'h/gal' : 'mpg' };
};
const vName = v => `${v.year || ''} ${v.make} ${v.model}`.trim();
const recs = (vid, type) => records.filter(r => r.vehicleId === vid && (!type || r.type === type));
const maxMi = vid => recs(vid).reduce((m, r) => r.type === 'reminder' ? m : Math.max(m, r.mileage || 0), 0);
const reminders = (v, on = C.today()) => { const m = maxMi(v.id); return recs(v.id, 'reminder').map(r => ({ ...r, ...C.reminderState(r, m, on, cfg) })); };
const icon = n => `<i class="bi bi-${n}" aria-hidden="true"></i>`;
const hasPhoto = v => /^data:image\//.test(v.image || '');
/* drawn in code, so nothing on screen depends on the img folder */
const LOGO = '<svg class="logo" width="48" height="48" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 192"><rect width="192" height="192" rx="40" fill="#212529"/><path d="M96 28C96 28 48 82 48 116a48 48 0 0 0 96 0C144 82 96 28 96 28Z" fill="#ffc107"/><path d="M74 104h44M74 122h44M80 140h32" stroke="#212529" stroke-width="9" stroke-linecap="round"/></svg>';

/* ---------- feedback ---------- */
function toast(msg, bad) {
  const d = document.createElement('div');
  d.className = `toast align-items-center text-bg-${bad ? 'danger' : 'success'} border-0`; d.role = bad ? 'alert' : 'status';
  d.innerHTML = `<div class="d-flex"><div class="toast-body pre">${esc(msg)}</div><button type="button" class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast" aria-label="Close"></button></div>`;
  $('#toasts').append(d); const t = new bootstrap.Toast(d, { delay: bad ? 9000 : 2500 }); d.addEventListener('hidden.bs.toast', () => d.remove()); t.show();
}
const guard = fn => async (...a) => { try { return await fn(...a); } catch (e) { console.error(e); toast(e.name === 'QuotaExceededError' ? 'This browser is out of storage space. Nothing was saved.' : `That didn't work: ${e.message}`, true); } };
function download(name, blob) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }

/* ---------- data changes ---------- */
async function load() {
  const [v, r, s] = await Promise.all([DB.all('vehicles'), DB.all('records'), DB.get('settings', 'user')]);
  vehicles = v; records = r; cfg = { ...DEFAULTS, ...(s || {}) };
}
async function saveRecords(list) {
  const out = await DB.putMany('records', list);
  out.forEach(o => { const i = records.findIndex(r => r.id === o.id); if (i < 0) records.push(o); else records[i] = o; });
  return out;
}
async function sweepFiles(ids) {
  const used = new Set(records.flatMap(r => (r.files || []).map(f => f.id))), gone = ids.filter(i => !used.has(i));
  if (gone.length) await DB.del('files', gone);
}
async function deleteRecords(ids) {
  const set = new Set(ids), files = records.filter(r => set.has(r.id)).flatMap(r => (r.files || []).map(f => f.id));
  await DB.del('records', ids); records = records.filter(r => !set.has(r.id)); await sweepFiles(files);
}
async function autoOdometer(r) {
  if (!cfg.autoOdometer || !r.mileage) return;
  const last = recs(r.vehicleId, 'odometer').reduce((m, x) => Math.max(m, x.mileage), 0);
  await saveRecords([{ type: 'odometer', vehicleId: r.vehicleId, date: r.date, initialMileage: last || r.mileage, mileage: r.mileage, notes: `Auto insert from ${SINGULAR[r.type]}${r.description ? ': ' + r.description : ''}`, tags: [], files: [] }]);
}
async function rollTaxes() {
  const now = C.today(), out = [];
  for (const v of vehicles.filter(v => !v.soldDate)) for (const t of recs(v.id, 'tax')) {
    const next = C.rollTax(t, now); if (next.length) out.push({ ...t, recurring: false }, ...next);
  }
  if (out.length) await saveRecords(out);
}
async function saveCfg(patch) { cfg = { ...cfg, ...patch }; await DB.setSettings(cfg); applyTheme(); }
function applyTheme() {
  const dark = cfg.theme === 'dark' || (cfg.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.bsTheme = dark ? 'dark' : 'light';
}

/* ---------- routing ---------- */
const go = h => { if (location.hash === h) render(); else location.hash = h; };
function route() {
  const p = location.hash.replace(/^#\/?/, '').split('/');
  if (p[0] === 'v') { const v = vehicles.find(x => x.id === +p[1]); if (v) return { v, tab: TABS.some(t => t[0] === p[2]) || p[2] === 'report' ? p[2] : 'dashboard' }; }
  return { page: ['settings', 'calendar'].includes(p[0]) ? p[0] : 'garage' };
}
function render() {
  charts.forEach(c => c.destroy()); charts = [];
  const r = route(), app = $('#app'); renderNav(r);
  document.title = (r.v ? vName(r.v) + ' - ' : '') + 'FuelLogger';
  if (!r.v) app.innerHTML = r.page === 'settings' ? settingsPage() : r.page === 'calendar' ? upcomingPage() : garagePage();
  else if (r.tab === 'dashboard') { app.innerHTML = dashboard(r.v); drawCharts(r.v); }
  else if (r.tab === 'report') app.innerHTML = historyReport(r.v);
  else if (r.tab === 'plan') app.innerHTML = planner(r.v);
  else if (r.tab === 'note') app.innerHTML = notesPage(r.v);
  else app.innerHTML = tablePage(r.v, r.tab);
}
function renderNav(r) {
  const link = (h, l, ic, on) => `<li class="nav-item"><a class="nav-link ${on ? 'active' : ''}" href="${h}" title="${l}" aria-label="${l}" ${on ? 'aria-current="page"' : ''}>${icon(ic)}<span class="label">${l}</span></a></li>`;
  const drop = (h, l, ic, on) => `<li><a class="dropdown-item ${on ? 'active' : ''}" href="${h}">${icon(ic)} ${l}</a></li>`;
  const items = r.v
    ? TABS.filter(t => cfg.tabs.includes(t[0]) || t[0] === r.tab).map(([k, l, ic]) => {
      const due = k === 'reminder' && reminders(r.v).some(x => x.urgency >= 2);
      return [`#/v/${r.v.id}/${k}`, l, due ? 'bell-fill text-warning' : ic, r.tab === k];
    })
    : [['#/', 'Garage', 'car-front', r.page === 'garage'], ['#/calendar', 'Upcoming', 'calendar-week', r.page === 'calendar'], ['#/settings', 'Settings', 'gear', r.page === 'settings']];
  $('#nav').innerHTML = `<a href="#/" class="brand" aria-label="${r.v ? 'Back to garage' : 'FuelLogger garage'}">${r.v ? `${hasPhoto(r.v) ? `<img class="thumb" src="${esc(r.v.image)}" alt="">` : LOGO}` : LOGO + '<span class="wordmark">FuelLogger</span>'}</a>
    ${r.v ? `<strong class="text-truncate d-md-none">${esc(vName(r.v))}</strong>` : ''}
    <ul class="nav nav-tabs d-none d-md-flex flex-grow-1 ${r.v ? '' : 'justify-content-end'}">${items.map(i => link(...i)).join('')}</ul>
    ${r.v ? `<button class="btn btn-sm btn-outline-secondary d-none d-md-block" data-act="edit-vehicle" data-id="${r.v.id}" title="Edit vehicle" aria-label="Edit vehicle">${icon('pencil')}</button>` : ''}
    <div class="dropdown d-md-none ms-auto"><button class="btn fs-3 p-1" data-bs-toggle="dropdown" aria-label="Menu">${icon('list')}</button><ul class="dropdown-menu dropdown-menu-end">
      ${items.map(i => drop(...i)).join('')}${r.v ? `<li><hr class="dropdown-divider"></li><li><button class="dropdown-item" data-act="edit-vehicle" data-id="${r.v.id}">${icon('pencil')} Edit vehicle</button></li>${drop('#/', 'Garage', 'car-front', false)}` : ''}</ul></div>`;
}

/* ---------- garage ---------- */
function garagePage() {
  const list = vehicles.filter(v => !(cfg.hideSold && v.soldDate));
  const backupOld = records.length > 0 && (!cfg.lastBackup || C.dayDiff(C.today(), cfg.lastBackup) > 30);
  return `${backupOld ? `<div class="alert alert-warning d-flex flex-wrap gap-2 align-items-center justify-content-between py-2"><span>Your records exist only in this browser. ${cfg.lastBackup ? `Last backup: ${day(cfg.lastBackup)}.` : 'No backup yet.'}</span><button class="btn btn-sm btn-warning" data-act="backup">Download backup</button></div>` : ''}
  <div class="row gy-3">${list.map(v => {
    const m = maxMi(v.id), due = reminders(v).some(r => r.urgency >= 2), dash = !v.soldDate;
    return `<div class="col-lg-4 col-md-6 col-12"><a class="card vcard ${v.soldDate ? 'sold' : ''}" href="#/v/${v.id}/dashboard">
      <div class="metrics">${v.soldDate ? `<span class="badge">SOLD ${day(v.soldDate)}</span>` : ''}${dash && m ? `<span class="badge">${icon('speedometer')} ${int(m)} ${distUnit(v)}</span>` : ''}${dash && due ? `<span class="badge" title="Reminders due">${icon('bell-fill text-warning')}<span class="visually-hidden">Reminders due</span></span>` : ''}</div>
      ${hasPhoto(v) ? `<img class="photo" src="${esc(v.image)}" alt="">` : `<div class="photo d-flex align-items-center justify-content-center bg-secondary-subtle text-secondary" style="font-size:4.5rem">${icon('car-front-fill')}</div>`}<div class="card-body"><small>${esc(v.year)}</small><h5 class="text-truncate mb-0">${esc(v.make)}</h5><h5 class="text-truncate">${esc(v.model)}</h5><small>${esc(v.plate)}</small></div></a></div>`;
  }).join('')}
  <div class="col-lg-4 col-md-6 col-12"><button class="card vcard add" data-act="add-vehicle"><span class="text-success lh-1" style="font-size:4rem">${icon('plus-lg')}</span><span>Add vehicle</span></button></div></div>
  ${vehicles.length ? '' : `<p class="text-center mt-4"><button class="btn btn-outline-secondary me-2" data-act="sample">Load a sample vehicle</button><button class="btn btn-outline-secondary" data-act="restore">Restore a backup</button></p>`}`;
}
function upcomingPage() {
  const list = vehicles.filter(v => !v.soldDate).flatMap(v => reminders(v).map(r => ({ ...r, v }))).sort((a, b) => b.urgency - a.urgency || (a.date || '9') .localeCompare(b.date || '9'));
  return `<h4>Upcoming reminders</h4>${list.length ? `<div class="records"><table class="table table-hover stack"><thead><tr><th>Vehicle</th><th>Urgency</th><th>Due</th><th>Description</th></tr></thead><tbody>
    ${list.map(r => `<tr tabindex="0" data-act="edit" data-id="${r.id}"><td data-label="Vehicle">${esc(vName(r.v))}</td><td data-label="Urgency">${urgency(r)}</td><td data-label="Due">${dueText(r, r.v)}</td><td data-label="Description">${esc(r.description)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="text-secondary">No reminders yet. Add them from a vehicle\'s Reminders tab.</p>'}`;
}

/* ---------- tables ---------- */
const urgency = r => `<span class="badge text-bg-${['success', 'warning', 'danger', 'secondary'][r.urgency]}">${C.URGENCY[r.urgency]}</span>`;
const dueText = (r, v) => [r.metric !== 'Odometer' ? `${day(r.date)} (${r.dueDays >= 0 ? `${int(r.dueDays)} days` : `${int(-r.dueDays)} days ago`})` : '', r.metric !== 'Date' ? `${int(r.mileage)} ${distUnit(v)} (${r.dueDistance >= 0 ? `${int(r.dueDistance)} left` : `${int(-r.dueDistance)} over`})` : ''].filter(Boolean).join(' or ');
const col = (k, label, show, o = {}) => ({ k, label, show, ...o });
const NUM = { num: true };
function columns(v, type) {
  const d = distUnit(v), u = fuelUnits(v), date = col('date', 'Date', r => day(r.date)), notes = col('notes', 'Notes', r => `<div class="notes">${esc(r.notes)}</div>`), desc = col('description', 'Description', r => esc(r.description));
  const odo = col('mileage', `Odometer (${d})`, r => mi(r.mileage), NUM), price = col('cost', 'Cost', r => cost(r.cost), NUM);
  return {
    service: [date, odo, desc, price, notes], repair: [date, odo, desc, price, notes], upgrade: [date, odo, desc, price, notes],
    odometer: [date, col('initialMileage', `Initial (${d})`, r => mi(r.initialMileage), NUM), odo, col('distance', `Distance (${d})`, r => mi(r.distance), NUM), notes],
    fuel: [date, odo, col('delta', `Δ (${d})`, r => mi(r.delta), NUM), col('used', `Consumption (${u.used})`, r => r.used.toFixed(2), NUM), col('eco', `Fuel Economy (${u.eco})`, r => r.eco ? r.eco.toFixed(2) : '---', NUM), col('cost', 'Cost', r => fuelCost(r.cost), NUM), col('unitCost', 'Unit Cost', r => fuelCost(r.unitCost), NUM)],
    supply: [date, col('partNumber', 'Part #', r => esc(r.partNumber)), col('supplier', 'Supplier', r => esc(r.supplier)), desc, col('quantity', 'Qty', r => esc(r.quantity), NUM), price, notes],
    tax: [date, desc, col('recurring', 'Recurring', r => r.recurring ? `Every ${r.every} ${r.everyUnit.toLowerCase()}` : ''), price, notes],
    inspection: [date, odo, desc, col('failed', 'Result', r => r.failed ? `<span class="badge text-bg-danger">${r.failed} failed</span>` : '<span class="badge text-bg-success">Passed</span>'), price],
    equipment: [desc, col('equipped', 'Status', r => r.equipped ? '<span class="badge text-bg-success">Equipped</span>' : '<span class="badge text-bg-secondary">Stored</span>'), notes],
    reminder: [col('urgency', 'Urgency', urgency), col('due', 'Due', r => dueText(r, v)), desc, notes, col('done', '', r => `<button class="btn btn-sm btn-outline-success" data-act="done" data-id="${r.id}">${icon('check2')} ${r.recurring ? 'Done, reschedule' : 'Done'}</button>`, { nosort: true })]
  }[type];
}
function rows(v, type) {
  if (type === 'fuel') return C.fuelRows(recs(v.id, 'fuel'), cfg.units, v.electric);
  if (type === 'reminder') return reminders(v).map(r => ({ ...r, due: r.metric === 'Odometer' ? '9' : r.date }));
  return recs(v.id, type).map(r => type === 'odometer' ? { ...r, distance: r.mileage - r.initialMileage } : type === 'inspection' ? { ...r, failed: (r.items || []).filter(i => i.result === 'Fail').length } : r);
}
function filtered(v, type) {
  const tag = ui.tags[type], q = (ui.q[type] || '').toLowerCase(), all = rows(v, type);
  const s = ui.sort[type] || (type === 'reminder' ? { k: 'urgency', d: -1 } : type === 'equipment' ? { k: 'description', d: 1 } : { k: 'date', d: cfg.descending ? -1 : 1 });
  const cmp = (a, b) => { const x = a[s.k] ?? '', y = b[s.k] ?? ''; return typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y)); };
  const list = all.filter(r => (!tag || r.tags.includes(tag)) && (!q || JSON.stringify([r.description, r.notes, r.partNumber, r.supplier, r.tags, r.date]).toLowerCase().includes(q)));
  return { all, s, list: list.sort((a, b) => s.d * (cmp(a, b) || (a.mileage || 0) - (b.mileage || 0) || a.id - b.id)) };
}
function badges(v, type, list) {
  const b = (t, c = 'success') => `<span class="badge bg-${c}">${t}</span>`, out = [b(`Records: ${list.length}`)];
  if (type === 'fuel') {
    const ecos = list.filter(r => r.eco > 0).map(r => r.eco), u = fuelUnits(v), best = cfg.units === 'metric' ? Math.min : Math.max, worst = cfg.units === 'metric' ? Math.max : Math.min;
    if (ecos.length) out.push(b(`Average: ${C.fuelAverage(list, cfg.units).toFixed(2)} ${u.eco}`, 'primary'), b(`Best: ${best(...ecos).toFixed(2)}`, 'primary'), b(`Worst: ${worst(...ecos).toFixed(2)}`, 'primary'));
    out.push(b(`Fuel used: ${C.sum(list, r => r.used).toFixed(2)} ${u.used}`));
  }
  if (type === 'odometer') out.push(b(`Distance: ${int(C.sum(list, r => r.distance))} ${distUnit(v)}`));
  if (type === 'reminder') [3, 2, 1].forEach(n => { const c = list.filter(r => r.urgency === n).length; if (c) out.push(b(`${C.URGENCY[n]}: ${c}`, ['', 'warning text-dark', 'danger', 'secondary'][n])); });
  if (['service', 'repair', 'upgrade', 'fuel', 'supply', 'tax', 'inspection'].includes(type)) out.push(b(`Total: ${money(C.sum(list, r => r.cost))}`));
  return out.join(' ');
}
function toolbar(type, left) {
  const csv = C.csvTypes.includes(type);
  return `<div class="d-flex flex-wrap justify-content-between gap-2 mb-2"><div class="d-flex flex-wrap gap-2 align-items-center" id="badges">${left}</div>
    <div class="d-flex gap-2 d-print-none">${['plan', 'note'].includes(type) ? '' : `<input type="search" class="form-control" style="width:11rem" placeholder="Search" aria-label="Search records" id="q" value="${esc(ui.q[type] || '')}">`}
    <div class="btn-group"><button class="btn btn-primary text-nowrap" data-act="add">${icon('pencil-square')} Add ${SINGULAR[type]}</button>
    <button class="btn btn-primary dropdown-toggle dropdown-toggle-split" data-bs-toggle="dropdown" aria-label="More actions"></button><ul class="dropdown-menu dropdown-menu-end">
    ${csv ? '<li><button class="dropdown-item" data-act="csv-in">Import via CSV</button></li><li><button class="dropdown-item" data-act="csv-out">Export to CSV</button></li>' : ''}<li><button class="dropdown-item" data-act="print">Print</button></li></ul></div></div></div>`;
}
function tableBody(v, type) {
  const { list, s } = filtered(v, type), cols = columns(v, type);
  if (!list.length) return `<p class="text-secondary mt-4">${recs(v.id, type).length ? 'Nothing matches.' : 'Nothing here yet.'}</p>`;
  return `<div class="records"><table class="table table-hover stack align-middle"><thead><tr>${cols.map(c => `<th class="${c.num ? 'num' : ''}" ${s.k === c.k ? `aria-sort="${s.d > 0 ? 'ascending' : 'descending'}"` : ''}>${c.nosort ? '' : `<button data-act="sort" data-k="${c.k}">${c.label}${s.k === c.k ? (s.d > 0 ? ' ▲' : ' ▼') : ''}</button>`}</th>`).join('')}</tr></thead>
    <tbody>${list.map(r => `<tr tabindex="0" data-act="edit" data-id="${r.id}">${cols.map((c, i) => `<td data-label="${c.label}" class="${c.num ? 'num' : ''}">${c.show(r)}${i === 0 && (r.files || []).length ? ` ${icon('paperclip')}` : ''}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
function tablePage(v, type) {
  const { all, list } = filtered(v, type), tags = [...new Set(all.flatMap(r => r.tags || []))].sort();
  const chips = tags.map(t => `<button class="badge rounded-pill tagfilter ${ui.tags[type] === t ? 'bg-primary' : 'bg-secondary'}" data-act="tag" data-tag="${esc(t)}" aria-pressed="${ui.tags[type] === t}">${esc(t)}</button>`).join(' ');
  return `<h4 class="d-none d-print-block">${esc(vName(v))}: ${TABS.find(t => t[0] === type)[1]}</h4>${toolbar(type, `<span id="agg">${badges(v, type, list)}</span> ${chips}`)}<div id="tbl">${tableBody(v, type)}</div>`;
}

/* ---------- planner + notes ---------- */
function planner(v) {
  const list = recs(v.id, 'plan'), P = ['Critical', 'Normal', 'Low'];
  return toolbar('plan', `<span class="badge bg-success">Plans: ${list.length}</span> <span class="badge bg-success">Total: ${money(C.sum(list, r => r.cost))}</span>`) + `<div class="row g-3">${LANES.map(([k, l]) => {
    const items = list.filter(r => r.progress === k).sort((a, b) => P.indexOf(a.priority) - P.indexOf(b.priority));
    return `<section class="col-lg-3 col-md-6 lane rounded" data-lane="${k}"><h6>${l} <span class="badge bg-secondary">${items.length}</span></h6><div class="d-grid gap-2">${items.map(r => `<div class="task ${r.priority}" draggable="true" tabindex="0" data-act="edit" data-id="${r.id}"><div class="fs-5 fw-light">${esc(r.description)}</div><small>${esc(SINGULAR[r.planType].replace(' Record', ''))} · ${r.priority}${r.cost ? ' · ' + money(r.cost) : ''}</small>
      <select class="form-select form-select-sm mt-2 d-print-none" data-move="${r.id}" aria-label="Move ${esc(r.description)}">${LANES.map(([a, b]) => `<option value="${a}" ${a === k ? 'selected' : ''}>${b}</option>`).join('')}</select></div>`).join('')}</div></section>`;
  }).join('')}</div>`;
}
async function movePlan(id, lane) {
  const r = records.find(x => x.id === id); if (!r || r.progress === lane) return;
  if (lane !== 'Done') { await saveRecords([{ ...r, progress: lane }]); return render(); }
  const v = vehicles.find(x => x.id === r.vehicleId);
  openForm(`Finish "${r.description}"`, [f('date', 'Date', 'date', { req: 1 }), f('mileage', `Odometer (${distUnit(v)})`, 'int')], { date: C.today(), mileage: maxMi(v.id) || '' }, async o => {
    const [n] = await saveRecords([{ type: r.planType, vehicleId: v.id, date: o.date, mileage: o.mileage, description: r.description, cost: r.cost, notes: r.notes, tags: r.tags || [], files: r.files || [] }]);
    await saveRecords([{ ...r, progress: 'Done' }]); await autoOdometer(n); toast(`Moved to Done and added to ${TABS.find(t => t[0] === r.planType)[1]}`);
  }, { note: `This also creates a ${SINGULAR[r.planType].toLowerCase()} from the plan.`, onCancel: render });
}
const notesPage = v => toolbar('note', `<span class="badge bg-success">Notes: ${recs(v.id, 'note').length}</span>`) + `<div class="row g-3">${recs(v.id, 'note').sort((a, b) => b.pinned - a.pinned || a.description.localeCompare(b.description)).map(n => `<div class="col-md-6 col-lg-4"><div class="card h-100" role="button" tabindex="0" data-act="edit" data-id="${n.id}"><div class="card-body"><h5>${n.pinned ? icon('pin-angle') + ' ' : ''}${esc(n.description)}</h5><div class="pre">${esc(n.notes)}</div></div></div></div>`).join('') || '<p class="text-secondary">Nothing here yet.</p>'}</div>`;

/* ---------- dashboard ---------- */
const yearsOf = v => [...new Set(recs(v.id).filter(r => r.date && r.type !== 'reminder').map(r => r.date.slice(0, 4)))].sort().reverse();
const inYear = r => !ui.year || (r.date || '').startsWith(ui.year);
function stats(v) {
  const costs = COST_TYPES.map(([k]) => C.sum(recs(v.id, k).filter(inYear), r => r.cost)), total = costs.reduce((a, b) => a + b, 0);
  const m = recs(v.id).filter(r => r.type !== 'reminder' && r.mileage && inYear(r)).map(r => r.mileage), dist = m.length ? Math.max(...m) - Math.min(...m) : 0;
  const fuel = C.fuelRows(recs(v.id, 'fuel'), cfg.units, v.electric).filter(inYear);
  return { costs, total, dist, fuel, avg: C.fuelAverage(fuel, cfg.units) };
}
function dashboard(v) {
  if (ui.year && !yearsOf(v).includes(ui.year)) ui.year = '';
  const s = stats(v), u = fuelUnits(v), stat = (l, x) => `<div class="col-6 col-lg-3 stat"><div class="v">${x}</div><small class="text-secondary">${l}</small></div>`;
  const pins = recs(v.id, 'note').filter(n => n.pinned);
  return `<div class="d-flex flex-wrap justify-content-between gap-2 mb-3"><h4 class="mb-0">${esc(vName(v))} <small class="text-secondary">${esc(v.plate)}</small></h4><div class="d-flex gap-2 d-print-none">
    <select class="form-select w-auto" id="year" aria-label="Year"><option value="">All time</option>${yearsOf(v).map(y => `<option ${y === ui.year ? 'selected' : ''}>${y}</option>`).join('')}</select><a class="btn btn-secondary text-nowrap" href="#/v/${v.id}/report">Maintenance report</a></div></div>
  <div class="row g-3 mb-3">${stat('Last reported odometer', maxMi(v.id) ? `${int(maxMi(v.id))} ${distUnit(v)}` : '---')}${stat('Total cost', money(s.total))}${stat(`Cost per ${distUnit(v)}`, s.dist ? money(s.total / s.dist, 3) : '---')}${stat('Average fuel economy', s.avg ? `${s.avg.toFixed(2)} ${u.eco}` : '---')}</div>
  <div class="row g-3">${[['cost', 'Expenses by type', 4], ['month', 'Expenses by month', 8], ['rem', 'Reminders by urgency', 4], ['eco', `Fuel economy by month (${u.eco})`, 8], ['dist', `${v.useHours ? 'Hours run' : cfg.units === 'metric' ? 'Kilometres driven' : 'Miles driven'} per month${ui.year ? '' : ' (last 12 months)'}`, 12]].map(([id, l, w]) => `<div class="col-lg-${w}"><div class="border rounded p-2 h-100"><h6>${l}</h6><div class="chart" id="c-${id}"></div></div></div>`).join('')}</div>
  ${pins.length ? `<h5 class="mt-4">Pinned notes</h5>${pins.map(n => `<div class="border rounded p-2 mb-2"><strong>${esc(n.description)}</strong><div class="pre">${esc(n.notes)}</div></div>`).join('')}` : ''}`;
}
const barValues = fmt => ({ id: 'barValues', afterDatasetsDraw(ch) {
  const x = ch.ctx; x.save(); x.font = `${ch.width < 500 ? 9 : 12}px sans-serif`; x.fillStyle = Chart.defaults.color; x.textAlign = 'center';
  ch.getDatasetMeta(0).data.forEach((b, i) => { const n = ch.data.datasets[0].data[i]; if (n != null) x.fillText(fmt(n), b.x, b.y - 4); }); x.restore();
} });
function distMonths() {
  if (ui.year) return Array.from({ length: 12 }, (_, i) => `${ui.year}-${String(i + 1).padStart(2, '0')}`);
  const first = C.today().slice(0, 8) + '01'; return Array.from({ length: 12 }, (_, i) => C.addMonths(first, i - 11).slice(0, 7));
}
function drawCharts(v) {
  const s = stats(v), dark = document.documentElement.dataset.bsTheme === 'dark', ink = dark ? '#dee2e6' : '#212529', grid = dark ? '#495057' : '#dee2e6', color = t => t[dark ? 3 : 2];
  Chart.defaults.color = ink; Chart.defaults.borderColor = grid;
  const draw = (id, has, conf) => {
    const box = $(`#c-${id}`); if (!has) { box.innerHTML = '<p class="text-secondary pt-5 text-center">No data to show yet</p>'; return; }
    const cv = document.createElement('canvas'); cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', box.previousElementSibling.textContent); box.append(cv);
    charts.push(new Chart(cv, { ...conf, options: { maintainAspectRatio: false, animation: false, ...conf.options } }));
  };
  const legend = { plugins: { legend: { position: 'bottom', labels: { boxWidth: 12 } } } };
  const cash = { callbacks: { label: c => ` ${c.dataset.label || c.label}: ${money(c.raw)}` } };
  const months = Array.from({ length: 12 }, (_, i) => new Date(2020, i, 1).toLocaleDateString(undefined, { month: 'short' }));
  const byMonth = k => months.map((_, i) => C.sum(recs(v.id, k).filter(r => inYear(r) && +r.date.slice(5, 7) === i + 1), r => r.cost));
  draw('cost', s.total > 0, { type: 'doughnut', data: { labels: COST_TYPES.map(t => t[1]), datasets: [{ data: s.costs, backgroundColor: COST_TYPES.map(color), borderColor: dark ? '#212529' : '#fff' }] }, options: { plugins: { ...legend.plugins, tooltip: cash } } });
  draw('month', s.total > 0, { type: 'bar', data: { labels: months, datasets: COST_TYPES.map(t => ({ label: t[1], data: byMonth(t[0]), backgroundColor: color(t) })) }, options: { plugins: { ...legend.plugins, tooltip: cash }, scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, ticks: { callback: x => money(x, 0) } } } } });
  const rem = reminders(v), cnt = [0, 1, 2, 3].map(n => rem.filter(r => r.urgency === n).length);
  draw('rem', rem.length, { type: 'doughnut', data: { labels: C.URGENCY, datasets: [{ data: cnt, backgroundColor: ['#488f31', '#ffa600', '#de425b', '#8a8a8a'], borderColor: dark ? '#212529' : '#fff' }] }, options: legend });
  const eco = months.map((_, i) => C.fuelAverage(s.fuel.filter(r => +r.date.slice(5, 7) === i + 1), cfg.units) || null);
  const dm = distMonths(), driven = C.monthlyDistance(recs(v.id).filter(r => r.type !== 'reminder'), dm), room = { padding: { top: 18 } };
  draw('dist', driven.some(x => x != null), { type: 'bar', plugins: [barValues(int)], data: { labels: dm.map(m => C.parse(m + '-01').toLocaleDateString(undefined, ui.year ? { month: 'short' } : { month: 'short', year: '2-digit' })), datasets: [{ data: driven, backgroundColor: color(COST_TYPES[0]) }] },
    options: { layout: room, plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => ` ${int(c.raw)} ${distUnit(v)}` } } }, scales: { x: { grid: { display: false } }, y: { beginAtZero: true } } } });
  draw('eco', eco.some(Boolean), { type: 'bar', plugins: [barValues(n => n.toFixed(1))], data: { labels: months, datasets: [{ data: eco, backgroundColor: color(COST_TYPES[0]) }] }, options: { layout: room, plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => ` ${c.raw.toFixed(2)}` } } }, scales: { x: { grid: { display: false } } } } });
}
function historyReport(v) {
  const list = recs(v.id).filter(r => ['service', 'repair', 'upgrade', 'tax'].includes(r.type)).sort((a, b) => a.date.localeCompare(b.date) || (a.mileage || 0) - (b.mileage || 0));
  const total = C.sum(list, r => r.cost), fuel = C.sum(recs(v.id, 'fuel'), r => r.cost);
  return `<div class="d-flex justify-content-between mb-2"><h4>Vehicle maintenance report</h4><button class="btn btn-primary d-print-none" data-act="print">${icon('printer')} Print or save as PDF</button></div>
  <p><strong>${esc(vName(v))}</strong> ${esc(v.plate)}<br>Odometer: ${maxMi(v.id) ? `${int(maxMi(v.id))} ${distUnit(v)}` : '---'}${v.purchaseDate ? `<br>Purchased ${day(v.purchaseDate)}${v.purchasePrice ? ` for ${money(v.purchasePrice)}` : ''}` : ''}${v.soldDate ? `<br>Sold ${day(v.soldDate)}${v.soldPrice ? ` for ${money(v.soldPrice)}` : ''}` : ''}<br>Maintenance and taxes: ${money(total)}. Fuel: ${money(fuel)}.</p>
  <table class="table table-sm"><thead><tr><th>Type</th><th>Date</th><th>Odometer</th><th>Description</th><th class="text-end">Cost</th><th>Notes</th></tr></thead><tbody>${list.map(r => `<tr><td>${COST_TYPES.find(t => t[0] === r.type)[1]}</td><td>${day(r.date)}</td><td>${mi(r.mileage)}</td><td>${esc(r.description)}</td><td class="text-end">${cost(r.cost)}</td><td class="pre">${esc(r.notes)}</td></tr>`).join('')}</tbody></table>`;
}

/* ---------- forms ---------- */
const f = (k, label, t = 'text', o = {}) => ({ k, label, t, ...o });
const opts = a => a.map(x => Array.isArray(x) ? x : [x, x]);
function fields(type, v) {
  const d = distUnit(v), odo = f('mileage', `Odometer (${d})`, 'int'), date = f('date', 'Date', 'date', { req: 1 }), desc = f('description', 'Description', 'text', { req: 1, wide: 1 }), price = f('cost', `Cost (${cfg.currency})`, 'num'), notes = f('notes', 'Notes', 'area'), tags = f('tags', 'Tags (separate with spaces)', 'tags', { wide: 1 }), files = f('files', 'Attachments', 'files'), units = opts(['Months', 'Days']);
  const G = [date, odo, desc, price, tags, notes, files];
  return {
    service: G, repair: G, upgrade: G,
    odometer: [date, f('initialMileage', `Initial odometer (${d})`, 'int'), { ...odo, req: 1 }, tags, notes, files],
    fuel: [date, odo, f('fuel', `Fuel added (${fuelUnits(v).input})`, 'num', { req: 1, gt0: 1 }), price, ...(v.electric ? [f('startSoc', 'Starting charge (%)', 'int', { max: 100 }), f('endSoc', 'Ending charge (%)', 'int', { max: 100 })] : [f('full', 'Filled to full', 'bool')]), f('missed', 'Missed a fuel up before this one', 'bool'), tags, notes, files],
    supply: [date, f('partNumber', 'Part number'), f('supplier', 'Supplier'), desc, f('quantity', 'Quantity', 'num', { req: 1 }), price, tags, notes, files],
    tax: [date, desc, price, f('recurring', 'Recurring', 'bool'), f('every', 'Repeats every', 'int', { min: 1 }), f('everyUnit', 'Unit', 'select', { o: units }), tags, notes, files],
    note: [desc, f('pinned', 'Pinned to dashboard', 'bool'), { ...notes, rows: 10 }, tags, files],
    equipment: [desc, f('equipped', 'Currently equipped', 'bool'), tags, notes, files],
    inspection: [date, odo, desc, price, f('items', 'Checklist', 'checks'), tags, notes, files],
    plan: [desc, f('planType', 'Type', 'select', { o: [['service', 'Service'], ['repair', 'Repair'], ['upgrade', 'Upgrade']] }), f('priority', 'Priority', 'select', { o: opts(['Critical', 'Normal', 'Low']) }), price, notes, files],
    reminder: [desc, f('metric', 'Remind me by', 'select', { o: [['Date', 'Date'], ['Odometer', 'Odometer'], ['Both', 'Whichever comes first']] }), { ...date, label: 'Due date', req: 0 }, { ...odo, label: `Due odometer (${d})` },
      f('recurring', 'Recurring', 'bool'), f('fixed', 'Fixed intervals (count from the due date, not from completion)', 'bool'), f('everyTime', 'Repeat after', 'int'), f('everyTimeUnit', 'Unit', 'select', { o: units }), f('everyDistance', `Repeat after distance (${d})`, 'int'),
      f('customThresholds', 'Use custom urgency thresholds', 'bool'), f('urgentDays', 'Urgent within (days)', 'int'), f('veryUrgentDays', 'Very urgent within (days)', 'int'), f('urgentDistance', `Urgent within (${d})`, 'int'), f('veryUrgentDistance', `Very urgent within (${d})`, 'int'), tags, notes]
  }[type];
}
function blank(type, v) {
  const o = { type, vehicleId: v.id, date: C.today(), tags: [], files: [], notes: '' }, last = recs(v.id, 'odometer').reduce((m, x) => Math.max(m, x.mileage), 0);
  return Object.assign(o, { fuel: { full: true, missed: false, startSoc: 20, endSoc: 80 }, odometer: { initialMileage: last || maxMi(v.id) || '' }, supply: { quantity: 1 }, tax: { recurring: false, every: 12, everyUnit: 'Months' }, note: { pinned: false }, equipment: { equipped: true },
    inspection: { items: (recs(v.id, 'inspection').sort((a, b) => b.date.localeCompare(a.date))[0]?.items || ['Tires', 'Brakes', 'Lights', 'Fluids', 'Wipers'].map(name => ({ name }))).map(i => ({ name: i.name, result: 'Pass', note: '' })) },
    plan: { planType: 'service', priority: 'Normal', progress: 'Backlog', created: C.today() },
    reminder: { metric: 'Date', recurring: false, fixed: false, everyTime: 12, everyTimeUnit: 'Months', everyDistance: 5000, customThresholds: false, urgentDays: cfg.urgentDays, veryUrgentDays: cfg.veryUrgentDays, urgentDistance: cfg.urgentDistance, veryUrgentDistance: cfg.veryUrgentDistance } }[type]);
}
function checkRow(i = { name: '', result: 'Pass', note: '' }) {
  return `<div class="input-group mb-1 chk"><input class="form-control" data-c="name" placeholder="Item" aria-label="Item" value="${esc(i.name)}"><select class="form-select" style="max-width:6.5rem" data-c="result" aria-label="Result">${['Pass', 'Fail', 'N/A'].map(x => `<option ${x === i.result ? 'selected' : ''}>${x}</option>`).join('')}</select><input class="form-control" data-c="note" placeholder="Note" aria-label="Note" value="${esc(i.note)}"><button type="button" class="btn btn-outline-secondary" data-act="chk-del" aria-label="Remove item">${icon('x')}</button></div>`;
}
function control(x, val) {
  const id = `f-${x.k}`, a = `id="${id}" name="${x.k}" ${x.req ? 'required' : ''}`, lab = `<label class="form-label mb-1" for="${id}">${x.label}</label>`, wrap = (h, w) => `<div class="${w}" data-f="${x.k}">${h}</div>`;
  if (x.t === 'bool') return wrap(`<div class="form-check form-switch"><input type="checkbox" class="form-check-input" ${a} ${val ? 'checked' : ''}><label class="form-check-label" for="${id}">${x.label}</label></div>`, 'col-12');
  if (x.t === 'area') return wrap(`${lab}<textarea class="form-control" rows="${x.rows || 3}" ${a}>${esc(val)}</textarea>`, 'col-12');
  if (x.t === 'select') return wrap(`${lab}<select class="form-select" ${a}>${x.o.map(([v, l]) => `<option value="${esc(v)}" ${v === val ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`, 'col-md-6');
  if (x.t === 'files') return wrap(`${lab}<ul class="list-unstyled mb-1" id="filelist"></ul><input type="file" class="form-control" id="${id}" multiple>`, 'col-12');
  if (x.t === 'checks') return wrap(`<div class="form-label mb-1">${x.label}</div><div id="checks">${val.map(checkRow).join('')}</div><button type="button" class="btn btn-sm btn-outline-secondary" data-act="chk-add">Add item</button>`, 'col-12');
  if (x.t === 'image') return wrap(`${lab}<input type="file" accept="image/*" class="form-control" id="${id}">${val ? '<div class="form-check mt-1"><input class="form-check-input" type="checkbox" id="rmimg"><label class="form-check-label" for="rmimg">Remove current photo</label></div>' : ''}`, 'col-12');
  const attrs = { int: `type="number" step="1" inputmode="numeric" min="${x.min || 0}" ${x.max ? `max="${x.max}"` : ''}`, num: `type="number" step="any" inputmode="decimal" ${x.gt0 ? 'min="0.001"' : ''}`, date: 'type="date" max="9999-12-31"' }[x.t] || 'type="text"';
  return wrap(`${lab}<input class="form-control" ${attrs} ${a} value="${esc(x.t === 'tags' ? (val || []).join(' ') : val)}">`, x.wide ? 'col-12' : 'col-md-6');
}
let formFiles = { keep: [], add: [] };
function drawFiles() {
  const ul = $('#filelist'); if (!ul) return;
  ul.innerHTML = [...formFiles.keep.map((x, i) => `<li><button type="button" class="btn btn-link p-0 me-2" data-act="file-open" data-id="${x.id}">${esc(x.name)}</button><button type="button" class="btn btn-sm" data-act="file-rm" data-w="keep" data-i="${i}" aria-label="Remove ${esc(x.name)}">${icon('trash')}</button></li>`),
    ...formFiles.add.map((x, i) => `<li>${esc(x.name)} <small class="text-secondary">(new)</small><button type="button" class="btn btn-sm" data-act="file-rm" data-w="add" data-i="${i}" aria-label="Remove ${esc(x.name)}">${icon('trash')}</button></li>`)].join('');
}
function openForm(title, fs, val, save, o = {}) {
  formFiles = { keep: [...(val.files || [])], add: [] };
  $('#modalBody').innerHTML = `<form novalidate class="d-flex flex-column overflow-hidden"><div class="modal-header"><h5 class="modal-title" id="modalTitle">${esc(title)}</h5><button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div>
    <div class="modal-body">${o.note ? `<p>${esc(o.note)}</p>` : ''}<div class="row g-3">${fs.map(x => control(x, val[x.k])).join('')}${o.extra || ''}</div></div>
    <div class="modal-footer">${o.remove ? `<button type="button" class="btn btn-danger me-auto" id="del">Delete</button>` : ''}<button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancel</button><button class="btn btn-primary">Save</button></div></form>`;
  drawFiles();
  const form = $('#modalBody form'); let saved = false, busy = false;
  const show = (k, on) => { const e = $(`[data-f="${k}"]`, form); if (e) { e.hidden = !on; $$('input,select', e).forEach(i => { i.disabled = !on; }); } };
  const sync = () => {
    const g = k => form.elements[k];
    if (g('metric')) {
      const m = g('metric').value, rec = g('recurring').checked, cust = g('customThresholds').checked;
      show('date', m !== 'Odometer'); show('mileage', m !== 'Date'); g('date').required = m !== 'Odometer'; g('mileage').required = m !== 'Date';
      show('fixed', rec); show('everyTime', rec && m !== 'Odometer'); show('everyTimeUnit', rec && m !== 'Odometer'); show('everyDistance', rec && m !== 'Date');
      ['urgentDays', 'veryUrgentDays'].forEach(k => show(k, cust && m !== 'Odometer')); ['urgentDistance', 'veryUrgentDistance'].forEach(k => show(k, cust && m !== 'Date'));
      ['everyTime', 'everyDistance'].forEach(k => { g(k).min = 1; g(k).required = true; });
    } else if (g('every')) { show('every', g('recurring').checked); show('everyUnit', g('recurring').checked); g('every').required = true; }
  };
  form.addEventListener('change', e => { if (e.target.id === 'f-files') { formFiles.add.push(...e.target.files); e.target.value = ''; drawFiles(); } sync(); }); sync();
  form.addEventListener('submit', guard(async e => {
    e.preventDefault(); if (busy || !form.reportValidity()) return;
    busy = true;
    try {
      const out = { ...val };
      for (const x of fs) {
        const el = form.elements[x.k];
        if (x.t === 'files') continue;
        if (x.t === 'checks') out[x.k] = $$('.chk').map(r => ({ name: $('[data-c=name]', r).value.trim(), result: $('[data-c=result]', r).value, note: $('[data-c=note]', r).value.trim() })).filter(i => i.name);
        else if (x.t === 'image') { const file = $(`#f-${x.k}`).files[0]; if (file) out.image = await shrink(file); else if ($('#rmimg')?.checked) out.image = ''; }
        else if (x.t === 'bool') out[x.k] = el.checked;
        else if (x.t === 'int' || x.t === 'num') { if (!el.disabled || out[x.k] === undefined) out[x.k] = Number(el.value) || 0; }
        else if (x.t === 'tags') out[x.k] = [...new Set(el.value.split(/\s+/).filter(Boolean))];
        else out[x.k] = el.value.trim();
      }
      if (fs.some(x => x.t === 'files')) {
        const added = await DB.putMany('files', formFiles.add.map(b => ({ name: b.name, type: b.type, blob: b })));
        out.files = [...formFiles.keep, ...added.map(a => ({ id: a.id, name: a.name }))];
        formFiles = { keep: out.files, add: [] };
      }
      await save(out, form); await sweepFiles((val.files || []).map(x => x.id));
      saved = true; modal.hide(); render();
    } finally { busy = false; }
  }));
  if (o.remove) $('#del').onclick = guard(async () => { if (!confirm(o.confirm || 'Delete this record? This cannot be undone.')) return; await o.remove(); saved = true; modal.hide(); if (o.after) o.after(); else render(); });
  $('#modal').addEventListener('hidden.bs.modal', () => { if (!saved && o.onCancel) o.onCancel(); if (staleData) refresh(); }, { once: true });
  modal.show();
}
/* photos are scaled down so the garage stays quick */
async function shrink(file) {
  let img; try { img = await createImageBitmap(file); } catch { throw new Error('that photo could not be read. Try a JPG or PNG.'); }
  const s = Math.min(1, 1000 / Math.max(img.width, img.height)), cv = document.createElement('canvas');
  cv.width = Math.round(img.width * s); cv.height = Math.round(img.height * s);
  const x = cv.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, cv.width, cv.height); x.drawImage(img, 0, 0, cv.width, cv.height);
  return cv.toDataURL('image/jpeg', .85);
}
function editRecord(type, v, r) {
  const isNew = !r, val = r || blank(type, v), push = isNew && ['service', 'repair', 'upgrade'].includes(type) ? recs(v.id, 'reminder').filter(x => x.recurring) : [];
  openForm(`${isNew ? 'Add' : 'Edit'} ${SINGULAR[type]}`, fields(type, v), val, async (o, form) => {
    if (type === 'odometer' && !o.initialMileage) o.initialMileage = o.mileage;
    const [saved] = await saveRecords([o]);
    if (isNew && ['service', 'repair', 'upgrade', 'fuel', 'inspection'].includes(type)) await autoOdometer(saved);
    const done = $$('[name=push]:checked', form).map(c => +c.value);
    if (done.length) await saveRecords(push.filter(x => done.includes(x.id)).map(x => C.pushReminder(x, o.date, o.mileage)));
    toast(`${SINGULAR[type]} saved`);
  }, {
    remove: isNew ? null : () => deleteRecords([r.id]),
    extra: push.length ? `<div class="col-12"><div class="form-label mb-1">This completes these recurring reminders</div>${push.map(x => `<div class="form-check"><input class="form-check-input" type="checkbox" name="push" value="${x.id}" id="p${x.id}"><label class="form-check-label" for="p${x.id}">${esc(x.description)}</label></div>`).join('')}</div>` : ''
  });
}
function editVehicle(v) {
  const val = v || { year: new Date().getFullYear(), make: '', model: '', plate: '', image: '', electric: false, useHours: false, purchaseDate: '', purchasePrice: '', soldDate: '', soldPrice: '', tags: [] };
  openForm(v ? 'Edit vehicle' : 'Add vehicle', [f('image', 'Photo', 'image'), f('year', 'Year', 'int', { req: 1, max: 9999 }), f('make', 'Make', 'text', { req: 1 }), f('model', 'Model', 'text', { req: 1 }), f('plate', 'License plate or other identifier'), f('electric', 'Electric vehicle', 'bool'), f('useHours', 'Track engine hours instead of distance', 'bool'),
    f('purchaseDate', 'Purchase date', 'date'), f('purchasePrice', 'Purchase price', 'num'), f('soldDate', 'Sold date', 'date'), f('soldPrice', 'Sold price', 'num')], val, async o => {
    const s = await DB.put('vehicles', o); const i = vehicles.findIndex(x => x.id === s.id); if (i < 0) vehicles.push(s); else vehicles[i] = s; toast('Vehicle saved'); keep();
  }, { remove: v ? async () => { await deleteRecords(recs(v.id).map(r => r.id)); await DB.del('vehicles', [v.id]); vehicles = vehicles.filter(x => x.id !== v.id); } : null, confirm: v ? `Delete ${vName(v)} and all ${recs(v.id).length} of its records? This cannot be undone.` : '', after: () => go('#/') });
}
const keep = () => navigator.storage?.persist?.().catch(() => {});

/* ---------- settings, backup, CSV ---------- */
function settingsPage() {
  const sel = (k, l, o) => `<div class="col-md-4"><label class="form-label mb-1" for="s-${k}">${l}</label><select class="form-select" id="s-${k}" data-cfg="${k}">${o.map(([v, t]) => `<option value="${v}" ${cfg[k] === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div>`;
  const sw = (k, l) => `<div class="form-check form-switch"><input class="form-check-input" type="checkbox" id="s-${k}" data-cfg="${k}" ${cfg[k] ? 'checked' : ''}><label class="form-check-label" for="s-${k}">${l}</label></div>`;
  const n = (k, l) => `<div class="col-6 col-md-3"><label class="form-label mb-1" for="s-${k}">${l}</label><input type="number" min="0" class="form-control" id="s-${k}" data-cfg="${k}" value="${esc(cfg[k])}"></div>`;
  const cur = ['USD', 'CAD', 'MXN', 'EUR', 'GBP', 'AUD', 'NZD', 'JPY', 'CNY', 'INR', 'BRL', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'ZAR'];
  return `<h4>Settings</h4><div class="row g-3 mb-3">${sel('theme', 'Theme', [['system', 'Match device'], ['light', 'Light'], ['dark', 'Dark']])}${sel('units', 'Units', [['us', 'Miles, US gallons, mpg'], ['uk', 'Miles, litres added, UK mpg'], ['metric', 'Kilometres, litres, l/100km']])}${sel('currency', 'Currency', cur.map(c => [c, c]))}</div>
  <p class="text-secondary small">Changing units or currency relabels your numbers. It does not convert them.</p>
  ${sw('descending', 'Newest records first')}${sw('autoOdometer', 'Add an odometer record when I add a service, repair, upgrade, fuel or inspection record')}${sw('hideZero', 'Show zero costs as ---')}${sw('threeDecimals', 'Three decimals for fuel costs')}${sw('hideSold', 'Hide sold vehicles')}
  <h5 class="mt-4">Visible tabs</h5><div class="d-flex flex-wrap gap-3">${TABS.map(([k, l]) => `<div class="form-check"><input class="form-check-input" type="checkbox" id="t-${k}" data-tab="${k}" ${cfg.tabs.includes(k) ? 'checked' : ''} ${k === 'dashboard' ? 'disabled' : ''}><label class="form-check-label" for="t-${k}">${l}</label></div>`).join('')}</div>
  <h5 class="mt-4">Reminder urgency</h5><div class="row g-3">${n('urgentDays', 'Urgent (days)')}${n('veryUrgentDays', 'Very urgent (days)')}${n('urgentDistance', 'Urgent (distance)')}${n('veryUrgentDistance', 'Very urgent (distance)')}</div>
  <h5 class="mt-4">Your data</h5><p>Everything is stored in this browser on this device. Clearing the browser's site data erases it. Use a backup to keep a copy or move to another device.${cfg.lastBackup ? ` Last backup: ${day(cfg.lastBackup)}.` : ''}</p>
  <button class="btn btn-primary me-2" data-act="backup">Download backup</button><button class="btn btn-outline-secondary" data-act="restore">Restore backup</button>
  <p class="text-secondary small mt-5">FuelLogger is a browser-only adaptation of <a href="https://github.com/hargata/lubelog">LubeLogger</a> by Hargata Softworks, MIT License.</p>`;
}
const pick = (accept, fn) => { const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.onchange = guard(async () => { if (i.files[0]) await fn(i.files[0]); }); i.click(); };
const b64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
async function backup() {
  await saveCfg({ lastBackup: C.today() });
  const files = await DB.all('files'), out = [];
  for (const x of files) out.push({ id: x.id, name: x.name, type: x.type, data: await b64(x.blob) });
  download(`fuellogger-backup-${C.today()}.json`, new Blob([JSON.stringify({ app: 'lubelogger-static', version: 1, vehicles, records, settings: cfg, files: out })], { type: 'application/json' }));
  render();
}
async function restore(file) {
  let d; try { d = JSON.parse(await file.text()); } catch { throw new Error('that is not a FuelLogger backup file.'); }
  if (d.app !== 'lubelogger-static' /* id kept from before the rename so older backups still restore */ || !Array.isArray(d.vehicles) || !Array.isArray(d.records)) throw new Error('that is not a backup from this version of FuelLogger.');
  if (vehicles.length && !confirm(`Replace everything here (${vehicles.length} vehicles, ${records.length} records) with the backup (${d.vehicles.length} vehicles, ${d.records.length} records)?`)) return;
  const okId = x => x && Number.isInteger(x.id), ids = new Set(d.vehicles.filter(okId).map(v => v.id)), isDate = s => /^\d{4}-\d\d-\d\d$/.test(s);
  const recsIn = d.records.filter(r => okId(r) && TYPES.includes(r.type) && ids.has(r.vehicleId) && (!r.date || isDate(r.date))).map(r => ({ ...r, tags: Array.isArray(r.tags) ? r.tags.map(String) : [], files: (Array.isArray(r.files) ? r.files : []).filter(okId) }));
  const files = (d.files || []).filter(okId).map(x => ({ id: x.id, name: String(x.name), type: String(x.type || ''), blob: new Blob([Uint8Array.from(atob(x.data), c => c.charCodeAt(0))], { type: String(x.type || '') }) }));
  const settings = { ...DEFAULTS }; Object.keys(DEFAULTS).forEach(k => { const v = d.settings?.[k]; if (typeof v === typeof DEFAULTS[k] && Array.isArray(v) === Array.isArray(DEFAULTS[k])) settings[k] = v; });
  if (!/^[A-Z]{3}$/.test(settings.currency)) settings.currency = 'USD'; if (!isDate(settings.lastBackup)) settings.lastBackup = '';
  await DB.replaceAll({ vehicles: d.vehicles.filter(okId), records: recsIn, files, settings }); await load(); applyTheme(); keep(); go('#/');
  const lost = d.records.length - recsIn.length; toast(`Backup restored: ${vehicles.length} vehicles, ${records.length} records${lost ? `. ${lost} damaged records were skipped` : ''}`);
}
async function csvIn(v, type, file) {
  const { records: list, errors } = C.csvToRecords(type, await file.text());
  if (errors.length) throw new Error(`nothing was imported.\n${errors.slice(0, 5).join('\n')}${errors.length > 5 ? `\n…and ${errors.length - 5} more` : ''}`);
  if (!confirm(`Import ${list.length} records into ${vName(v)} – ${TABS.find(t => t[0] === type)[1]}?${list[0].date ? `\n\nFirst row's date reads as ${C.parse(list[0].date).toLocaleDateString(undefined, { dateStyle: 'long' })}.` : ''}`)) return;
  if (type === 'odometer') { let prev = 0; list.sort((a, b) => a.date.localeCompare(b.date) || a.mileage - b.mileage).forEach(r => { if (!r.initialMileage) r.initialMileage = prev || r.mileage; prev = r.mileage; }); }
  await saveRecords(list.map(r => ({ ...r, vehicleId: v.id })));
  if (cfg.autoOdometer && ['service', 'repair', 'upgrade', 'fuel'].includes(type) && !recs(v.id, 'odometer').length) for (const r of list.slice().sort((a, b) => a.date.localeCompare(b.date))) await autoOdometer({ ...r, vehicleId: v.id });
  keep(); render(); toast(`Imported ${list.length} records`);
}
async function sample() {
  const v = await DB.put('vehicles', { year: 2019, make: 'Subaru', model: 'Outback (sample)', plate: '8ABC123', image: '', electric: false, useHours: false, purchaseDate: C.addMonths(C.today(), -14), purchasePrice: 21500, soldDate: '', soldPrice: 0, tags: [] }); vehicles.push(v);
  const ago = n => C.addDays(C.today(), -n), base = { vehicleId: v.id, tags: [], files: [], notes: '' }, list = [];
  for (let i = 0; i < 24; i++) { const g = +(11.2 + (i * 7 % 5) * .55).toFixed(2); list.push({ ...base, type: 'fuel', date: ago(350 - i * 15), mileage: 41000 + i * 335 + (i * 13 % 40), fuel: g, cost: +(g * (3.6 + (i % 6) * .12)).toFixed(2), full: i % 9 !== 4, missed: false, startSoc: 20, endSoc: 80 }); }
  list.push({ ...base, type: 'service', date: ago(320), mileage: 41700, description: 'Oil and filter change', cost: 74.5, tags: ['oil'] }, { ...base, type: 'service', date: ago(140), mileage: 45900, description: 'Oil change, tire rotation', cost: 98, tags: ['oil', 'tires'] }, { ...base, type: 'repair', date: ago(210), mileage: 44200, description: 'Replaced front wheel bearing', cost: 412.35 }, { ...base, type: 'upgrade', date: ago(95), mileage: 46900, description: 'All-weather floor mats', cost: 129.99 }, { ...base, type: 'tax', date: ago(200), description: 'Registration', cost: 286, recurring: true, every: 12, everyUnit: 'Months' },
    { ...base, type: 'odometer', date: ago(350), initialMileage: 41000, mileage: 41000 }, { ...base, type: 'odometer', date: ago(5), initialMileage: 41000, mileage: 48745 }, { ...base, type: 'plan', planType: 'service', priority: 'Critical', progress: 'Backlog', description: 'Replace brake pads', cost: 180, created: ago(10) }, { ...base, type: 'plan', planType: 'upgrade', priority: 'Low', progress: 'InProgress', description: 'Install roof rack', cost: 240, created: ago(20) },
    { ...base, type: 'note', description: 'Tire size', notes: '225/60R18 100H\nTorque: 89 lb-ft', pinned: true });
  const R = { ...blank('reminder', v), recurring: true };
  list.push({ ...R, description: 'Oil change', metric: 'Both', date: C.addDays(C.today(), 40), mileage: 48780, everyTime: 6, everyDistance: 6000 }, { ...R, description: 'Smog check', date: C.addDays(C.today(), 90), mileage: 0, everyTime: 24 }, { ...R, description: 'Renew insurance', date: ago(3), mileage: 0 });
  await saveRecords(list); go(`#/v/${v.id}/dashboard`);
}
async function openFile(id) {
  const x = await DB.get('files', id); if (!x) throw new Error('that attachment is missing.');
  const safe = /^(image\/(png|jpeg|gif|webp)|application\/pdf)$/.test(x.type); /* other types only ever download */
  if (safe) { const u = URL.createObjectURL(x.blob); if (window.open(u, '_blank')) { setTimeout(() => URL.revokeObjectURL(u), 60000); return; } }
  download(x.name, x.blob);
}

/* ---------- events ---------- */
const ACTIONS = {
  'add-vehicle': () => editVehicle(), 'edit-vehicle': e => editVehicle(vehicles.find(v => v.id === +e.dataset.id)), sample, backup, restore: () => pick('.json,application/json', restore),
  add: () => { const r = route(); editRecord(r.tab, r.v); },
  edit: e => { const r = records.find(x => x.id === +e.dataset.id); if (r) editRecord(r.type, vehicles.find(v => v.id === r.vehicleId), r); },
  sort: e => { const { v, tab } = route(), cur = filtered(v, tab).s, k = e.dataset.k; ui.sort[tab] = { k, d: cur.k === k ? -cur.d : 1 }; render(); },
  tag: e => { const { tab } = route(); ui.tags[tab] = ui.tags[tab] === e.dataset.tag ? '' : e.dataset.tag; render(); },
  done: async e => {
    const r = records.find(x => x.id === +e.dataset.id);
    if (r.recurring) { const [n] = await saveRecords([C.pushReminder(r, C.today(), maxMi(r.vehicleId))]); toast(`Next due: ${[n.metric !== 'Odometer' ? day(n.date) : '', n.metric !== 'Date' ? int(n.mileage) : ''].filter(Boolean).join(' or ')}`); }
    else { if (!confirm('Mark as done and remove this reminder?')) return; await deleteRecords([r.id]); }
    render();
  },
  print: () => window.print(), 'csv-in': () => { const { v, tab } = route(); pick('.csv,text/csv', x => csvIn(v, tab, x)); },
  'csv-out': () => { const { v, tab } = route(), l = recs(v.id, tab); if (!l.length) return toast('There are no records to export', true); download(`${vName(v)} ${tab}.csv`.replace(/[^\w .-]+/g, ''), new Blob([C.recordsToCsv(tab, l)], { type: 'text/csv' })); },
  'chk-add': () => { $('#checks').insertAdjacentHTML('beforeend', checkRow()); $('#checks').lastElementChild.querySelector('input').focus(); }, 'chk-del': e => e.closest('.chk').remove(),
  'file-open': e => openFile(+e.dataset.id), 'file-rm': e => { formFiles[e.dataset.w].splice(+e.dataset.i, 1); drawFiles(); }
};
const act = guard(async el => ACTIONS[el.dataset.act](el));
document.addEventListener('click', e => { const el = e.target.closest('[data-act]'); if (el && !e.target.closest('[data-move]')) act(el); });
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('tr[data-act], div[data-act]')) act(e.target); });
document.addEventListener('input', e => { if (e.target.id === 'q') { const { v, tab } = route(); ui.q[tab] = e.target.value; $('#tbl').innerHTML = tableBody(v, tab); $('#agg').innerHTML = badges(v, tab, filtered(v, tab).list); } });
document.addEventListener('change', guard(async e => {
  const t = e.target, k = t.dataset.cfg;
  if (t.id === 'year') { ui.year = t.value; render(); }
  else if (t.dataset.move) await movePlan(+t.dataset.move, t.value);
  else if (t.dataset.tab) await saveCfg({ tabs: TABS.map(x => x[0]).filter(x => x === t.dataset.tab ? t.checked : cfg.tabs.includes(x)) });
  else if (k) await saveCfg({ [k]: t.type === 'checkbox' ? t.checked : t.type === 'number' ? Math.max(0, Math.round(+t.value || 0)) : t.value });
}));
document.addEventListener('dragstart', e => { if (e.target.matches?.('.task')) e.dataTransfer.setData('text/plain', e.target.dataset.id); });
document.addEventListener('dragover', e => { const l = e.target.closest?.('.lane'); $$('.lane.over').forEach(x => x !== l && x.classList.remove('over')); if (l) { e.preventDefault(); l.classList.add('over'); } });
document.addEventListener('dragend', () => $$('.lane.over').forEach(x => x.classList.remove('over')));
document.addEventListener('drop', e => { const l = e.target.closest?.('.lane'); if (l) { e.preventDefault(); guard(movePlan)(+e.dataTransfer.getData('text/plain'), l.dataset.lane); } });
window.addEventListener('hashchange', () => { modal.hide(); render(); scrollTo(0, 0); });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { applyTheme(); render(); });

/* another tab changed something: reload, but never underneath an open form */
async function refresh() { staleData = false; await load(); applyTheme(); render(); }
let timer; DB.onChange(() => { clearTimeout(timer); timer = setTimeout(guard(async () => { if ($('#modal').classList.contains('show')) staleData = true; else await refresh(); }), 150); });

(async () => {
  modal = new bootstrap.Modal('#modal');
  try { await DB.open(); await load(); await rollTaxes(); }
  catch (e) { console.error(e); $('#app').innerHTML = `<div class="alert alert-danger mt-4">FuelLogger could not open its storage in this browser (${esc(e.message)}). Private windows and blocked site data can cause this.</div>`; return; }
  applyTheme(); render();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
