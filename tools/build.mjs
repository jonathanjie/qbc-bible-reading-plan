// Builds dist/: client files, the Worker, and hosting settings. No dependencies.
import { cp, mkdir, readFile, writeFile, readdir, rm, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { calendar } from './calendar.mjs';
import { Plan } from '../public/js/plan.js';

const SOURCE = 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/e536ec4abc61625b162a37275b9bdb6b23c1cc5d/models/'; // pinned, and checked by hash below
const MODELS = {
  en: ['en-ru-uk.tzf.gz', '5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53'],
  zh: ['zh.tzf.gz', '533cd1ccf30fc6f4e0308dfa81f80f0323bacc51a927c1850a24e7a8e176bb59'],
};
const PART = 10_000_000; // some hosts refuse files over 25 MB
const root = new URL('../', import.meta.url).pathname, out = root + 'dist/', client = out + 'client/';
const sha = b => createHash('sha256').update(b).digest('hex');

async function model([name, hash]) {
  const file = root + '.cache/' + name;
  let b = await readFile(file).catch(() => null);
  if (!b || sha(b) !== hash) {
    console.log('Downloading', name);
    const r = await fetch(SOURCE + name);
    if (!r.ok) throw new Error(`${name}: ${r.status}`);
    b = Buffer.from(await r.arrayBuffer());
    if (sha(b) !== hash) throw new Error(`${name} does not match its expected hash`);
    await mkdir(root + '.cache', { recursive: true }); await writeFile(file, b);
  }
  return b;
}

await rm(out, { recursive: true, force: true });
await mkdir(out + 'server', { recursive: true }); await mkdir(client + 'asr', { recursive: true });
await cp(root + 'public', client, { recursive: true });

// Speech recognition
const asr = { models: {}, wasm: ['/asr/tinyasr-relaxed.wasm', '/asr/tinyasr.wasm'] };
for (const f of ['tinyasr-relaxed.wasm', 'tinyasr.wasm', 'LICENSE']) await cp(root + 'vendor/tinyasr/' + f, client + 'asr/' + f);
asr.shared = [];
for (const [k, f] of [['vad', 'silero_vad.onnx.gz'], ['para', 'tinypar.tpar.gz']]) {
  const url = '/asr/' + f.replace('.gz', '.bin'); // a neutral name, so no server unpacks it on the way
  await cp(root + 'vendor/tinyasr/' + f, client + url.slice(1)); asr[k] = url; asr.shared.push({ url, bytes: (await stat(client + url.slice(1))).size });
}
for (const [k, m] of Object.entries(MODELS)) {
  const b = await model(m), id = m[1].slice(0, 8), parts = [];
  for (let i = 0; i * PART < b.length; i++) { const url = `/asr/${k}-${id}-${i}.bin`, c = b.subarray(i * PART, (i + 1) * PART); await writeFile(client + url.slice(1), c); parts.push({ url, bytes: c.length }); }
  asr.models[k] = { parts, bytes: [...parts, ...asr.shared].reduce((a, p) => a + p.bytes, 0) };
}
await writeFile(client + 'asr/manifest.json', JSON.stringify(asr));

// Calendars
const plan = new Plan(JSON.parse(await readFile(client + 'plan.json', 'utf8'))), i18n = JSON.parse(await readFile(client + 'i18n.json', 'utf8'));
for (const [L, lang] of ['en', 'hans', 'hant'].entries()) await writeFile(client + `plan-${lang}.ics`, calendar(plan, i18n, L));

// Version and offline file list
const files = [];
async function walk(d) { for (const f of (await readdir(client + d, { withFileTypes: true })).sort((a, b) => a.name < b.name ? -1 : 1)) f.isDirectory() ? await walk(d + f.name + '/') : files.push('/' + d + f.name); }
await walk('');
const shell = files.filter(f => !/^\/(asr|bible)\/|\.ics$|^\/(_headers|sw\.js)$/.test(f));
const h = createHash('sha256'); for (const f of [...shell, '/sw.js']) h.update(f).update(await readFile(client + f.slice(1)));
const pkg = JSON.parse(await readFile(root + 'package.json', 'utf8')), version = `${pkg.version} (${h.digest('hex').slice(0, 7)})`;
await writeFile(client + 'version.json', JSON.stringify({ version }));
const helpers = (await readFile(root + 'public/js/plan.js', 'utf8')).replace(/^export /gm, '');
await writeFile(client + 'sw.js', (await readFile(root + 'public/sw.js', 'utf8')).replace('/*__PLAN__*/', () => helpers).replace('__VERSION__', version).replace('__FILES__', JSON.stringify([...shell.map(f => f === '/index.html' ? '/' : f), '/version.json'])));

// Server, as one file
const strip = s => s.replace(/^import .*$/gm, '');
const [books, push, accounts, index] = await Promise.all(['books', 'push', 'accounts', 'index'].map(f => readFile(root + `worker/${f}.js`, 'utf8')));
await writeFile(out + 'server/index.js', `${books.replace(/^export /gm, '')}\n${push.replace(/^export /gm, '')}\n${accounts.replace(/^export /gm, '')}\n${strip(index).replace('export async function tick', 'async function tick')}`);
await mkdir(out + '.openai', { recursive: true }); await cp(root + '.openai/hosting.json', out + '.openai/hosting.json');
console.log('Built', version, '-', shell.length, 'files for offline use');
