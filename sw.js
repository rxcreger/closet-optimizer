const V = 'wardrobe-v165';
const PHOTOS = 'closet-photos-1', KEEP = 600; // resized Supabase photos; kept when V changes, oldest dropped first
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(V).then(c => c.addAll(['/', '/manifest.webmanifest', '/icons/icon-192.png']))); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V && k !== PHOTOS).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const r = e.request; if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (r.mode === 'navigate') { e.respondWith(fetch(r).then(res => { caches.open(V).then(c => c.put('/', res.clone())); return res; }).catch(() => caches.match('/'))); return; }
  if (u.origin === location.origin && u.pathname === '/_vercel/image') {
    e.respondWith(caches.open(PHOTOS).then(async c => {
      const hit = await c.match(r); if (hit) return hit;
      const res = await fetch(r);
      if (res.ok) { const cp = res.clone(); e.waitUntil(c.put(r, cp).then(() => c.keys()).then(ks => Promise.all(ks.slice(0, Math.max(0, ks.length - KEEP)).map(k => c.delete(k)))).catch(() => {})); }
      return res;
    }));
    return;
  }
  if (u.pathname.startsWith('/img/') || u.pathname.startsWith('/icons/') || u.hostname.endsWith('gstatic.com') || u.hostname.endsWith('googleapis.com')) {
    e.respondWith(caches.match(r).then(hit => hit || fetch(r).then(res => { const cp = res.clone(); caches.open(V).then(c => c.put(r, cp)); return res; })));
  }
});
