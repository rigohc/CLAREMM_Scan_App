const CACHE = 'rastro-shell-24';
const entry = '/app/index.html';
const assetPaths = [
  '/', entry, '/saz-catalog/product-option-values.json', '/manifest.webmanifest', '/rastro/commercial.css', '/rastro/media/inicio.webp',
  '/rastro/media/inicio-movil.webp', '/rastro/media/escaner.webp', '/rastro/media/demo-bota-small.webp', '/rastro/media/demo-bota-detail.webp',
  ...[
    'tokens.css', 'app.css', 'components.mjs', 'data.mjs', 'demo.mjs', 'dashboard.mjs', 'app.mjs', 'errors.mjs',
    'navigation.mjs', 'legacy-entry.mjs', 'legacy-recovery.mjs', 'login.mjs',
    'icon.svg', 'icon-192.png', 'icon-512.png', 'fonts/inter.woff2', 'fonts/manrope.woff2',
    'inventory.css', 'inventory.mjs', 'inventory-domain.mjs', 'inventory-repository.mjs', 'inventory-demo.mjs', 'catalog-outbox.mjs', 'product.mjs', 'product-photo.mjs', 'product-media.mjs',
    'scanner.css', 'scanner.mjs', 'size-runs.mjs', 'scan-domain.mjs', 'scan-store.mjs', 'scan-workflow.mjs', 'scan-references.mjs', 'scan-cloud.mjs', 'recognition.mjs',
    'labels.mjs', 'labels.css', 'labels-domain.mjs', 'labels-symbols.mjs', 'labels-render.mjs',
    'labels-export.mjs', 'labels-repository.mjs', 'labels-worker.mjs', 'tenant.mjs', 'tenant-service.mjs', 'tenant.css',
    'operations.mjs', 'operations.css', 'operations-domain.mjs', 'operations-service.mjs', 'operations-files.mjs',
    'operations-worker.js', 'integration-service.mjs', 'sheet-export.mjs',
  ].map(asset => '/app/' + asset),
  '/lib/workbook-reader.js', '/saz-reconcile.js?v=50-estados-saz', '/inventory-search.js?v=54',
  '/saz-prep-excel.js?v=56', '/lib/corridas-core.js?v=53',
];
const staticAssets = new Set(assetPaths.map(path => new URL(path, self.location.origin).href));

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(assetPaths)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (event.request.mode === 'navigate' && /^\/(?:$|index\.html$|login\/?$|platform\/?$|(?:app|demo)(?:\/|$))/.test(url.pathname)) {
    const fallback = /^(\/|\/index\.html)$/.test(url.pathname) ? '/' : entry;
    event.respondWith(fetch(event.request).catch(async () => (await caches.open(CACHE)).match(fallback)));
  } else if (staticAssets.has(url.href)) {
    event.respondWith(caches.open(CACHE).then(async cache => (await cache.match(event.request)) || fetch(event.request)));
  }
});
