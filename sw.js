'use strict';

const CACHE_NAME = 'tdtu-hub-static-v18';
const CORE_ASSETS = [
  '/', '/index.html', '/styles.css', '/data.js', '/app.js',
  '/manifest.webmanifest', '/assets/favicon.svg',
  '/assets/icon-192.png', '/assets/icon-512.png'
];
const NETWORK_FIRST_PATHS = new Set([
  '/', '/index.html', '/styles.css', '/data.js', '/app.js', '/manifest.webmanifest'
]);

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith('tdtu-hub-static-') && key !== CACHE_NAME).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // API responses are always handled by the network and are never cached as the app shell.
  if (url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate' || NETWORK_FIRST_PATHS.has(url.pathname)) {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(request, response.clone());
          return response;
        }
        // Prefer a known-good cached app shell over a transient server-side 5xx/4xx.
        const cached = await caches.match(request) || (request.mode === 'navigate' ? await caches.match('/index.html') : null);
        return cached || response;
      } catch (error) {
        const cached = await caches.match(request) || (request.mode === 'navigate' ? await caches.match('/index.html') : null);
        if (cached) return cached;
        throw error;
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(request, response.clone());
    }
    return response;
  })());
});
