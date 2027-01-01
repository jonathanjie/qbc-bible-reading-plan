// Keeps one person's journal, marks and settings the same on all their phones, through an account (email and password).
// The server keeps the contents as plain JSON.
const te = new TextEncoder();
export const KEYS = ['lang', 'version', 'dest', 'size', 'theme', 'group']; // settings that follow the person; reminders stay with the phone

export const cleanEmail = s => s.trim().toLowerCase();
// What is sent in place of the password: slow to make, so a stolen database can't be searched for passwords quickly
export async function passKey(email, password) {
  const k = await crypto.subtle.importKey('raw', te.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const b = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: te.encode('bible-in-a-year-2027:' + cleanEmail(email)), iterations: 600000 }, k, 256));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
// Row names online: 'settings', 'ticks' and 'entry-<id>'; 's', 't' and 'e<id>' in here
const rowId = n => n === 's' ? 'settings' : n === 't' ? 'ticks' : 'entry-' + n.slice(1);
const rowName = id => id === 'settings' ? 's' : id === 'ticks' ? 't' : id.startsWith('entry-') ? 'e' + id.slice(6) : null;
// A row's contents, or undefined if they aren't what the name says. A deleted entry is null.
function unpack(name, data) {
  let v; try { v = JSON.parse(data); } catch { return undefined; }
  if (name[0] === 'e') return v === null || (okEntry(v) && v.id === name.slice(1)) ? v : undefined;
  if (!v || typeof v !== 'object' || Array.isArray(v) || (name === 't' && !Object.values(v).every(Array.isArray))) return undefined;
  return v;
}

// ---- passkey: signs in on a new phone without typing. The server keeps only its public half.
const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const un64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
export const canPasskey = () => !!(window.PublicKeyCredential && navigator.credentials?.create);
export async function makePasskey(account, email) {
  const c = await navigator.credentials.create({ publicKey: {
    rp: { name: 'Bible in 1 Year 2027' }, user: { id: te.encode(account), name: email, displayName: email }, challenge: crypto.getRandomValues(new Uint8Array(32)),
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' }, timeout: 120000,
  } });
  return { id: c.id, pub: b64(c.response.getPublicKey()), alg: c.response.getPublicKeyAlgorithm() };
}
export async function usePasskey(challenge) {
  const c = await navigator.credentials.get({ publicKey: { challenge: un64(challenge), userVerification: 'required', timeout: 120000 } }), a = c.response;
  return { id: c.id, data: b64(a.clientDataJSON), auth: b64(a.authenticatorData), sig: b64(a.signature) };
}

// ---- merging. `base` is what this phone and the online copy last agreed on, which shows who changed what since.
const canon = v => JSON.stringify(v, (_, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a < b ? -1 : 1)) : x);
export const same = (a, b) => canon(a) === canon(b);
export const mine = s => Object.fromEntries(KEYS.map(k => [k, s[k] ?? null]));
export function mergeTicks(base = {}, here, there) {
  const o = {};
  for (const d of new Set([...Object.keys(here), ...Object.keys(there)])) {
    const b = base[d] || [], h = here[d] || [], t = there[d] || [];
    const v = [...new Set([...h, ...t])].filter(i => !(b.includes(i) && (!h.includes(i) || !t.includes(i)))).sort((x, y) => x - y);
    if (v.length) o[d] = v;
  }
  return o;
}
export function mergeSettings(base, here, there) {
  const o = {}; for (const k of KEYS) o[k] = !(k in there) || (!base && there[k] === null) ? here[k] : base && there[k] === base[k] ? here[k] : there[k]; return o;
}
// What to do with an entry from the online copy: {put}, {del}, {copy} (keep this phone's text as a second entry), or nothing
export function mergeEntry(baseU, here, there) {
  const changed = here ? here.u !== baseU : false;
  if (there && there.u === baseU) return {}; // nothing new there
  if (!there) return here && !changed ? { del: true } : {};
  if (!here || !changed || there.text.includes(here.text)) return { put: there };
  if (here.text.includes(there.text)) return {};
  return { put: there, copy: here };
}
const okEntry = e => e && typeof e.id === 'string' && /^2027-\d\d-\d\d$/.test(e.d) && typeof e.text === 'string' && Number.isFinite(e.c) && Number.isFinite(e.u);

// Names of what has changed here since the last agreement
export function dirty(st, now) {
  const o = [], b = st.base;
  if (!same(mine(now.settings), b.s)) o.push(['s', mine(now.settings)]);
  if (!same(now.ticks, b.t ?? {})) o.push(['t', now.ticks]);
  const here = new Set();
  for (const e of now.entries) { here.add(e.id); if (b.e[e.id] !== e.u) o.push(['e' + e.id, e]); }
  for (const [id, u] of Object.entries(b.e)) if (u !== null && !here.has(id)) o.push(['e' + id, null]);
  return o;
}
export const fresh = ({ id, email, token, passkey }) => ({ account: id, email, token, passkey: !!passkey, since: 0, seqs: {}, base: { s: null, t: null, e: {} }, sent: {}, last: 0 });
// What was sent but maybe never answered. If it comes back, it is this phone's own earlier version, not someone else's edit.
const brief = (name, v) => name[0] === 'e' ? v ? v.u : null : v;
const noteSent = (st, name, v) => { const x = brief(name, v), l = (st.sent[name] || []).filter(y => !same(x, y)); st.sent[name] = [...l, x].slice(-12); };
const agree = (b, name, v) => { if (name === 's') b.s = v; else if (name === 't') b.t = v; else b.e[name.slice(1)] = v ? v.u : null; };

// Takes rows from the online copy into `now` ({settings, ticks, entries}); returns what to write
export function take(st, now, rows) {
  const put = new Map(), del = new Set(), here = new Map(now.entries.map(e => [e.id, e])); let { settings, ticks } = now;
  for (const { id, seq, name, v } of rows) {
    st.seqs[id] = seq;
    if (st.sent[name]?.some(x => same(x, brief(name, v)))) agree(st.base, name, v);
    if (name === 's' && v) settings = { ...settings, ...mergeSettings(st.base.s, mine(settings), v) };
    else if (name === 't' && v) ticks = mergeTicks(st.base.t ?? {}, ticks, v);
    else if (name[0] === 'e' && (v === null || (okEntry(v) && v.id === name.slice(1)))) {
      const eid = name.slice(1), r = mergeEntry(st.base.e[eid], here.get(eid), v);
      if (r.copy) { const c = { ...r.copy, id: crypto.randomUUID() }; put.set(c.id, c); here.set(c.id, c); }
      if (r.put) { put.set(eid, r.put); del.delete(eid); here.set(eid, r.put); }
      if (r.del) { del.add(eid); put.delete(eid); here.delete(eid); }
    } else continue;
    agree(st.base, name, v); delete st.sent[name];
  }
  return { settings, ticks, put: [...put.values()], del: [...del] };
}

// One full pass. `store.change(fn)` runs fn on everything stored, in one transaction; `send` posts to the server.
// With pushOnly (someone is writing), nothing on this phone is changed.
export async function run({ store, send, pushOnly = false, busy = () => false }) {
  let st = await store.state(); if (!st || st.off) return null;
  const account = st.account;
  for (let round = 0; round < 60; round++) {
    const now = await store.read(), list = dirty(st, now), puts = []; let size = 0;
    for (const [name, v] of list) {
      const id = rowId(name), data = JSON.stringify(v);
      if (puts.length && (size + data.length > 1_000_000 || puts.length >= 40)) break;
      size += data.length; puts.push({ id, base: st.seqs[id] || 0, data, name, v });
    }
    if (puts.length && !await store.change(a => { if (a.state?.account !== account || a.state.off) return null; st = a.state; for (const p of puts) noteSent(st, p.name, p.v); return { ...a, put: [], del: [] }; })) return null;
    const r = await send({ since: st.since, put: puts.map(({ id, base, data }) => ({ id, base, data })) }, st.token);
    const ok = new Map(r.ok.map(x => [x.id, x.seq])), rows = [];
    if (!pushOnly) for (const x of r.rows) if (x.data && st.seqs[x.id] !== x.seq) { const name = rowName(x.id), v = name ? unpack(name, x.data) : undefined; if (v !== undefined) rows.push({ id: x.id, seq: x.seq, name, v }); }
    let hold = pushOnly;
    const done = await store.change(all => {
      if (all.state?.account !== account || all.state.off) return null; // turned off meanwhile
      st = all.state;
      st.last = Date.now();
      for (const p of puts) if (ok.has(p.id)) { st.seqs[p.id] = ok.get(p.id); agree(st.base, p.name, p.v); delete st.sent[p.name]; }
      if (rows.length && busy()) hold = true; // writing started meanwhile; take the rows next time
      if (hold) return { ...all, state: st, put: [], del: [] };
      const w = take(st, all, rows);
      if (r.rows.length) st.since = r.rows.at(-1).seq;
      return { ...w, state: st };
    });
    if (!done) return null;
    if (hold || (!r.more && !dirty(st, await store.read()).length)) return { state: st };
  }
  throw new Error('sync did not settle');
}
