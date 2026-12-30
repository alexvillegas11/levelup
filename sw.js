// Valor — offline cache. Shows the saved copy instantly, then refreshes it in the background.
const CACHE = 'levelup-v264';
const SHELL = ['./', 'index.html', 'platform.js', 'holo.js', 'body.json', 'hero.jpg', 'ex_mclimb.png', 'sch2.jpg', 'day1.jpg', 'day2.jpg', 'day3.jpg', 'day4.jpg', 'day5.jpg', 'day6.jpg', 'day7.jpg', 'day8.jpg', 'day9.jpg', 'day10.jpg', 'day11.jpg', 'day12.jpg', 'day13.jpg', 'day14.jpg', 'day15.jpg', 'day16.jpg', 'day17.jpg', 'day18.jpg', 'day19.jpg', 'day20.jpg', 'day21.jpg', 'day22.jpg', 'day23.jpg', 'day24.jpg', 'day25.jpg', 'day26.jpg', 'day27.jpg', 'day28.jpg', 'day29.jpg', 'day30.jpg', 'day31.jpg', 'day32.jpg', 'day33.jpg', 'day34.jpg', 'day35.jpg', 'day36.jpg', 'day37.jpg', 'day38.jpg', 'day39.jpg', 'day40.jpg', 'day41.jpg', 'day42.jpg', 'day43.jpg', 'day44.jpg', 'day45.jpg', 'day46.jpg', 'day47.jpg', 'day48.jpg', 'day49.jpg', 'day50.jpg', 'day51.jpg', 'day52.jpg', 'day53.jpg', 'day54.jpg', 'day55.jpg', 'day56.jpg', 'day57.jpg', 'day58.jpg', 'day59.jpg', 'day60.jpg', 'day61.jpg', 'day62.jpg', 'day63.jpg', 'day64.jpg', 'day65.jpg', 'day66.jpg', 'day67.jpg', 'day68.jpg', 'day69.jpg', 'day70.jpg', 'day71.jpg', 'day72.jpg', 'day73.jpg', 'day74.jpg', 'day75.jpg', 'ign_cover.jpg', 'ig_3211.jpg', 'ig_3212.jpg', 'ig_3213.jpg', 'ig_3214.jpg', 'ig_3215.jpg', 'ig_3216.jpg', 'ig_3219.jpg', 'ig_3220.jpg', 'ig_3222.jpg', 'ig_3223.jpg', 'ig_3224.jpg', 'ig_3225.jpg', 'ig_3226.jpg', 'ig_3227.jpg', 'ig_3228.jpg', 'ig_3229.jpg', 'ig_3230.jpg', 'ig_3231.jpg', 'ig_3232.jpg', 'ig_3233.jpg', 'ig_3234.jpg', 'ig_3236.jpg', 'ig_3237.jpg', 'ig_3238.jpg', 'ig_c24.jpg', 'ig_c30.jpg', 'ig_c38.jpg', 'ig_c42.jpg', 'ig_c51.jpg', 'ig_c63.jpg', 'ig_c78.jpg', 'ig_c79.jpg', 'manifest.json', 'valor-touch-icon.png', 'zxing.min.js',
  'https://cdn.jsdelivr.net/npm/three@0.149.0/build/three.min.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(SHELL.map(u => c.add(u).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  const own = u.origin === location.origin, cdn = /cdn\.jsdelivr\.net|fonts\.(googleapis|gstatic)\.com/.test(u.host);
  if (!own && !cdn) return;               // never cache the AI server
  e.respondWith(caches.open(CACHE).then(async c => {
    const hit = await c.match(e.request, { ignoreSearch: own });
    const fresh = own && /\.html$|\/$|\.js$/.test(u.pathname);
    const net = fetch(e.request, fresh ? { cache: 'no-store' } : undefined).then(r => { if (r && (r.ok || r.type === 'opaque')) c.put(e.request, r.clone()); return r; }).catch(() => hit);
    if (own && /\.html$|\/$|\.js$/.test(u.pathname)) return net.then(r => r || hit);   // app page: newest first, cached when offline
    return hit || net;
  }));
});

// reminders
self.addEventListener('push', e => {
  let m = {}; try { m = e.data ? e.data.json() : {}; } catch (_) { m = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(m.title || 'Valor', { body: m.body || '', tag: m.tag || undefined, icon: 'valor-192.png', badge: 'valor-192.png', data: { url: m.url || './' } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => { for (const c of cs) if ('focus' in c) return c.focus(); return self.clients.openWindow((e.notification.data && e.notification.data.url) || './'); }));
});
