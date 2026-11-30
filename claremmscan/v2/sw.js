const CACHE = 'rastro-v2-shell-10';
const BASE = self.registration.scope;
const entry = new URL('./', BASE).href;
const assets = [
  './', './index.html', './tokens.css', './app.css', './components.mjs', './data.mjs', './demo.mjs', './dashboard.mjs', './app.mjs',
  './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png', './fonts/inter.woff2', './fonts/manrope.woff2',
  './inventory.css', './inventory.mjs', './inventory-domain.mjs', './inventory-repository.mjs', './inventory-demo.mjs', './product.mjs',
  './scanner.css', './scanner.mjs', './scan-domain.mjs', './scan-store.mjs', './scan-workflow.mjs', './scan-cloud.mjs', './recognition.mjs',
  './labels.mjs', './labels.css', './labels-domain.mjs', './labels-symbols.mjs', './labels-render.mjs',
  './labels-export.mjs', './labels-repository.mjs', './labels-worker.mjs',
  './tenant.mjs', './tenant-service.mjs', './tenant.css',
  './operations.mjs', './operations.css', './operations-domain.mjs', './operations-service.mjs', './operations-files.mjs',
  './operations-worker.js', './integration-service.mjs', './sheet-export.mjs', '../lib/workbook-reader.js',
  '../saz-reconcile.js?v=50-estados-saz', '../inventory-search.js?v=54', '../saz-prep-excel.js?v=56',
  '../lib/corridas-core.js?v=53',
].map(path => new URL(path, BASE).href);
const staticAssets = new Set(assets);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(assets)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith('rastro-v2-shell-') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  // Requests for credentials and operational data always use the network.
  if (event.request.mode === 'navigate' && [new URL(BASE).pathname, new URL('index.html', BASE).pathname].includes(url.pathname)) {
    event.respondWith(fetch(event.request).catch(async () => (await caches.open(CACHE)).match(entry)));
  } else if (staticAssets.has(url.href)) {
    event.respondWith(caches.open(CACHE).then(async cache => (await cache.match(event.request)) || fetch(event.request)));
  }
});
