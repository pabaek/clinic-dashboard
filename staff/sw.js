const CACHE_PREFIX = 'clinic-dashboard-staff:';
const CACHE_NAME = CACHE_PREFIX + 'v3.0.0';
const SHELL = [
  '/clinic-dashboard/staff/',
  '/clinic-dashboard/staff/index.html',
  '/clinic-dashboard/staff/staff-bridge.js',
  '/clinic-dashboard/staff/manifest.webmanifest'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE_NAME).then(c => c.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.endsWith('version.json')) return;
  if (!url.pathname.startsWith('/clinic-dashboard/staff/')) return;
  e.respondWith(
    fetch(e.request).then(res => {
      if (res && res.ok) {
        const clone = res.clone();
        caches.open(CACHE_NAME).then(c => c.put(e.request, clone)).catch(() => {});
      }
      return res;
    }).catch(() => caches.match(e.request))
  );
});
