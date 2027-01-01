// Accounts: an email and a password, only needed for syncing between phones.
// The phone turns the password into a key with 600,000 rounds of PBKDF2 (see public/js/sync.js) and sends that, because a Worker has little
// computing time. Here the key is hashed again with a random salt, so the database holds nothing that can be used to sign in.
const MAX_ACCOUNTS = 5000, MAX_PER_DAY = 1000, MAX_SESSIONS = 20, TRIES = 10, CODE_TRIES = 100, WAIT = 15 * 6e4, CODE_LASTS = 60 * 6e4, MAIL_GAP = 2 * 6e4, MAILS_EACH = 5, MAILS_ALL = 80 /* a day; resend.com's free plan stops at 100 */, MAX_PASSKEYS = 10, MAX_CHALLENGES = 20000, CHALLENGE_LASTS = 10 * 6e4;
const LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // no 0/O, 1/I/L
export const ACCOUNT_SCHEMA = [
  'CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, hash TEXT NOT NULL, created INTEGER NOT NULL, seq INTEGER NOT NULL DEFAULT 0, size INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0, tried INTEGER NOT NULL DEFAULT 0, code_tries INTEGER NOT NULL DEFAULT 0, code_tried INTEGER NOT NULL DEFAULT 0)',
  'CREATE TABLE IF NOT EXISTS codes (hash TEXT PRIMARY KEY, account TEXT NOT NULL, until INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS mails (account TEXT NOT NULL, at INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS mails_at ON mails (at)',
  'CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, account TEXT NOT NULL, created INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS passkeys (id TEXT PRIMARY KEY, account TEXT NOT NULL, pub TEXT NOT NULL, alg INTEGER NOT NULL, created INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS passkeys_account ON passkeys (account, created)',
  'CREATE TABLE IF NOT EXISTS challenges (c TEXT PRIMARY KEY, until INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS sessions_account ON sessions (account, created)',
];
const rand = n => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(n)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
const sha = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(x => x.toString(16).padStart(2, '0')).join('');
const resetCode = () => { let s = ''; while (s.length < 10) for (const n of crypto.getRandomValues(new Uint8Array(16))) if (n < 248 && s.length < 10) s += LETTERS[n % 31]; return s; };
export const cleanEmail = e => { const s = typeof e === 'string' ? e.trim().toLowerCase() : ''; return s.length <= 254 && /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(s) ? s : null; };
const okKey = k => typeof k === 'string' && /^[\w-]{43}$/.test(k);
export const sessionAccount = async (db, token) => /^[\w-]{43}$/.test(token) ? (await db.prepare('SELECT account FROM sessions WHERE hash = ?').bind(await sha(token)).first())?.account ?? null : null;

async function signIn(db, id, email, now, only = false) { // a new session; with `only`, every other phone is signed out
  const token = rand(32);
  await db.batch([...(only ? [db.prepare('DELETE FROM sessions WHERE account = ?').bind(id)] : []), db.prepare('INSERT INTO sessions (hash, account, created) VALUES (?, ?, ?)').bind(await sha(token), id, now),
    db.prepare('DELETE FROM sessions WHERE account = ?1 AND hash NOT IN (SELECT hash FROM sessions WHERE account = ?1 ORDER BY created DESC, rowid DESC LIMIT ?2)').bind(id, MAX_SESSIONS)]);
  return [200, { id, email, token, passkey: !!(await db.prepare('SELECT 1 FROM passkeys WHERE account = ?').bind(id).first()) }];
}
// Counts the try before looking at it, so many guesses at once can't slip past the limit. Reset codes are counted apart, so someone locked out by wrong passwords can still reset.
const claim = (db, email, now) => db.prepare('UPDATE accounts SET tries = CASE WHEN tried < ?2 THEN 1 ELSE tries + 1 END, tried = ?3 WHERE email = ?1 AND (tries < ?4 OR tried < ?2) RETURNING id, salt, hash').bind(email, now - WAIT, now, TRIES).first();
const claimCode = (db, email, now) => db.prepare('UPDATE accounts SET code_tries = CASE WHEN code_tried < ?2 THEN 1 ELSE code_tries + 1 END, code_tried = ?3 WHERE email = ?1 AND (code_tries < ?4 OR code_tried < ?2) RETURNING id').bind(email, now - WAIT, now, CODE_TRIES).first();
const missed = async (db, email) => await db.prepare('SELECT 1 FROM accounts WHERE email = ?').bind(email).first() ? [429, { error: 'tries' }] : [403, { error: 'login' }];
const setPassword = async (db, id, key) => { const salt = rand(16); return db.prepare('UPDATE accounts SET salt = ?, hash = ?, tries = 0 WHERE id = ?').bind(salt, await sha(salt + key), id); };

const MAIL = {
  en: ['Your reset code', c => `Your code to set a new password for Bible in 1 Year 2027 is ${c}. It works for one hour. If you did not ask for it, you can ignore this email.`],
  hans: ['重设密码的验证码', c => `你在《2027 一年读经》重设密码的验证码是 ${c}，一小时内有效。如果不是你本人申请，请忽略此邮件。`],
  hant: ['重設密碼的驗證碼', c => `你在《2027 一年讀經》重設密碼的驗證碼是 ${c}，一小時內有效。如果不是你本人申請，請忽略此郵件。`],
};
export const mailOn = env => !!(env.RESEND_KEY && env.MAIL_FROM);
async function sendMail(env, to, lang, code) {
  const [subject, text] = MAIL[lang] || MAIL.en;
  const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { authorization: 'Bearer ' + env.RESEND_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ from: env.MAIL_FROM, to: [to], subject, text: text(code) }), signal: AbortSignal.timeout(10000) });
  await r.body?.cancel(); if (!r.ok) throw new Error('mail ' + r.status);
}

// ---- passkeys (WebAuthn). Saved while signed in; later the phone signs a challenge from here with the key only it holds.
const un64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const str = (v, n) => typeof v === 'string' && v.length > 0 && v.length <= n && /^[\w-]+$/.test(v);
const importPub = (pub, alg) => crypto.subtle.importKey('spki', un64(pub), alg === -7 ? { name: 'ECDSA', namedCurve: 'P-256' } : { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
function rawSig(der) { // ECDSA signatures arrive as ASN.1; Web Crypto wants the two 32-byte numbers
  const out = new Uint8Array(64); let p = 2; if (der[0] !== 0x30 || der[1] !== der.length - 2) return null;
  for (let i = 0; i < 2; i++) { if (der[p] !== 2) return null; let n = der.subarray(p + 2, p + 2 + der[p + 1]); p += 2 + der[p + 1]; while (n.length > 32 && n[0] === 0) n = n.subarray(1); if (n.length > 32) return null; out.set(n, 32 * (i + 1) - n.length); }
  return p === der.length ? out : null;
}
async function checkPasskey(row, b, site) { // returns the challenge that was signed, or null
  const data = un64(b.data), auth = un64(b.auth), c = JSON.parse(new TextDecoder().decode(data)), sha256 = async x => new Uint8Array(await crypto.subtle.digest('SHA-256', x));
  if (c.type !== 'webauthn.get' || c.origin !== site.origin || c.crossOrigin === true || auth.length < 37) return null;
  const host = await sha256(new TextEncoder().encode(site.hostname)); if (host.some((x, i) => x !== auth[i]) || (auth[32] & 5) !== 5) return null; // this site, and the person unlocked the phone
  const hash = await sha256(data), signed = new Uint8Array(auth.length + 32); signed.set(auth); signed.set(hash, auth.length);
  const sig = row.alg === -7 ? rawSig(un64(b.sig)) : un64(b.sig); if (!sig) return null;
  return await crypto.subtle.verify(row.alg === -7 ? { name: 'ECDSA', hash: 'SHA-256' } : 'RSASSA-PKCS1-v1_5', await importPub(row.pub, row.alg), sig, signed) ? c.challenge : null;
}

// `what` is the part after /api/account/. Returns [status, body].
export async function accounts(db, env, method, what, b, token, site, now = Date.now()) {
  if (method === 'DELETE' && !what) {
    const id = await sessionAccount(db, token); if (!id) return [401, { error: 'auth' }];
    await db.batch(['DELETE FROM sync_rows WHERE v = ?', 'DELETE FROM sessions WHERE account = ?', 'DELETE FROM passkeys WHERE account = ?', 'DELETE FROM codes WHERE account = ?', 'DELETE FROM mails WHERE account = ?', 'DELETE FROM accounts WHERE id = ?'].map(q => db.prepare(q).bind(id))); return [200, { ok: true }];
  }
  if (method === 'DELETE' && what === 'passkey') { const id = await sessionAccount(db, token); if (!id) return [401, { error: 'auth' }]; await db.prepare('DELETE FROM passkeys WHERE account = ?').bind(id).run(); return [200, { ok: true }]; }
  if (method !== 'POST') return [405, { error: 'method' }];
  if (what === 'logout') { await db.prepare('DELETE FROM sessions WHERE hash = ?').bind(await sha(token)).run(); return [200, { ok: true }]; }
  if (what === 'password') {
    const id = await sessionAccount(db, token); if (!id) return [401, { error: 'auth' }]; if (!okKey(b?.key) || !okKey(b.next)) return [400, { error: 'key' }];
    const { email } = await db.prepare('SELECT email FROM accounts WHERE id = ?').bind(id).first(), a = await claim(db, email, now);
    if (!a) return missed(db, email); if (await sha(a.salt + b.key) !== a.hash) return [403, { error: 'login' }];
    await (await setPassword(db, id, b.next)).run(); return signIn(db, id, email, now, true);
  }
  if (what === 'passkey') { // save one
    const id = await sessionAccount(db, token); if (!id) return [401, { error: 'auth' }];
    if (!str(b?.id, 1400) || !str(b.pub, 2000) || ![-7, -257].includes(b.alg)) return [400, { error: 'passkey' }]; try { await importPub(b.pub, b.alg); } catch { return [400, { error: 'passkey' }]; }
    const made = await db.prepare('INSERT OR IGNORE INTO passkeys (id, account, pub, alg, created) VALUES (?, ?, ?, ?, ?)').bind(b.id, id, b.pub, b.alg, now).run(); if (!made.meta.changes) return [409, { error: 'passkey' }];
    await db.prepare('DELETE FROM passkeys WHERE account = ?1 AND id NOT IN (SELECT id FROM passkeys WHERE account = ?1 ORDER BY created DESC, rowid DESC LIMIT ?2)').bind(id, MAX_PASSKEYS).run(); return [200, { ok: true }];
  }
  if (what === 'challenge') {
    await db.prepare('DELETE FROM challenges WHERE until < ?').bind(now).run(); if ((await db.prepare('SELECT COUNT(*) AS n FROM challenges').first()).n >= MAX_CHALLENGES) return [429, { error: 'tries' }];
    const c = rand(32); await db.prepare('INSERT INTO challenges (c, until) VALUES (?, ?)').bind(c, now + CHALLENGE_LASTS).run(); return [200, { challenge: c }];
  }
  if (what === 'passkey-login') {
    if (!str(b?.id, 1400) || !str(b.data, 4000) || !str(b.auth, 2000) || !str(b.sig, 1400)) return [400, { error: 'passkey' }];
    const row = await db.prepare('SELECT p.account, p.pub, p.alg, a.email FROM passkeys p JOIN accounts a ON a.id = p.account WHERE p.id = ?').bind(b.id).first(); let c = null;
    if (row) try { c = await checkPasskey(row, b, site); } catch { /* not a real answer */ }
    if (typeof c !== 'string' || !(await db.prepare('DELETE FROM challenges WHERE c = ? AND until >= ?').bind(c, now).run()).meta.changes) return [403, { error: 'passkey' }]; // each challenge works once
    return signIn(db, row.account, row.email, now);
  }
  const email = cleanEmail(b?.email); if (!email) return [400, { error: 'email' }];
  if (what === 'new') {
    if (!okKey(b.key)) return [400, { error: 'key' }];
    if (await db.prepare('SELECT 1 FROM accounts WHERE email = ?').bind(email).first()) return [409, { error: 'taken' }];
    const n = await db.prepare('SELECT COUNT(*) AS total, COALESCE(SUM(created > ?), 0) AS day FROM accounts').bind(now - 864e5).first();
    if (n.total >= MAX_ACCOUNTS || n.day >= MAX_PER_DAY) return [429, { error: 'limit' }];
    const id = crypto.randomUUID(), salt = rand(16);
    const made = await db.prepare('INSERT OR IGNORE INTO accounts (id, email, salt, hash, created) VALUES (?, ?, ?, ?, ?)').bind(id, email, salt, await sha(salt + b.key), now).run();
    return made.meta.changes ? signIn(db, id, email, now) : [409, { error: 'taken' }];
  }
  if (what === 'login') {
    if (!okKey(b.key)) return [400, { error: 'key' }];
    const a = await claim(db, email, now); if (!a) return missed(db, email);
    if (await sha(a.salt + b.key) !== a.hash) return [403, { error: 'login' }];
    await db.prepare('UPDATE accounts SET tries = 0 WHERE id = ?').bind(a.id).run(); return signIn(db, a.id, email, now);
  }
  if (what === 'reset') {
    if (!okKey(b.key)) return [400, { error: 'key' }];
    const code = String(b.code || '').toUpperCase().replace(/[^0-9A-Z]/g, ''), a = await claimCode(db, email, now); if (!a) { const m = await missed(db, email); return m[0] === 429 ? m : [403, { error: 'code' }]; }
    if (!(await db.prepare('DELETE FROM codes WHERE hash = ? AND account = ? AND until >= ?').bind(await sha(a.id + code), a.id, now).run()).meta.changes) return [403, { error: 'code' }];
    // Whoever had access before no longer does: other codes and passkeys go, and signIn ends every other session
    await db.batch([await setPassword(db, a.id, b.key), db.prepare('DELETE FROM codes WHERE account = ?').bind(a.id), db.prepare('DELETE FROM passkeys WHERE account = ?').bind(a.id)]); return signIn(db, a.id, email, now, true);
  }
  if (what === 'forgot' || what === 'reset-code') { // by email, or handed over by whoever runs the site (the caller checks ADMIN_SECRET)
    const byMail = what === 'forgot'; if (byMail && !mailOn(env)) return [503, { error: 'mail' }];
    const a = await db.prepare('SELECT id FROM accounts WHERE email = ?').bind(email).first(); if (!a) return byMail ? [200, { ok: true }] : [404, { error: 'account' }];
    if (byMail) {
      const n = await db.prepare('SELECT COUNT(*) AS every, COALESCE(SUM(account = ?1), 0) AS own, COALESCE(MAX(CASE WHEN account = ?1 THEN at END), 0) AS last FROM mails WHERE at > ?2').bind(a.id, now - 864e5).first();
      if (n.last > now - MAIL_GAP) return [200, { ok: true }]; if (n.own >= MAILS_EACH || n.every >= MAILS_ALL) return [429, { error: 'mails' }];
    }
    const code = resetCode(); // earlier codes keep working until they run out, since emails can arrive late
    await db.batch([db.prepare('DELETE FROM codes WHERE until < ?').bind(now), db.prepare('DELETE FROM mails WHERE at < ?').bind(now - 864e5), db.prepare('INSERT INTO codes (hash, account, until) VALUES (?, ?, ?)').bind(await sha(a.id + code), a.id, now + (byMail ? CODE_LASTS : 24 * CODE_LASTS)), ...(byMail ? [db.prepare('INSERT INTO mails (account, at) VALUES (?, ?)').bind(a.id, now)] : [])]);
    if (!byMail) return [200, { code }];
    try { await sendMail(env, email, b.lang, code); } catch (e) { console.warn(String(e)); await db.prepare('DELETE FROM mails WHERE account = ? AND at = ?').bind(a.id, now).run(); return [502, { error: 'mail' }]; }
    return [200, { ok: true }];
  }
  return [404, { error: 'not-found' }];
}
