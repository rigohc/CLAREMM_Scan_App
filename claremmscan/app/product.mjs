import {
  BranchSelector, Button, ConfirmDialog, DataTable, Drawer, EmptyState, ErrorState, Icon, Input, Select, Skeleton, StatusBadge, Tabs, Toast, h, replaceContents,
} from './components.mjs';
import { buildSizeMatrix, colorKey, EDIT_FIELDS, integrationStatus, productColors, productPresentation } from './inventory-domain.mjs';
import { isDynamicType, productCategory, productTypes } from './size-runs.mjs';
import { productHref } from './inventory-repository.mjs';

const money = new Map();
const integer = new Intl.NumberFormat('es-MX');
const time = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Mexico_City' });
const operation = { add: 'Entrada', set: 'Conteo', adjustment: 'Ajuste', sale: 'Venta', transfer_in: 'Entrada por traslado', transfer_out: 'Salida por traslado', initial_import: 'Carga inicial' };
export function formatPrice(value,currency='MXN') {
  if (value==null || value==='') return '—';
  if (!money.has(currency)) money.set(currency,new Intl.NumberFormat('es-MX',{style:'currency',currency}));
  return money.get(currency).format(value);
}
export const formatPairs = value => integer.format(value);
export const runLabel = run => run?.nombre || (run ? run.inicial.toFixed(1) + '–' + run.final.toFixed(1) : 'Sin corrida');
const tabs = [
  ['stock', 'Existencias'], ['general', 'Información general'], ['variants', 'Variantes y corridas'],
  ['photos', 'Fotografías'], ['history', 'Historial'], ['integrations', 'Integraciones'],
].map(([id, name]) => ({ id, name }));

function description(product) {
  return String(product.descripcion || '').split('CLAREMM_REVIEW:')[0].trim();
}

export function ProductIntegrationStatus({ product }) {
  return StatusBadge(integrationStatus(product));
}

function imagePath(presentation) {
  const paths = [...new Set(presentation.products.map(row => row.imagen).filter(Boolean))];
  return { path: presentation.product?.imagen || paths[0] || '', conflict: paths.length > 1 };
}

function ProductPhoto({ product, path, repository, signal, className = '' }) {
  const element = h('div', { class: 'product-photo ' + className, role: 'img', 'aria-label': path ? 'Cargando fotografía' : 'Sin fotografía' },
    Icon('box', 24));
  let expiration;
  const unavailable = () => {
    element.setAttribute('aria-label', 'Fotografía no disponible');
    element.setAttribute('role', 'img');
    element.replaceChildren(Icon('box', 24));
  };
  signal.addEventListener('abort', () => { clearTimeout(expiration); unavailable(); }, { once: true });
  const load = () => void repository.photo(path, signal).then(({ url, expiresAt }) => {
    if (!signal.aborted && expiresAt > Date.now()) {
      const img = h('img', { src: url, alt: product.estilo + ' ' + product.color });
      img.addEventListener('error', unavailable, { once: true });
      element.removeAttribute('aria-label');
      element.removeAttribute('role');
      element.replaceChildren(img);
      expiration = setTimeout(() => {
        unavailable();
        if (!signal.aborted && element.isConnected && document.visibilityState === 'visible') load();
      }, expiresAt - Date.now());
    } else unavailable();
  }).catch(() => {
    if (!signal.aborted) unavailable();
  });
  if (path) load();
  return element;
}

export function ProductSummary({ presentation, repository, signal, quick, currency }) {
  const { product, price, priceConflict, run } = presentation;
  const desc = description(product);
  return h('section', { class: 'product-summary' },
    ProductPhoto({ product, path: imagePath(presentation).path, repository, signal }),
    h('div', { class: 'product-title' },
      h('p', { class: 'product-brand' }, product.marca || 'Sin marca'),
      h(quick ? 'h3' : 'h1', {}, product.estilo),
      h('p', { class: 'product-description' }, desc || [product.linea, product.sublinea].filter(Boolean).join(' · ')),
      ProductIntegrationStatus({ product })),
    h('div', { class: 'product-price' }, h('span', {}, 'Precio de la corrida'), h('strong', {}, formatPrice(price,currency)),
      h('small', {}, priceConflict ? 'Precios distintos en las fichas de origen' : runLabel(run))));
}

export function ProductVariantSelector({ detail, current, onChange }) {
  return Select({ id: 'product-color', label: 'Color de la variante', current, values: productColors(detail), onChange });
}

export function ProductRunSelector({ runs, current, onChange }) {
  return Select({ id: 'product-run', label: 'Corrida', current: current?.id || '', disabled: runs.length === 0,
    values: runs.length ? runs.map(run => ({ id: run.id, name: run.linea + ' · ' + runLabel(run) })) : [{ id: '', name: 'Sin corrida asignada' }],
    onChange });
}

export function BranchStockSummary({ branches, matrix }) {
  return h('div', { class: 'branch-stock-summary' },
    h('div', { class: 'branch-stock-total' }, h('span', {}, matrix.unit === 'pieza' ? 'Piezas en la corrida' : 'Pares en la corrida'), h('strong', {}, formatPairs(matrix.total))),
    branches.map((branch, index) => h('div', {}, h('span', {}, branch.name), h('strong', {}, formatPairs(matrix.totals[index])))));
}

function matrixColumns(branches) {
  return [
    { label: 'Talla', format: row => h('strong', {}, row.size) },
    ...branches.map((branch, index) => ({ label: branch.name, numeric: true,
      format: row => h('span', { class: row.quantities[index] === 0 ? 'stock-zero' : null }, formatPairs(row.quantities[index])) })),
    { label: 'Total', numeric: true, format: row => h('strong', {}, formatPairs(row.total)) },
    { label: 'Detalle', format: row => row.note || (row.total ? 'Con existencia' : 'Sin existencia') },
  ];
}

export function ProductSizeMatrix({ presentation, branches }) {
  const matrix = buildSizeMatrix(presentation, branches);
  return h('section', { class: 'size-matrix' },
    h('div', { class: 'inventory-section-heading' },
      h('div', {}, h('h2', {}, 'Existencias por talla'),
        h('p', {}, presentation.run ? presentation.run.linea + ' · ' + runLabel(presentation.run) + ' · ' +
          (presentation.run.size_system || 'incremento ' + presentation.run.incremento.toFixed(1)) : 'Corrida pendiente de validar'))),
    matrix.rows.length ? [
      BranchStockSummary({ branches, matrix }),
      DataTable({ label: 'Existencias en la corrida', columns: matrixColumns(branches), rows: matrix.rows }),
    ] : EmptyState({ title: 'Este color no tiene una corrida utilizable', description: 'Las tallas observadas se muestran debajo.', icon: 'layers' }),
    matrix.discrepancy.length > 0 && h('details', { class: 'inventory-issues' },
      h('summary', {}, matrix.discrepancy.length + (matrix.discrepancy.length === 1 ? ' talla para verificar' : ' tallas para verificar')),
      DataTable({ label: 'Tallas para verificar', columns: matrixColumns(branches), rows: matrix.discrepancy })));
}

function fieldList(entries) {
  return h('dl', { class: 'product-fields' }, entries.map(([label, value]) =>
    h('div', {}, h('dt', {}, label), h('dd', {}, value || '—'))));
}

const editScopes = {
  price: 'Estilo y corrida', image: 'Estilo y color', style: 'Estilo maestro', fields: 'Ficha física de origen',
};

function changePreview(intent,currency) {
  const labels = { ...EDIT_FIELDS, precio: 'Precio', imagen: 'Imagen', estilo: 'Estilo' };
  const display = (field, value) => field === 'precio' ? formatPrice(value,currency) : value || '—';
  return h('div', { class: 'product-change-list' }, intent.records.map(record => h('section', {},
    h('h3', {}, [record.estilo, record.color, record.corrida].filter(Boolean).join(' · ')),
    h('small', {}, 'ID de ficha ' + record.id),
    DataTable({ label: 'Cambios de ' + record.id, columns: [
      { key: 'field', label: 'Atributo' }, { key: 'before', label: 'Valor anterior' }, { key: 'after', label: 'Valor nuevo' },
    ], rows: Object.entries(record.previous).map(([field, value]) => ({
      field: labels[field], before: display(field, value),
      after: intent.kind === 'image' ? intent.imageName + ' (' + intent.value.size + ' bytes)' :
        display(field, intent.kind === 'fields' ? intent.value[field] : intent.value),
    })) }))));
}

export function ProductEditor({ kind, presentation, repository, detail, onSaved, currency }) {
  const product = presentation.product;
  const blank = Object.fromEntries(Object.keys(EDIT_FIELDS).map(key => [key, product[key] || '']));
  let value = kind === 'fields' ? blank : kind === 'price' ? String(presentation.price ?? '') : kind === 'style' ? product.estilo : null;
  let reason = '';
  let pending;
  const message = h('p', { role: 'alert', class: 'product-edit-message' });
  const fields = kind === 'fields'
    ? Object.entries(EDIT_FIELDS).map(([field, label]) => Input({ id: 'edit-' + field, label, value: blank[field],
      onInput: next => { value = { ...value, [field]: next }; pending = null; } }))
    : kind === 'image'
      ? h('label', { class: 'product-file' }, 'Toma o selecciona una foto de producto',
        h('input', { type: 'file', accept: 'image/*', onchange: event => { value = event.target.files[0]; pending = null; } }))
      : Input({ id: 'edit-value', label: kind === 'price' ? 'Precio · '+(currency || 'MXN') : 'Nuevo estilo', value,
        onInput: next => { value = next; pending = null; } });
  const review = Button({ label: 'Revisar alcance', kind: 'primary', onClick: async () => {
    try {
      message.textContent = '';
      const draft = kind === 'fields' ? Object.fromEntries(Object.entries(value).filter(([key, item]) => item !== blank[key])) : value;
      if (!pending) {
        review.disabled = true;
        pending = repository.preview({ kind, value: kind === 'image' ? await productPng(draft) : draft, reason, productId: product.id }, detail);
      }
      const intent = pending;
      ConfirmDialog({ title: 'Confirmar cambio',
        description: editScopes[intent.kind] + ' · ' + intent.records.length +
          (intent.records.length === 1 ? ' ficha en el alcance.' : ' fichas en el alcance.') +
          (intent.overwrite ? ' Se reemplazará el valor existente.' : ''),
        content: changePreview(intent,currency), confirmLabel: 'Guardar cambio', onConfirm: async () => {
          review.disabled = true;
          message.textContent = 'Guardando y esperando confirmación…';
          try {
            await repository.commit(intent, true);
            dialog.close();
            Toast({ message: 'Cambio confirmado.' });
            onSaved();
          } catch (error) {
            if (error.code === 'conflict' || error.code === 'duplicate') pending = null;
            message.textContent = error.message;
          } finally { review.disabled = false; }
        } });
    } catch (error) { message.textContent = error.message; }
    finally { review.disabled = false; }
  } });
  const labels = { fields: 'Editar información', price: 'Actualizar precio', style: 'Corregir código de estilo', image: 'Actualizar fotografía' };
  const dialog = Drawer({ title: labels[kind],
    content: h('div', { class: 'product-form' }, fields,
      Input({ id: 'edit-reason', label: 'Motivo del cambio', onInput: next => { reason = next; pending = null; } }), message),
    actions: [review] });
  dialog.classList.add('product-editor');
  return dialog;
}

async function productPng(file) {
  if (!(file instanceof Blob) || !file.size || file.size > 30_000_000) throw Error('Selecciona una foto de hasta 30 MB.');
  if (file.type === 'image/png' && file.size < 100_000) return file;
  const image = await createImageBitmap(file, { imageOrientation:'from-image' }).catch(() => {
    throw Error('No se pudo abrir la foto. Prueba con un archivo JPEG o PNG.');
  });
  try {
    const canvas = document.createElement('canvas');
    const longest = Math.max(image.width, image.height);
    for (let limit = 1024; limit >= 96; limit = Math.floor(limit * 0.8)) {
      const scale = Math.min(1, limit / longest);
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (png?.type === 'image/png' && png.size < 100_000) return png;
    }
    throw Error('No se pudo comprimir la foto por debajo de 100 KB.');
  } finally { image.close(); }
}

export function ProductImageManager({ presentation, repository, signal, edit }) {
  const image = imagePath(presentation);
  return h('section', { class: 'product-tab-content' },
    h('div', { class: 'inventory-section-heading' }, h('div', {}, h('h2', {}, 'Fotografía de producto'),
      h('p', {}, presentation.product.estilo + ' · ' + presentation.product.color)),
    edit && Button({ label: image.path ? 'Cambiar fotografía' : 'Agregar fotografía', icon: 'upload', onClick: edit })),
    ProductPhoto({ product: presentation.product, path: image.path, repository, signal, className: 'product-photo--large' }),
    image.conflict && StatusBadge({ label: 'El color tiene más de una imagen en el catálogo', tone: 'warning' }),
    !image.path && h('p', { class: 'product-help' }, 'Este color aún no tiene fotografía.'),
    h('p', { class: 'product-help' }, isDynamicType(productCategory(presentation.product))
      ? 'La foto se asocia a esta presentación.' : 'La misma foto aplica a las corridas del estilo y color seleccionados.'));
}

export function ProductHistory({ repository, presentation, branches, selectedBranch, signal }) {
  const panel = h('section', { class: 'product-tab-content' }, h('h2', {}, 'Movimientos confirmados'));
  const content = h('div', { class: 'inventory-loading', role: 'status' }, 'Consultando historial…');
  panel.append(content);
  const names = new Map(branches.map(branch => [branch.id, branch.name]));
  const ids = (presentation.sources.length ? presentation.sources : presentation.products).map(product => product.id);
  const load = () => void repository.history(ids, selectedBranch, signal).then(rows => {
    if (signal.aborted) return;
    const columns = [
      { label: 'Fecha', format: row => time.format(new Date(row.created_at)) },
      { label: 'Sucursal', format: row => names.get(row.branch_id) },
      { label: 'Movimiento', format: row => operation[row.operation] || 'Movimiento' },
      { label: 'Talla', format: row => row.product_variants?.size || '—' },
      { label: 'Saldo', format: row => row.previous_quantity + ' → ' + row.new_quantity },
      { key: 'reason', label: 'Motivo' },
      ...(repository.hasTrace ? [{ label: 'Evidencia', format: row => Button({ label: 'Ver evidencia',
        href: '#/revision/movimiento/' + encodeURIComponent(row.id), kind: 'quiet' }) }] : []),
    ];
    content.replaceWith(rows.length ? DataTable({ label: 'Historial de inventario', columns, rows }) :
      EmptyState({ title: 'Sin movimientos en esta selección', description: 'El historial incluye movimientos confirmados.', icon: 'moves' }));
  }).catch(error => {
    if (!signal.aborted) content.replaceChildren(ErrorState({ title: 'No se pudo consultar el historial', description: error.message, retry: load }));
  });
  load();
  return panel;
}

function ProductTrace({ repository, presentation, branch, signal }) {
  const ids = (presentation.sources.length ? presentation.sources : presentation.products).map(product => product.id);
  const panel = h('section', { class: 'product-tab-content' }, h('h2', {}, 'Capturas y evidencia'));
  const content = h('div', { role: 'status' }, 'Consultando trazabilidad…');
  panel.append(content);
  const load = () => void repository.trace(ids, branch, signal).then(rows => {
    if (signal.aborted) return;
    content.replaceChildren(rows.length ? DataTable({ label: 'Trazabilidad de la ficha', rows, columns: [
      { label: 'Recibida', format: row => row.cloudReceivedAt ? time.format(new Date(row.cloudReceivedAt)) : '—' },
      { label: 'Talla', format: row => row.reading.size || '—' },
      { label: 'Evidencia', format: row => row.photoId || row.clarification.length ? 'Fotografía registrada' : 'Sin fotografía registrada' },
      { label: 'Estado', format: row => row.receipt ? 'Confirmada' : 'En revisión' },
      { label: 'Detalle', format: row => Button({ label: 'Ver evidencia', href: '#/revision/' + encodeURIComponent(row.id), kind: 'quiet' }) },
    ] }) : h('p', { class: 'product-help' }, 'Sin evidencia registrada para esta selección.'));
  }).catch(error => {
    if (!signal.aborted) content.replaceChildren(ErrorState({ title: 'No se pudo consultar la evidencia', description: error.message, retry: load }));
  });
  load();
  return panel;
}

function variantList(detail) {
  const byColor = productColors(detail);
  const rows = byColor.flatMap(color => {
    const presentation = productPresentation(detail, color.id);
    return presentation.runs.length ? presentation.runs.map(run => ({
      color: color.name, label: run.linea + ' · ' + runLabel(run), step: run.size_system ? '—' : run.incremento.toFixed(1),
      origin: run.canonical ? 'Catálogo de corridas' : 'Rango histórico',
    })) : [{ color: color.name, label: 'Sin corrida', step: '—', origin: 'Pendiente de validar' }];
  });
  return h('section', { class: 'product-tab-content' }, h('h2', {}, 'Colores y corridas'),
    DataTable({ label: 'Variantes y corridas', rows, columns: [
      { key: 'color', label: 'Color' }, { key: 'label', label: 'Corrida' }, { key: 'step', label: 'Incremento' }, { key: 'origin', label: 'Origen' },
    ] }));
}

export function ProductDetail({ id, repository, context, branch, quick = false, signal, isOnline, notifyChange, initialTab = 'stock' }) {
  const root = h('article', { class: 'product-detail' + (quick ? ' product-detail--quick' : '') });
  const unique = quick ? 'quick-product-content' : 'product-content';
  let detail;
  let selectedColor = '';
  let selectedRun = '';
  let selectedBranch = branch;
  let tab = initialTab;
  let paintRequest;
  let readRequest;
  let page = 0;
  const cursors = [null];

  const abortChild = () => paintRequest?.abort();
  signal.addEventListener('abort', abortChild, { once: true });

  function paint() {
    if (signal.aborted || !detail) return;
    abortChild();
    paintRequest = new AbortController();
    const paintSignal = paintRequest.signal;
    const presentation = productPresentation(detail, selectedColor, selectedRun);
    const { product, run, sources } = presentation;
    const focal = document.activeElement?.id;
    const branches = context.branches.filter(item => selectedBranch === 'all' || item.id === selectedBranch);
    const dynamic = isDynamicType(productCategory(product));
    const canEdit = repository.editable && isOnline() && !dynamic;
    const edit = kind => async () => {
      try {
        const editableDetail = kind === 'fields' ? detail : await repository.editScope(detail, paintSignal, kind);
        if (paintSignal.aborted) return;
        ProductEditor({ kind, presentation, repository, detail: editableDetail, currency:context.organization?.currency, onSaved: () => {
          notifyChange?.();
          read();
        } });
      } catch (error) {
        if (!paintSignal.aborted) Toast({ tone: 'error', message: error.message });
      }
    };
    const panels = {
      stock: () => ProductSizeMatrix({ presentation, branches }),
      general: () => h('section', { class: 'product-tab-content' },
        h('div', { class: 'inventory-section-heading' }, h('h2', {}, 'Información general'),
          canEdit && Button({ label: 'Editar datos', onClick: edit('fields') })),
        fieldList([['Tipo de producto', productTypes[productCategory(product)]], ['Línea', product.linea], ...Object.entries(EDIT_FIELDS).map(([key, label]) => [label, product[key]]),
          ['Código de barras', product.codigo_barras], ['Plantilla', product.plantilla], ['Forro', product.forro],
          ['Suela', product.suela], ['Tacón', product.tacon], ['Catálogo', product.catalogo]])),
      variants: () => variantList(detail),
      photos: () => ProductImageManager({ presentation, repository, signal: paintSignal, edit: repository.photoEditable && isOnline() ? edit('image') : null }),
      trace: () => ProductTrace({ repository, presentation, branch: selectedBranch, signal: paintSignal }),
      history: () => ProductHistory({ repository, presentation, branches: context.branches,
        selectedBranch, signal: paintSignal }),
      integrations: () => h('section', { class: 'product-tab-content' }, h('h2', {}, 'SAZ'),
        ProductIntegrationStatus({ product }),
        fieldList([['Estado del catálogo', product.estado], ['Fuente de la ficha', product.source_system],
          ['Identidad en el registro', product.registry?.map(row => row.estilo + ' · ' + row.color).join(', ')]]),
        !dynamic && h('p', { class: 'product-help' }, 'Consulta el cruce de cantidades en la conciliación de existencias SAZ.'),
        !dynamic && Button({ label: 'Abrir Integraciones', href: '#/integraciones', trailing: 'arrow' })),
    };
    replaceContents(root,
      h('div', { class: 'product-breadcrumb' }, Button(quick ? { label: 'Abrir ficha completa', href: productHref(id), trailing: 'arrow' }
        : { label: 'Volver al inventario', href: '#/inventario', kind: 'quiet', icon: 'box' }),
      !repository.editable && StatusBadge({ label: 'Solo consulta', tone: 'neutral', dot: false })),
      ProductSummary({ presentation, repository, signal: paintSignal, quick, currency:context.organization?.currency }),
      detail.complete === false && h('div', { class: 'inventory-pages' },
        h('span', {}, 'Fichas físicas · Página ' + (page + 1) + '. Los saldos corresponden a esta página.'),
        h('div', {},
          Button({ label: 'Anterior', disabled: page === 0, onClick: () => turnPage(page - 1) }),
          Button({ label: 'Siguiente', disabled: !detail.next, onClick: () => {
            cursors[page + 1] = detail.next;
            turnPage(page + 1);
          } }))),
      h('div', { class: 'product-selectors' },
        ProductVariantSelector({ detail, current: selectedColor, onChange: value => { selectedColor = value; paint(); } }),
        ProductRunSelector({ runs: presentation.runs, current: run, onChange: value => { selectedRun = value; paint(); } }),
        BranchSelector({ branches: context.branches, current: selectedBranch, id: 'product-branch', compact: false,
          onChange: value => { selectedBranch = value; paint(); } })),
      canEdit && h('div', { class: 'product-edit-actions' },
        Button({ label: 'Actualizar precio', disabled: !sources.length, onClick: edit('price') }),
        Button({ label: 'Corregir estilo', onClick: edit('style') })),
      h('div', { class: 'product-tabs' }, Tabs({ id: unique, label: 'Información de la ficha', values: repository.hasTrace ? [...tabs, { id: 'trace', name: 'Trazabilidad' }] : tabs, current: tab,
        onChange: value => { tab = value; paint(); } })),
      h('section', { id: unique, role: 'tabpanel', 'aria-labelledby': unique + '-' + tab, tabindex: '0', class: 'product-tab-panel' }, panels[tab]()),
    );
    if (focal) {
      const target = document.getElementById(focal);
      if (root.contains(target)) target.focus({ preventScroll: true });
    }
  }

  function turnPage(next) {
    page = next;
    selectedColor = '';
    selectedRun = '';
    read();
  }

  function read() {
    readRequest?.abort();
    readRequest = new AbortController();
    const current = AbortSignal.any([signal, readRequest.signal]);
    if (current.aborted) return;
    root.replaceChildren(h('div', { class: 'inventory-loading', role: 'status' }, Skeleton(), 'Abriendo ficha…'));
    void repository.detail(id, current, cursors[page]).then(result => {
      if (current.aborted) return;
      detail = result;
      if (!detail || !detail.products.length) {
        root.replaceChildren(EmptyState({ title: 'Ficha no disponible', description: 'El registro no está activo o no pertenece a tu empresa.',
          actions: [Button({ label: 'Volver al inventario', href: '#/inventario' })] }));
        return;
      }
      if (!detail.products.some(product => colorKey(product.color) === selectedColor)) {
        selectedColor = colorKey((detail.products.find(product => product.id === id) || detail.products[0]).color);
      }
      paint();
    }).catch(error => {
      if (!current.aborted) root.replaceChildren(ErrorState({ title: 'No se pudo abrir la ficha', description: error.message, retry: read }));
    });
  }
  root.refresh = read;
  root.setBranch = value => { selectedBranch = value; paint(); };
  read();
  return root;
}
