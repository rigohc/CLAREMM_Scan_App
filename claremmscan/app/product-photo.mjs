import { rasterMime } from '../lib/raster-format.mjs';
import { Button, Dialog, h } from './components.mjs';
import { colorKey, styleKey } from './inventory-domain.mjs';
import { canvasBlob } from './recognition.mjs';
import { galleryIntent, MEDIA_LIMIT, mediaPayload } from './media-commands.mjs';
import { userError } from './errors.mjs';

const maxInputBytes = 30_000_000;
const maxPixels = 50_000_000;
const maxExportBytes = 102_400;

async function decodePhoto(file) {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch { /* Let the browser try decoding native camera formats. */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally { URL.revokeObjectURL(url); }
}

async function withPhoto(file, work) {
  if (!(file instanceof Blob) || !file.size || file.size > maxInputBytes) throw Error('Selecciona una foto de hasta 30 MB.');
  const mime = rasterMime(new Uint8Array(await file.slice(0, 64).arrayBuffer()));
  if (!mime) throw Error('El archivo no contiene un formato de imagen compatible.');
  const original = file.slice(0, file.size, mime);
  const image = await decodePhoto(original).catch(() => { throw Error('No se pudo abrir la foto. Elige un archivo JPEG, PNG o WebP.'); });
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  try {
    if (!width || !height || width * height > maxPixels) throw Error('Elige una foto de hasta 50 megapíxeles.');
    const encode = async (limit, type, quality, palette = false) => {
      const scale = Math.min(1, limit / Math.max(width, height));
      const canvas = h('canvas', { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) });
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      if (palette) {
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
        for (let index = 0; index < pixels.data.length; index += 4) {
          // Atenúa ruido en el derivado SAZ. Conserva transparencia y tonos extremos.
          for (let channel = 0; channel < 3; channel++) {
            const offset = index + channel;
            pixels.data[offset] = Math.round(pixels.data[offset] / 17) * 17;
          }
        }
        ctx.putImageData(pixels, 0, 0);
      }
      const blob = await new Promise(resolve => canvas.toBlob(resolve, type, quality));
      const dimensions = { width: canvas.width, height: canvas.height };
      canvas.width = canvas.height = 0;
      return { blob, ...dimensions };
    };
    return await work(encode, { blob: original, width, height });
  } finally { image.close?.(); }
}

async function exportImage(encode) {
  for (let limit = 1024; limit >= 96; limit = Math.floor(limit * 0.8)) {
    const image = await encode(limit, 'image/png');
    if (image.blob?.type === 'image/png' && image.blob.size <= maxExportBytes) return image;
    if (limit <= 655 && limit > 525) {
      const reduced = await encode(limit, 'image/png', undefined, true);
      if (reduced.blob?.type === 'image/png' && reduced.blob.size <= maxExportBytes) return reduced;
    }
  }
  throw Error('No se pudo preparar la versión PNG de hasta 100 KB.');
}

export const productPng = file => withPhoto(file, async encode => (await exportImage(encode)).blob);

async function displayImage(encode, limit, targetBytes, quality, webp = true) {
  let image;
  for (const scale of [1, .8, .64]) {
    const side = Math.round(limit * scale);
    if (webp) image = await encode(side, 'image/webp', quality);
    if (!webp || image.blob?.type !== 'image/webp') {
      webp = false;
      image = await encode(side, 'image/jpeg', quality);
    }
    if (image.blob?.size <= targetBytes) return image;
    quality -= .1;
  }
  throw Error('No se pudo generar la variante optimizada.');
}

export function prepareProductMedia(file) {
  return withPhoto(file, async (encode, original) => {
    const detail = await displayImage(encode, 1600, 2_000_000, .91);
    const webp = detail.blob.type === 'image/webp';
    const small = await displayImage(encode, 640, 400_000, .86, webp);
    const thumbnail = await displayImage(encode, 256, 102_400, .82, webp);
    return { original: original.blob, originalWidth: original.width, originalHeight: original.height,
      detail, small, thumbnail, export: await exportImage(encode) };
  });
}

export function CaptureProductPhoto({ productId, style, color, repository, onSaved, branch, onPrepared }) {
  const request = new AbortController();
  const video = h('video', { autoplay: true, muted: true, playsinline: true, hidden: true, 'aria-label': 'Vista de la cámara' });
  video.muted = true;
  const image = h('img', { hidden: true, id: 'review-photo-preview', alt: `Fotografía de ${style} ${color}` });
  const cameraStatus = h('p', { class: 'scan-meta', role: 'status' });
  const scopeStatus = h('p', { class: 'scan-meta', role: 'status' });
  const mediaStatus = h('p', { class: 'scan-meta', hidden: true });
  const error = h('p', { class: 'scan-error', role: 'alert', hidden: true });
  let stream;
  let preview;
  let photo;
  let preparedMedia;
  let scope;
  let gallery;
  let intent;
  let opening = false;
  let preparing = false;
  let saving = false;
  let saved = false;
  let pending = false;

  const choose = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange() {
    const [file] = choose.files;
    choose.value = '';
    if (file && !saving && !saved) void prepare(() => file);
  } });
  const fileButton = Button({ label: 'Elegir archivo', icon: 'upload', onClick: () => choose.click() });
  const stopCamera = () => {
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    video.srcObject = null;
  };
  const issue = message => { error.textContent = message; error.hidden = !message; };
  const cameraButton = Button({ id: 'review-photo-capture', label: 'Tomar foto', onClick: () => {
    if (!stream) return void startCamera();
    if (!video.videoWidth) return;
    void prepare(() => {
      const scale = Math.min(1, 2400 / Math.max(video.videoWidth, video.videoHeight));
      const canvas = h('canvas', { width: Math.round(video.videoWidth * scale), height: Math.round(video.videoHeight * scale) });
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      return canvasBlob(canvas, .9);
    });
  } });
  const saveButton = Button({ id: 'review-photo-save', label: 'Guardar foto', kind: 'primary', disabled: true, onClick: () => void save() });
  const done = Button({ label: 'Listo', kind: 'primary', onClick: () => dialog.close() });
  done.hidden = true;
  const retry = Button({ label: 'Reintentar catálogo', onClick: () => void loadScope(true) });
  retry.hidden = true;
  const dialog = Dialog({ title: 'Foto de producto', content: h('div', { class: 'review-photo' },
    h('strong', { class: 'review-photo-identity' }, `${style} · ${color}`),
    h('div', { class: 'review-photo-stage' }, video, image, cameraStatus),
    h('div', { class: 'scan-actions' }, cameraButton, fileButton, choose),
    mediaStatus, scopeStatus, error, retry), actions: [saveButton, done] });
  dialog.classList.add('review-photo-dialog');
  dialog.addEventListener('cancel', event => { if (preparing || saving) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    request.abort();
    stopCamera();
    if (preview) URL.revokeObjectURL(preview);
  });
  video.addEventListener('loadeddata', update);
  video.addEventListener('playing', update);
  if (!onPrepared) void loadScope();
  void startCamera();
  return dialog;

  function update() {
    const count = scope?.products.length;
    const overwrite = scope?.products.some(product => product.imagen);
    dialog.querySelector('.overlay-heading button').disabled = preparing || saving;
    video.hidden = !stream;
    image.hidden = !preview || Boolean(stream);
    cameraStatus.hidden = !video.hidden || !image.hidden;
    cameraStatus.textContent = opening ? 'Abriendo cámara…' : preparing ? 'Preparando foto…' : 'Abre la cámara o elige un archivo.';
    cameraButton.disabled = opening || preparing || saving || Boolean(stream && !video.videoWidth);
    cameraButton.textContent = stream ? 'Tomar foto' : photo ? 'Volver a tomar' : 'Abrir cámara';
    fileButton.disabled = opening || preparing || saving;
    cameraButton.hidden = fileButton.hidden = saveButton.hidden = saved;
    done.hidden = !saved;
    saveButton.disabled = !photo || !(onPrepared || scope || gallery) || Boolean(stream) || opening || preparing || saving;
    saveButton.textContent = saving ? 'Guardando…' : onPrepared ? 'Usar fotografía'
            : gallery?.image && !gallery.photos.length ? 'Confirmar imagen para SAZ'
      : gallery ? 'Agregar a esta ficha' : overwrite ? 'Reemplazar foto existente' : 'Guardar foto';
    scopeStatus.textContent = pending ? 'Foto guardada en este dispositivo. Puedes enviarla desde Cambios pendientes.'
      : saved && gallery ? 'Foto guardada en la galería de la ficha.'
      : saved ? `Foto guardada en ${count} ${count === 1 ? 'ficha' : 'fichas'}.`
      : count ? `Aplica a ${count === 1 ? '1 ficha' : count + ' fichas'} del mismo estilo y color, en todas sus tallas.` +
        (overwrite ? ' Al guardar, se reemplazarán las fotos existentes de este grupo.' : '')
        : retry.hidden ? 'Consultando la ficha…' : 'Alcance pendiente de consulta.';
    if (gallery && !saved) scopeStatus.textContent = [gallery.identity.style, gallery.identity.color, gallery.identity.brand,
      gallery.identity.finish, gallery.identity.run].filter(Boolean).join(' · ');
    if (onPrepared) scopeStatus.hidden = true;
  }

  async function loadScope(refresh = false) {
    retry.hidden = true;
    scope = gallery = null;
    update();
    try {
      const next = await repository.gallery?.(productId, request.signal);
      if (next) {
        if (!next.editable) throw Object.assign(Error('Edición fuera de alcance.'), { code: 'permission' });
        if (next.photos.length >= MEDIA_LIMIT) throw Object.assign(Error('La ficha tiene 24 fotos. Retira una desde Fotografías.'), { code: 'validation' });
        gallery = next;
        return;
      }
      const detail = await repository.reviewPhotoScope(productId, request.signal, refresh);
      request.signal.throwIfAborted();
      const anchor = detail.products.find(product => product.id === productId);
      if (styleKey(anchor?.estilo) !== styleKey(style) || colorKey(anchor?.color) !== colorKey(color)) {
        throw Object.assign(Error('El estilo o color de la ficha cambió. Vuelve a abrir el producto.'), { code: 'scope' });
      }
      scope = detail;
    } catch (failure) {
      if (dialog.open) { issue(userError(failure, 'consultar el alcance')); retry.hidden = false; }
    } finally { if (dialog.open) update(); }
  }

  async function startCamera() {
    if (opening || preparing || saving || saved) return;
    opening = true;
    issue('');
    update();
    try {
      const opened = await navigator.mediaDevices?.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' } } });
      if (!opened) throw Error('Cámara no disponible.');
      if (!dialog.open || request.signal.aborted) {
        opened.getTracks().forEach(track => track.stop());
        return;
      }
      stream = opened;
      video.srcObject = stream;
      opened.getVideoTracks()[0].addEventListener('ended', () => {
        if (stream === opened && dialog.open) { stopCamera(); update(); }
      }, { once: true });
      update();
      await video.play();
    } catch {
      stopCamera();
      if (dialog.open) issue('No se pudo abrir la cámara. Revisa los permisos o elige un archivo.');
    } finally {
      opening = false;
      if (dialog.open) update();
    }
  }

  async function prepare(getPhoto) {
    preparing = true;
    issue('');
    update();
    try {
      const file = await getPhoto();
      stopCamera();
      update();
      const media = await prepareProductMedia(file);
      if (!dialog.open) return;
      if (preview) URL.revokeObjectURL(preview);
      photo = media.export.blob;
      preparedMedia = media;
      preview = URL.createObjectURL(media.detail.blob);
      image.src = preview;
      mediaStatus.hidden = false;
      mediaStatus.textContent = `Vista previa de ${media.detail.width} × ${media.detail.height} px · PNG para SAZ de ${Math.ceil(photo.size / 1024)} KB`;
      intent = null;
    } catch (failure) {
      if (dialog.open) issue(failure.message);
    } finally {
      preparing = false;
      if (dialog.open) update();
    }
  }

  async function save() {
    if (saveButton.disabled || saved) return;
    saving = true;
    issue('');
    update();
    try {
      if (onPrepared) {
        await onPrepared(preparedMedia);
        dialog.close();
        return;
      }
      if (gallery) {
        const id = crypto.randomUUID();
        const variants = await mediaPayload(repository.organization, gallery, id, preparedMedia);
        intent = galleryIntent(gallery, [...gallery.photos, { id, name: style + ' ' + color, alt: '', added: true, variants,
          roles: gallery.photos.length ? [] : ['base'] }], crypto.randomUUID(), Boolean(gallery.image));
        await repository.commit(intent, true, branch, { [id]: preparedMedia });
      } else {
        intent ||= repository.preview({ kind: 'image', imageScope: 'style-color', productId, value: photo,
          reason: 'Fotografía de producto tomada en Rastro' }, scope);
        await repository.commit(intent, true, branch, preparedMedia);
      }
      saved = true;
      onSaved?.();
    } catch (failure) {
      if (!dialog.open) return;
      if (failure.code === 'catalog_pending') {
        pending = saved = true;
        onSaved?.();
        return;
      }
      issue(userError(failure, 'guardar la fotografía'));
      if (failure.code === 'conflict') {
        intent = null;
        await loadScope(true);
      }
    } finally {
      saving = false;
      if (dialog.open) {
        update();
        if (saved) done.focus();
      }
    }
  }
}
