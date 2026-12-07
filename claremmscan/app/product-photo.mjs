import { Button, Dialog, h } from './components.mjs';
import { colorKey, styleKey } from './inventory-domain.mjs';
import { canvasBlob } from './recognition.mjs';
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
  const image = await decodePhoto(file).catch(() => { throw Error('No se pudo abrir la foto. Elige un archivo JPEG, PNG o WebP.'); });
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  try {
    if (!width || !height || width * height > maxPixels) throw Error('Elige una foto de hasta 50 megapíxeles.');
    const encode = async (limit, type, quality) => {
      const scale = Math.min(1, limit / Math.max(width, height));
      const canvas = h('canvas', { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) });
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, type, quality));
      return { blob, width: canvas.width, height: canvas.height };
    };
    return await work(encode);
  } finally { image.close?.(); }
}

async function exportImage(encode) {
  for (let limit = 1024; limit >= 96; limit = Math.floor(limit * 0.8)) {
    const image = await encode(limit, 'image/png');
    if (image.blob?.type === 'image/png' && image.blob.size <= maxExportBytes) return image;
  }
  throw Error('No se pudo preparar la versión PNG de hasta 100 KB.');
}

export const productPng = file => withPhoto(file, async encode => (await exportImage(encode)).blob);

export function prepareProductMedia(file) {
  return withPhoto(file, async encode => {
    let detail = await encode(1600, 'image/webp', .9);
    if (detail.blob?.type !== 'image/webp') detail = await encode(1600, 'image/jpeg', .9);
    const small = await encode(640, detail.blob?.type || 'image/jpeg', .85);
    const thumbnail = await encode(256, detail.blob?.type || 'image/jpeg', .8);
    const exportVersion = await exportImage(encode);
    return { original: file, detail, small, thumbnail, export: exportVersion };
  });
}

export function CaptureProductPhoto({ productId, style, color, repository, onSaved, branch }) {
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
  dialog.addEventListener('close', () => {
    request.abort();
    stopCamera();
    if (preview) URL.revokeObjectURL(preview);
  });
  video.addEventListener('loadeddata', update);
  video.addEventListener('playing', update);
  void loadScope();
  void startCamera();
  return dialog;

  function update() {
    const count = scope?.products.length;
    const overwrite = scope?.products.some(product => product.imagen);
    video.hidden = !stream;
    image.hidden = !preview || Boolean(stream);
    cameraStatus.hidden = !video.hidden || !image.hidden;
    cameraStatus.textContent = opening ? 'Abriendo cámara…' : preparing ? 'Preparando foto…' : 'Abre la cámara o elige un archivo.';
    cameraButton.disabled = opening || preparing || saving || Boolean(stream && !video.videoWidth);
    cameraButton.textContent = stream ? 'Tomar foto' : photo ? 'Volver a tomar' : 'Abrir cámara';
    fileButton.disabled = opening || preparing || saving;
    cameraButton.hidden = fileButton.hidden = saveButton.hidden = saved;
    done.hidden = !saved;
    saveButton.disabled = !photo || !scope || Boolean(stream) || opening || preparing || saving;
    saveButton.textContent = saving ? 'Guardando…' : overwrite ? 'Reemplazar foto existente' : 'Guardar foto';
    scopeStatus.textContent = pending ? 'Foto guardada en este dispositivo. Puedes enviarla desde Cambios pendientes.'
      : saved ? `Foto guardada en ${count} ${count === 1 ? 'ficha' : 'fichas'}.`
      : count ? `Aplica a ${count === 1 ? '1 ficha' : count + ' fichas'} del mismo estilo y color, en todas sus tallas.` +
        (overwrite ? ' Al guardar, se reemplazarán las fotos existentes de este grupo.' : '')
        : retry.hidden ? 'Consultando fichas del mismo estilo y color…' : 'Alcance pendiente de consulta.';
  }

  async function loadScope(refresh = false) {
    retry.hidden = true;
    scope = null;
    update();
    try {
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
      preparedMedia = { original: media.original, detail: media.detail, small: media.small, thumbnail: media.thumbnail };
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
      intent ||= repository.preview({ kind: 'image', imageScope: 'style-color', productId, value: photo,
        reason: 'Fotografía de producto tomada en Rastro' }, scope);
      await repository.commit(intent, true, branch, preparedMedia);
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
