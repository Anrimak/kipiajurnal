const CACHE_VERSION = 'kipia-v6-0';
const CACHE_NAME = 'kipia-cache-' + CACHE_VERSION;
const ASSETS = [
    './index.html?v=6.0',
    './journal.html?v=6.0',
    './dicts.html?v=6.0',
    './report.html?v=6.0',
    './style.css?v=6.0',
    './app.js?v=6.0',
    './dicts-manager.js?v=6.0',
    './report-manager.js?v=6.0',
    './manifest.json?v=6.0',
    './dicts.json?v=6.0',
    './icon-192.png',
    './icon-512.png'
];

self.addEventListener('install', (event) => {
    self.skipWaiting();
    event.waitUntil(
        caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS))
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then(keys => Promise.all(
            keys.map(k => {
                if (k.startsWith('kipia-cache-') && k !== CACHE_NAME) {
                    return caches.delete(k);
                }
            })
        )).then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);
    
    // HTML: network-first
    if (url.origin === location.origin && (url.pathname.endsWith('.html') || url.pathname.endsWith('/'))) {
        event.respondWith(
            fetch(event.request).then(r => {
                const copy = r.clone();
                caches.open(CACHE_NAME).then(c => c.put(event.request, copy));
                return r;
            }).catch(() => caches.match(event.request))
        );
        return;
    }
    
    // Assets: stale-while-revalidate
    if (url.origin === location.origin && (url.pathname.endsWith('.json') || url.pathname.endsWith('.js') || url.pathname.endsWith('.css'))) {
        event.respondWith(
            caches.match(event.request).then(cached => {
                const fetchPromise = fetch(event.request).then(networkResponse => {
                    caches.open(CACHE_NAME).then(cache => cache.put(event.request, networkResponse.clone()));
                    return networkResponse;
                }).catch(() => cached);
                return cached || fetchPromise;
            })
        );
        return;
    }
    
    event.respondWith(caches.match(event.request).then(r => r || fetch(event.request)));
});