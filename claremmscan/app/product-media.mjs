import { Button, Dialog, Icon, h, replaceContents } from './components.mjs';

export function PhotoViewer({ product, path, detailPath = path, photos, initial = 0, repository }) {
  const items = photos?.length ? photos : [{ path: detailPath, alt: [product.estilo, product.color].filter(Boolean).join(' · '), historical: !detailPath || detailPath === path }];
  const image = h('img', { alt: '', decoding: 'async', hidden: true, draggable: 'false' });
  const stage = h('div', { class: 'photo-viewer-stage', tabindex: '0', 'aria-label': 'Área de imagen ampliada' }, image);
  const status = h('p', { role: 'status', class: 'product-help' });
  let nextRequest;
  let index = initial;
  let zoom = 1;
  let drag;
  const fit = Button({ label: 'Ajustar', disabled: true, onClick: () => showZoom(1) });
  const out = Button({ label: 'Reducir zoom', disabled: true, onClick: () => showZoom(zoom - .5) });
  const inside = Button({ label: 'Ampliar zoom', disabled: true, onClick: () => showZoom(zoom + .5) });
  const previous = Button({ label: 'Foto anterior', onClick: () => select(index - 1) });
  const next = Button({ label: 'Foto siguiente', onClick: () => select(index + 1) });
  const retry = Button({ label: 'Reintentar foto', onClick: () => select(index, true) });
  const dialog = Dialog({ title: 'Fotografía · ' + [product.estilo, product.color].filter(Boolean).join(' · '),
    content: [stage, status, retry], actions: [fit, out, inside, items.length > 1 && previous, items.length > 1 && next] });
  dialog.classList.add('photo-viewer');
  dialog.addEventListener('close', () => nextRequest?.abort(), { once: true });
  stage.addEventListener('keydown', event => {
    if (zoom > 1 || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    select(index + (event.key === 'ArrowRight' ? 1 : -1));
  });
  stage.addEventListener('pointerdown', event => {
    if (zoom === 1 || event.pointerType === 'touch') return;
    stage.setPointerCapture(event.pointerId);
    drag = { x: event.clientX + stage.scrollLeft, y: event.clientY + stage.scrollTop };
  });
  stage.addEventListener('pointermove', event => {
    if (drag) stage.scrollTo(drag.x - event.clientX, drag.y - event.clientY);
  });
  stage.addEventListener('lostpointercapture', () => { drag = null; });

  function showZoom(ratio) {
    if (image.hidden) return;
    zoom = Math.min(3, Math.max(1, ratio));
    stage.classList.toggle('photo-viewer-stage--zoomed', zoom > 1);
    const base = Math.min(stage.clientWidth, image.naturalWidth, (innerHeight * .65) * image.naturalWidth / image.naturalHeight);
    image.style.width = zoom === 1 ? '' : Math.round(base * zoom) + 'px';
    if (zoom === 1) stage.scrollTo(0, 0);
    fit.disabled = out.disabled = zoom === 1;
    inside.disabled = zoom === 3;
    status.textContent = [items.length > 1 && `${index + 1} de ${items.length}`,
      `${image.naturalWidth} × ${image.naturalHeight} px`, `${Math.round(zoom * 100)} %`,
      items[index].historical && 'Fotografía histórica · resolución disponible'].filter(Boolean).join(' · ');
  }

  function select(position, refresh = false) {
    if (position < 0 || position >= items.length) return;
    nextRequest?.abort();
    nextRequest = new AbortController();
    const { signal } = nextRequest;
    index = position;
    previous.disabled = index === 0;
    next.disabled = index === items.length - 1;
    retry.hidden = true;
    image.hidden = true;
    image.removeAttribute('src');
    image.alt = items[index].alt || '';
    fit.disabled = out.disabled = inside.disabled = true;
    status.textContent = 'Cargando fotografía…';
    const unavailable = () => {
      if (!signal.aborted) { status.textContent = 'Fotografía no disponible.'; retry.hidden = false; }
    };
    const fetchUrl = force => repository.photo(items[position].path, signal, force).then(({ url }) => {
      if (!signal.aborted) image.src = url;
    }).catch(unavailable);
    image.addEventListener('load', () => { image.hidden = false; showZoom(1); }, { signal, once: true });
    image.addEventListener('error', () => {
      if (refresh) { unavailable(); return; }
      refresh = true;
      void fetchUrl(true);
    }, { signal });
    void fetchUrl(refresh);
  }
  select(index);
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

export function ProductPhoto({ product, path, detailPath, repository, signal, className = '', load, pending = false,
  resolve, photos, initial = 0 }) {
  const alt = [product.estilo, product.color].filter(Boolean).join(' · ');
  let viewer;
  const placeholder = h('span', { class: 'product-photo ' + className, role: 'img', 'aria-label': 'Sin fotografía' }, Icon('box', 24));
  const button = h('button', { type: 'button', class: 'product-photo ' + className,
    'aria-label': 'Ampliar foto de ' + alt, onclick: event => {
      event.currentTarget.focus({ preventScroll: true });
      viewer = PhotoViewer({ product, path, detailPath, photos, initial, repository });
    } }, Icon('box', 24));
  const element = path ? button : placeholder;
  signal.addEventListener('abort', () => { if (viewer?.open) viewer.close(); }, { once: true });
  const fetchPhoto = async () => {
    try {
      if (resolve) {
        const media = await resolve();
        signal.throwIfAborted();
        if (media?.path) {
          path = media.path;
          detailPath = media.detailPath;
          if (element === placeholder) placeholder.replaceWith(button);
        }
      }
      if (!path) return;
      const { url } = await repository.photo(path, signal);
      signal.throwIfAborted();
      const image = h('img', { alt: '', decoding: 'async' });
      const cancel = () => image.removeAttribute('src');
      signal.addEventListener('abort', cancel, { once: true });
      image.src = url;
      try {
        await image.decode();
        if (!signal.aborted) replaceContents(button, image);
      } finally { signal.removeEventListener('abort', cancel); }
    } catch { /* The placeholder remains available and the viewer can retry. */ }
  };
  if (path || resolve) {
    if (load) load(element, fetchPhoto);
    else void fetchPhoto();
  }
  return pending ? h('span', { class: 'product-photo-stack' }, element, h('small', {}, 'Foto pendiente')) : element;
}
