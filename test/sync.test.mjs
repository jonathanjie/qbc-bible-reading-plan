import { readFileSync } from 'node:fs'; import { test } from 'node:test'; import assert from 'node:assert/strict'; import { d1 } from './d1.mjs'; import worker from '../worker/index.js'; import * as Sy from '../public/js/sync.js';
const post = env => async (b, token, method = 'POST') => { const r = await worker.fetch(new Request('https://app.test/api/sync', { method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: method === 'POST' ? JSON.stringify(b) : undefined }), env), j = await r.json(); if (!r.ok) throw Object.assign(new Error(j.error), { status: r.status }); return j; };
const clone = x => structuredClone(x);
function phone(secret, extra = {}) {
  const d = { settings: { lang: 'en', version: 'ESV', dest: 'bg', size: 1, theme: 'auto', group: null, reminder: null }, ticks: {}, entries: [], state: Sy.fresh(secret), ...extra };
  d.store = { state: async () => clone(d.state), read: async () => clone({ settings: d.settings, ticks: d.ticks, entries: d.entries }), change: async fn => {
    const w = fn(clone({ settings: d.settings, ticks: d.ticks, entries: d.entries, state: d.state })); if (!w) return null;
    d.settings = w.settings; d.ticks = w.ticks; d.state = clone(w.state); d.entries = [...d.entries.filter(e => !w.del.includes(e.id) && !w.put.some(p => p.id === e.id)), ...clone(w.put)]; return w; } };
  return d;
}
const entry = (id, text, u = 1, d = '2027-01-01') => ({ id, d, k: 'day', text, c: 1, u });
test('sync code round trip, typing slips caught', () => {
  for (let i = 0; i < 300; i++) { const s = Sy.newSecret(), c = Sy.toCode(s); assert.match(c, /^([2-9A-HJKMNP-Z]{4}-){6}[2-9A-HJKMNP-Z]{4}$/); assert.deepEqual(Sy.fromCode(' ' + c.toLowerCase().replaceAll('-', ' ')), s); }
  for (const s of [new Uint8Array(16), new Uint8Array(16).fill(255)]) assert.deepEqual(Sy.fromCode(Sy.toCode(s)), s);
  const c = Sy.toCode(Sy.newSecret()); let missed = 0; for (let i = 0; i < c.length; i++) if (c[i] !== '-') for (const x of '23456789ABCDEFGHJKMNPQRSTUVWXYZ') if (x !== c[i] && Sy.fromCode(c.slice(0, i) + x + c.slice(i + 1))) missed++;
  assert.equal(missed, 0); assert.equal(Sy.fromCode(''), null);
});
test('second phone gets everything; server holds nothing readable', async () => {
  const db = d1(), send = post({ DB: db }), s = Sy.newSecret(), a = phone(s), b = phone(s, { settings: { lang: 'hans', version: 'CUV', dest: 'yv', size: 2, theme: 'dark', group: null, reminder: '07:30' } });
  a.entries = [entry('entry-one', 'thankful for my leader'), entry('x2', '感谢神'.repeat(50000))]; a.ticks = { '2027-01-01': [0, 1] }; a.settings.group = 'GROUPCODE2'; a.settings.version = 'CNV';
  await Sy.run({ store: a.store, send }); b.state.made = true; await Sy.run({ store: b.store, send });
  assert.deepEqual(b.entries.sort((x, y) => x.id < y.id ? -1 : 1), a.entries); assert.deepEqual(b.ticks, a.ticks); assert.equal(b.settings.version, 'CNV'); assert.equal(b.settings.group, 'GROUPCODE2'); assert.equal(b.settings.reminder, '07:30');
  const raw = JSON.stringify([(await db.prepare('SELECT * FROM items').all()).results, (await db.prepare('SELECT * FROM vaults').all()).results]); const k = await Sy.keys(s);
  for (const w of ['thankful', 'entry-one', 'GROUPCODE2', Buffer.from('thankful').toString('base64').slice(0, 9), k.token, Sy.toCode(s)]) assert.ok(!raw.includes(w), w);
});
test('both phones edit one entry: both texts survive; ticks combine and untick', async () => {
  const send = post({ DB: d1() }), s = Sy.newSecret(), a = phone(s), b = phone(s), go = p => Sy.run({ store: p.store, send });
  a.entries = [entry('e', 'first')]; a.ticks = { '2027-01-01': [0, 1] }; await go(a); await go(b);
  a.entries[0] = entry('e', 'from phone A', 5); b.entries[0] = entry('e', 'from phone B', 6); a.ticks = { '2027-01-01': [1], '2027-01-02': [0] }; b.ticks = { '2027-01-01': [0, 1, 2] };
  await go(a); await go(b); await go(a); const t = p => p.entries.map(e => e.text).sort();
  assert.deepEqual(t(a), ['from phone A', 'from phone B']); assert.deepEqual(t(b), t(a)); assert.deepEqual(a.ticks, { '2027-01-01': [1, 2], '2027-01-02': [0] }); assert.deepEqual(b.ticks, a.ticks);
  a.entries = a.entries.filter(e => e.text !== 'from phone A'); await go(a); await go(b); assert.deepEqual(t(b), ['from phone B']);
});
test('writing in progress: pushes, changes nothing here', async () => {
  const send = post({ DB: d1() }), s = Sy.newSecret(), a = phone(s), b = phone(s); a.entries = [entry('e', 'one')]; await Sy.run({ store: a.store, send }); b.entries = [entry('f', 'two')]; const r = await Sy.run({ store: b.store, send, pushOnly: true });
  assert.equal(b.entries.length, 1); await Sy.run({ store: b.store, send }); assert.equal(b.entries.length, 2); await Sy.run({ store: a.store, send }); assert.equal(a.entries.length, 2);
  a.entries.push(entry('g', 'three')); await Sy.run({ store: a.store, send }); let busy = false; const real = send; await Sy.run({ store: b.store, send: async (...x) => { const r = await real(...x); busy = true; return r; }, busy: () => busy }); assert.equal(b.entries.length, 2); await Sy.run({ store: b.store, send }); assert.equal(b.entries.length, 3);
});
test('a full year moves to a new phone in pages', async () => {
  const send = post({ DB: d1() }), s = Sy.newSecret(), a = phone(s), b = phone(s); a.entries = Array.from({ length: 700 }, (_, i) => entry('n' + i, 'x'.repeat(i % 50 ? 300 : 150000) + i)); await Sy.run({ store: a.store, send }); await Sy.run({ store: b.store, send }); assert.equal(b.entries.length, 700);
});
test('server: wrong, missing and deleted copies; bad input', async () => {
  const send = post({ DB: d1() }), { token } = await Sy.keys(Sy.newSecret()), code = async (b, t = token) => { try { await send(b, t); return 200; } catch (e) { return e.status; } };
  assert.equal(await code({ since: 0, put: [] }), 404); assert.equal(await code({ since: 0, create: true, put: [] }), 404); assert.equal(await code({ since: 0, put: [] }, 'short'), 401); const id = 'a'.repeat(22);
  for (const b of [{ since: -1, put: [] }, { since: 0 }, { since: 0, put: [{ id: 'x', base: 0, ct: 'a' }] }, { since: 0, put: [{ id, base: 0, ct: '<b>' }] }, { since: 0, put: [{ id, base: 0, ct: 'a' }, { id, base: 0, ct: 'b' }] }, { since: 0, put: [null] }]) assert.equal(await code({ create: true, ...b }), 400);
  const one = await send({ since: 0, create: true, put: [{ id, base: 0, ct: 'aa' }] }, token); assert.equal(one.ok[0].seq, 1); const two = await send({ since: 0, put: [{ id, base: 0, ct: 'bb' }] }, token); assert.deepEqual(two.ok, []); assert.equal(two.rows[0].ct, 'aa');
  const other = (await Sy.keys(Sy.newSecret())).token; assert.equal((await send({ since: 0, create: true, put: [{ id, base: 0, ct: 'cc' }] }, other)).rows.length, 1); await send(null, token, 'DELETE'); assert.equal(await code({ since: 0, put: [] }), 404); assert.equal(await code({ since: 0, put: [] }, other), 200);
});
test('random use on three phones with dropped connections: they agree at the end and no words are lost', async () => {
  let seed = +process.env.SEED || 7; const R = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (let game = 0; game < 60; game++) {
    const real = post({ DB: d1() }), s = Sy.newSecret(), ps = [phone(s), phone(s), phone(s)], gone = new Set(), made = new Set(); let n = 0, clock = 10;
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
  const send = post({ DB: d1() }), a = phone(Sy.newSecret()), lost = async (...x) => { await send(...x); throw new Error('lost'); };
  a.entries = [entry('e', 'start')]; a.ticks = { '2027-01-01': [0] }; await Sy.run({ store: a.store, send });
  a.entries[0] = entry('e', 'I thank Gid for mercy', 2); a.settings.version = 'NIV'; a.ticks = { '2027-01-01': [0, 1] }; await assert.rejects(Sy.run({ store: a.store, send: lost }), /lost/);
  a.entries[0] = entry('e', 'I thank God for mercy', 3); a.settings.version = 'CNV'; a.ticks = { '2027-01-01': [0] }; await assert.rejects(Sy.run({ store: a.store, send: async () => { throw new Error('offline'); } })); await Sy.run({ store: a.store, send });
  assert.deepEqual(T(a), ['I thank God for mercy']); assert.equal(a.settings.version, 'CNV'); assert.deepEqual(a.ticks, { '2027-01-01': [0] });
});
test('joining keeps a group only this phone has, and passes it on', async () => {
  const send = post({ DB: d1() }), s = Sy.newSecret(), a = phone(s), b = phone(s); b.settings.group = 'ABCDEFGHJK'; for (const p of [a, b, a]) await Sy.run({ store: p.store, send }); assert.equal(b.settings.group, 'ABCDEFGHJK'); assert.equal(a.settings.group, 'ABCDEFGHJK');
  a.settings.group = null; for (const p of [a, b]) await Sy.run({ store: p.store, send }); assert.equal(b.settings.group, null); // leaving a group still carries over
});
test('off and on again goes on from where it stopped', async () => {
  const send = post({ DB: d1() }), s = Sy.newSecret(), a = phone(s), b = phone(s), go = p => Sy.run({ store: p.store, send }); a.entries = [entry('x', 'private'), entry('y', 'old words')]; await go(a); await go(b);
  b.state.off = true; a.entries = [entry('y', 'new wording', 2)]; await go(a); assert.equal(await go(b), null); assert.equal(b.entries.length, 2); delete b.state.off; await go(b); await go(a); assert.deepEqual(T(a), ['new wording']); assert.deepEqual(T(b), ['new wording']);
});
test('online copy deleted and started again by another phone: nothing is lost', async () => {
  const send = post({ DB: d1() }), s = Sy.newSecret(), a = phone(s), b = phone(s), go = p => Sy.run({ store: p.store, send }); a.entries = [entry('x', 'one'), entry('y', 'two')]; await go(a); await go(b); b.entries.push(entry('z', 'three')); await go(b);
  await send(null, (await Sy.keys(s)).token, 'DELETE'); await new Promise(r => setTimeout(r, 5)); a.state = Sy.fresh(s); await go(a); await go(b); await go(a); assert.deepEqual(T(a), ['one', 'three', 'two']); assert.deepEqual(T(b), T(a));
});
test('a shared message pastes back as the code', () => { const i = JSON.parse(readFileSync('public/i18n.json')).t; for (const l of [0, 1, 2]) for (let n = 0; n < 40; n++) { const s = Sy.newSecret(); assert.deepEqual(Sy.fromCode(`${i.syncCode[l]}: ${Sy.toCode(s)}\n${i.syncMine[l]}`), s); } });
