const BUILD = null;
const releasePrefix = 'rastro-shell-release-';
const cacheName = releasePrefix + BUILD.release;
const assets = new Set(BUILD.assets.map(path => new URL(path, self.location.origin).href));
const shellRoute = /^\/(?:login\/?$|platform\/?$|(?:app|demo)(?:\/|$))/;
const releasedAsset = /^\/rastro-assets\/([a-f0-9]{32})\//;

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll(BUILD.assets.map(path => new Request(path, { cache: 'reload' })))));
});

self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});

async function cleanObsoleteShells() {
  const keys = await caches.keys();
  const own = keys.indexOf(cacheName);
  if (own < 2) return;
  const older = keys.slice(0, own).filter(key => key.startsWith(releasePrefix));
  if (older.length < 2) return;
  const windows = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
    .filter(client => shellRoute.test(new URL(client.url).pathname));
  const releases = await Promise.all(windows.map(client => new Promise(resolve => {
    const channel = new MessageChannel();
    const finish = value => { clearTimeout(timer); channel.port1.close(); resolve(value); };
    const timer = setTimeout(() => finish(null), 1_500);
    channel.port1.onmessage = event => finish(event.data?.release || null);
    client.postMessage({ type: 'RASTRO_RUNNING_RELEASE' }, [channel.port2]);
  })));
  if (releases.some(release => !/^[a-f0-9]{32}$/.test(release || ''))) return;
  const current = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
    .filter(client => shellRoute.test(new URL(client.url).pathname));
  if (current.some(client => !windows.some(window => window.id === client.id))) return;
  const protectedCaches = new Set(releases.map(release => releasePrefix + release));
  // Keep one complete previous shell for transitions and browser history.
  await Promise.all(older.slice(0, -1).filter(key => !protectedCaches.has(key)).map(key => caches.delete(key)));
}

self.addEventListener('message', event => {
  if (event.data?.type === 'RASTRO_WORKER_RELEASE') {
    event.ports[0]?.postMessage({ release: BUILD.release });
  } else if (event.data?.type === 'RASTRO_APPLY_RELEASE' && event.data.release === BUILD.release) {
    event.waitUntil(self.skipWaiting());
  } else if (event.data?.type === 'RASTRO_CLEAN_SHELLS' && event.data.release === BUILD.release) {
    event.waitUntil(cleanObsoleteShells().catch(() => {}));
  }
});

async function legacyAsset(request) {
  // Pages opened before automatic releases still use the old canonical URLs.
  const legacy = (await caches.keys()).filter(key => /^rastro-shell-\d+$/.test(key))
    .sort((a, b) => Number(b.split('-').at(-1)) - Number(a.split('-').at(-1)));
  for (const key of legacy) {
    const hit = await caches.match(request, { cacheName: key });
    if (hit) return hit;
  }
  return fetch(request);
}

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname === '/version.json') return;
  if (request.mode === 'navigate' && shellRoute.test(url.pathname)) {
    event.respondWith(caches.match(BUILD.entry, { cacheName }).then(hit => hit || fetch(request)));
  } else if (request.mode === 'navigate' && (url.pathname === '/' || url.pathname === '/index.html')) {
    event.respondWith(fetch(request).catch(() => caches.match(BUILD.landing, { cacheName })));
  } else if (url.pathname === '/manifest.webmanifest') {
    event.respondWith(fetch(request).catch(() => caches.match(request, { cacheName })));
  } else if (assets.has(url.href)) {
    event.respondWith(caches.match(request, { cacheName }).then(hit => hit || fetch(request)));
  } else {
    const release = releasedAsset.exec(url.pathname)?.[1];
    if (release) {
      event.respondWith(caches.match(request, { cacheName: releasePrefix + release, ignoreSearch: true }).then(hit => hit || fetch(request)));
    } else if (/\.(?:mjs|js|css|woff2|webp|png|svg|json)$/.test(url.pathname) && !url.pathname.startsWith('/api/')) {
      event.respondWith(legacyAsset(request));
    }
  }
});
