// Server for the two things a phone can't do alone: the shared group shelf and the daily reminder.
// Journals, marks and recordings never come here.
import { BOOKS } from './books.js';
import { nextAt, sendPush, pushHostOk } from './push.js';

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS groups (code TEXT PRIMARY KEY, created INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS chapters (code TEXT NOT NULL, b TEXT NOT NULL, c INTEGER NOT NULL, PRIMARY KEY (code, b, c)) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS subs (endpoint TEXT PRIMARY KEY, tz TEXT NOT NULL, minute INTEGER NOT NULL, next_at INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS subs_next ON subs (next_at)',
];
const MAX_GROUPS = 500, MAX_GROUPS_PER_DAY = 40, MAX_SUBS = 5000, MAX_BODY = 20000;
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // no 0/O, 1/I/L
const CODE = /^[2-9A-HJKMNP-Z]{10}$/;
let ready; // one per isolate
const ensure = db => (ready ??= db.batch(SCHEMA.map(s => db.prepare(s))).catch(e => { ready = undefined; throw e; }));

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
});
const fail = (status, error) => json({ error }, status);

async function body(req) {
  if (!(req.headers.get('content-type') || '').startsWith('application/json')) return null;
  const t = await req.text();
  if (t.length > MAX_BODY) return null;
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

export async function tick(env, now = Date.now(), send = sendPush) {
  await ensure(env.DB);
  const { results } = await env.DB.prepare('SELECT endpoint, tz, minute FROM subs WHERE next_at <= ? ORDER BY next_at LIMIT 40').bind(now).all();
  let sent = 0, gone = 0, failed = 0;
  for (const s of results) {
    // Move the time on first, so an overlapping run can't send twice. A failed send waits for the next day.
    const moved = await env.DB.prepare('UPDATE subs SET next_at = ? WHERE endpoint = ? AND next_at <= ?').bind(nextAt(s.tz, s.minute, now), s.endpoint, now).run();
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
  if (path === '/api/config' && m === 'GET') return json({ push: pushOn ? env.VAPID_PUBLIC : null, group: !!env.DB });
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
    let next; try { next = nextAt(b.tz, b.minute, Date.now()); } catch { return fail(400, 'tz'); }
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM subs').first();
    if (n.n >= MAX_SUBS) return fail(429, 'limit');
    await env.DB.prepare('INSERT INTO subs (endpoint, tz, minute, next_at) VALUES (?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET tz = excluded.tz, minute = excluded.minute, next_at = excluded.next_at').bind(b.endpoint, b.tz, b.minute, next).run();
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
