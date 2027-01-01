// Server for what a phone can't do alone: the shared group shelf, the daily reminder, and syncing between one person's phones.
// Synced journals arrive already encrypted, and the key never comes here. Recordings never leave the phone.
import { BOOKS } from './books.js';
import { nextAt, sendPush, pushHostOk } from './push.js';

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS groups (code TEXT PRIMARY KEY, created INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS chapters (code TEXT NOT NULL, b TEXT NOT NULL, c INTEGER NOT NULL, PRIMARY KEY (code, b, c)) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS subs (endpoint TEXT PRIMARY KEY, tz TEXT NOT NULL, minute INTEGER NOT NULL, days INTEGER NOT NULL, next_at INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS vaults (id TEXT PRIMARY KEY, seq INTEGER NOT NULL, created INTEGER NOT NULL, size INTEGER NOT NULL DEFAULT 0)',
  'CREATE TABLE IF NOT EXISTS items (v TEXT NOT NULL, id TEXT NOT NULL, seq INTEGER NOT NULL, ct TEXT NOT NULL, PRIMARY KEY (v, id))',
  'CREATE INDEX IF NOT EXISTS items_seq ON items (v, seq)',
  'CREATE INDEX IF NOT EXISTS subs_next ON subs (next_at)',
];
const MAX_GROUPS = 500, MAX_GROUPS_PER_DAY = 40, MAX_SUBS = 5000, MAX_BODY = 20000;
const MAX_VAULTS = 5000, MAX_VAULTS_PER_DAY = 1000, MAX_ITEMS = 3000, MAX_VAULT_CHARS = 10_000_000, MAX_ALL_CHARS = 6_000_000_000, MAX_ITEM = 1_100_000, MAX_SYNC_BODY = 2_300_000, PAGE = 2_000_000;
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // no 0/O, 1/I/L
const CODE = /^[2-9A-HJKMNP-Z]{10}$/;
const ready = new WeakMap(); // once per database in each isolate
const ensure = db => { if (!ready.has(db)) ready.set(db, db.batch(SCHEMA.map(s => db.prepare(s))).catch(e => { ready.delete(db); throw e; })); return ready.get(db); };

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
});
const fail = (status, error) => json({ error }, status);

async function body(req, max = MAX_BODY) {
  if (!(req.headers.get('content-type') || '').startsWith('application/json')) return null;
  if (+req.headers.get('content-length') > max * 3) return null;
  const t = await req.text();
  if (t.length > max) return null;
  try { const v = JSON.parse(t); return v && typeof v === 'object' ? v : null; } catch { return null; }
}
const newCode = () => {
  let s = '';
  while (s.length < 10) for (const n of crypto.getRandomValues(new Uint8Array(16))) if (n < 248 && s.length < 10) s += ALPHABET[n % 31];
  return s;
};
async function same(a, b) { // constant-time compare
  const h = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([h(a), h(b)]);
  let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

async function shelf(db, code) {
  const { results } = await db.prepare('SELECT b, c FROM chapters WHERE code = ? ORDER BY b, c').bind(code).all();
  const ch = {};
  for (const r of results) (ch[r.b] ??= []).push(r.c);
  return { code, ch };
}

// One person's encrypted copy. The bearer token both names and opens it; only its hash is stored.
async function sync(req, env) {
  const db = env.DB, token = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
  if (!/^[\w-]{43}$/.test(token)) return fail(401, 'auth');
  const v = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))].map(x => x.toString(16).padStart(2, '0')).join('');
  if (req.method === 'DELETE') { await db.batch([db.prepare('DELETE FROM items WHERE v = ?').bind(v), db.prepare('DELETE FROM vaults WHERE id = ?').bind(v)]); return json({ ok: true }); }
  if (req.method !== 'POST') return fail(405, 'method');
  const b = await body(req, MAX_SYNC_BODY), put = b?.put;
  if (!b || !Number.isInteger(b.since) || b.since < 0 || !Array.isArray(put) || put.length > 40) return fail(400, 'sync');
  for (const p of put) if (!p || !/^[\w-]{22}$/.test(p.id) || !Number.isInteger(p.base) || p.base < 0 || typeof p.ct !== 'string' || !/^[\w-]+$/.test(p.ct) || p.ct.length > MAX_ITEM) return fail(400, 'item');
  if (new Set(put.map(p => p.id)).size !== put.length) return fail(400, 'item');
  let copy = (await db.prepare('SELECT created FROM vaults WHERE id = ?').bind(v).first())?.created;
  if (!copy) {
    if (b.create !== true || !put.length) return fail(404, 'no-copy');
    const now = Date.now(), n = await db.prepare('SELECT COUNT(*) AS total, COALESCE(SUM(created > ?), 0) AS day FROM vaults').bind(now - 864e5).first();
    if (n.total >= MAX_VAULTS || n.day >= MAX_VAULTS_PER_DAY) return fail(429, 'limit');
    await db.prepare('INSERT OR IGNORE INTO vaults (id, seq, created) VALUES (?, 0, ?)').bind(v, now).run();
    copy = (await db.prepare('SELECT created FROM vaults WHERE id = ?').bind(v).first())?.created;
  }
  const ok = [];
  if (put.length) {
    const size = await db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(length(ct)), 0) AS c, (SELECT SUM(size) FROM vaults) AS every FROM items WHERE v = ?').bind(v).first(), adding = put.reduce((a, p) => a + p.ct.length, 0);
    if (size.n + put.length > MAX_ITEMS || size.c + adding > MAX_VAULT_CHARS || size.every + adding > MAX_ALL_CHARS) return fail(413, 'full');
    // A batch is one transaction. Each item is written only if it is still as this phone last saw it; otherwise the phone merges and tries again.
    const res = await db.batch([db.prepare('UPDATE vaults SET seq = seq + ?, size = ? WHERE id = ?').bind(put.length, size.c + adding, v), ...put.map((p, i) => db.prepare(
      'INSERT INTO items (v, id, seq, ct) SELECT ?1, ?2, seq - ?3, ?4 FROM vaults WHERE id = ?1 ON CONFLICT (v, id) DO UPDATE SET seq = excluded.seq, ct = excluded.ct WHERE items.seq = ?5 RETURNING id, seq').bind(v, p.id, put.length - 1 - i, p.ct, p.base))]);
    for (const r of res.slice(1)) for (const x of r.results) ok.push({ id: x.id, seq: x.seq });
  }
  const { results } = await db.prepare('SELECT id, seq, length(ct) AS n FROM items WHERE v = ? AND seq > ? ORDER BY seq LIMIT 101').bind(v, b.since).all();
  const own = new Map(ok.map(x => [x.id, x.seq])), page = []; let n = 0;
  for (const x of results) { const c = own.get(x.id) === x.seq ? 0 : x.n; if (page.length === 100 || (page.length && n + c > PAGE)) break; n += c; page.push(x); }
  let rows = [];
  if (page.length) rows = (await db.prepare('SELECT id, seq, ct FROM items WHERE v = ? AND seq > ? AND seq <= ? ORDER BY seq').bind(v, b.since, page.at(-1).seq).all()).results;
  return json({ copy, ok, rows: rows.map(x => own.get(x.id) === x.seq ? { id: x.id, seq: x.seq } : x), more: page.length < results.length });
}

export async function tick(env, now = Date.now(), send = sendPush) {
  await ensure(env.DB);
  const { results } = await env.DB.prepare('SELECT endpoint, tz, minute, days FROM subs WHERE next_at <= ? ORDER BY next_at LIMIT 40').bind(now).all();
  let sent = 0, gone = 0, failed = 0;
  for (const s of results) {
    // Move the time on first, so an overlapping run can't send twice. A failed send waits for the next day.
    const moved = await env.DB.prepare('UPDATE subs SET next_at = ? WHERE endpoint = ? AND next_at <= ?').bind(nextAt(s.tz, s.minute, now, s.days), s.endpoint, now).run();
    if (!moved.meta.changes) continue;
    try {
      const status = await send(env, s.endpoint);
      if (status === 404 || status === 410) { await env.DB.prepare('DELETE FROM subs WHERE endpoint = ?').bind(s.endpoint).run(); gone++; }
      else if (status >= 200 && status < 300) sent++;
      else { failed++; console.warn('push status', status); }
    } catch (e) { failed++; console.warn('push failed', String(e)); }
  }
  return { due: results.length, sent, gone, failed };
}

async function api(req, env, url) {
  const path = url.pathname, m = req.method;
  const pushOn = !!(env.VAPID_PUBLIC && env.VAPID_PRIVATE && env.DB);
  if (path === '/api/config' && m === 'GET') return json({ push: pushOn ? env.VAPID_PUBLIC : null, group: !!env.DB, sync: !!env.DB });
  if (!env.DB) return fail(503, 'no-database');

  if (path === '/api/tick') {
    if (m !== 'POST') return fail(405, 'method');
    const given = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
    if (!env.CRON_SECRET || !(await same(given, env.CRON_SECRET))) return fail(401, 'auth');
    return json(await tick(env));
  }
  if (m !== 'GET') { // other sites may not write on a visitor's behalf
    const o = req.headers.get('origin');
    if (o && o !== url.origin) return fail(403, 'origin');
  }
  await ensure(env.DB);
  if (path === '/api/sync') return sync(req, env);

  if (path === '/api/group' && m === 'POST') {
    const now = Date.now();
    const n = await env.DB.prepare('SELECT COUNT(*) AS total, COALESCE(SUM(created > ?), 0) AS day FROM groups').bind(now - 864e5).first();
    if (n.total >= MAX_GROUPS || n.day >= MAX_GROUPS_PER_DAY) return fail(429, 'limit');
    const code = newCode();
    await env.DB.prepare('INSERT INTO groups (code, created) VALUES (?, ?)').bind(code, now).run();
    return json({ code, ch: {} }, 201);
  }
  const g = path.match(/^\/api\/group\/([^/]+)$/);
  if (g) {
    const code = g[1].toUpperCase();
    if (!CODE.test(code) || !(await env.DB.prepare('SELECT 1 FROM groups WHERE code = ?').bind(code).first())) return fail(404, 'group');
    if (m === 'GET') return json(await shelf(env.DB, code));
    if (m === 'POST') {
      const add = (await body(req))?.add;
      if (!Array.isArray(add) || !add.length || add.length > 1189) return fail(400, 'chapters');
      for (const x of add) if (!Array.isArray(x) || !Object.hasOwn(BOOKS, x[0]) || !Number.isInteger(x[1]) || x[1] < 1 || x[1] > BOOKS[x[0]]) return fail(400, 'chapters');
      const rows = [];
      for (let i = 0; i < add.length; i += 30) { // D1 allows 100 bound values a statement
        const part = add.slice(i, i + 30);
        rows.push(env.DB.prepare(`INSERT OR IGNORE INTO chapters (code, b, c) VALUES ${part.map(() => '(?,?,?)').join(',')}`).bind(...part.flatMap(x => [code, x[0], x[1]])));
      }
      await env.DB.batch(rows);
      return json(await shelf(env.DB, code));
    }
    return fail(405, 'method');
  }

  if (path === '/api/push') {
    const b = await body(req);
    if (!b || typeof b.endpoint !== 'string' || b.endpoint.length > 1000) return fail(400, 'endpoint');
    if (m === 'DELETE') { await env.DB.prepare('DELETE FROM subs WHERE endpoint = ?').bind(b.endpoint).run(); return json({ ok: true }); }
    if (m !== 'POST') return fail(405, 'method');
    if (!pushOn) return fail(503, 'push');
    if (!pushHostOk(b.endpoint)) return fail(400, 'endpoint');
    if (!Number.isInteger(b.minute) || b.minute < 0 || b.minute > 1439) return fail(400, 'minute');
    if (!Number.isInteger(b.days) || b.days < 1 || b.days > 127) return fail(400, 'days');
    let next; try { next = nextAt(b.tz, b.minute, Date.now(), b.days); } catch { return fail(400, 'tz'); }
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM subs').first();
    if (n.n >= MAX_SUBS) return fail(429, 'limit');
    await env.DB.prepare('INSERT INTO subs (endpoint, tz, minute, days, next_at) VALUES (?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET tz = excluded.tz, minute = excluded.minute, days = excluded.days, next_at = excluded.next_at').bind(b.endpoint, b.tz, b.minute, b.days, next).run();
    return json({ ok: true });
  }
  return fail(404, 'not-found');
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      try { return await api(req, env, url); } catch (e) { console.error(e); return fail(500, 'server'); }
    }
    if (!env.ASSETS) return new Response('Not found', { status: 404 });
    return env.ASSETS.fetch(req);
  },
  async scheduled(_event, env) { if (env.DB && env.VAPID_PRIVATE) await tick(env); },
};
