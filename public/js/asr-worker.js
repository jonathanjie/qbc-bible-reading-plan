// Speech recognition off the main thread, with TinyASR (Apache-2.0, see /asr/LICENSE).
// The calling sequence follows TinyASR's own web demo. Audio comes in while the person talks and words come out as they settle.
let x, MEM, vad, para, model = 0, F = 0, lang = '', busy = Promise.resolve();
const mem = () => new Uint8Array(MEM.buffer);
function str(p) { if (!p) return ''; const m = mem(); let e = p; while (m[e]) e++; return new TextDecoder().decode(m.slice(p, e)); }
function put(b) { const p = x.tinyasr_alloc(b.length); mem().set(b, p); return [p, b.length]; }
const free = ([p, n]) => x.tinyasr_dealloc(p, n);
async function engine(urls) {
  for (const u of urls) {
    try {
      const b = await (await fetch(u)).arrayBuffer();
      if (!WebAssembly.validate(b)) continue;
      x = (await WebAssembly.instantiate(b, { env: { now: () => performance.now() / 1000 } })).instance.exports; MEM = x.memory; return;
    } catch { /* try the plainer build */ }
  }
  throw new Error('unsupported');
}
function load(buf) {
  const a = put(new Uint8Array(buf)), v = put(vad), err = x.tinyasr_alloc(256); mem()[err] = 0;
  const m = x.tinyasr_load(a[0], a[1], v[0], v[1], err, 256), e = str(err);
  free(a); free(v); x.tinyasr_dealloc(err, 256);
  if (!m) throw new Error(e || 'model');
  if (para) { const b = put(para), pe = x.tinyasr_alloc(256); x.tinyasr_set_para(m, b[0], b[1], pe, 256); free(b); x.tinyasr_dealloc(pe, 256); }
  return m;
}
function drain() { for (let r; F && (r = x.tinyasr_file_next(F));) postMessage({ type: 'words', words: JSON.parse(str(r)) }); }
async function handle(m) {
  if (m.type === 'load') {
    vad = new Uint8Array(m.vad); para = m.para && new Uint8Array(m.para); lang = m.lang;
    await engine(m.wasm); model = load(m.model); postMessage({ type: 'ready' });
  } else if (m.type === 'start') {
    if (F) { x.tinyasr_file_free(F); F = 0; }
    const l = put(new TextEncoder().encode(lang + '\0')), err = x.tinyasr_alloc(512); mem()[err] = 0;
    F = x.tinyasr_file_new(model, l[0], 1, err, 512); const e = str(err); free(l); x.tinyasr_dealloc(err, 512);
    if (!F) throw new Error(e || 'start');
  } else if (m.type === 'audio' && F) {
    for (let o = 0; o < m.x.length; o += 80000) {
      const c = m.x.subarray(o, o + 80000), p = x.tinyasr_alloc(c.length * 4);
      new Float32Array(MEM.buffer, p, c.length).set(c);
      try { x.tinyasr_file_push(F, p, c.length); } finally { x.tinyasr_dealloc(p, c.length * 4); }
      drain();
    }
  } else if (m.type === 'finish') {
    if (F) { x.tinyasr_file_finish(F); drain(); x.tinyasr_file_free(F); F = 0; }
    postMessage({ type: 'done' });
  }
}
onmessage = e => { busy = busy.then(() => handle(e.data)).catch(err => postMessage({ type: 'error', text: String(err?.message || err) })); };
