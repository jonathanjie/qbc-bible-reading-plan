// Keeps one person's journal, marks and settings the same on all their phones.
// Everything is encrypted here first. One 128-bit secret makes both the key and the name of the online copy; the server sees neither
// the secret nor the contents. The secret is kept inside a passkey (as its user handle), so Face ID or a fingerprint brings it
// to the next phone, or it can be carried by hand as a code.
const A = '23456789ABCDEFGHJKMNPQRSTUVWXYZ', te = new TextEncoder(), td = new TextDecoder();
export const KEYS = ['lang', 'version', 'dest', 'size', 'theme', 'group']; // settings that follow the person; reminders stay with the phone

// ---- the secret, as bytes and as a code of 7 groups of 4, the last two being a check (by a prime, so any one wrong character shows)
export const newSecret = () => crypto.getRandomValues(new Uint8Array(16));
export function toCode(b) {
  let n = 0n, s = ''; for (const x of b) n = n * 256n + BigInt(x);
  const check = n % 953n; let m = n;
  for (let i = 0; i < 26; i++) { s = A[Number(m % 31n)] + s; m /= 31n; }
  return (s + A[Number(check / 31n)] + A[Number(check % 31n)]).match(/.{4}/g).join('-');
}
export function fromCode(text) {
  const up = text.toUpperCase(), s = (up.match(/(?:[0-9A-Z]{4}-){6}[0-9A-Z]{4}/)?.[0] || up).replace(/[^0-9A-Z]/g, ''); if (s.length !== 28) return null;
  let n = 0n; for (const c of s.slice(0, 26)) { const i = A.indexOf(c); if (i < 0) return null; n = n * 31n + BigInt(i); }
  if (n >= 1n << 128n || A[Number(n % 953n / 31n)] + A[Number(n % 953n % 31n)] !== s.slice(26)) return null;
  const b = new Uint8Array(16); for (let i = 15; i >= 0; i--) { b[i] = Number(n & 255n); n >>= 8n; } return b;
}
const b64 = b => { let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const un64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
export async function keys(secret) {
  const k = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits', 'deriveKey']);
  const p = info => ({ name: 'HKDF', hash: 'SHA-256', salt: te.encode('bible-in-a-year-2027'), info: te.encode(info) });
  const [auth, enc, mac] = await Promise.all([crypto.subtle.deriveBits(p('auth'), k, 256), crypto.subtle.deriveKey(p('data'), k, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
    crypto.subtle.deriveKey(p('names'), k, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign'])]);
  return {
    token: b64(new Uint8Array(auth)),
    row: async name => b64(new Uint8Array(await crypto.subtle.sign('HMAC', mac, te.encode(name)))).slice(0, 22),
    async seal(id, v) { const iv = crypto.getRandomValues(new Uint8Array(12)), c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(id) }, enc, te.encode(JSON.stringify(v)))), o = new Uint8Array(12 + c.length); o.set(iv); o.set(c, 12); return b64(o); },
    async open(id, s) { const b = un64(s); return JSON.parse(td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12), additionalData: te.encode(id) }, enc, b.subarray(12)))); },
  };
}

// ---- passkey. Only used to carry the secret, so there is nothing for a server to check.
export const canPasskey = () => !!(window.PublicKeyCredential && navigator.credentials?.create);
export async function savePasskey(secret, label) {
  const c = await navigator.credentials.create({ publicKey: {
    rp: { name: 'Bible in 1 Year 2027' }, user: { id: secret, name: label, displayName: label }, challenge: crypto.getRandomValues(new Uint8Array(32)),
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' }, timeout: 120000,
  } });
  return c.id;
}
export async function readPasskey() {
  const c = await navigator.credentials.get({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), userVerification: 'required', timeout: 120000 } });
  const h = c?.response.userHandle; if (h?.byteLength !== 16) throw new Error('handle'); return new Uint8Array(h);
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
export const fresh = secret => ({ code: toCode(secret), since: 0, seqs: {}, base: { s: null, t: null, e: {} }, sent: {}, last: 0 });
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
  const k = await keys(fromCode(st.code)), code = st.code;
  for (let round = 0; round < 60; round++) {
    const now = await store.read(), list = dirty(st, now), puts = []; let size = 0;
    for (const [name, v] of list) {
      const id = await k.row(name), ct = await k.seal(id, { name, v });
      if (puts.length && (size + ct.length > 1_000_000 || puts.length >= 40)) break;
      size += ct.length; puts.push({ id, base: st.seqs[id] || 0, ct, name, v });
    }
    if (puts.length && !await store.change(a => { if (a.state?.code !== code || a.state.off) return null; st = a.state; for (const p of puts) noteSent(st, p.name, p.v); return { ...a, put: [], del: [] }; })) return null;
    const r = await send({ since: st.since, create: !st.made, put: puts.map(({ id, base, ct }) => ({ id, base, ct })) }, k.token);
    const ok = new Map(r.ok.map(x => [x.id, x.seq])), rows = [];
    if (!pushOnly) for (const x of r.rows) if (x.ct && st.seqs[x.id] !== x.seq) { const o = await k.open(x.id, x.ct).catch(() => null); if (o && typeof o.name === 'string' && await k.row(o.name) === x.id) rows.push({ id: x.id, seq: x.seq, ...o }); }
    let hold = pushOnly;
    const done = await store.change(all => {
      if (all.state?.code !== code || all.state.off) return null; // turned off meanwhile
      st = all.state;
      // The online copy was deleted and started again by another phone: what was agreed with the old one no longer counts
      if (st.copy && st.copy !== r.copy) { st = { ...fresh(fromCode(code)), pass: st.pass, made: true, copy: r.copy }; return { ...all, state: st, put: [], del: [] }; }
      st.made = true; st.copy = r.copy; st.last = Date.now();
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
