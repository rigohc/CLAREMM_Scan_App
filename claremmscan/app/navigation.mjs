const modules = /^(inicio|inventario|escaner|revision|etiquetas|movimientos|integraciones|reportes|configuracion|empresa|trabajos|plataforma)(?:\/[a-z0-9-]+)*$/i;

export function isDemo(url) {
  return url.pathname === '/demo' || url.pathname.startsWith('/demo/') || url.searchParams.get('demo') === '1';
}

export function routeFragment(url) {
  const old = url.hash.slice(2);
  if (url.hash.startsWith('#/') && modules.test(old)) return '#/' + old;
  const path = url.pathname.replace(/\/$/, '');
  if (path === '/login') return '#/login';
  if (path === '/platform') return '#/plataforma';
  const tail = path.match(/^\/(?:app|demo|v2)\/(.+)$/)?.[1];
  return tail && modules.test(tail) ? '#/' + tail : '#/inicio';
}

export function routeHref(fragment, current = new URL(globalThis.location.href), demo = isDemo(current)) {
  const route = fragment.replace(/^#\//, '');
  const params = new URLSearchParams(current.search);
  params.delete('demo');
  if (!demo) {
    params.delete('origen');
    params.delete('rol');
  }
  const prefix = demo ? '/demo' : '/app';
  const path = route === 'plataforma' && !demo ? '/platform' : route === 'inicio' ? prefix : prefix + '/' + route;
  const query = params.toString();
  return path + (query ? '?' + query : '');
}

export function normalizeRoute() {
  const url = new URL(location.href);
  if (url.pathname === '/login' || (url.hash && !url.hash.startsWith('#/'))) return;
  const href = routeHref(routeFragment(url), url);
  if (href !== url.pathname + url.search + url.hash) history.replaceState(null, '', href);
}

export function navigate(fragment) {
  goTo(routeHref(fragment));
}

export function goTo(href) {
  if (location.pathname + location.search + location.hash === href) return;
  history.pushState(null, '', href);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function loginHref(from = new URL(location.href)) {
  const destination = routeHref(routeFragment(from), from, false);
  const params = new URLSearchParams({ next: destination });
  // Las sondas loopback comparten la configuración de la sesión con la aplicación.
  if (['127.0.0.1', 'localhost', '[::1]'].includes(from.hostname)) {
    for (const key of ['scan-pilot', 'scan-cloud', 'saas-pilot']) {
      if (from.searchParams.has(key)) params.set(key, from.searchParams.get(key));
    }
  }
  return '/login?' + params.toString();
}

export function loginReturn(url = new URL(location.href)) {
  const next = url.searchParams.get('next');
  if (!next || !/^\/(?:app(?:\/|\?|$)|platform(?:\?|$))/.test(next) || next.includes('\\')) return '/app';
  const target = new URL(next, url.origin);
  if (target.origin !== url.origin || !/^\/(?:app(?:\/|$)|platform$)/.test(target.pathname)) return '/app';
  return routeHref(routeFragment(target), target, false);
}
