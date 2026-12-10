// Will's Wall's service worker. Two jobs.
//
// 1. The alerts (store/push.js): connects on the MoonBoard, logs on the Sun board.
//
// 2. Since 2026-12-10, a copy of the pages and pictures, so that the app still opens when the network does not answer
//    (Will, that day: the app "did not open... the phone said server did not respond"). The network always comes
//    first: whatever answers within a few seconds is shown, exactly as without this worker, and a copy is kept. Only
//    when the network fails, answers with a server error, or keeps the phone waiting is the last copy shown instead,
//    and the network's answer, if it comes, is kept for next time. Nothing from /api or the relay is ever kept: tick
//    lists, logs and the wall's state are always asked for live.
//    To take this away again: put back a worker with no 'fetch' listener whose 'activate' deletes the caches.
const KEEP = 'wall-v1';                  // a new name drops the old copies (see 'activate')
const WAIT_PAGE = 4000, WAIT_FILE = 3000;     // how long the network has before the kept copy is shown, in ms
const FILE = /\.(png|jpe?g|webp|gif|svg|ico|json|webmanifest)$/i;

self.addEventListener('install', e => {
  self.skipWaiting();
  // the two pages, so that a phone has them before it has opened them through this worker (a failure is no matter)
  e.waitUntil(caches.open(KEEP).then(c => c.addAll(['/', '/sun/'])).catch(() => {}));
});
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== KEEP) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('fetch', e => {
  const q = e.request;
  if (q.method !== 'GET' || q.headers.has('range')) return;
  const u = new URL(q.url);
  if (u.origin !== location.origin || u.pathname.startsWith('/api/')) return;      // live data: the network only
  const page = q.mode === 'navigate';
  if (!page && !FILE.test(u.pathname)) return;             // and only the site's own files are kept
  const key = page ? u.origin + u.pathname : u.href;       // a page is the same page whatever follows the ?
  let saved;
  const saving = new Promise(r => { saved = r; });
  const net = fetch(q).then(res => {
    if (res.ok && res.type === 'basic' && !res.redirected){
      const copy = res.clone();
      caches.open(KEEP).then(c => c.put(key, copy)).catch(() => {}).then(saved);
    } else saved();
    return res;
  }, err => { saved(); throw err; });
  e.waitUntil(saving);
  e.respondWith(answer(net, key, page ? WAIT_PAGE : WAIT_FILE));
});

async function answer(net, key, wait){
  let kept;
  try{ kept = await (await caches.open(KEEP)).match(key); }catch(e){}
  if (!kept) return net;                 // nothing kept yet: the network, as without this worker
  return new Promise(done => {
    const t = setTimeout(() => done(kept), wait);
    net.then(res => { clearTimeout(t); done(res.status >= 500 ? kept : res); },
             () => { clearTimeout(t); done(kept); });
  });
}

self.addEventListener('push', e => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch { m = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(m.title || "Will's Wall", {
    body: m.body || 'Somebody is on the wall.',
    tag: m.tag,
    icon: '/icon-192.png',
    data: { url: m.url || '/' },
  }).then(badge));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  badge();
  const url = new URL((e.notification.data && e.notification.data.url) || '/', location.origin).href;
  const path = new URL(url).pathname;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    // the Sun board's alerts open the Sun page, the MoonBoard's the MoonBoard's
    const same = list.find(c => new URL(c.url).pathname === path);
    return same ? same.focus() : self.clients.openWindow(url);
  }));
});

// The red number on the app's icon: how many of its notifications are still waiting. Opening the app clears it.
function badge() {
  return self.registration.getNotifications()
    .then(list => (self.navigator.setAppBadge ? self.navigator.setAppBadge(list.length) : null))
    .catch(() => {});
}
