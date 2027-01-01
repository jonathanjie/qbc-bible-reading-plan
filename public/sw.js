/*__PLAN__*/
const V = '__VERSION__', SHELL = 'shell-' + V, FILES = __FILES__, KEEP = ['bible-v1', 'asr-v1'];
self.addEventListener('install', e => e.waitUntil(caches.open(SHELL).then(c => Promise.all(FILES.map(async f => {
  const r = await fetch(f, { cache: 'reload' }); if (!r.ok) throw new Error(f);
  // A host may redirect; browsers refuse a stored redirect for a page load, so keep a plain copy
  await c.put(f, r.redirected ? new Response(await r.blob(), { headers: r.headers }) : r);
})))));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== SHELL && !KEEP.includes(k)).map(k => caches.delete(k)))).then(() => clients.claim())));
self.addEventListener('message', e => { if (e.data === 'update') skipWaiting(); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/') || u.pathname.startsWith('/asr/') || u.pathname.startsWith('/bible/') || u.pathname.endsWith('.ics')) return;
  if (e.request.mode === 'navigate') return e.respondWith(caches.match('/', { cacheName: SHELL }).then(r => r || fetch(e.request)));
  e.respondWith(caches.match(u.pathname, { cacheName: SHELL }).then(r => r || fetch(e.request)));
});

const kv = k => new Promise(ok => {
  const r = indexedDB.open('bible2027', 1);
  r.onupgradeneeded = () => { r.transaction.abort(); }; // never create the database from here
  r.onerror = () => ok(undefined);
  r.onsuccess = () => { const q = r.result.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => { ok(q.result); r.result.close(); }; q.onerror = () => { ok(undefined); r.result.close(); }; };
});
self.addEventListener('push', e => e.waitUntil((async () => {
  let title = 'Bible in 1 Year', body = '';
  try {
    const [data, s] = await Promise.all([caches.match('/plan.json').then(r => r || fetch('/plan.json')).then(r => r.json()), kv('settings')]);
    const d = clamp(iso(new Date())), L = ['en', 'hans', 'hant'].indexOf(s?.lang ?? 'en'), p = new Plan(data);
    title = longDate(d, Math.max(0, L)); body = p.refs(p.day(d), Math.max(0, L)) || p.week(d).r[Math.max(0, L)];
  } catch { /* a plain reminder is still shown */ }
  await registration.showNotification(title, { body, tag: 'daily', icon: '/icons/192.png', badge: '/icons/badge.png', data: '/' });
})()));
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async cs => { const c = cs[0]; if (c) { c.postMessage('today'); return c.focus(); } return clients.openWindow('/'); }));
});
