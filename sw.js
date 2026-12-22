/* Zorgt dat de app ook zonder internet opent en screenshots via "Delen" kan ontvangen. */
const APP = 'app-v6', LEZER = 'lezer-v1';
const BESTANDEN = ['./', 'index.html', 'style.css', 'talen.js', 'app.js', 'herkenning.js', 'sync.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-180.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(APP).then(c => c.addAll(BESTANDEN.map(b => new Request(b, { cache: 'no-cache' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(k => Promise.all(k.filter(n => ![APP, LEZER, 'gedeeld'].includes(n)).map(n => caches.delete(n))))
    .then(() => self.clients.claim()));
});

async function ontvang(request) {
  const form = await request.formData(), c = await caches.open('gedeeld');
  for (const [i, b] of form.getAll('screenshot').entries())
    await c.put(`gedeeld-${i}`, new Response(b, { headers: { 'Content-Type': b.type || 'image/png' } }));
  return Response.redirect('./?gedeeld=1', 303);
}
async function eerstNet(request) {
  const c = await caches.open(APP);
  try {
    /* no-cache: GitHub Pages laat browsers 10 minuten een oude versie bewaren, zo komt een update meteen binnen. */
    const r = await fetch(request.url, { cache: 'no-cache' });
    if (r.ok) c.put(request, r.clone());
    return r;
  } catch (err) {
    const r = await c.match(request, { ignoreSearch: true }) || (request.mode === 'navigate' && await c.match('./'));
    if (r) return r;
    throw err;
  }
}
async function eerstCache(request) {
  const c = await caches.open(LEZER), oud = await c.match(request);
  if (oud) return oud;
  const r = await fetch(request);
  if (r.ok) c.put(request, r.clone());
  return r;
}
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method === 'POST' && u.origin === location.origin && u.pathname.endsWith('/delen')) return e.respondWith(ontvang(e.request));
  if (e.request.method !== 'GET') return;
  if (u.origin === location.origin) e.respondWith(eerstNet(e.request));
  else if (u.hostname === 'cdn.jsdelivr.net') e.respondWith(eerstCache(e.request));
});
