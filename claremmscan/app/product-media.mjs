import { Button, Dialog, Icon, h, replaceContents } from './components.mjs';

export function PhotoViewer({ product, path, detailPath = path, repository }) {
  const request = new AbortController();
  const alt = [product.estilo, product.color].filter(Boolean).join(' · ');
  const image = h('img', { alt, decoding: 'async', hidden: true });
  const stage = h('div', { class: 'photo-viewer-stage', tabindex: '0', 'aria-label': 'Área de imagen ampliada' }, image);
  const status = h('p', { role: 'status', class: 'product-help' }, 'Cargando fotografía…');
  let zoom = 1;
  const fit = Button({ label: 'Ajustar', disabled: true, onClick: () => showZoom(1) });
  const out = Button({ label: 'Reducir zoom', disabled: true, onClick: () => showZoom(zoom - .5) });
  const inside = Button({ label: 'Ampliar zoom', disabled: true, onClick: () => showZoom(zoom + .5) });
  const dialog = Dialog({ title: 'Fotografía · ' + alt, content: [stage, status], actions: [fit, out, inside] });
  dialog.classList.add('photo-viewer');
  dialog.addEventListener('close', () => request.abort(), { once: true });
  function showZoom(ratio) {
    zoom = Math.min(3, Math.max(1, ratio));
    stage.classList.toggle('photo-viewer-stage--zoomed', zoom > 1);
    image.style.width = zoom === 1 ? '' : Math.round(stage.clientWidth * zoom) + 'px';
    if (zoom === 1) stage.scrollTo(0, 0);
    fit.disabled = out.disabled = zoom === 1;
    inside.disabled = zoom === 3;
    status.textContent = `${image.naturalWidth} × ${image.naturalHeight} px · ${Math.round(zoom * 100)} %`;
  }
  image.addEventListener('load', () => { image.hidden = false; showZoom(1); }, { once: true });
  let refreshed = false;
  const unavailable = () => { status.textContent = 'Fotografía no disponible. Vuelve a abrirla para reintentar.'; };
  const fetchUrl = refresh => repository.photo(detailPath, request.signal, refresh).then(({ url }) => {
    if (!request.signal.aborted) image.src = url;
  }).catch(() => { if (!request.signal.aborted) unavailable(); });
  image.addEventListener('error', () => {
    if (request.signal.aborted || refreshed) { unavailable(); return; }
    refreshed = true;
    void fetchUrl(true);
  });
  void fetchUrl(false);
  return dialog;
}

export function photoLoader(signal) {
  const loading = new Map();
  const queue = [];
  let active = 0;
  function drain() {
    while (!signal.aborted && active < 4 && queue.length) {
      active++;
      void queue.shift()().finally(() => { active--; drain(); });
    }
  }
  const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      queue.push(loading.get(entry.target));
      loading.delete(entry.target);
    }
    drain();
  }) : null;
  signal.addEventListener('abort', () => {
    observer?.disconnect();
    loading.clear();
    queue.length = 0;
  }, { once: true });
  return (element, task) => {
    if (observer) {
      loading.set(element, task);
      observer.observe(element);
    } else { queue.push(task); drain(); }
  };
}

export function ProductPhoto({ product, path, detailPath, repository, signal, className = '', load, pending = false }) {
  const alt = [product.estilo, product.color].filter(Boolean).join(' · ');
  let viewer;
  const element = path ? h('button', { type: 'button', class: 'product-photo ' + className,
    'aria-label': 'Ampliar foto de ' + alt, onclick: event => {
      event.currentTarget.focus({ preventScroll: true });
      viewer = PhotoViewer({ product, path, detailPath, repository });
    } },
  Icon('box', 24)) : h('span', { class: 'product-photo ' + className, role: 'img', 'aria-label': 'Sin fotografía' }, Icon('box', 24));
  signal.addEventListener('abort', () => { if (viewer?.open) viewer.close(); }, { once: true });
  const fetchPhoto = async () => {
    try {
      const { url } = await repository.photo(path, signal);
      signal.throwIfAborted();
      const image = h('img', { alt: '', decoding: 'async', loading: load ? 'lazy' : 'eager' });
      image.addEventListener('load', () => { if (!signal.aborted) replaceContents(element, image); }, { once: true });
      // Insert the element before setting src so native lazy loading can observe it.
      element.append(image);
      image.src = url;
      image.addEventListener('error', () => image.remove(), { once: true });
    } catch { /* The placeholder remains available and the viewer can retry. */ }
  };
  if (path) {
    if (load) load(element, fetchPhoto);
    else void fetchPhoto();
  }
  return pending ? h('span', { class: 'product-photo-stack' }, element, h('small', {}, 'Foto pendiente')) : element;
}
