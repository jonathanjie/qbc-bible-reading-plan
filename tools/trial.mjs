// Makes dist-trial/: the same app, adjusted to run as a Claude artifact for trying out. Not used for the real site.
// Run after npm run build. Every change below must match exactly once, so this fails loudly if the app moves on.
import { cp, readFile, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
const root = new URL('../', import.meta.url).pathname, from = root + 'dist/client/', out = root + 'dist-trial/';
await rm(out, { recursive: true, force: true }); await mkdir(out);
for (const f of ['index.html', 'app.css', 'plan.json', 'i18n.json', 'version.json', 'js', 'fonts', 'bible', 'asr']) await cp(from + f, out + f, { recursive: true });
// Artifacts take only some file types, so the models travel as base64 text and the calendars as plain text
for (const f of await readdir(out + 'asr')) if (f.endsWith('.bin')) { await writeFile(`${out}asr/${f}.txt`, (await readFile(`${out}asr/${f}`)).toString('base64')); await rm(`${out}asr/${f}`); }
await cp(out + 'asr/LICENSE', out + 'asr/LICENSE.txt'); await rm(out + 'asr/LICENSE');
for (const l of ['en', 'hans', 'hant']) await cp(`${from}plan-${l}.ics`, `${out}plan-${l}.txt`);
async function edit(f, list) {
  let s = await readFile(out + f, 'utf8');
  for (const [a, b, n = 1] of list) { const c = s.split(a).length - 1; if (c !== n) throw new Error(`${f}: expected ${n}, found ${c}: ${a}`); s = s.split(a).join(b); }
  await writeFile(out + f, s);
}
await edit('index.html', [
  ['<title>Bible in 1 Year 2027</title>', '<title>Bible in 1 Year 2027</title>\n<meta name="claude:search" content="A phone app for a 2027 one-year Bible reading plan, in English, Simplified Chinese and Traditional Chinese. It opens on the readings for today, links to Bible Gateway or YouVersion, and has weekly reflection questions, a private journal by typing or speaking, and a shared group bookshelf. Also a Bible reading tracker or devotional journal.">'],
  ['<link rel="manifest" href="/manifest.webmanifest">\n', ''], ['<link rel="icon" href="/icons/192.png" type="image/png">\n', ''], ['<link rel="apple-touch-icon" href="/icons/180.png">\n', ''],
  ['href="/', 'href="', 2], ['src="/js/', 'src="js/'],
]);
await edit('app.css', [['url(/fonts/', 'url(fonts/', 5]]);
await writeFile(out + 'app.css', await readFile(out + 'app.css', 'utf8') + '\n.player{display:none}\n'); // audio from other sites is blocked in an artifact
// Saved copies keep their usual names; only the fetching is relative, since an artifact is not served from the root
await edit('js/speech.js', [
  ["fetch('/asr/manifest.json')", "fetch('asr/manifest.json')"], ['await fetch(p.url)', 'await fetch(p.url.slice(1) + \'.txt\')'], ['n += value.length;', 'n += value.length * 3 / 4;'],
  ["if (n !== p.bytes) throw new Error('net');\n      await c.put(p.url, new Response(new Blob(bits)));", "const s = atob(await new Blob(bits).text()), raw = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) raw[i] = s.charCodeAt(i);\n      if (raw.length !== p.bytes) throw new Error('net');\n      await c.put(p.url, new Response(raw));"],
  ["new Worker('/js/asr-worker.js')", "new Worker('js/asr-worker.js')"], ['new URL(u, location.href).href', 'new URL(u.slice(1), document.baseURI).href'], ["addModule('/js/mic-worklet.js')", "addModule('js/mic-worklet.js')"],
  // Allowing the microphone reloads an artifact: remember the page, to come back to it
  ['stream = await navigator', "try { sessionStorage.setItem('mic', JSON.stringify([Date.now(), location.hash])); } catch { /* fine */ }\n  stream = await navigator"],
  ["asked first, while the tap still counts\n", "asked first, while the tap still counts\n  try { sessionStorage.removeItem('mic'); } catch { /* fine */ }\n"],
]);
await edit('js/sync.js', [['export const canPasskey = () => !!(', 'export const canPasskey = () => false && !!(']]); // artifacts block passkeys
const api = await readFile(root + 'public/js/app.js', 'utf8').then(s => s.slice(s.indexOf('async function api('), s.indexOf('const why = e')));
await edit('js/app.js', [
  ["get('/plan.json'), get('/i18n.json'), get('/version.json')", "get('plan.json'), get('i18n.json'), get('version.json')"],
  ['const r = await fetch(u); if (!r.ok)', 'const r = await fetch(`bible/${E}.json`); if (!r.ok)'],
  [api, `// Trial: the group shelf lives in the artifact's own shared data. Each addition is its own row, so two people never overwrite each other.
async function api(path, method = 'GET', data, token) {
  if (path === 'config') return { push: 'trial', group: true, mail: false };
  const fail = status => Object.assign(new Error('trial'), { status }), db = await Promise.race([window.claude?.use?.('db'), new Promise(r => setTimeout(r, 12000))]);
  if (!db) throw fail(503);
  try {
    if (path === 'sync') return await trialSync(db, data, token, fail);
    if (path.startsWith('account')) return await trialAccount(db, method, path.slice(8), data, token, fail);
    let code = path.split('/')[1]?.toUpperCase();
    if (path === 'group') {
      const A = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; code = [...crypto.getRandomValues(new Uint32Array(10))].map(n => A[n % 31]).join('');
      await db.doc('groups/' + code).set({ made: Date.now() }); return { code, ch: {} };
    }
    if (!/^[2-9A-HJKMNP-Z]{10}$/.test(code) || !(await db.doc('groups/' + code).get()).exists) throw fail(404);
    const rows = db.collection('groups/' + code + '/adds'), ch = {};
    if (data) await rows.add({ add: data.add.map(([b, c]) => b + ' ' + c) });
    for (const r of (await rows.limit(1000).get()).docs) for (const x of r.data().add || []) { const [b, c] = String(x).split(' '), k = plan.books.find(y => y[0] === b), n = +c; if (k && Number.isInteger(n) && n > 0 && n <= k[4] && !(ch[b] ??= []).includes(n)) ch[b].push(n); }
    return { code, ch };
  } catch (e) { throw e.status ? e : fail(503); }
}
// Trial: accounts and the online copy, kept the same way the real server keeps them, in the artifact's own database
const trialHash = async x => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(x)))].map(y => y.toString(16).padStart(2, '0')).join('');
const trialWho = async (db, token) => (await db.doc('sessions/' + await trialHash(token || '')).get()).data()?.account;
async function trialAccount(db, method, what, b, token, fail) {
  const open = async (id, email) => { const key = crypto.randomUUID(); await db.doc('sessions/' + await trialHash(key)).set({ account: id }); return { id, email, token: key }; };
  if (what === 'logout') { await db.doc('sessions/' + await trialHash(token)).delete(); return { ok: true }; }
  if (method === 'DELETE' || what === 'password') {
    const id = await trialWho(db, token), all = (await db.collection('accounts').limit(1000).get()).docs, me = all.find(d => d.data().id === id); if (!me) throw fail(401); const a = me.data();
    if (method === 'DELETE') { const col = db.collection('copies/' + id + '/rows'); for (const d of (await col.limit(1000).get()).docs) await col.doc(d.id).delete(); await db.doc('accounts/' + me.id).delete(); return { ok: true }; }
    if (a.hash !== await trialHash(a.id + b.key)) throw fail(403); await db.doc('accounts/' + me.id).set({ ...a, hash: await trialHash(a.id + b.next) }); return open(id, a.email);
  }
  if (!['new', 'login'].includes(what)) throw fail(503);
  const ref = db.doc('accounts/' + await trialHash(b.email)), a = (await ref.get()).data();
  if (what === 'new') { if (a) throw fail(409); const id = crypto.randomUUID(); await ref.set({ id, email: b.email, hash: await trialHash(id + b.key) }); return open(id, b.email); }
  if (!a || a.hash !== await trialHash(a.id + b.key)) throw fail(403); return open(a.id, a.email);
}
async function trialSync(db, b, token, fail) {
  const v = await trialWho(db, token); if (!v || !(await db.collection('accounts').limit(1000).get()).docs.some(d => d.data().id === v)) throw fail(401);
  const col = db.collection('copies/' + v + '/rows'), key = id => id.replace(/[^\\w-]/g, '_'), have = new Map((await col.limit(1000).get()).docs.map(d => [d.id, d.data()]));
  let seq = Math.max(0, ...[...have.values()].map(x => x.seq)); const ok = [];
  for (const p of b.put) { const k = key(p.id), h = have.get(k); if (h && h.seq !== p.base) continue; const row = { id: p.id, seq: ++seq, data: p.data }; await col.doc(k).set(row); have.set(k, row); ok.push({ id: p.id, seq }); }
  return { ok, rows: [...have.values()].filter(x => x.seq > b.since).sort((x, y) => x.seq - y.seq), more: false };
}
const TRIAL = { push: ['Saved. Reminders are sent by the installed app, not by this trial', '已保存。提醒由正式应用发送，试用版不会发送', '已儲存。提醒由正式應用發送，試用版不會發送'], audio: ['Audio plays in the installed app, not in this trial', '收听功能在正式应用中可用，试用版不支持', '收聽功能在正式應用中可用，試用版不支持'] };
async function saveFile(filename, data) {
  const d = await window.claude?.use?.('downloads'); if (!d) return toast(t('serverBad'));
  try { await d.save({ filename, data }); } catch (e) { if (e.code !== 'declined') toast(t('serverBad')); }
}
`],
  ["listen(d) { cue(d, zhText()); playAt(A.i); go('#/read/' + d); },", "listen() { toast(TRIAL.audio[L()]); },\n  async calendar() { const f = `plan-${S.lang}.txt`; saveFile('bible-2027-' + S.lang + '.ics', await (await fetch(f)).text()); },"],
  ['<a class="it" href="webcal://${location.host}/plan-${S.lang}.ics"><span>${t(\'calendar\')}</span>${ic(\'next\', 18)}</a>', "${line(t('calendar'), 'calendar')}"],
  ["const name = `bible-2027-journal-${P.iso(new Date())}.json`,", "return saveFile(`bible-2027-journal-${P.iso(new Date())}.json`, await DB.backup(ticks));\n    const name = '',"],
  ["standalone() || !phone ? ''", "true ? ''", 2], ["go(phone && !standalone() && !S.seenInstall ? '#/install' : '#/setup')", "go('#/setup')"],
  [', url: `${location.origin}/?g=${S.group}`', ''], ['if (navigator.share) {', 'if (false) {'],
  ["location.replace('/'); location.reload();", "history.replaceState(null, '', '#/'); location.reload();"],
  [" if (location.search) history.replaceState(null, '', '/' + location.hash);", ''],
  ["  if ('serviceWorker' in navigator) {", '  if (false) {'], ['navigator.serviceWorker?.getRegistration().then(r => r?.update()).catch(() => {});', ''],
  ["const canPush = () => 'PushManager' in window && 'Notification' in window;", 'const canPush = () => true;'], [" && Notification.permission !== 'denied'", ''],
  ["toast(remText(r));", "toast(TRIAL.push[L()]);"], ["async function setPush({ time, days }) {", "async function setPush({ time, days }) {\n  return true;"], ["async function dropPush() {", "async function dropPush() { return;"],
  ['await dropPush().catch(() => {}); await DB.wipe()', 'await DB.wipe()'],
  ["  lastNow = now(); if (pendingCode", "  try { const [at, h] = JSON.parse(sessionStorage.getItem('mic') || '[0]'); sessionStorage.removeItem('mic'); if (Date.now() - at < 120000 && h) history.replaceState(null, '', h); } catch { /* fine */ }\n  lastNow = now(); if (pendingCode"],
  // Follow the viewer's own light or dark choice
  ["matchMedia('(prefers-color-scheme: dark)').matches);\n  document.documentElement.dataset.theme = dark ? 'dark' : 'light';", "(viewer ? viewer === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches));\n  mine = document.documentElement.dataset.theme = dark ? 'dark' : 'light';"],
  ["let current = ['day'];", "let current = ['day'], viewer = document.documentElement.dataset.theme || '', mine = '';\nnew MutationObserver(() => { const v = document.documentElement.dataset.theme || ''; if (v !== mine) { viewer = v; if (booted) applyLook(); } }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });"],
]);
console.log('Built dist-trial');
