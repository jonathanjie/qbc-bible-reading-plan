// Everything personal lives in this phone's IndexedDB: journal entries, marks and settings.
const DB = 'bible2027', V = 1;
let dbp;
function open() {
  return dbp ??= new Promise((ok, no) => {
    const r = indexedDB.open(DB, V);
    r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('entries', { keyPath: 'id' }); };
    r.onsuccess = () => { const d = r.result; d.onversionchange = () => { d.close(); dbp = null; }; d.onclose = () => { dbp = null; }; ok(d); };
    r.onerror = () => { dbp = null; no(r.error); };
  });
}
async function tx(stores, mode, fn) {
  const t = (await open()).transaction(stores, mode);
  return new Promise((ok, no) => {
    let out; const r = fn(t); if (r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => ok(out); t.onerror = t.onabort = () => no(t.error || new Error('storage'));
  });
}
export const get = k => tx('kv', 'readonly', t => t.objectStore('kv').get(k));
export const set = (k, v) => tx('kv', 'readwrite', t => { t.objectStore('kv').put(v, k); });
// Changes a stored value in one transaction, so two open copies of the app, or a sync, never undo each other
export async function mod(k, fn) {
  const t = (await open()).transaction('kv', 'readwrite'), s = t.objectStore('kv');
  return new Promise((ok, no) => { let out; const r = s.get(k); r.onsuccess = () => { out = fn(r.result); s.put(out, k); }; t.oncomplete = () => ok(out); t.onerror = t.onabort = () => no(t.error || new Error('storage')); });
}
export const del = k => tx('kv', 'readwrite', t => { t.objectStore('kv').delete(k); });
export const entries = async () => (await tx('entries', 'readonly', t => t.objectStore('entries').getAll())).sort((a, b) => a.d < b.d ? 1 : a.d > b.d ? -1 : b.c - a.c);
export const putEntry = e => tx('entries', 'readwrite', t => { t.objectStore('entries').put(e); });
export const delEntry = id => tx('entries', 'readwrite', t => { t.objectStore('entries').delete(id); });
export const wipe = () => tx(['kv', 'entries'], 'readwrite', t => { t.objectStore('kv').clear(); t.objectStore('entries').clear(); });

export const backup = async ticks => JSON.stringify({ app: 'bible-in-a-year-2027', format: 1, made: new Date().toISOString(), entries: await entries(), ticks }, null, 1);
// Checks a backup file fully before anything is written. Returns null if it isn't one of ours.
export function readBackup(text) {
  let b; try { b = JSON.parse(text); } catch { return null; }
  if (b?.app !== 'bible-in-a-year-2027' || b.format !== 1 || !Array.isArray(b.entries)) return null;
  const str = (v, n) => typeof v === 'string' && v.length <= n;
  const list = b.entries.filter(e => e && str(e.id, 80) && /^2027-\d\d-\d\d$/.test(e.d) && str(e.text, 200000) && Number.isFinite(e.c) && Number.isFinite(e.u))
    .map(e => ({ id: e.id, d: e.d, k: e.k === 'week' ? 'week' : 'day', text: e.text, c: e.c, u: e.u }));
  if (list.length !== b.entries.length) return null;
  const ticks = {};
  for (const [d, v] of Object.entries(b.ticks || {})) if (/^2027-\d\d-\d\d$/.test(d) && Array.isArray(v)) ticks[d] = v.filter(i => Number.isInteger(i) && i >= 0 && i < 8);
  return { entries: list, ticks };
}
// Adds to what is here; where both have an entry, the later edit stays
export async function restore(b) {
  let n = 0;
  const r = await change(a => {
    const have = new Map(a.entries.map(e => [e.id, e])), put = b.entries.filter(e => !have.has(e.id) || have.get(e.id).u < e.u), ticks = { ...a.ticks }; n = put.length;
    for (const [d, v] of Object.entries(b.ticks)) ticks[d] = [...new Set([...(ticks[d] || []), ...v])].sort();
    return { ...a, ticks, put, del: [] };
  });
  return { n, ticks: r.ticks };
}

// For syncing: everything at once, and a change to everything in one transaction, so a tap at the same moment is never lost
export const all = async () => { const [settings, ticks, es] = await Promise.all([get('settings'), get('ticks'), entries()]); return { settings: settings || {}, ticks: ticks || {}, entries: es }; };
export async function change(fn) {
  const t = (await open()).transaction(['kv', 'entries'], 'readwrite'), kv = t.objectStore('kv'), es = t.objectStore('entries');
  return new Promise((ok, no) => {
    let out = null; const q = [kv.get('settings'), kv.get('ticks'), kv.get('sync'), es.getAll()];
    q[3].onsuccess = () => {
      try {
        out = fn({ settings: q[0].result || {}, ticks: q[1].result || {}, state: q[2].result, entries: q[3].result }); if (!out) return;
        kv.put(out.settings, 'settings'); kv.put(out.ticks, 'ticks'); kv.put(out.state, 'sync');
        for (const e of out.put) es.put(e); for (const id of out.del) es.delete(id);
      } catch (e) { t.abort(); no(e); }
    };
    t.oncomplete = () => ok(out); t.onerror = t.onabort = () => no(t.error || new Error('storage'));
  });
}
