// Keeps a copy of the app on the phone so it opens with no signal.
// Open the saved release immediately. A new worker installs its own complete release.
// Styles and code carry the version in their address, so a new page never runs with an old app.js.
const VERSION = '2026.12.18.1';
const CACHE = 'rep-tally-' + VERSION;
const FILES = [`app.css?v=${VERSION}`, `app.js?v=${VERSION}`, 'manifest.json', 'icon-180.png', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const shell = await fetch('./', { cache: 'reload' });
    const version = (await shell.clone().text()).match(/name="app-version" content="([^"]+)"/)?.[1];
    if (!shell.ok || version !== VERSION) throw new Error('The complete app release is not available yet');
    const cache = await caches.open(CACHE);
    await cache.addAll(FILES.map(f => new Request(f, { cache: 'reload' })));
    await cache.put('./', shell);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('rep-tally-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('message', e => {
  if (e.data === 'rep-tally-version') e.ports[0]?.postMessage(VERSION);
});

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      const saved = await (await caches.open(CACHE)).match('./');
      return saved || fetch(req, { cache: 'no-store' });
    })());
    return;
  }

  // App files: the saved copy first. Anything else (such as the "Check for update" request) always goes to the network.
  if (!/\.(css|js|png|json)$/.test(url.pathname)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = await cache.match(req, { ignoreSearch: /\.(png|json)$/.test(url.pathname) });
    if (saved) return saved;
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  })());
});
