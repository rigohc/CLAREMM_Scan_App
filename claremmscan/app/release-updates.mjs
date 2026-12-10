import { Button, h } from './components.mjs';

const checkInterval = 4 * 60_000;
const focusInterval = 20_000;
const releaseId = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const metadata = name => document.querySelector('meta[name="rastro-' + name + '"]')?.content || '';
const guardKey = 'rastro-reload-release';
const offlineStatus = 'Sin conexión. La versión instalada está disponible.';

export function createReleaseUpdates({ safeToReload }) {
  const release = metadata('release');
  const version = metadata('version');
  const sha = metadata('sha');
  const workers = navigator.serviceWorker;
  const known = new WeakMap();
  const observed = new WeakSet();
  const state = h('p', { role: 'status', class: 'release-status' });
  const timestamp = h('p', { class: 'release-checked' });
  const button = Button({ label: 'Buscar actualizaciones', onClick: () => void check(true) });
  const panel = h('section', { class: 'panel bridge-panel' }, h('h2', {}, 'Versión y actualización automática'),
    h('p', { title: sha || release }, version ? version + (sha ? ' · ' + sha.slice(0, 12) : ' · ' + release.slice(0, 12)) : 'Desarrollo local'),
    state, timestamp, button);
  const notice = h('aside', { class: 'release-notice', role: 'status', hidden: true });
  let registration;
  let registering;
  let published;
  let checked = 0;
  let checking = false;
  let advancing = false;
  let advanceAgain = false;
  let reloadIssued = false;
  let manualReload = false;
  let retryTimer;
  let started = false;

  function status(message, showNotice = false) {
    if (navigator.onLine === false) {
      message = offlineStatus;
      showNotice = false;
    }
    if (state.textContent !== message) state.textContent = message;
    const announcement = showNotice ? message : '';
    if (notice.textContent !== announcement) notice.textContent = announcement;
    notice.hidden = !showNotice;
    timestamp.textContent = checked ? 'Última comprobación · ' + new Intl.DateTimeFormat('es-MX', {
      dateStyle: 'short', timeStyle: 'short',
    }).format(checked) : 'Comprobación pendiente';
    button.disabled = checking || !registration || !navigator.onLine;
  }

  function workerRelease(worker) {
    if (!worker) return Promise.resolve(null);
    if (known.has(worker)) return Promise.resolve(known.get(worker));
    return new Promise(resolve => {
      const channel = new MessageChannel();
      const finish = id => { clearTimeout(timer); channel.port1.close(); resolve(id); };
      const timer = setTimeout(() => finish(null), 800);
      channel.port1.onmessage = event => {
        const id = event.data?.release;
        if (releaseId(id)) known.set(worker, id);
        finish(releaseId(id) ? id : null);
      };
      try { worker.postMessage({ type: 'RASTRO_WORKER_RELEASE' }, [channel.port2]); }
      catch { finish(null); }
    });
  }

  const usable = () => document.visibilityState === 'visible' && navigator.onLine && safeToReload();
  function retryWhenSafe() {
    if (!retryTimer && document.visibilityState === 'visible' && navigator.onLine) retryTimer = setTimeout(() => {
      retryTimer = undefined;
      void advance();
    }, 900);
  }

  function reload(target) {
    if (reloadIssued || !usable()) return;
    const attempt = release + ':' + target;
    try {
      if (sessionStorage.getItem(guardKey) === attempt) {
        status('La versión está lista. Pulsa Buscar actualizaciones para reintentar.');
        return;
      }
      sessionStorage.setItem(guardKey, attempt);
    } catch {
      if (!manualReload) {
        status('La versión está lista. Pulsa Buscar actualizaciones para aplicarla.', true);
        return;
      }
    }
    reloadIssued = true;
    status('Aplicando la actualización…');
    location.reload();
  }

  async function advance() {
    if (!registration || reloadIssued) return;
    if (advancing) { advanceAgain = true; return; }
    advancing = true;
    try {
      const controller = workers.controller;
      const active = await workerRelease(controller);
      if (release && active && active !== release) {
        if (controller !== workers.controller) { retryWhenSafe(); return; }
        if (usable()) reload(active);
        else {
          status('Nueva versión lista. Rastro actualizará cuando termines tu operación y tengas conexión.', true);
          retryWhenSafe();
        }
        return;
      }
      const waiting = registration.waiting;
      if (waiting) {
        const target = await workerRelease(waiting);
        if (!target || waiting !== registration.waiting || published && target !== published) return;
        if (usable()) {
          status('Aplicando la actualización…');
          waiting.postMessage({ type: 'RASTRO_APPLY_RELEASE', release: target });
        } else {
          status('Nueva versión lista. Rastro actualizará cuando termines tu operación y tengas conexión.', true);
          retryWhenSafe();
        }
        return;
      }
      if (!navigator.onLine) status(offlineStatus);
      else if (registration.installing || published && published !== release) status('Descargando la nueva versión…');
      else if (!checking) status('Rastro está actualizado.');
    } catch {
      retryWhenSafe();
    } finally {
      advancing = false;
      if (advanceAgain) {
        advanceAgain = false;
        void advance();
      }
    }
  }

  async function check(manual = false, reconnect = false) {
    if (checking || reloadIssued) return;
    if (!navigator.onLine) { status(offlineStatus); return; }
    if (!manual && !reconnect && (document.visibilityState !== 'visible' || Date.now() - checked < focusInterval)) {
      void advance();
      return;
    }
    if (manual) {
      manualReload = true;
      try { sessionStorage.removeItem(guardKey); } catch { /* Tab storage is optional. */ }
    }
    checking = true;
    checked = Date.now();
    status('Buscando actualizaciones…');
    try {
      await connectRegistration();
      if (!registration) throw Error('Service worker unavailable');
      if (release) {
        const response = await fetch('/version.json', { cache: 'no-store', signal: AbortSignal.timeout(8_000) });
        if (!response.ok) throw Error('Release manifest unavailable');
        const body = await response.json();
        if (!releaseId(body.release)) throw Error('Invalid release manifest');
        published = body.release;
      }
      if (!release || published !== release || manual || !await workerRelease(workers.controller)) await registration.update();
    } catch {
      status('La comprobación se interrumpió. Rastro volverá a intentarlo.');
      return;
    } finally {
      checking = false;
      button.disabled = !registration || !navigator.onLine;
    }
    await advance();
  }

  function observeInstallation() {
    const next = registration?.installing;
    if (!next || observed.has(next)) return;
    observed.add(next);
    status('Descargando la nueva versión…');
    next.addEventListener('statechange', () => {
      if (next.state === 'redundant') status('La descarga se interrumpió. La versión instalada sigue disponible.');
      if (next.state === 'installed' || next.state === 'activated') void advance();
    });
  }

  function connectRegistration() {
    if (registration) return Promise.resolve();
    if (registering) return registering;
    registering = (async () => {
      if (navigator.onLine) {
        // Awaiting the update check can fail mid-flight even when an active worker exists.
        registration = await workers.register('/sw.js', { updateViaCache: 'none' }).catch(() => null);
      }
      registration ||= await workers.getRegistration('/').catch(() => null);
      if (!registration) return;
      registration.addEventListener('updatefound', observeInstallation);
      observeInstallation();
    })().finally(() => { registering = null; });
    return registering;
  }

  async function start() {
    if (started) return;
    started = true;
    if (!workers) { status('Las actualizaciones automáticas requieren un navegador compatible con PWA.'); return; }
    const focus = () => { if (document.visibilityState === 'visible') void check(); };
    const changed = () => {
      void advance();
      if (release) workers.controller?.postMessage({ type: 'RASTRO_CLEAN_SHELLS', release });
    };
    workers.addEventListener('controllerchange', changed);
    workers.addEventListener('message', event => {
      if (event.data?.type === 'RASTRO_RUNNING_RELEASE') event.ports[0]?.postMessage({ release });
    });
    window.addEventListener('online', () => void check(false, true));
    window.addEventListener('offline', () => status(offlineStatus));
    window.addEventListener('focus', focus);
    window.addEventListener('pageshow', focus);
    document.addEventListener('visibilitychange', focus);
    setInterval(focus, checkInterval);
    try {
      await connectRegistration();
      changed();
      void check(false, true);
      const legacy = await workers.getRegistration('/v2/');
      const old = legacy?.active || legacy?.waiting || legacy?.installing;
      if (legacy?.scope === new URL('/v2/', location.origin).href && old && new URL(old.scriptURL).pathname === '/v2/sw.js') {
        await legacy.unregister();
      }
    } catch {
      status('Rastro volverá a comprobar la versión al abrir la aplicación.');
    }
  }

  status('Preparando la comprobación.');
  return { start, panel, notice };
}
