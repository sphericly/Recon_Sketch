/* Prepared by Batuhan Alkaya | https://github.com/sphericly */
/* ==========================================================================
   Field Recon Sketch - service worker
   - App shell (index.html with all libraries inlined, manifest, icons) is
     cached on install -> the app loads and reloads with NO internet.
     Strategy: stale-while-revalidate (cached copy first, update in background;
     a new index.html is used on the next launch).
   - Map tiles (any cross-origin HTTPS image: Esri, OSM, Sentinel-2, MapTiler,
     custom XYZ/WMS) are cached at runtime in TILE_CACHE (cache-first). The
     page's "Download offline area" tool writes into the same cache. A tile that
     is missing while offline returns 504, so the map shows a cached lower zoom.
   Bump VERSION when you change sw.js or the shell file list.
   ========================================================================== */
const VERSION = 'v1.11.7-r1'; // rollback: new cache name so devices refresh
const SHELL_CACHE = 'recon-shell-' + VERSION;
const TILE_CACHE = 'recon-tiles-v1'; // must match TILE_CACHE in index.html
const SHELL = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png', './icon-maskable-512.png'];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    // cache: 'reload' bypasses the HTTP cache so a fresh copy is stored
    await Promise.all(SHELL.map(async url => {
      try { const res = await fetch(new Request(url, { cache: 'reload' })); if (res.ok) await cache.put(url, res); }
      catch (e) { /* optional files (icons) may be missing - the app still works */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith('recon-shell-') && k !== SHELL_CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin === self.location.origin) {
    if (req.mode === 'navigate' || /\/(index\.html)?$/.test(url.pathname)) { event.respondWith(shell(event, './index.html')); return; }
    if (SHELL.some(s => new URL(s, self.location).pathname === url.pathname)) { event.respondWith(shell(event, req)); return; }
    return;
  }
  // map tiles = cross-origin HTTPS images
  if (req.destination === 'image' && url.protocol === 'https:') { event.respondWith(tile(req)); return; }
  // everything else (e.g. Nominatim search, Wayback release list): network only
});

/** Stale-while-revalidate for the app shell. */
async function shell(event, key) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(key, { ignoreSearch: true });
  const network = fetch(typeof key === 'string' ? new Request(key, { cache: 'no-cache' }) : new Request(key.url, { cache: 'no-cache' }))
    .then(res => { if (res && res.ok) cache.put(key, res.clone()); return res; })
    .catch(() => null);
  if (cached) { event.waitUntil(network); return cached; }
  const res = await network;
  return res || new Response('<h1>Offline</h1><p>The app has not been cached yet. Open it once while online.</p>', { status: 503, headers: { 'Content-Type': 'text/html' } });
}

/** Cache-first for tiles. Requests are upgraded to CORS so responses can be stored
    (opaque responses would waste quota). If CORS fails, fall back to the original
    no-cors request so the map still displays online. */
async function tile(req) {
  const cache = await caches.open(TILE_CACHE);
  const hit = await cache.match(req.url, { ignoreVary: true });
  if (hit) return hit;
  try {
    const res = await fetch(req.url, { mode: 'cors', credentials: 'omit' });
    if (res.ok) { cache.put(req.url, res.clone()).catch(() => { }); return res; }
    return res;
  } catch (e) {
    try { return await fetch(req); } catch (e2) {
      return new Response('', { status: 504, statusText: 'Offline - tile not cached' });
    }
  }
}
