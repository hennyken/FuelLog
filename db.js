/* IndexedDB storage. Records are mirrored in memory; attachments are read on demand. */
const DB = (() => {
  /* keep this name: changing it would hide records people already saved */
  const NAME = 'lubelogger-static', STORES = ['vehicles', 'records', 'files', 'settings'];
  let db; const chan = 'BroadcastChannel' in window ? new BroadcastChannel(NAME) : null;
  const wrap = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const open = async () => {
    const r = indexedDB.open(NAME, 1);
    r.onupgradeneeded = () => STORES.forEach(s => r.result.createObjectStore(s, s === 'settings' ? {} : { keyPath: 'id', autoIncrement: true }));
    db = await wrap(r);
  };
  /* one transaction; resolves only once it has committed */
  const write = (stores, fn) => new Promise((ok, no) => {
    const t = db.transaction(stores, 'readwrite'); let out;
    t.oncomplete = () => { chan && chan.postMessage('changed'); ok(out); };
    t.onerror = t.onabort = () => no(t.error || new Error('Storage write failed'));
    out = fn(t);
  });
  const all = s => wrap(db.transaction(s).objectStore(s).getAll());
  const get = (s, k) => wrap(db.transaction(s).objectStore(s).get(k));
  const strip = o => { o = Object.assign({}, o); if (o.id === undefined) delete o.id; return o; };
  const putMany = async (s, list) => {
    const out = list.map(strip);
    await write([s], t => out.forEach(o => { const r = t.objectStore(s).put(o); r.onsuccess = () => { o.id = r.result; }; }));
    return out;
  };
  const put = async (s, o) => (await putMany(s, [o]))[0];
  const del = (s, ids) => write([s], t => ids.forEach(i => t.objectStore(s).delete(i)));
  const setSettings = v => write(['settings'], t => { t.objectStore('settings').put(v, 'user'); });
  const replaceAll = d => write(STORES, t => {
    STORES.forEach(s => t.objectStore(s).clear());
    ['vehicles', 'records', 'files'].forEach(s => d[s].forEach(o => t.objectStore(s).put(o)));
    t.objectStore('settings').put(d.settings, 'user');
  });
  return { open, all, get, put, putMany, del, setSettings, replaceAll, onChange: f => { if (chan) chan.onmessage = f; } };
})();
