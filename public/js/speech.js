// Recording and on-phone transcription. Nothing here sends audio anywhere.
const CACHE = 'asr-v1';
let worker, loadedLang = null, on = {};
const info = () => fetch('/asr/manifest.json').then(r => { if (!r.ok) throw new Error('net'); return r.json(); });
export const modelFor = lang => lang === 'en' ? 'en' : 'zh';
export async function downloaded(lang) { try { const c = await caches.open(CACHE), m = modelFor(lang); return !!(await c.match(`/asr/${m}.done`)); } catch { return false; } }
export const sizeMB = async lang => Math.round((await info()).models[modelFor(lang)].bytes / 1e6);

// Models come in parts, because some hosts cap a file at 25 MB. Each finished part is kept, so a dropped download resumes.
export async function download(lang, progress) {
  const all = await info(), m = all.models[modelFor(lang)], c = await caches.open(CACHE);
  let got = 0;
  for (const p of [...all.shared, ...m.parts]) {
    if (!(await c.match(p.url))) {
      const r = await fetch(p.url); if (!r.ok || !r.body) throw new Error('net');
      const rd = r.body.getReader(), bits = []; let n = 0;
      for (;;) { const { done, value } = await rd.read(); if (done) break; bits.push(value); n += value.length; progress(Math.min(.99, (got + n) / m.bytes)); }
      if (n !== p.bytes) throw new Error('net');
      await c.put(p.url, new Response(new Blob(bits)));
    }
    got += p.bytes; progress(Math.min(.99, got / m.bytes));
  }
  await c.put(`/asr/${modelFor(lang)}.done`, new Response('1'));
}
const gunzip = async blob => new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
// The server may already have unpacked a .gz; the first two bytes tell
const unpack = async blob => { const b = new Uint8Array(await blob.slice(0, 2).arrayBuffer()); return b[0] === 31 && b[1] === 139 ? gunzip(blob) : blob.arrayBuffer(); };
async function ready(lang) {
  if (worker && loadedLang === lang) return;
  worker?.terminate(); loadedLang = null;
  const all = await info().catch(async () => (await (await caches.open(CACHE)).match('/asr/manifest.json')).json());
  const c = await caches.open(CACHE); c.put('/asr/manifest.json', new Response(JSON.stringify(all)));
  const blob = async u => { const r = await c.match(u); if (!r) throw new Error('net'); return r.blob(); };
  const m = all.models[modelFor(lang)];
  const [model, vad, para] = await Promise.all([Promise.all(m.parts.map(p => blob(p.url))).then(b => unpack(new Blob(b))), blob(all.vad).then(unpack), blob(all.para).then(unpack)]);
  worker = new Worker('/js/asr-worker.js');
  await new Promise((ok, no) => {
    worker.onmessage = e => { const d = e.data; if (d.type === 'ready') ok(); else if (d.type === 'error') { no(new Error(d.text)); on.error?.(d.text); } else on[d.type]?.(d); };
    worker.onerror = () => { no(new Error('worker')); on.error?.('worker'); };
    worker.postMessage({ type: 'load', model, vad, para, lang: lang === 'hant' ? 'zh-Hant' : lang === 'hans' ? 'zh-Hans' : 'en', wasm: all.wasm.map(u => new URL(u, location.href).href) }, [model, vad, para]);
  });
  loadedLang = lang;
}
// Words to text. TinyASR gives {text, join}: join means no space before it, as in Chinese and for punctuation.
export function joinWords(ws) {
  let o = '';
  for (const w of ws) o += (o && !w.join && !/^\n/.test(w.text) && !/\n$/.test(o) ? ' ' : '') + w.text;
  return o.trim();
}

let ctx, stream, wake, level = 0, buf = [], len = 0, running = false;
export const volume = () => level;
export const isRecording = () => running;
function flush() { if (!len) return; const a = new Float32Array(len); let o = 0; for (const b of buf) { a.set(b, o); o += b.length; } buf = []; len = 0; worker.postMessage({ type: 'audio', x: a }, [a.buffer]); }
// Averages down to 16 kHz when the phone records faster
export function resampler(rate) {
  const k = rate / 16000; let sum = 0, n = 0, pos = 0;
  return x => {
    if (k === 1) return x;
    const o = [];
    for (const v of x) { sum += v; n++; pos++; if (pos >= k) { o.push(sum / n); sum = n = 0; pos -= k; } }
    return Float32Array.from(o);
  };
}
export async function start(lang, handlers) {
  on = handlers;
  stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } }); // asked first, while the tap still counts
  try {
    await ready(lang);
    worker.postMessage({ type: 'start' });
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    await ctx.audioWorklet.addModule('/js/mic-worklet.js'); await ctx.resume();
    const node = new AudioWorkletNode(ctx, 'mic'), down = resampler(ctx.sampleRate);
    node.port.onmessage = e => {
      if (!running) return;
      const a = down(e.data); let s = 0; for (const v of a) s += v * v; level = Math.sqrt(s / (a.length || 1));
      buf.push(a); len += a.length; if (len >= 16000) flush();
    };
    ctx.createMediaStreamSource(stream).connect(node);
    running = true;
    stream.getTracks()[0].onended = () => { if (running) on.interrupted?.(); };
    wake = await navigator.wakeLock?.request('screen').catch(() => null);
  } catch (e) { release(); throw e; }
}
function release() { running = false; level = 0; stream?.getTracks().forEach(t => { t.onended = null; t.stop(); }); ctx?.close().catch(() => {}); wake?.release().catch(() => {}); ctx = stream = wake = null; }
export function stop() { if (!running) return; release(); flush(); worker.postMessage({ type: 'finish' }); }
export function abandon() { release(); buf = []; len = 0; worker?.terminate(); worker = null; loadedLang = null; }
export const forget = () => caches.delete(CACHE);
