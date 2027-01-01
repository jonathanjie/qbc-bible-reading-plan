import { test } from 'node:test'; import assert from 'node:assert/strict'; import { d1 } from './d1.mjs';
import worker, { tick } from '../worker/index.js'; import { nextAt, pushHostOk, vapid } from '../worker/push.js';
const env = { DB: d1(), CRON_SECRET: 'x'.repeat(40), VAPID_SUBJECT: 'https://example.com' };
const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
env.VAPID_PUBLIC = Buffer.from(await crypto.subtle.exportKey('raw', k.publicKey)).toString('base64url'); env.VAPID_PRIVATE = (await crypto.subtle.exportKey('jwk', k.privateKey)).d;
const call = async (m, p, b, h = {}) => { const r = await worker.fetch(new Request('https://app.test/api/' + p, { method: m, headers: { ...(b ? { 'content-type': 'application/json' } : {}), ...h }, body: b && JSON.stringify(b) }), env); return [r.status, await r.json()]; };
test('group: create, add, read; bad input and other sites refused', async () => {
  const [s, g] = await call('POST', 'group'); assert.equal(s, 201); assert.match(g.code, /^[2-9A-HJKMNP-Z]{10}$/);
  const all = Array.from({ length: 150 }, (_, i) => ['PSA', i + 1]);
  assert.equal((await call('POST', 'group/' + g.code, { add: [['GEN', 1], ['GEN', 1], ...all] }))[1].ch.PSA.length, 150);
  assert.deepEqual((await call('GET', 'group/' + g.code.toLowerCase()))[1].ch.GEN, [1]);
  for (const add of [[['GEN', 51]], [['XXX', 1]], [['toString', 1]], [['GEN', 1.5]], [['GEN', '1']], [], 'x', [null]]) assert.equal((await call('POST', 'group/' + g.code, { add }))[0], 400);
  assert.equal((await call('GET', 'group/2222222222'))[0], 404); assert.equal((await call('GET', "group/'%20OR%201"))[0], 404);
  assert.equal((await call('POST', 'group/' + g.code, { add: [['GEN', 2]] }, { origin: 'https://evil.test' }))[0], 403);
});
test('push addresses are limited to real push services', () => {
  assert.ok(pushHostOk('https://web.push.apple.com/abc')); assert.ok(pushHostOk('https://fcm.googleapis.com/fcm/send/x'));
  for (const u of ['http://fcm.googleapis.com/x', 'https://evil.test/', 'https://fcm.googleapis.com.evil.test/', 'https://127.0.0.1/', 'https://notpush.apple.com/', 'https://fcm.googleapis.com:8080/', 'nope']) assert.ok(!pushHostOk(u), u);
});
test('reminder times', () => {
  const at = s => Date.parse(s); assert.equal(nextAt('Asia/Singapore', 450, at('2027-01-01T00:00Z')), at('2027-01-01T23:30Z')); assert.equal(nextAt('Asia/Singapore', 450, at('2027-01-01T23:30Z')), at('2027-01-02T23:30Z')); assert.equal(nextAt('Asia/Singapore', 450, at('2027-01-01T23:29Z')), at('2027-01-01T23:30Z'));
  assert.equal(nextAt('Europe/London', 450, at('2027-03-27T12:00Z')), at('2027-03-28T06:30Z')); assert.equal(nextAt('America/New_York', 450, at('2027-11-06T20:00Z')), at('2027-11-07T12:30Z')); assert.throws(() => nextAt('Nope/Zone', 1, 0));
  // 1 Jan 2027 is a Friday in Singapore: Mondays only, then Sunday and Friday, then the same weekday after its time has passed
  assert.equal(nextAt('Asia/Singapore', 450, at('2027-01-01T00:00Z'), 2), at('2027-01-03T23:30Z')); assert.equal(nextAt('Asia/Singapore', 450, at('2027-01-01T00:00Z'), 1 | 32), at('2027-01-02T23:30Z')); assert.equal(nextAt('Asia/Singapore', 450, at('2027-01-01T00:00Z'), 32), at('2027-01-07T23:30Z'));
});
test('reminders: sent once, expired addresses dropped, secret needed', async () => {
  for (const n of ['a', 'gone']) assert.equal((await call('POST', 'push', { endpoint: 'https://fcm.googleapis.com/' + n, tz: 'Asia/Singapore', minute: 450, days: 127 }))[0], 200);
  assert.equal((await call('POST', 'push', { endpoint: 'https://evil.test/', tz: 'Asia/Singapore', minute: 1, days: 127 }))[0], 400); assert.equal((await call('POST', 'push', { endpoint: 'https://fcm.googleapis.com/b', tz: 'x', minute: 1, days: 127 }))[0], 400);
  for (const days of [0, 128, 1.5, undefined]) assert.equal((await call('POST', 'push', { endpoint: 'https://fcm.googleapis.com/b', tz: 'Asia/Singapore', minute: 1, days }))[0], 400);
  const later = nextAt('Asia/Singapore', 450, Date.now()) + 1000, sent = [], send = async (_, e) => { sent.push(e); return e.endsWith('gone') ? 410 : 201; };
  assert.deepEqual(await tick(env, Date.now(), send), { due: 0, sent: 0, gone: 0, failed: 0 }); assert.deepEqual(await tick(env, later, send), { due: 2, sent: 1, gone: 1, failed: 0 }); assert.equal((await tick(env, later, send)).due, 0); assert.equal((await tick(env, later + 864e5, send)).due, 1); assert.equal(sent.length, 3);
  assert.equal((await call('POST', 'tick'))[0], 401); assert.equal((await call('POST', 'tick', null, { authorization: 'Bearer ' + env.CRON_SECRET }))[0], 200);
});
test('push signature verifies', async () => {
  const [, h, p, s] = (await vapid(env, 'https://web.push.apple.com/abc')).match(/t=([^.]+)\.([^.]+)\.([^,]+),/); assert.equal(JSON.parse(Buffer.from(p, 'base64url')).aud, 'https://web.push.apple.com');
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, k.publicKey, Buffer.from(s, 'base64url'), new TextEncoder().encode(h + '.' + p)));
});
