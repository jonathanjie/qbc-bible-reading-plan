import { test } from 'node:test'; import assert from 'node:assert/strict'; import { d1 } from './d1.mjs'; import worker from '../worker/index.js'; import * as Sy from '../public/js/sync.js';
const post = env => async (b, token, method = 'POST') => { const r = await worker.fetch(new Request('https://app.test/api/sync', { method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: method === 'POST' ? JSON.stringify(b) : undefined }), env), j = await r.json(); if (!r.ok) throw Object.assign(new Error(j.error), { status: r.status }); return j; };
const clone = x => structuredClone(x);
let count = 0; // a new account on this server
const join = async DB => { const r = await worker.fetch(new Request('https://app.test/api/account/new', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: `p${count++}@example.com`, key: 'k'.repeat(43) }) }), { DB }); assert.equal(r.status, 200); return r.json(); };
function phone(account, extra = {}) {
  const d = { settings: { lang: 'en', version: 'ESV', dest: 'bg', size: 1, theme: 'auto', group: null, reminder: null }, ticks: {}, entries: [], state: Sy.fresh(account), ...extra };
  d.store = { state: async () => clone(d.state), read: async () => clone({ settings: d.settings, ticks: d.ticks, entries: d.entries }), change: async fn => {
    const w = fn(clone({ settings: d.settings, ticks: d.ticks, entries: d.entries, state: d.state })); if (!w) return null;
    d.settings = w.settings; d.ticks = w.ticks; d.state = clone(w.state); d.entries = [...d.entries.filter(e => !w.del.includes(e.id) && !w.put.some(p => p.id === e.id)), ...clone(w.put)]; return w; } };
  return d;
}
const entry = (id, text, u = 1, d = '2027-01-01') => ({ id, d, k: 'day', text, c: 1, u });
test('second phone gets everything; the database is readable but holds nothing to sign in with', async () => {
  const db = d1(), send = post({ DB: db }), s = await join(db), a = phone(s), b = phone(s, { settings: { lang: 'hans', version: 'CUV', dest: 'yv', size: 2, theme: 'dark', group: null, reminder: '07:30' } });
  a.entries = [entry('x1', 'thankful for my leader'), entry('x2', '感谢神'.repeat(50000))]; a.ticks = { '2027-01-01': [0, 1] }; a.settings.group = 'GROUPCODE2'; a.settings.version = 'CNV';
  await Sy.run({ store: a.store, send }); await Sy.run({ store: b.store, send });
  assert.deepEqual(b.entries.sort((x, y) => x.id < y.id ? -1 : 1), a.entries); assert.deepEqual(b.ticks, a.ticks); assert.equal(b.settings.version, 'CNV'); assert.equal(b.settings.group, 'GROUPCODE2'); assert.equal(b.settings.reminder, '07:30');
  const rows = (await db.prepare('SELECT * FROM sync_rows ORDER BY id').all()).results, every = JSON.stringify([rows, (await db.prepare('SELECT * FROM accounts').all()).results, (await db.prepare('SELECT * FROM sessions').all()).results]);
  assert.deepEqual(rows.map(r => r.id), ['entry-x1', 'entry-x2', 'settings', 'ticks']); assert.deepEqual(JSON.parse(rows[0].data), a.entries.find(e => e.id === 'x1')); assert.ok(!every.includes(s.token) && !every.includes('k'.repeat(43)));
  a.entries = a.entries.filter(e => e.id !== 'x1'); await Sy.run({ store: a.store, send }); assert.equal((await db.prepare("SELECT data FROM sync_rows WHERE id = 'entry-x1'").first()).data, 'null'); // deleting here clears the words online too
});
test('both phones edit one entry: both texts survive; ticks combine and untick', async () => {
  const db = d1(), send = post({ DB: db }), s = await join(db), a = phone(s), b = phone(s), go = p => Sy.run({ store: p.store, send });
  a.entries = [entry('e', 'first')]; a.ticks = { '2027-01-01': [0, 1] }; await go(a); await go(b);
  a.entries[0] = entry('e', 'from phone A', 5); b.entries[0] = entry('e', 'from phone B', 6); a.ticks = { '2027-01-01': [1], '2027-01-02': [0] }; b.ticks = { '2027-01-01': [0, 1, 2] };
  await go(a); await go(b); await go(a); const t = p => p.entries.map(e => e.text).sort();
  assert.deepEqual(t(a), ['from phone A', 'from phone B']); assert.deepEqual(t(b), t(a)); assert.deepEqual(a.ticks, { '2027-01-01': [1, 2], '2027-01-02': [0] }); assert.deepEqual(b.ticks, a.ticks);
  a.entries = a.entries.filter(e => e.text !== 'from phone A'); await go(a); await go(b); assert.deepEqual(t(b), ['from phone B']);
});
test('writing in progress: pushes, changes nothing here', async () => {
  const db = d1(), send = post({ DB: db }), s = await join(db), a = phone(s), b = phone(s); a.entries = [entry('e', 'one')]; await Sy.run({ store: a.store, send }); b.entries = [entry('f', 'two')]; const r = await Sy.run({ store: b.store, send, pushOnly: true });
  assert.equal(b.entries.length, 1); await Sy.run({ store: b.store, send }); assert.equal(b.entries.length, 2); await Sy.run({ store: a.store, send }); assert.equal(a.entries.length, 2);
  a.entries.push(entry('g', 'three')); await Sy.run({ store: a.store, send }); let busy = false; const real = send; await Sy.run({ store: b.store, send: async (...x) => { const r = await real(...x); busy = true; return r; }, busy: () => busy }); assert.equal(b.entries.length, 2); await Sy.run({ store: b.store, send }); assert.equal(b.entries.length, 3);
});
test('a full year moves to a new phone in pages', async () => {
  const db = d1(), send = post({ DB: db }), s = await join(db), a = phone(s), b = phone(s); a.entries = Array.from({ length: 700 }, (_, i) => entry('n' + i, 'x'.repeat(i % 50 ? 300 : 150000) + i)); await Sy.run({ store: a.store, send }); await Sy.run({ store: b.store, send }); assert.equal(b.entries.length, 700);
});
test('random use on three phones with dropped connections: they agree at the end and no words are lost', async () => {
  let seed = +process.env.SEED || 7; const R = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (let game = 0; game < 60; game++) {
    const db = d1(), real = post({ DB: db }), s = await join(db), ps = [phone(s), phone(s), phone(s)], gone = new Set(), made = new Set(); let n = 0, clock = 10;
    const send = async (...x) => { const k = R(10); if (k === 0) throw new Error('offline'); const r = await real(...x); if (k === 1) throw new Error('reply lost'); return r; };
    for (let i = 0; i < 70; i++) {
      const p = ps[R(3)], e = p.entries[R(p.entries.length || 1)], d = `2027-01-0${1 + R(4)}`;
      switch (R(7)) {
        case 0: { const x = entry(`g${game}n${n++}`, `[${n}]`, clock++, d); made.add(x.text); p.entries.push(x); break; }
        case 1: if (e) { gone.add(e.text); e.text = R(3) ? `[${n++}e]` : e.text + `[${n++}+]`; e.u = clock++; made.add(e.text); } break;
        case 2: if (e && !R(2)) { gone.add(e.text); p.entries = p.entries.filter(x => x !== e); } break;
        case 3: { const v = new Set(p.ticks[d]), k = R(3); v.has(k) ? v.delete(k) : v.add(k); if (v.size) p.ticks[d] = [...v].sort(); else delete p.ticks[d]; break; }
        case 4: p.settings.version = ['ESV', 'NIV', 'CUV', 'CNV'][R(4)]; break;
        default: await Sy.run({ store: p.store, send, pushOnly: !R(4) }).catch(x => { if (!/offline|lost/.test(x.message)) throw x; });
      }
    }
    for (let i = 0; i < 3; i++) for (const p of ps) await Sy.run({ store: p.store, send: real });
    const view = p => ({ e: [...p.entries].sort((a, b) => a.id < b.id ? -1 : 1), t: Object.fromEntries(Object.entries(p.ticks).sort()), s: Sy.mine(p.settings) });
    assert.deepEqual(view(ps[1]), view(ps[0]), 'game ' + game); assert.deepEqual(view(ps[2]), view(ps[0]), 'game ' + game);
    const all = ps[0].entries.map(e => e.text).join('\n'); for (const m of made) assert.ok(gone.has(m) || all.includes(m), `game ${game} lost ${m}`);
  }
});

const T = p => p.entries.map(e => e.text).sort();
test('one phone, reply lost: a later correction is not doubled, and choices do not go back', async () => {
  const db = d1(), send = post({ DB: db }), a = phone(await join(db)), lost = async (...x) => { await send(...x); throw new Error('lost'); };
  a.entries = [entry('e', 'start')]; a.ticks = { '2027-01-01': [0] }; await Sy.run({ store: a.store, send });
  a.entries[0] = entry('e', 'I thank Gid for mercy', 2); a.settings.version = 'NIV'; a.ticks = { '2027-01-01': [0, 1] }; await assert.rejects(Sy.run({ store: a.store, send: lost }), /lost/);
  a.entries[0] = entry('e', 'I thank God for mercy', 3); a.settings.version = 'CNV'; a.ticks = { '2027-01-01': [0] }; await assert.rejects(Sy.run({ store: a.store, send: async () => { throw new Error('offline'); } })); await Sy.run({ store: a.store, send });
  assert.deepEqual(T(a), ['I thank God for mercy']); assert.equal(a.settings.version, 'CNV'); assert.deepEqual(a.ticks, { '2027-01-01': [0] });
});
test('joining keeps a group only this phone has, and passes it on', async () => {
  const db = d1(), send = post({ DB: db }), s = await join(db), a = phone(s), b = phone(s); b.settings.group = 'ABCDEFGHJK'; for (const p of [a, b, a]) await Sy.run({ store: p.store, send }); assert.equal(b.settings.group, 'ABCDEFGHJK'); assert.equal(a.settings.group, 'ABCDEFGHJK');
  a.settings.group = null; for (const p of [a, b]) await Sy.run({ store: p.store, send }); assert.equal(b.settings.group, null); // leaving a group still carries over
});
test('off and on again goes on from where it stopped', async () => {
  const db = d1(), send = post({ DB: db }), s = await join(db), a = phone(s), b = phone(s), go = p => Sy.run({ store: p.store, send }); a.entries = [entry('x', 'private'), entry('y', 'old words')]; await go(a); await go(b);
  b.state.off = true; a.entries = [entry('y', 'new wording', 2)]; await go(a); assert.equal(await go(b), null); assert.equal(b.entries.length, 2); delete b.state.off; await go(b); await go(a); assert.deepEqual(T(a), ['new wording']); assert.deepEqual(T(b), ['new wording']);
});
