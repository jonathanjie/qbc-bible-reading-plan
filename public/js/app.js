import * as P from './plan.js';
import * as DB from './store.js';
import * as Sp from './speech.js';
import * as Sy from './sync.js';
import { ic, sea, tent, star } from './art.js';

const app = document.getElementById('app'), $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const LANGS = ['en', 'hans', 'hant'], HTML = ['en', 'zh-Hans', 'zh-Hant'];
const DEFAULTS = { lang: 'en', version: 'ESV', dest: 'bg', size: 1, theme: 'auto', reminder: null, remAsked: false, group: null, ready: false, seenInstall: false, stt: null };
let plan, text, S = { ...DEFAULTS }, ticks = {}, list = [], config = null, version = '', shelf = null, installEvent = null, view = {}, shownDay = '';
const L = () => LANGS.indexOf(S.lang);
const t = (k, v = {}) => text.t[k][L()].replace(/\{(\w+)\}/g, (_, x) => v[x]);
const now = () => P.clamp(P.iso(new Date()));
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const phone = ios || /Android/.test(navigator.userAgent);
const save = async patch => { Object.assign(S, patch); try { S = await DB.mod('settings', s => ({ ...(s ? { ...DEFAULTS, ...s } : S), ...patch })); later(); } catch { toast(t('saveFail')); } };
const zhText = () => S.version === 'CUV' || S.version === 'CNV'; // both read and play as 和合本 inside the app
const go = h => { location.hash = h; };

// ---- small pieces
const btn = (label, act, o = {}) => `<button type="button" class="b ${o.c || ''}" data-act="${act}"${o.d ? ` data-v="${esc(o.d)}"` : ''}${o.off ? ' disabled' : ''}>${o.i ? ic(o.i, 20) : ''}<span>${label}</span></button>`;
const lnk = (label, href, o = {}) => `<a class="b ${o.c || ''}" href="${esc(href)}"${o.x || ''}>${o.i ? ic(o.i, 20) : ''}<span>${label}</span></a>`;
const icon = (i, label, act, d = '') => `<button type="button" class="ib" data-act="${act}" data-v="${esc(d)}" aria-label="${esc(label)}">${ic(i)}</button>`;
const gear = () => `<a class="ib" href="#/settings" aria-label="${t('settings')}">${ic('gear')}</a>`;
const tabs = on => `<nav class="tabs" aria-label="${t('app')}">${[['today', '#/'], ['plan', '#/plan'], ['journal', '#/journal'], ['group', '#/group']].map(([k, h]) => `<a href="${h}"${k === on ? ' aria-current="page"' : ''}>${ic(k, 24, k === on ? 2.3 : 1.7)}<span>${t(k)}</span></a>`).join('')}</nav>`;
const title = d => { const [a, b] = P.dateParts(d, L()); return `<h1 tabindex="-1">${a}<br>${b}</h1><p class="ss">${t('s' + P.season(d))}</p>`; };
const seg = (act, opts, on, c = '') => `<div class="seg ${c}">${opts.map(([v, l]) => `<button type="button" data-act="${act}" data-v="${v}" aria-pressed="${v === on}"${v === 'hans' ? ' lang="zh-Hans"' : v === 'hant' ? ' lang="zh-Hant"' : ''}>${l}</button>`).join('')}</div>`;
let toastTimer;
function toast(msg, action) {
  const e = $('#toast'); clearTimeout(toastTimer);
  e.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button">${esc(action[0])}</button>` : ''}`; e.classList.add('on');
  if (action) $('button', e).onclick = action[1]; else toastTimer = setTimeout(() => e.classList.remove('on'), 4500);
}
function ask(question, yes, o = {}) {
  const d = $('#ask');
  d.innerHTML = `<p id="askText">${esc(question)}</p>${o.html || ''}<div class="btns">${`<button type="button" class="b cream" value="0">${t('cancel')}</button>`}<button type="button" class="b ${o.bad ? 'cream bad' : ''}" value="1">${esc(yes)}</button></div>`;
  return new Promise(ok => {
    const end = v => { d.onclose = null; d.onclick = null; if (d.open) d.close(); ok(v); };
    d.onclick = e => { const b = e.target.closest('button'); if (b) end(b.value === '1'); };
    d.onclose = () => end(false); d.showModal();
  });
}

// ---- where a reading opens
const out = ' target="_blank" rel="noopener"';
const openOne = (d, i) => S.dest === 'app' ? [`#/read/${d}`, ''] : [S.dest === 'yv' ? P.youversion(plan, plan.day(d)[i], S.version, L()) : P.gateway(plan, [plan.day(d)[i]], S.version, L()), out];
function openAll(d) {
  const rs = plan.day(d);
  if (S.dest === 'app') return [`#/read/${d}`, ''];
  if (S.dest === 'bg') return [P.gateway(plan, rs, S.version, L()), out];
  const next = Math.max(0, rs.findIndex((_, i) => !(ticks[d] || []).includes(i))); // YouVersion takes one at a time: the next unread
  return openOne(d, next);
}
function readings(d, roles = true) {
  const rs = plan.day(d), friday = plan.sermons.has(d);
  return rs.map((r, i) => {
    const [href, x] = openOne(d, i), ref = plan.ref(r, L());
    return `<div class="rd"><a href="${esc(href)}"${x}>${roles && friday && !i ? `<span class="small">${t('sermon')}</span>` : ''}<b>${ref}</b></a><span class="small">${t('min', { n: r.m })}</span><button type="button" class="tick" data-act="tick" data-v="${d},${i}" aria-pressed="${(ticks[d] || []).includes(i)}" aria-label="${esc(t('markRead', { r: ref }))}">${ic('check', 22, 2.4)}</button></div>`;
  }).join('');
}
function readButtons(d) {
  const [href, x] = openAll(d), n = plan.day(d).reduce((a, r) => a + r.m, 0);
  return `<div class="btns">${lnk(t('readMin', { n }), href, { x })}${btn(t('listen'), 'listen', { c: 'lime', i: 'play', d })}</div>`;
}
const notes = d => [...new Set(plan.day(d).map(r => r.b))].filter(b => text.notes[b]).map(b => `<section class="card"><span class="small">${t('about', { b: plan.name(b, L()) })}</span><p>${text.notes[b][L()]}</p></section>`).join('');

// ---- screens
const V = {};
V.day = d => {
  shownDay = d; const w = plan.week(d), q = w.r[L()], back = d !== now() ? `<div class="btns">${lnk(t('goToday'), '#/', { c: 'line' })}</div>` : '';
  if (P.dow(d) === 0) {
    const s = plan.sermonFor(d), rs = plan.day(d);
    const svc = s && !rs.length ? (() => { const f = P.addDays(d, -2), [h, x] = openOne(f, 0); return `<div class="rd"><a href="${esc(h)}"${x}><span class="small">${t('service')}</span><b>${plan.ref(s, L())}</b></a>${ic('next')}</div>`; })() : `<p class="lb">${t('service')}</p>`;
    return `<header class="sun"><div>${title(d)}</div>${gear()}</header><main class="body">${svc}${rs.length ? readings(d) + readButtons(d) : ''}
<h2 class="lb">${t('overview')}</h2><p>${esc(w.o[L()])}</p><section class="panel"><h2 class="small" style="font-family:var(--sans)">${t('reflection')}</h2><p class="q">${esc(q)}</p><div class="btns">${lnk(t('speak'), `#/new/${d}/week/speak`, { c: 'lime', i: 'mic' })}${lnk(t('write'), `#/new/${d}/week/type`, { c: 'alt', i: 'journal' })}</div></section>${back}</main>${tabs('today')}`;
  }
  const adv = d >= '2027-12-01', camp = plan.day(d).some(r => r.b === 'LEV' || r.b === 'NUM' || (r.b === 'EXO' && r.s[0][0] >= 25));
  return `<header class="hero${adv ? ' night' : ''}">${adv ? star() : camp ? tent() : sea()}<div>${title(d)}</div>${gear()}</header><main class="body">${readings(d)}${readButtons(d)}
<a class="card" href="#/new/${d}/week/speak"><span class="small">${t('weekly')}</span><span class="q">${esc(q)}</span></a>${d === P.LAST ? `<a class="card row" href="#/lookback"><b>${t('lookback')}</b>${ic('next')}</a>` : ''}${d === now() ? remCard() : ''}${notes(d)}${back}</main>${tabs('today')}`;
};
V.plan = m => {
  const a = P.monday(m), b = P.addDays(a, 6), days = Array.from({ length: 7 }, (_, i) => P.addDays(a, i)).filter(x => x >= P.FIRST && x <= P.LAST), T = now(), C = ['#e7e8a9', '#e7e8a9', '#ebbdb8', '#aed2f1', '#aed2f1', '#fad09c', '#fad09c'];
  const mid = P.clamp(P.addDays(a, 3)), se = P.season(mid), starts = [...P.SEASONS, '2028-01-01'];
  const len = i => Math.round((P.parse(starts[i + 1]) - P.parse(starts[i])) / 864e5);
  return `<main class="pg"><div class="row"><h1 tabindex="-1">${P.monthName(mid, L())}</h1><div style="display:flex;margin-right:-12px">${a > P.FIRST ? icon('back', t('prevWeek'), 'week', P.addDays(a, -7)) : ''}${b < P.LAST ? icon('next', t('nextWeek'), 'week', P.addDays(a, 7)) : ''}</div></div>
<div class="strip" role="group" aria-label="${t('seasons')}">${P.SEASONS.map((s, i) => `<button type="button" data-act="week" data-v="${s}" style="flex:${len(i)} 1 0;background:${C[i]}" aria-label="${esc(t('s' + i))}"${i === se ? ' aria-current="true"' : ''}></button>`).join('')}</div><p class="small" style="margin-top:6px">${t('s' + se)}</p>
<h2 style="margin:20px 0 8px">${P.range(days[0], days.at(-1), L())}</h2>${days.map(d => {
    const rs = plan.day(d), done = rs.length && rs.every((_, i) => (ticks[d] || []).includes(i));
    return `<a class="wk${d === T ? ' now' : ''}" href="#/day/${d}"${d === T ? ' aria-current="date"' : ''}><span class="n">${P.parse(d).getDate()}</span><span class="d">${P.shortDay(d, L())}</span><span class="r">${rs.length ? rs.map(r => plan.ref(r, L())).join('<br>') : t('sundayRow')}</span>${done ? ic('check', 20, 2.4) : ''}</a>`;
  }).join('')}${P.monday(T) !== a ? `<div class="btns">${btn(t('goToday'), 'week', { c: 'line', d: T })}</div>` : ''}</main>${tabs('plan')}`;
};
const about = e => e.k === 'week' ? plan.week(e.d).r[L()] : plan.refs(plan.day(e.d), L());
const card = e => `<a class="en${e.k === 'week' ? ' w' : ''}" href="#/entry/${esc(e.id)}"><span style="font-size:14px">${P.longDate(e.d, L())}</span><span class="t">${esc(e.text)}</span><span class="small">${esc(about(e))}</span></a>`;
V.journal = () => {
  const d = now(), k = P.dow(d) ? 'day' : 'week';
  return `<main class="pg"><div class="row"><h1 tabindex="-1">${t('journal')}</h1><div style="margin-right:-12px">${gear()}</div></div><p class="small" style="display:flex;gap:8px;align-items:center;margin-top:6px">${ic('lock', 18)}${t(synced() ? 'savedSync' : 'saved')}</p>
<div class="btns">${lnk(t('speak'), `#/new/${d}/${k}/speak`, { i: 'mic' })}${lnk(t('write'), `#/new/${d}/${k}/type`, { c: 'cream', i: 'journal' })}</div>${d >= '2027-12-26' ? `<a class="card row" href="#/lookback"><b>${t('lookback')}</b>${ic('next')}</a>` : ''}<div style="margin-top:20px">${list.length ? list.map(card).join('') : `<p class="small">${t('noEntries')}</p>`}</div></main>${tabs('journal')}`;
};
V.lookback = () => {
  const first = list.filter(e => e.d <= '2027-01-31').at(-1) || list.at(-1), q = plan.weeks.at(-1).r[L()];
  const [a, b] = P.dateParts(P.LAST, L());
  return `<div style="background:var(--adv);min-height:100dvh"><header class="hero night">${star()}<div><h1 tabindex="-1">${a}<br>${b}</h1></div></header><main class="body" style="padding-top:20px">${first ? `<p><b>${P.longDate(first.d, L())}</b></p><p style="font:italic 400 29px/1.25 var(--serif);white-space:pre-line;margin:6px 0 22px;padding-bottom:22px;border-bottom:1px solid var(--mute)">${esc(first.text)}</p>` : ''}<p><b>${t('reflection')}</b></p><p style="font:400 27px/1.22 var(--serif);margin-top:6px">${esc(q)}</p><div class="btns">${lnk(t('speak'), `#/new/${P.LAST}/week/speak`, { i: 'mic' })}${lnk(t('write'), `#/new/${P.LAST}/week/type`, { c: 'alt', i: 'journal' })}</div><div class="btns">${lnk(t('allEntries'), '#/journal', { c: 'line' })}</div></main></div>${tabs('journal')}`;
};

// An entry being spoken or typed. `view.e` is the entry, `view.mode` is idle | get | load | rec | wait | type
const sttLang = () => S.stt || S.lang;
V.entry = () => {
  const { e, mode, err, pct } = view, sl = sttLang();
  let b = '';
  if (mode === 'type') b = `<label class="small" for="entry" style="display:block;margin:22px 0 8px">${t('entry')}</label><textarea id="entry" maxlength="200000">${esc(e.text)}</textarea>${err ? `<p class="note" style="color:var(--ink)">${esc(err)}</p>` : ''}<div class="btns">${btn(t('save'), 'saveEntry', { c: 'lime' })}${btn(t('share'), 'shareEntry', { c: 'alt', i: 'share' })}</div><div class="btns">${btn(t(e.text ? 'addMore' : 'record'), 'toSpeak', { c: 'line', i: 'mic' })}${e.c ? btn(t('delete'), 'delEntry', { c: 'line', i: 'bin' }) : ''}</div>`;
  else if (mode === 'rec' || mode === 'wait') b = `<div class="cen"><div class="bars" aria-hidden="true">${'<i></i>'.repeat(17)}</div><p role="status" style="font-size:20px;font-weight:600">${t(mode === 'rec' ? 'recording' : 'transcribing')}</p>${mode === 'rec' ? `<button type="button" class="big s" data-act="stopRec" aria-label="${t('stop')}">${ic('stop', 44)}</button>` : ''}<p class="live" id="live"></p></div>`;
  else b = `<div style="margin-top:28px">${seg('sttLang', [['en', 'English'], ['hans', '简体'], ['hant', '繁體']], sl, 'w')}</div><div class="cen" style="margin-top:34px"><button type="button" class="big" data-act="${view.have ? 'startRec' : 'getModel'}" aria-label="${t(view.have ? 'record' : 'sttDownload')}"${mode === 'idle' ? '' : ' disabled'}>${ic(view.have ? 'mic' : 'down', 64, 1.5)}</button><p role="status" style="font-weight:600">${mode === 'get' ? t('sttLoading', { n: Math.round(pct * 100) }) : mode === 'load' ? t('sttPreparing') : view.have ? t('record') : t('sttDownload')}</p>${!view.have && mode === 'idle' && view.mb ? `<p class="small" style="margin-top:-14px">${t('sttSize', { n: view.mb })}</p>` : ''}${err ? `<p role="alert">${esc(err)}</p>` : ''}<p class="small" style="max-width:310px">${t('sttLocal')}</p>${btn(t('type'), 'toType', { c: 'line' })}</div>`;
  return `<main class="pg nt dk"><div class="row"><button type="button" class="ib" style="margin-left:-12px" data-act="closeEntry" aria-label="${t('close')}">${ic('x')}</button><span class="small" style="display:flex;gap:6px;align-items:center">${ic('lock', 18)}${t('private')}</span></div><p class="small" style="margin-top:14px">${P.longDate(e.d, L())}</p><h1 class="q" tabindex="-1" style="font-size:29px;line-height:1.2">${esc(about(e))}</h1>${b}</main>`;
};
V.share = e => {
  const q = e.k === 'week' ? about(e) : `${P.longDate(e.d, L())}: ${about(e)}`;
  return `<main class="pg nt"><button type="button" class="ib" style="margin-left:-12px" data-act="histBack" aria-label="${t('back')}">${ic('back')}</button><h1 tabindex="-1" style="margin:10px 0 24px">${t('share')}</h1><label for="msg"><b>${t('message')}</b></label><textarea id="msg" style="margin-top:8px">${esc(q + '\n\n' + e.text)}</textarea><p class="note">${t('shareCheck')}</p><div class="btns">${btn(t('share'), 'sendShare', { i: 'share' })}</div></main>`;
};

// Reading in the app
const PX = [19, 22, 27];
V.read = d => {
  const zh = view.zh, E = zh ? (S.lang === 'hant' ? 2 : 1) : 0, rs = plan.day(d);
  return `<main class="pg nt"><div class="row"><a class="ib" style="margin-left:-12px" href="${d === now() ? '#/' : '#/day/' + d}" aria-label="${t('back')}">${ic('back')}</a>${seg('readLang', [['0', 'English'], ['1', '中文']], zh ? '1' : '0')}</div><h1 tabindex="-1" style="font-size:36px;margin-top:12px">${plan.refs(rs, E)}</h1><div class="txt" lang="${HTML[E]}" style="font-size:${PX[S.size]}px">${view.text ? rs.map(r => passage(r, E)).join('') + `<p class="small" style="margin-top:26px;font-family:var(--sans)">${t(E ? 'creditZh' : 'creditEn')}</p>` : view.textErr ? `<p class="note" style="font:400 16px/1.5 var(--sans)">${t('textFail')}</p>` : ''}</div></main><section class="player" id="player" aria-label="${t('listen')}"></section>`;
};
function passage(r, E) {
  let h = '';
  for (const [a, va, z, vz] of r.s) for (let c = a; c <= z; c++) {
    h += `<h2>${plan.chapters(r.b) === 1 ? plan.name(r.b, E) : `${!E && r.b === 'PSA' ? 'Psalm' : plan.name(r.b, E)} ${c}`}</h2><p>`;
    for (const [n, s] of view.text[r.b][c - 1]) if (!(va && c === a && n < va) && !(vz && c === z && n > vz)) h += `<sup>${n}</sup>${esc(s)} `;
    h += '</p>';
  }
  return h;
}
// Kept by the page itself, so it is there offline even if the service worker had not taken over yet
async function bible(E) {
  const u = `/bible/${E}.json?v=1`, c = await caches.open('bible-v1').catch(() => null), hit = await c?.match(u);
  if (hit) return hit;
  const r = await fetch(u); if (!r.ok) throw new Error('net');
  await c?.put(u, r.clone()).catch(() => {}); return r;
}
async function loadText() {
  const v = view, E = v.zh ? (S.lang === 'hant' ? 'hant' : 'hans') : 'en';
  try { v.text = await (await bible(E)).json(); } catch { v.textErr = true; }
  if (view === v) draw(false);
}
// One audio element for the whole app, started inside the tap so iPhones allow it
const au = new Audio(); au.preload = 'none';
const A = { d: '', zh: false, list: [], i: 0 };
const track = ([b, c]) => `https://audio.bible.helloao.org/api/${A.zh ? 'cmn_cuv' : 'BSB'}/${b}/${c}/audio/${A.zh ? 'mandarin' : 'souer'}.mp3`;
const trackName = ([b, c]) => plan.chapters(b) === 1 ? plan.name(b, L()) : `${!L() && b === 'PSA' ? 'Psalm' : plan.name(b, L())} ${c}`;
function cue(d, zh) { if (A.d === d && A.zh === zh) { A.v = S.version; return; } au.pause(); Object.assign(A, { d, zh, v: S.version, list: plan.chaptersIn(plan.day(d)), i: 0 }); au.removeAttribute('src'); }
function playAt(i) {
  A.i = i; au.src = track(A.list[i]); au.play().catch(e => { if (e.name !== 'AbortError') toast(t('audioFail')); });
  if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: trackName(A.list[i]), artist: t('app'), artwork: [{ src: '/icons/512.png', sizes: '512x512' }] });
}
const toggle = () => au.paused ? (au.src ? au.play().catch(() => toast(t('audioFail'))) : playAt(A.i)) : au.pause();
const skip = () => { if (A.i + 1 < A.list.length) playAt(A.i + 1); };
function player() {
  const e = $('#player'); if (!e || !A.list.length) return;
  e.innerHTML = `<div>${trackName(A.list[A.i])}</div>${icon('rew', t('rew'), 'rew')}${A.i + 1 < A.list.length ? icon('skip', t('nextCh'), 'skip') : ''}<button type="button" class="ib pb" data-act="toggle" aria-label="${t(au.paused ? 'play' : 'pause')}">${ic(au.paused ? 'play' : 'pause', 26)}</button>`;
}
for (const k of ['play', 'pause', 'emptied']) au.addEventListener(k, player);
au.addEventListener('ended', () => { if (A.i + 1 < A.list.length) playAt(A.i + 1); else { A.i = 0; au.removeAttribute('src'); au.load(); player(); } });
if ('mediaSession' in navigator) for (const [k, f] of [['play', toggle], ['pause', toggle], ['nexttrack', skip], ['seekbackward', () => { au.currentTime = Math.max(0, au.currentTime - 15); }]]) try { navigator.mediaSession.setActionHandler(k, f); } catch { /* not on this phone */ }

// Group shelf
async function api(path, method = 'GET', data, token) {
  const r = await fetch('/api/' + path, { method, headers: { ...(data && { 'content-type': 'application/json' }), ...(token && { authorization: 'Bearer ' + token }) }, body: data && JSON.stringify(data) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || 'server'), { status: r.status }); return j;
}
const why = e => t(e.status === 404 ? 'badCode' : e.status ? 'serverBad' : 'offline');
const COL = ['#c4d82e', '#00b4cc', '#fad09c', '#ebbdb8'];
V.group = () => {
  if (!S.group) return `<main class="pg dk"><h1 tabindex="-1">${t('groupTitle')}</h1><p style="margin:12px 0 26px">${t('groupIntro')}</p><label for="code" class="small" style="display:block;margin-bottom:8px">${t('groupCode')}</label><input id="code" class="in" maxlength="10" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${esc(view.code || '')}"><div class="btns">${btn(t('join'), 'join', { c: 'lime' })}</div><div class="btns">${btn(t('create'), 'createGroup', { c: 'line' })}</div></main>${tabs('group')}`;
  const ch = shelf?.ch || {}, full = plan.books.filter(b => (ch[b[0]] || []).length === b[4]), size = i => Math.round(56 + Math.min(plan.books[i][4], 70) ** .5 * 6.2);
  let k = 0; const rows = [17, 22, 27].map(n => `<div class="shelf">${Array.from({ length: n }, () => { const b = plan.books[k], f = (ch[b[0]] || []).length / b[4]; return `<i style="height:${size(k)}px;--f:${Math.round(f * 100)}%;--c:${COL[k++ % 4]}"></i>`; }).join('')}</div>`).join('');
  return `<main class="pg dk"><h1 tabindex="-1">${t('groupTitle')}</h1><p style="margin:10px 0 4px">${t('groupSub')}</p><div role="img" aria-label="${esc(t('booksOf', { n: full.length }) + (full.length ? ': ' + full.map(b => b[L() + 1]).join(L() ? '、' : ', ') : ''))}">${rows}</div><p style="margin:14px 0 2px;font:400 23px/1.2 var(--serif)">${t('booksOf', { n: full.length })}</p><div class="btns">${btn(t('addCh'), 'addCh', { c: 'lime', i: 'check' })}</div><p class="small" style="text-align:center;margin-top:10px">${view.err ? esc(view.err) : t('noNames')}</p><div class="btns">${btn(t('invite'), 'invite', { c: 'line', i: 'share' })}${btn(t('leave'), 'leave', { c: 'line' })}</div></main>${tabs('group')}`;
};
async function loadShelf() {
  const v = view; if (!S.group) return;
  shelf ??= await DB.get('shelf').catch(() => null); if (shelf?.code !== S.group) shelf = null;
  if (view === v) draw(false);
  try { const s = await api('group/' + S.group); v.err = ''; if (S.group === s.code) { shelf = s; DB.set('shelf', s).catch(() => {}); } } catch (e) { v.err = why(e); }
  if (view === v) draw(false);
}

V.install = () => `<header class="hero low">${sea()}<div><h1 tabindex="-1" style="max-width:280px">${t('installTitle')}</h1></div></header><main class="body" style="padding-top:20px;padding-bottom:32px">${installEvent ? btn(t('installBtn'), 'install', { c: 'lime', i: 'down' }) : `<p><b>${t(ios ? 'iosHow' : 'androidHow')}</b></p><ol class="st">${(ios ? [['ios1', 'share'], ['ios2', 'plus'], ['ios3', 'today']] : [['and1', 'dots'], ['and2', 'plus'], ['ios3', 'today']]).map(([k, i], n) => `<li><span class="n">${n + 1}</span><span class="t">${t(k)}</span><span class="i">${ic(i, 26)}</span></li>`).join('')}</ol>`}<p class="small" style="margin:18px 0 22px">${t('installWhy')}</p>${btn(t(installEvent ? 'skip' : 'continue'), 'installDone', { c: installEvent ? 'line' : '' })}</main>`;
const radios = (name, opts, on) => opts.map(([v, a, b]) => `<label class="opt"><input type="radio" name="${name}" value="${v}"${v === on ? ' checked' : ''}><span><b>${a}</b><span class="small">${b}</span></span></label>`).join('');
V.setup = () => `<main class="pg nt setup"><h1 tabindex="-1">${t('setup')}</h1><fieldset><legend>${t('language')}</legend>${seg('lang', [['en', 'English'], ['hans', '简体'], ['hant', '繁體']], S.lang, 'w')}</fieldset><fieldset><legend>${t('version')}</legend>${radios('version', [['ESV', 'ESV', t('esv')], ['NIV', 'NIV', t('niv')], ['CUV', '和合本', t('cuv')], ['CNV', t('cnvName'), t('cnv')]], S.version)}</fieldset><fieldset><legend>${t('openIn')}</legend>${radios('dest', [['bg', 'Bible Gateway', t('bgSub')], ['yv', 'YouVersion', t('yvSub')], ['app', t('inApp'), t('inAppSub')]], S.dest)}</fieldset><div style="height:24px"></div>${btn(t('continue'), 'setupDone')}<div class="btns">${lnk(t('syncHave'), '#/join', { c: 'line' })}</div></main>`;
// Reminder: chosen days and time, always set by the person
const WEEK = [1, 2, 3, 4, 5, 6, 0], dayName = (i, long) => long ? new Intl.DateTimeFormat(HTML[L()], { weekday: 'long', timeZone: 'UTC' }).format(Date.UTC(2027, 0, 3 + i)) : P.shortDay('2027-01-0' + (3 + i), L());
const clock = s => new Intl.DateTimeFormat(['en-GB', 'zh-Hans', 'zh-Hant'][L()], { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' }).format(Date.UTC(2027, 0, 3, ...s.split(':').map(Number)));
const remText = r => `${r.days.length === 7 ? t('everyDay') : WEEK.filter(i => r.days.includes(i)).map(i => dayName(i)).join(L() ? '、' : ', ')}${L() ? ' ' : ', '}${clock(r.time)}`;
const canPush = () => 'PushManager' in window && 'Notification' in window;
const remCard = () => S.ready && !S.reminder && !S.remAsked && config?.push && canPush() && Notification.permission !== 'denied' && Object.keys(ticks).length > 1 ? `<section class="card"><b>${t('daily')}</b><p class="small">${t('remWhat')}</p><div class="btns">${btn(t('remSet'), 'remOpen', { c: 'lime' })}${btn(t('notNow'), 'remNo', { c: 'alt' })}</div></section>` : '';
V.reminder = () => {
  const r = view.r ??= S.reminder ? { time: S.reminder.time, days: [...S.reminder.days] } : { time: '07:30', days: [...WEEK] };
  return `<main class="pg nt"><button type="button" class="ib" style="margin-left:-12px" data-act="histBack" aria-label="${t('back')}">${ic('back')}</button><h1 tabindex="-1">${t('daily')}</h1><p style="margin:12px 0 0">${t('remWhat')}</p>${canPush() ? `<h2 class="small" id="remDays" style="margin:26px 0 8px;font-family:var(--sans)">${t('days')}</h2><div class="seg w dd" role="group" aria-labelledby="remDays">${WEEK.map(i => `<button type="button" data-act="remDay" data-v="${i}" aria-pressed="${r.days.includes(i)}" aria-label="${dayName(i, true)}">${dayName(i)}</button>`).join('')}</div>
<label class="it" style="margin-top:18px"><span>${t('time')}</span><input type="time" id="remTime" value="${r.time}"></label><div class="btns" style="margin-top:26px">${btn(t(S.reminder ? 'save' : 'remOn'), 'remSave', { off: view.wait || !r.days.length })}</div>${S.reminder ? `<div class="btns">${btn(t('remOff'), 'remOff', { c: 'line' })}</div>` : ''}` : `<p class="note" style="margin-top:22px">${t('remInstall')}</p>${standalone() || !phone ? '' : `<div class="btns">${lnk(t('installTitle'), '#/install')}</div>`}`}</main>`;
};
V.settings = () => {
  const sel = (k, label, opts) => `<label class="it"><span>${label}</span><select data-set="${k}">${opts.map(([v, l]) => `<option value="${v}"${String(S[k]) === String(v) ? ' selected' : ''}>${l}</option>`).join('')}</select></label>`;
  const line = (label, act) => `<button type="button" class="it" data-act="${act}"><span>${label}</span>${ic('next', 18)}</button>`;
  return `<main class="pg nt set"><button type="button" class="ib" style="margin-left:-12px" data-act="histBack" aria-label="${t('back')}">${ic('back')}</button><h1 tabindex="-1">${t('settings')}</h1><h2>${t('reading')}</h2>${sel('version', t('version'), [['ESV', 'ESV'], ['NIV', 'NIV'], ['CUV', '和合本'], ['CNV', t('cnvName')]])}${sel('dest', t('openIn'), [['bg', 'Bible Gateway'], ['yv', 'YouVersion'], ['app', t('inApp')]])}${sel('lang', t('language'), [['en', 'English'], ['hans', '简体中文'], ['hant', '繁體中文']])}${sel('size', t('textSize'), [0, 1, 2].map(i => [i, t('sz' + i)]))}${sel('theme', t('appearance'), ['auto', 'light', 'dark'].map(k => [k, t(k)]))}
<h2>${t('reminders')}</h2>${config?.push ? `<a class="it" href="#/reminder"><span>${t('daily')}</span><span class="small" style="display:flex;gap:8px;align-items:center;margin-left:auto;text-align:right">${S.reminder ? remText(S.reminder) : t('off')}${ic('next', 18)}</span></a>` : ''}<a class="it" href="webcal://${location.host}/plan-${S.lang}.ics"><span>${t('calendar')}</span>${ic('next', 18)}</a>
<h2>${t('yourJournal')}</h2><a class="it" href="#/sync"><span>${t('sync')}</span><span class="small" style="display:flex;gap:8px;align-items:center;margin-left:auto">${t(sy ? 'on' : 'off')}${ic('next', 18)}</span></a>${line(t('backup'), 'backup')}${line(t('restore'), 'restore')}<input type="file" id="file" accept="application/json,.json" hidden>${line(t('wipe'), 'wipe')}${sy ? '' : `<p class="small" style="margin-top:14px">${t('localNote')}</p>`}${standalone() || !phone ? '' : `<div class="btns">${lnk(t('installTitle'), '#/install', { c: 'cream' })}</div>`}<p class="small" style="margin-top:22px">${t('appVersion')} ${esc(version)}</p></main>`;
};

// ---- syncing between one person's phones
let sy = null, syOff = null, syErr = '', syTimer, syBusy = null, syAgain = false; // syOff: turned off here, kept so it can go on where it stopped
const synced = () => !!sy?.made && !syErr && !Sy.dirty(sy, { settings: S, ticks, entries: list }).length;
const reload = async () => { const a = await DB.all(), x = await DB.get('sync'); if (a.settings.lang) S = { ...DEFAULTS, ...a.settings }; ticks = a.ticks; list = a.entries; sy = x && !x.off ? x : null; syOff = x?.off ? x : null; };
V.sync = () => {
  const back = `<button type="button" class="ib" style="margin-left:-12px" data-act="histBack" aria-label="${t('back')}">${ic('back')}</button>`;
  if (!sy) return `<main class="pg nt">${back}<h1 tabindex="-1">${t('sync')}</h1><p style="margin:14px 0 0">${t('syncWhat')}</p><p class="small" style="margin:10px 0 0">${t('syncPrivate')}</p>
<div class="btns" style="margin-top:28px">${syOff ? btn(t('syncBack'), 'syncBack', { off: view.wait }) : btn(t('syncStart'), 'syncStart', { off: view.wait })}</div><div class="btns">${lnk(t('syncHave'), '#/join')}</div>${Sy.canPasskey() && !syOff ? `<p class="small" style="margin-top:14px">${t('syncStartNote')}</p>` : ''}<p role="alert" style="margin-top:14px">${esc(view.err || '')}</p></main>`;
  const when = sy.last ? t('syncLast', { t: new Intl.DateTimeFormat(['en-GB', 'zh-Hans', 'zh-Hant'][L()], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(sy.last) }) : t('syncWait');
  return `<main class="pg nt">${back}<h1 tabindex="-1">${t('syncOn')}</h1><p role="status" style="margin-top:12px">${syErr ? esc(syErr) : when}</p><p class="small" style="margin-top:8px">${t('syncPrivate')}</p>
${view.show || !sy.pass ? `<section class="card"><span class="small">${t('syncCode')}</span><p style="font:600 19px/1.6 ui-monospace,Menlo,monospace;user-select:all;-webkit-user-select:all">${sy.code.replaceAll('-', '-<wbr>')}</p><p class="small">${t('syncKeep')}</p><div class="btns">${btn(t('copy'), 'syncCopy', { c: 'lime' })}${btn(t('share'), 'syncShare', { c: 'alt', i: 'share' })}</div></section>` : `<div class="btns">${btn(t('syncShow'), 'syncShow', { c: 'cream' })}</div>`}
<div class="btns">${btn(t('syncNow'), 'syncNow', { c: 'cream' })}</div>${!sy.pass && Sy.canPasskey() ? `<div class="btns">${btn(t('syncAddPass'), 'syncAddPass', { c: 'cream' })}</div>` : ''}<div class="btns" style="margin-top:30px">${btn(t('syncStop'), 'syncStop', { c: 'line' })}</div><div class="btns">${btn(t('syncDel'), 'syncDel', { c: 'line' })}</div></main>`;
};
V.join = () => `<main class="pg nt"><button type="button" class="ib" style="margin-left:-12px" data-act="histBack" aria-label="${t('back')}">${ic('back')}</button><h1 tabindex="-1">${t('syncHave')}</h1>
${Sy.canPasskey() ? `<div class="btns">${btn(t('syncPass'), 'syncPass', { off: view.wait })}</div>` : ''}<label for="scode" class="small" style="display:block;margin:22px 0 8px">${t('syncCode')}</label><input id="scode" class="in" maxlength="400" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${esc(view.code || '')}"><div class="btns">${btn(t('syncGo'), 'syncJoin', { c: 'cream', off: view.wait })}</div><p role="alert" style="margin-top:14px">${esc(view.err || '')}</p></main>`;
const later = (ms = 2500) => { if (!sy) return; clearTimeout(syTimer); syTimer = setTimeout(() => syncNow(), ms); };
function syncNow() { // one at a time; a change made during a pass gets another pass
  if (!sy) return Promise.resolve(); if (syBusy) { syAgain = true; return syBusy; }
  clearTimeout(syTimer);
  return syBusy = pass().finally(() => { syBusy = null; if (syAgain) { syAgain = false; later(400); } });
}
async function pass() {
  let got = false; const was = synced();
  const change = async fn => { const r = await DB.change(fn); if (r) { got ||= !!r.put.length || !!r.del.length || !Sy.same(r.ticks, ticks) || !Sy.same(Sy.mine(r.settings), Sy.mine(S)); await reload(); } return r; }; // what is on screen and in memory always follows what is stored
  const go1 = () => Sy.run({ store: { state: () => DB.get('sync'), read: DB.all, change }, send: (b, token) => api('sync', 'POST', b, token), pushOnly: !!view.e, busy: () => !!view.e });
  try { await (navigator.locks ? navigator.locks.request('sync', go1) : go1()); syErr = ''; } catch (e) {
    if (e.status === 404 && sy?.made) { await endSync(true); toast(t('syncGone')); got = true; }
    else { syErr = e.status ? t(e.status === 413 ? 'syncFull' : 'syncFail') : navigator.onLine ? t('syncFail') : t('syncWait'); console.warn('sync', e); }
  }
  const here = current[0];
  if (here === 'sync' || (got && ['day', 'plan', 'journal', 'lookback', 'settings'].includes(here)) || (here === 'journal' && was !== synced())) draw(false);
}
async function endSync(gone) { clearTimeout(syTimer); const x = sy; sy = null; syErr = ''; if (!view.e) view = {}; syOff = { ...(gone ? { ...Sy.fresh(Sy.fromCode(x.code)), pass: x.pass } : x), off: true }; await DB.set('sync', syOff); }
async function beginSync(secret, pass1) { const st = Sy.fresh(secret); st.pass = pass1; await DB.mod('settings', s => s ?? S); await DB.set('sync', st); await reload(); view = { show: true }; draw(); await syncNow(); }
// Checks the online copy is there before this phone joins it
async function joinSync(secret, pass1) {
  const v = view, code = Sy.toCode(secret); v.err = ''; v.wait = true; draw(false);
  try {
    await api('sync', 'POST', { since: 0, put: [] }, (await Sy.keys(secret)).token);
    const again = syOff?.code === code; if (!again && (list.length || Object.keys(ticks).length) && !await ask(t('syncMix'), t('continue'))) { v.wait = false; if (view === v) draw(false); return; }
    const first = !S.ready, st = again ? { ...syOff } : { ...Sy.fresh(secret), made: true }; delete st.off; st.pass ||= pass1;
    await DB.mod('settings', s => s ?? S); await DB.set('sync', st); await reload(); await syncNow(); await save({ ready: true });
    if (S.dest === 'app') fetchBible(); first ? location.replace('#/') : location.replace('#/sync');
  } catch (e) { v.wait = false; v.err = e.status === 404 ? t('syncNone') : why(e); if (view === v) draw(false); }
}
const passName = () => `Bible 2027, ${P.longDate(P.iso(new Date()), 0)} ${new Date().toTimeString().slice(0, 5)}`;

// ---- drawing and routes
let current = ['day'];
function draw(top = true) {
  applyLook();
  const [name, ...a] = current, y = scrollY, f = document.activeElement, fk = f?.dataset?.act && [f.dataset.act, f.dataset.v || ''];
  app.innerHTML = V[name](...a);
  if (name === 'read') player();
  if (top) { scrollTo(0, 0); if (booted) $('h1')?.focus({ preventScroll: true }); }
  else { scrollTo(0, y); if (fk) [...app.querySelectorAll(`[data-act="${fk[0]}"]`)].find(x => (x.dataset.v || '') === fk[1])?.focus({ preventScroll: true }); }
  booted = true;
}
let booted = false;
function show(...c) { current = c; draw(); }
function applyLook() {
  const dark = S.theme === 'dark' || (S.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'; document.documentElement.lang = HTML[L()]; document.title = t('app');
  $('meta[name=theme-color]').content = dark ? '#0b4654' : '#5fd0de';
}
async function leaveEntry() { // keeps what was typed if the person walks away mid-entry
  if (!view.e) return; readBox(); if (view.mode === 'rec' || view.mode === 'load') Sp.abandon();
  if (view.dirty && view.e.text.trim()) await persist(view.e);
}
const readBox = () => { const b = $('#entry'); if (b && view.e && b.value !== view.e.text) { view.e.text = b.value; view.dirty = true; } };
async function persist(e) {
  const u = Date.now(), x = { id: e.id, d: e.d, k: e.k, text: e.text.trim(), c: e.c || u, u };
  try { view.dirty = false; await DB.putEntry(x); e.c = x.c; list = await DB.entries(); later(); navigator.storage?.persist?.().catch(() => {}); return true; } catch { view.dirty = true; toast(t('saveFail')); return false; }
}
async function entryView(e, mode) {
  const v = view = { e, mode, have: false }; show('entry');
  v.have = await Sp.downloaded(sttLang()); if (!v.have) v.mb = await Sp.sizeMB(sttLang()).catch(() => 0);
  if (view === v && v.mode === 'idle') draw(false);
}
async function route() {
  await leaveEntry();
  const [, a = '', b, c, d] = location.hash.split('/'); view = {};
  later(600);
  if (!S.ready && !['install', 'setup', 'join'].includes(a)) return go(phone && !standalone() && !S.seenInstall ? '#/install' : '#/setup');
  if (a === 'day' && P.isDate(b)) return show('day', b);
  if (a === 'plan') return show('plan', now());
  if (a === 'journal') return show('journal');
  if (a === 'lookback') return show('lookback');
  if (a === 'group') { view.code = pendingCode; show('group'); return loadShelf(); }
  if (a === 'settings') { show('settings'); if (!config) { const v = view; config = await api('config').catch(() => null); if (view === v && config) draw(false); } return; }
  if (a === 'reminder') { show('reminder'); if (!config) config = await api('config').catch(() => null); return; }
  if (['install', 'setup', 'sync', 'join'].includes(a)) return show(a);
  if (a === 'read' && P.isDate(b) && plan.day(b).length) { view.zh = A.d === b && (A.v === S.version || !au.paused) ? A.zh : zhText(); cue(b, view.zh); show('read', b); return loadText(); }
  if (a === 'new' && P.isDate(b)) return entryView({ id: crypto.randomUUID(), d: b, k: c === 'week' ? 'week' : 'day', text: '' }, d === 'type' ? 'type' : 'idle');
  if (a === 'entry') { const e = list.find(x => x.id === b); if (e) return entryView({ ...e }, 'type'); return go('#/journal'); }
  if (a === 'share') { const e = list.find(x => x.id === b); if (e) return show('share', e); return go('#/journal'); }
  show('day', now());
}

// ---- actions
const X = {
  async tick(v) { const [d, i] = v.split(','), n = +i, s = new Set(ticks[d]), on = !s.has(n), put = all => { const x = new Set(all?.[d]); on ? x.add(n) : x.delete(n); const o = { ...all, [d]: [...x].sort() }; if (!x.size) delete o[d]; return o; }; ticks = put(ticks); draw(false); try { ticks = await DB.mod('ticks', put); later(); } catch { toast(t('saveFail')); } },
  listen(d) { cue(d, zhText()); playAt(A.i); go('#/read/' + d); },
  week(d) { current = ['plan', d]; draw(false); scrollTo(0, 0); },
  histBack() { history.length > 1 ? history.back() : go('#/'); },
  toggle, skip, rew() { au.currentTime = Math.max(0, au.currentTime - 15); },
  readLang(v) { const zh = v === '1'; if (zh === view.zh) return; const was = !au.paused; cue(current[1], zh); view = { zh }; draw(false); loadText(); if (was) playAt(0); },
  // entry
  async sttLang(v) { S.stt = v; save({}); const w = view; w.err = ''; w.have = await Sp.downloaded(v); w.mb = w.have ? 0 : await Sp.sizeMB(v).catch(() => 0); if (view === w) draw(false); },
  async getModel() {
    const v = view; v.mode = 'get'; v.pct = 0; v.err = ''; draw(false); let last = 0;
    try { await Sp.download(sttLang(), p => { v.pct = p; if (view === v && p - last > .01) { last = p; draw(false); } }); v.have = true; } catch { v.err = t('sttNet'); }
    v.mode = 'idle'; if (view === v) draw(false);
  },
  async startRec() {
    const v = view, words = []; v.mode = 'load'; v.err = ''; draw(false);
    const end = err => { const s = Sp.joinWords(words); if (s) { v.e.text = (v.e.text.trim() ? v.e.text.trim() + '\n\n' : '') + s; v.dirty = true; } v.err = err || (s ? '' : t('noSpeech')); v.mode = s || v.e.text ? 'type' : 'idle'; if (view === v) { draw(false); scrollTo(0, 0); } };
    try {
      await Sp.start(sttLang(), {
        words: m => { words.push(...m.words); const l = $('#live'); if (l) { l.textContent = Sp.joinWords(words); l.scrollTop = l.scrollHeight; } },
        done: () => end(), error: () => { Sp.abandon(); end(t('sttFail')); }, interrupted: () => X.stopRec(),
      });
      if (view !== v) return Sp.abandon();
      v.mode = 'rec'; draw(false); meter(v);
    } catch (e) { v.mode = 'idle'; v.err = t(e.name === 'NotAllowedError' || e.name === 'NotFoundError' ? 'micDenied' : 'sttFail'); if (view === v) draw(false); }
  },
  stopRec() { if (view.mode !== 'rec') return; const keep = $('#live')?.textContent; view.mode = 'wait'; draw(false); if (keep) $('#live').textContent = keep; Sp.stop(); },
  toType() { view.mode = 'type'; view.err = ''; draw(false); $('#entry').focus(); }, toSpeak() { readBox(); view.mode = 'idle'; view.err = ''; draw(false); entryCheck(); },
  closeEntry() { X.histBack(); },
  async saveEntry() { readBox(); if (!view.e.text.trim()) return $('#entry').focus(); if (await persist(view.e)) { view = {}; location.replace('#/journal'); toast(t('saved')); } },
  async shareEntry() { readBox(); if (!view.e.text.trim()) return $('#entry').focus(); if (await persist(view.e)) { const id = view.e.id; view = {}; history.replaceState(null, '', '#/entry/' + id); go('#/share/' + id); } },
  async delEntry() { const e = view.e; if (!await ask(t('delEntry'), t('delete'), { bad: true })) return; await DB.delEntry(e.id); later(); list = await DB.entries(); view = {}; location.replace('#/journal'); },
  async sendShare() { const m = $('#msg').value.trim(); if (m) await send({ text: m }); },
  // group
  async join() { const c = $('#code').value.trim().toUpperCase(); if (!c) return $('#code').focus(); try { shelf = await api('group/' + encodeURIComponent(c)); await save({ group: shelf.code }); pendingCode = ''; draw(false); } catch (e) { toast(why(e)); } },
  async createGroup(_, b) { b.disabled = true; try { shelf = await api('group', 'POST'); await save({ group: shelf.code }); draw(false); } catch (e) { b.disabled = false; toast(why(e)); } },
  async addCh() {
    if (!shelf) return loadShelf();
    const seen = new Set(), add = [];
    for (const [d, v] of Object.entries(ticks)) for (const [b, c] of plan.chaptersIn(v.map(i => plan.day(d)[i]).filter(Boolean))) if (!(shelf.ch[b] || []).includes(c) && !seen.has(b + c)) { seen.add(b + c); add.push([b, c]); }
    if (!add.length) return toast(t('nothingAdd'));
    const by = {}; for (const [b, c] of add) (by[b] ??= []).push(c);
    const names = Object.entries(by).map(([b, cs]) => `${plan.name(b, L())} ${cs.sort((x, y) => x - y).join(', ')}`).join('<br>');
    if (!await ask(t('addAsk'), t('add'), { html: `<div class="list">${names}</div>` })) return;
    try { shelf = await api('group/' + S.group, 'POST', { add }); DB.set('shelf', shelf).catch(() => {}); draw(false); } catch (e) { toast(why(e)); }
  },
  invite() { send({ text: t('inviteText', { c: S.group }), url: `${location.origin}/?g=${S.group}` }); },
  async leave() { if (await ask(t('leaveAsk'), t('leave'))) { shelf = null; await save({ group: null }); DB.del('shelf').catch(() => {}); draw(); } },
  // reminder
  remOpen() { save({ remAsked: true }); go('#/reminder'); }, async remNo() { await save({ remAsked: true }); draw(false); },
  remDay(v) { const d = view.r.days, i = +v; view.r.days = d.includes(i) ? d.filter(x => x !== i) : [...d, i]; draw(false); },
  async remSave() {
    const v = view, r = { time: $('#remTime').value || v.r.time, days: [...v.r.days].sort() }; v.r.time = r.time; const ask1 = setPush(r); v.wait = true; draw(false); // the phone's own question must come straight from the tap
    try { if (await ask1) { await save({ reminder: r, remAsked: true }); toast(remText(r)); } } catch (e) { toast(e.status === undefined && navigator.onLine ? t('serverBad') : why(e)); }
    v.wait = false; if (view === v) draw(false);
  },
  async remOff() { try { await dropPush(); } catch { /* the phone side is off either way */ } await save({ reminder: null }); draw(false); },
  // sync. The passkey calls come first, while the tap still counts.
  async syncStart() {
    const secret = Sy.newSecret(); let id = '';
    if (Sy.canPasskey()) try { id = await Sy.savePasskey(secret, passName()); } catch { if (!await ask(t('syncUseCode'), t('syncUse'))) return; }
    await beginSync(secret, id);
  },
  async syncBack() { const st = { ...syOff }; delete st.off; await DB.set('sync', st); await reload(); draw(); await syncNow(); },
  async syncPass() { let s; try { s = await Sy.readPasskey(); } catch { view.err = t('syncNoPass'); return draw(false); } await joinSync(s, 'yes'); },
  async syncJoin() { view.code = $('#scode').value; const s = Sy.fromCode(view.code); if (!s) { view.err = t('syncBad'); return draw(false); } await joinSync(s); },
  syncShow() { view.show = true; draw(false); }, async syncNow() { await syncNow(); },
  async syncCopy() { try { await navigator.clipboard.writeText(sy.code); toast(t('copied')); } catch { /* the code can be selected by hand */ } },
  syncShare() { send({ text: `${t('syncCode')}: ${sy.code}\n${t('syncMine')}` }); },
  async syncAddPass() { try { const id = await Sy.savePasskey(Sy.fromCode(sy.code), passName()); await DB.change(a => ({ ...a, state: { ...a.state, pass: id }, put: [], del: [] })); await reload(); toast(t('syncPassSaved')); draw(false); } catch { toast(t('syncPassNo')); } },
  async syncStop() { if (await ask(t('syncStopAsk'), t('turnOff'))) { await endSync(); draw(); } },
  async syncDel() { if (!await ask(t('syncDelAsk'), t('delete'), { bad: true })) return; try { await api('sync', 'DELETE', null, (await Sy.keys(Sy.fromCode(sy.code))).token); await endSync(true); draw(); } catch (e) { toast(why(e)); } },
  // setup and settings
  async lang(v) { await save({ lang: v, stt: null, version: v === 'en' ? (zhText() ? 'ESV' : S.version) : (S.lang === 'en' ? 'CUV' : S.version) }); draw(false); },
  async install() { installEvent?.prompt(); await installEvent?.userChoice; installEvent = null; await save({ seenInstall: true }); go('#/setup'); },
  async installDone() { await save({ seenInstall: true }); go(S.ready ? '#/' : '#/setup'); },
  async setupDone() { await save({ ready: true }); if (S.dest === 'app') fetchBible(); location.replace(pendingCode ? '#/group' : '#/'); },
  async backup() {
    const name = `bible-2027-journal-${P.iso(new Date())}.json`, f = new File([await DB.backup(ticks)], name, { type: 'application/json' });
    if (ios && navigator.canShare?.({ files: [f] })) return navigator.share({ files: [f] }).catch(() => {});
    const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  },
  restore() { $('#file').click(); },
  async wipe() {
    if (sy) await syncNow(); // so the question can say truthfully whether everything is online
    if (!await ask(t(sy ? synced() ? 'wipeSync' : 'wipePart' : 'wipeAsk'), t('wipe'), { bad: true })) return; await syBusy; sy = null; await dropPush().catch(() => {}); await DB.wipe(); await Sp.forget().catch(() => {}); await caches.delete('bible-v1').catch(() => {}); location.replace('/'); location.reload(); },
};
const entryCheck = async () => { const v = view; v.have = await Sp.downloaded(sttLang()); if (!v.have) v.mb = await Sp.sizeMB(sttLang()).catch(() => 0); if (view === v && v.mode === 'idle') draw(false); };
function meter(v) { const b = document.querySelectorAll('.bars i'); if (view !== v || v.mode !== 'rec' || !b.length) return; const q = Math.min(1, Sp.volume() * 9); b.forEach((x, i) => { x.style.height = 8 + 80 * q * (.35 + .65 * Math.abs(Math.sin(i * 1.7 + performance.now() / 180))) + 'px'; }); setTimeout(() => meter(v), 110); }
async function send(data) {
  if (navigator.share) { try { return await navigator.share(data); } catch (e) { if (e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText([data.text, data.url].filter(Boolean).join('\n')); toast(t('copied')); } catch { /* the text is on screen to copy by hand */ }
}
const fetchBible = () => bible(zhText() ? (S.lang === 'hant' ? 'hant' : 'hans') : 'en').catch(() => {});

// ---- reminders
const key = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
async function setPush({ time, days }) {
  if (!('PushManager' in window) || !('Notification' in window)) { toast(t('remInstall')); return false; }
  const permitted = await Notification.requestPermission(); config ??= await api('config');
  if (permitted !== 'granted') { toast(t('remDenied')); return false; }
  const reg = await navigator.serviceWorker.ready, [h, m] = time.split(':').map(Number);
  const sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key(config.push) });
  await api('push', 'POST', { endpoint: sub.endpoint, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, minute: h * 60 + m, days: days.reduce((a, i) => a | 1 << i, 0) });
  return true;
}
async function dropPush() { const s = await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription(); if (s) { await api('push', 'DELETE', { endpoint: s.endpoint }).catch(() => {}); await s.unsubscribe(); } }

document.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b && !b.disabled) X[b.dataset.act](b.dataset.v, b); });
document.addEventListener('input', e => { if (e.target.id === 'entry' && view.e) { readBox(); clearTimeout(view.timer); const v = view; v.timer = setTimeout(() => { if (view === v && v.e.text.trim()) persist(v.e); }, 1500); } });
document.addEventListener('change', async e => {
  const el = e.target, k = el.dataset.set;
  if (el.type === 'radio') { await save({ [el.name]: el.value }); return; }
  if (el.id === 'file') { const f = el.files[0]; el.value = ''; if (!f) return; const b = DB.readBackup(await f.text()); if (!b) return toast(t('badFile')); try { const r = await DB.restore(b); ticks = r.ticks; list = await DB.entries(); later(); toast(t('restored', { n: r.n })); } catch { toast(t('saveFail')); } return; }
  if (el.id === 'remTime') { if (el.value) view.r.time = el.value; return; }
  if (!k) return;
  await save({ [k]: k === 'size' ? +el.value : el.value }); if (k === 'lang') S.stt = null; if (k === 'dest' && el.value === 'app') fetchBible(); draw(false);
});
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; if (current[0] === 'install') draw(false); });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => booted && applyLook());
// A phone may keep the app open overnight: move to the new day when it comes back
let lastNow;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { if (view.e) { readBox(); if (view.dirty && view.e.text.trim()) persist(view.e).then(syncNow); } else if (sy) syncNow(); return; }
  if (!booted) return; if (!view.e) reload().then(() => { if (['day', 'plan', 'journal', 'lookback'].includes(current[0])) draw(false); }); later(100); const d = now(); if (lastNow !== d) { lastNow = d; if (current[0] === 'day' || current[0] === 'plan') route(); }
  navigator.serviceWorker?.getRegistration().then(r => r?.update()).catch(() => {});
});

addEventListener('online', () => later(500));

let pendingCode = '';
async function boot() {
  const get = f => fetch(f).then(r => { if (!r.ok) throw new Error(f); return r.json(); });
  const [p, i, v] = await Promise.all([get('/plan.json'), get('/i18n.json'), get('/version.json')]);
  plan = new P.Plan(p); text = i; version = v.version;
  const q = new URLSearchParams(location.search).get('g'); if (q && /^[2-9A-Z]{10}$/i.test(q)) pendingCode = q.toUpperCase(); if (location.search) history.replaceState(null, '', '/' + location.hash);
  try {
    const s = await DB.get('settings'); ticks = await DB.get('ticks') || {}; await reload();
    if (s) S = { ...DEFAULTS, ...s };
    else { const n = (navigator.language || 'en').toLowerCase(); if (n.startsWith('zh')) { S.lang = /hant|tw|hk|mo/.test(n) ? 'hant' : 'hans'; S.version = 'CUV'; } }
  } catch (e) { console.error(e); setTimeout(() => toast(t('saveFail')), 500); }
  lastNow = now(); if (pendingCode && S.ready && !S.group) history.replaceState(null, '', '#/group');
  addEventListener('hashchange', route); await route(); // listens only once settings are loaded
  if ('serviceWorker' in navigator) {
    const had = !!navigator.serviceWorker.controller, reg = await navigator.serviceWorker.register('/sw.js');
    const offer = w => toast(t('update'), [t('refresh'), () => w.postMessage('update')]);
    if (reg.waiting && had) offer(reg.waiting);
    reg.addEventListener('updatefound', () => { const w = reg.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w); }); });
    let once = false; navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !once) { once = true; location.reload(); } });
    navigator.serviceWorker.addEventListener('message', e => { if (e.data === 'today') go('#/'); });
  }
  if (canPush() && (S.reminder || !S.remAsked)) api('config').then(c => { config = c; if (S.reminder) { if (c.push && Notification.permission === 'granted') return setPush(S.reminder); } else if (current[0] === 'day' && remCard()) draw(false); }).catch(() => {}); // keeps the time zone and address current
}
boot().catch(e => { console.error(e); app.innerHTML = '<main class="pg"><h1>Bible in 1 Year 2027</h1><p style="margin-top:16px">The app could not start. Check your connection and reload.<br>应用无法启动。请检查网络后重新加载。</p></main>'; });
