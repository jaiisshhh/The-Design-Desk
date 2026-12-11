/* System Design Academy service worker: offline support (production builds only).
 * - Navigations: network first, falling back to the cached app shell.
 * - Built assets, content chunks and images: cache first (file names are content-hashed).
 * - "Download for offline" in Settings fills the "sda-offline" cache from /offline-manifest.json.
 */
const RUNTIME = 'sda-runtime-v2';
// Module scripts are fetched in CORS mode (with an Origin header) and servers often answer
// "Vary: Origin"; the offline copies were stored without one, so Vary is ignored when matching.
const MATCH = { ignoreVary: true, ignoreSearch: false };
const SHELL = ['/', '/index.html', '/favicon.svg', '/manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(RUNTIME).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('sda-runtime-') && k !== RUNTIME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(RUNTIME).then((c) => c.put('/index.html', copy));
          return res;
        })
        .catch(() => caches.match('/index.html', MATCH)),
    );
    return;
  }

  const cacheable = /^\/(assets|content-assets|downloads)\//.test(url.pathname) || url.pathname === '/favicon.svg';
  event.respondWith(
    caches.match(req, MATCH).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok && cacheable) {
            const copy = res.clone();
            caches.open(RUNTIME).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
