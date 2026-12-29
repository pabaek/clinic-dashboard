const CACHE_PREFIX = 'clinic-dashboard-admin:';
const CACHE_NAME = CACHE_PREFIX + 'v3.0.0';
const SHELL = [
  '/clinic-dashboard/admin/',
  '/clinic-dashboard/admin/index.html',
  '/clinic-dashboard/admin/api-bridge.js',
  '/clinic-dashboard/admin/manifest.webmanifest'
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
  // API 요청(Apps Script·Google OAuth·version.json) 및 POST는 절대 캐시하지 않음
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.endsWith('version.json')) return;
  if (!url.pathname.startsWith('/clinic-dashboard/admin/')) return;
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
