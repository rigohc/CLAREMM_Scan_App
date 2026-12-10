import { Button, ConfirmDialog, Drawer, h, Input, replaceContents, StatusBadge, Toast } from './components.mjs';
import { userError } from './errors.mjs';
import { assignMediaRole, exportSelection, galleryIntent, MEDIA_LIMIT, mediaPayload, mediaRoles, retireMediaPhoto } from './media-commands.mjs';
import { ProductPhoto, photoLoader } from './product-media.mjs';
import { CaptureProductPhoto, prepareProductMedia } from './product-photo.mjs';

const variantNames = { original: 'Original privado', detail: 'Detalle', small: 'Ficha', thumbnail: 'Miniatura', export: 'PNG para SAZ' };

const viewerItems = photos => photos.map(photo => ({ path: photo.variants.detail.path, alt: photo.alt || photo.name }));

export function ProductGallery({ product, repository, signal, branch, context, onSaved, legacy }) {
  const root = h('section', { class: 'product-tab-content media-gallery' }, h('p', { role: 'status' }, 'Cargando galería…'));
  const load = () => {
    void repository.gallery(product.id, signal).then(gallery => {
      if (signal.aborted) return;
      if (!gallery) { replaceContents(root, legacy()); return; }
      const { identity, photos } = gallery;
      const selected = exportSelection(photos);
      const loadPhoto = photoLoader(signal);
      const list = viewerItems(photos);
      const history = gallery.legacy && gallery.legacy !== selected?.variants.export?.path;
      const heading = h('div', { class: 'inventory-section-heading' }, h('div', {}, h('h2', {}, 'Fotografías'),
        h('p', {}, [identity.style, identity.color, identity.brand, identity.finish, identity.run].filter(Boolean).join(' · '))),
      gallery.editable && repository.galleryEditable && Button({ label: 'Administrar fotografías', icon: 'camera',
        onClick: () => editGallery({ product, repository, gallery, branch, context, onSaved }) }));
      const historical = history && h('figure', { class: 'media-tile' },
        ProductPhoto({ product, path: gallery.legacy, repository, signal, className: 'product-photo--large', load: loadPhoto }),
        h('figcaption', {}, gallery.legacy === gallery.image ? 'Fotografía histórica · PNG en uso por SAZ' : 'Fotografía histórica · versión reducida'));
      replaceContents(root, heading,
        h('div', { class: 'media-grid' }, photos.map((photo, index) => h('figure', { class: 'media-tile' },
          ProductPhoto({ product, path: photo.variants.thumbnail.path, repository, signal, load: loadPhoto, photos: list, initial: index }),
          h('figcaption', {}, h('strong', {}, photo.name), h('div', { class: 'media-role-badges' },
            photo.roles.includes('base') && StatusBadge({ label: 'Principal', tone: 'success', dot: false }),
            selected?.id === photo.id && StatusBadge({ label: 'Exportación SAZ', tone: 'neutral', dot: false })),
          metadata(photo)))), historical),
        !photos.length && !history && h('p', { class: 'product-help' }, 'Esta ficha aún no tiene fotografías.'));
    }).catch(error => {
      if (!signal.aborted) replaceContents(root, h('p', { role: 'alert' }, userError(error, 'abrir la galería')),
        Button({ label: 'Reintentar galería', onClick: load }));
    });
  };
  load();
  return root;
}

function metadata(photo) {
  return h('details', { class: 'media-advanced' }, h('summary', {}, 'Información técnica'),
    h('dl', {}, Object.entries(photo.variants).map(([kind, variant]) => h('div', {},
      h('dt', {}, variantNames[kind]), h('dd', {}, [variant.width && `${variant.width} × ${variant.height} px`,
        variant.mime.split('/')[1].toUpperCase(), variant.bytes && `${Math.ceil(variant.bytes / 1024)} KB`].filter(Boolean).join(' · '))))));
}

function editGallery({ product, repository, gallery, branch, context, onSaved }) {
  const request = new AbortController();
  let photos = structuredClone(gallery.photos);
  const files = {};
  const previews = new Map();
  let changing = false;
  let tiles;
  let busy = false;
  let replacement = '';
  let offlineDemo = repository.demoMediaOffline();
  const entries = h('div', { class: 'media-edit-list' });
  const notice = h('p', { role: 'status', class: 'product-help' });
  const error = h('p', { role: 'alert', class: 'scan-error', hidden: true });
  const picker = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: () => {
    const selected = [...picker.files];
    picker.value = '';
    void addFiles(selected, replacement);
  } });
  const choose = Button({ label: 'Agregar archivos', icon: 'upload', onClick: () => openPicker('') });
  const camera = Button({ label: 'Tomar foto', icon: 'camera', onClick: () => CaptureProductPhoto({
    productId: product.id, style: product.estilo, color: product.color,
    onPrepared: media => addMedia(media, gallery.identity.style + ' ' + gallery.identity.color + ' · Cámara', ''),
  }) });
  const save = Button({ label: 'Guardar galería', kind: 'primary', onClick: confirm });
  const simulate = context.demo && Button({ label: offlineDemo ? 'Simular reconexión' : 'Simular sin conexión', onClick: async () => {
    offlineDemo = !offlineDemo;
    repository.setDemoMediaOffline(offlineDemo);
    simulate.textContent = offlineDemo ? 'Simular reconexión' : 'Simular sin conexión';
    notice.textContent = offlineDemo ? 'Demo sin conexión. El próximo guardado quedará en Cambios pendientes.'
      : 'Demo conectada.';
    if (!offlineDemo) await repository.resumePendingCatalogChanges();
  } });
  const dialog = Drawer({ title: 'Administrar fotografías', content: h('div', { class: 'media-editor' },
    h('p', { class: 'product-help' }, [gallery.identity.style, gallery.identity.color, gallery.identity.brand,
      gallery.identity.finish, gallery.identity.type, gallery.identity.run].filter(Boolean).join(' · ')),
    h('div', { class: 'scan-actions' }, camera, choose, simulate, picker), entries, notice, error), actions: [save] });
  dialog.classList.add('media-editor-dialog');
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    request.abort();
    tiles?.abort();
    for (const url of previews.values()) URL.revokeObjectURL(url);
  }, { once: true });
  paint();

  function issue(message = '') { error.textContent = message; error.hidden = !message; }
  function openPicker(id) { replacement = id; picker.multiple = !id; picker.click(); }
  function change(next) { photos = next; changing = true; paint(); }
  function updateControls() {
    dialog.querySelector('.overlay-heading button').disabled = busy;
    save.disabled = busy || !changing || photos.some(photo => !photo.name.trim());
    camera.disabled = choose.disabled = busy || photos.length >= MEDIA_LIMIT || Object.keys(files).length >= 3;
    if (simulate) simulate.disabled = busy;
    entries.inert = busy;
  }

  function move(index, direction) {
    const next = [...photos];
    [next[index], next[index + direction]] = [next[index + direction], next[index]];
    change(next);
    entries.querySelectorAll('.media-edit-tile')[index + direction]?.querySelector('[aria-label="Mover antes"],[aria-label="Mover después"]')?.focus();
  }

  function unload(id) {
    if (previews.has(id)) URL.revokeObjectURL(previews.get(id));
    previews.delete(id);
    delete files[id];
  }

  function paint() {
    tiles?.abort();
    tiles = new AbortController();
    const selected = exportSelection(photos);
    replaceContents(entries, photos.map((photo, index) => {
      const local = previews.get(photo.id);
      return h('article', { class: 'media-edit-tile' },
        local ? h('img', { class: 'media-editor-preview', src: local, alt: photo.alt, decoding: 'async' })
          : ProductPhoto({ product, path: photo.variants.thumbnail.path, detailPath: photo.variants.detail.path, repository, signal: tiles.signal }),
        h('div', { class: 'media-edit-fields' }, h('strong', {}, photo.name),
          h('div', { class: 'media-role-badges' },
            photo.roles.includes('base') && StatusBadge({ label: 'Principal', tone: 'success', dot: false }),
            selected?.id === photo.id && StatusBadge({ label: 'Exportación SAZ', tone: 'neutral', dot: false })),
          h('div', { class: 'scan-actions' },
            Button({ label: 'Hacer principal', disabled: photo.roles.includes('base'), onClick: () => change(assignMediaRole(photos, photo.id, 'base')) }),
            Button({ label: 'Mover antes', disabled: index === 0, onClick: () => move(index, -1) }),
            Button({ label: 'Mover después', disabled: index === photos.length - 1, onClick: () => move(index, 1) })),
          h('details', { class: 'media-advanced' }, h('summary', {}, 'Opciones de la foto'),
            Input({ id: 'media-name-' + photo.id, label: 'Nombre', value: photo.name, maxlength: 120, onInput: value => {
              photo.name = value; changing = true; updateControls();
            } }),
            Input({ id: 'media-alt-' + photo.id, label: 'Texto alternativo', value: photo.alt, maxlength: 240, onInput: value => {
              photo.alt = value; changing = true; updateControls();
            } }),
            h('fieldset', { class: 'media-role-options' }, h('legend', {}, 'Roles'), Object.entries(mediaRoles).filter(([role]) => role !== 'base')
              .map(([role, label]) => h('label', {}, h('input', { type: 'checkbox', checked: photo.roles.includes(role), 'data-media-role': role,
                onchange: event => {
                  const isOpen = event.currentTarget.closest('details');
                  change(assignMediaRole(photos, photo.id, role, event.currentTarget.checked));
                  if (isOpen) {
                    const tile = entries.querySelectorAll('.media-edit-tile')[index];
                    tile?.querySelector('details')?.setAttribute('open', '');
                    tile?.querySelector('[data-media-role="' + role + '"]')?.focus();
                  }
                } }), label))),
            h('div', { class: 'scan-actions' },
              Button({ label: 'Reemplazar archivo', onClick: () => openPicker(photo.id) }),
              Button({ label: 'Retirar foto', kind: 'quiet', onClick: () => ConfirmDialog({
                title: 'Retirar fotografía', description: 'La foto dejará de mostrarse en esta ficha.',
                confirmLabel: 'Retirar foto', onConfirm: () => { unload(photo.id); change(retireMediaPhoto(photos, photo.id)); },
              }) })), metadata(photo))));
    }));
    updateControls();
  }

  async function addMedia(prepared, fileName, replaceId) {
    const prior = photos.find(photo => photo.id === replaceId);
    const staged = Object.keys(files).length - Number(Boolean(files[replaceId]));
    if (staged >= 3 || !prior && photos.length >= MEDIA_LIMIT) {
      throw Error('Guarda hasta tres fotos nuevas por operación. Cada ficha admite 24 fotografías.');
    }
    const id = crypto.randomUUID();
    const variants = await mediaPayload(repository.organization, gallery, id, prepared);
    if (request.signal.aborted) return;
    previews.set(id, URL.createObjectURL(prepared.thumbnail.blob));
    files[id] = prepared;
    const photo = { id, name: (prior?.name || fileName).slice(0, 120), alt: prior?.alt || '', variants, added: true,
      roles: prior?.roles || (photos.length ? [] : ['base']) };
    if (prior) unload(replaceId);
    change(prior ? photos.map(row => row.id === replaceId ? photo : row) : [...photos, photo]);
  }

  async function addFiles(selected, replaceId) {
    busy = true;
    updateControls();
    issue();
    try {
      for (const file of selected) {
        const name = file.name.replace(/\.[^.]+$/, '').trim() || 'Fotografía';
        await addMedia(await prepareProductMedia(file), name, replaceId);
      }
    } catch (failure) { issue(failure.message); }
    finally { busy = false; updateControls(); }
  }

  function confirm() {
    const selected = exportSelection(photos);
    const prior = exportSelection(gallery.photos);
    if (gallery.image && ((selected?.id !== prior?.id) || selected?.variants.export?.path && selected.variants.export.path !== gallery.image)) {
      ConfirmDialog({ title: 'Confirmar imagen para SAZ', description: selected
        ? 'El PNG de «' + selected.name + '» se usará en la exportación de esta ficha.'
        : 'SAZ volverá a la fotografía histórica de esta ficha, si existe.',
      confirmLabel: 'Aplicar a SAZ', onConfirm: () => void persist(true) });
    } else void persist(false);
  }

  async function persist(confirmExport) {
    busy = true;
    updateControls();
    issue();
    notice.textContent = 'Guardando la galería…';
    try {
      await repository.commit(galleryIntent(gallery, photos, crypto.randomUUID(), confirmExport), true, branch, files);
      dialog.close();
      Toast({ message: 'Galería guardada.' });
      onSaved?.();
    } catch (failure) {
      if (failure.code === 'catalog_pending') {
        dialog.close();
        Toast({ tone: 'warning', message: 'La galería quedó guardada en este dispositivo. Consulta Cambios pendientes.' });
        onSaved?.();
        return;
      }
      issue(userError(failure, 'guardar la galería'));
      notice.textContent = '';
    } finally { busy = false; if (dialog.open) updateControls(); }
  }
}
