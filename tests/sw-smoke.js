/* Service worker smoke tests with mocked Cache Storage and network. */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const listeners = {};
const cacheItems = new Map();
const deletedCaches = [];
let fetchImpl = async () => new Response('network ok', { status: 200 });
const cache = {
  async addAll(urls) { urls.forEach(url => cacheItems.set(url, new Response(`cached:${url}`, { status: 200 }))); },
  async put(request, response) { cacheItems.set(typeof request === 'string' ? request : request.url, response); },
  async match(request) { return cacheItems.get(typeof request === 'string' ? request : request.url) || null; }
};
const context = {
  URL,
  Promise,
  Response,
  fetch: (...args) => fetchImpl(...args),
  caches: {
    async open() { return cache; },
    async keys() { return ['tdtu-hub-static-v16', 'tdtu-hub-static-v17', 'unrelated-app-cache']; },
    async delete(key) { deletedCaches.push(key); return key.startsWith('tdtu-hub-static-'); },
    async match(request) { return cache.match(request); }
  },
  self: {
    location: { origin: 'https://tdtu-hub.test' },
    clients: { async claim() {} },
    async skipWaiting() {},
    addEventListener(name, callback) { listeners[name] = callback; }
  }
};

vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8'), context, { filename: 'sw.js' });

(async () => {
  // Install provides the app shell for a first offline visit.
  let installPromise;
  listeners.install({ waitUntil(promise) { installPromise = promise; } });
  await installPromise;
  assert.ok(cacheItems.has('/index.html'));

  // Activation may clean old TDTU HUB caches, but must not delete another
  // application cache sharing the same origin.
  let activatePromise;
  listeners.activate({ waitUntil(promise) { activatePromise = promise; } });
  await activatePromise;
  assert.deepEqual(deletedCaches.sort(), ['tdtu-hub-static-v16', 'tdtu-hub-static-v17']);
  assert.ok(!deletedCaches.includes('unrelated-app-cache'));

  // API routes must bypass service-worker caching altogether.
  let apiResponded = false;
  listeners.fetch({
    request: { method: 'GET', url: 'https://tdtu-hub.test/api/news', mode: 'cors' },
    respondWith() { apiResponded = true; }
  });
  assert.equal(apiResponded, false, 'API responses must always use the network and shared CDN policy.');

  // A server 503 should fall back to the cached app shell for navigation.
  fetchImpl = async () => new Response('server error', { status: 503 });
  let navigationPromise;
  listeners.fetch({
    request: { method: 'GET', url: 'https://tdtu-hub.test/calendar', mode: 'navigate' },
    respondWith(promise) { navigationPromise = promise; }
  });
  const navigationResponse = await navigationPromise;
  assert.equal(navigationResponse.status, 200);
  assert.equal(await navigationResponse.text(), 'cached:/index.html');

  // A successful network response replaces the cached app shell resource.
  fetchImpl = async () => new Response('latest app css', { status: 200 });
  let stylesPromise;
  listeners.fetch({
    request: { method: 'GET', url: 'https://tdtu-hub.test/styles.css', mode: 'same-origin' },
    respondWith(promise) { stylesPromise = promise; }
  });
  const stylesResponse = await stylesPromise;
  assert.equal(await stylesResponse.text(), 'latest app css');
  const cachedStyles = await cache.match('https://tdtu-hub.test/styles.css');
  assert.equal(await cachedStyles.text(), 'latest app css');

  console.log('TDTU HUB service worker/offline smoke tests: PASS');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
