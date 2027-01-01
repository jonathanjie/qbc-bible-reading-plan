// Web push without a payload: the phone wakes the service worker, which works out today's reading itself.
// So no message content, name or reading ever passes through the push services.
const HOSTS = [/^fcm\.googleapis\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)+notify\.windows\.com$/];
export function pushHostOk(endpoint) {
  try { const u = new URL(endpoint); return u.protocol === 'https:' && !u.port && !u.username && HOSTS.some(h => h.test(u.hostname)); } catch { return false; }
}

// The next time it is `minute` past midnight in time zone `tz`, as epoch ms, strictly after `now`,
// on one of `days` (a bit for each weekday: 1 is Sunday, 2 Monday, up to 64 Saturday)
export function nextAt(tz, minute, now, days = 127) {
  if (typeof tz !== 'string' || tz.length > 60) throw new Error('tz');
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const wall = t => { const p = Object.fromEntries(f.formatToParts(t).map(x => [x.type, +x.value])); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute); };
  const day = Math.floor(wall(now) / 864e5) * 864e5;
  for (let i = 0; i < 9; i++) {
    if (!(days >> new Date(day + i * 864e5).getUTCDay() & 1)) continue;
    const want = day + i * 864e5 + minute * 6e4;
    let t = want - (wall(want) - want); // wall() minus UTC is the offset
    t = want - (wall(t) - t);           // again, in case the clocks changed in between
    if (t > now) return t;
  }
  throw new Error('tz');
}

const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
export async function vapid(env, endpoint, now = Date.now()) {
  const pub = unb64u(env.VAPID_PUBLIC); // 0x04 | x | y
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33)), d: env.VAPID_PRIVATE }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const enc = o => b64u(new TextEncoder().encode(JSON.stringify(o)));
  const head = enc({ typ: 'JWT', alg: 'ES256' }) + '.' + enc({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 43200, sub: env.VAPID_SUBJECT });
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(head));
  return `vapid t=${head}.${b64u(sig)}, k=${env.VAPID_PUBLIC}`;
}
export async function sendPush(env, endpoint) {
  const r = await fetch(endpoint, { method: 'POST', redirect: 'manual', headers: { authorization: await vapid(env, endpoint), ttl: '14400', urgency: 'normal', topic: 'daily' }, signal: AbortSignal.timeout(8000) });
  await r.body?.cancel();
  return r.status;
}
