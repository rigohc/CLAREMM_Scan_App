import { changeCatalogStatus } from './catalog-admin.mjs';
import { navigate } from './navigation.mjs';
import { openCatalogEditor } from './catalog-management.mjs';
import { openPhysicalEditor, ProductLocations } from './physical-inventory.mjs';
import { ProductGallery } from './media-gallery.mjs';
import {
  BranchSelector, Button, ConfirmDialog, DataTable, Drawer, EmptyState, ErrorState, Input, Select, Skeleton, StatusBadge, Tabs, Toast, h, replaceContents,
} from './components.mjs';
import { buildSizeMatrix, colorKey, EDIT_FIELDS, integrationStatus, productColors, productPresentation } from './inventory-domain.mjs';
import { isDynamicType, productCategory, productTypes } from './size-runs.mjs';
import { productHref } from './inventory-repository.mjs';
import { CaptureProductPhoto } from './product-photo.mjs';
import { ProductPhoto } from './product-media.mjs';
import { userError } from './errors.mjs';

const money = new Map();
const integer = new Intl.NumberFormat('es-MX');
const time = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Mexico_City' });
const operation = { add: 'Entrada', set: 'Conteo', adjustment: 'Ajuste', sale: 'Venta', transfer_in: 'Entrada por traslado', transfer_out: 'Salida por traslado', initial_import: 'Carga inicial' };
export function formatPrice(value,currency='MXN') {
  if (value==null || value==='' || !Number.isFinite(Number(value))) return '—';
  if (!money.has(currency)) money.set(currency,new Intl.NumberFormat('es-MX',{style:'currency',currency}));
  return money.get(currency).format(value);
}
export const formatPairs = value => value == null || value === '' || !Number.isFinite(Number(value)) ? 'Sin dato' : integer.format(value);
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

export function ProductSummary({ presentation, repository, signal, quick, currency, editPrice }) {
  const { product, price, priceConflict, run } = presentation;
  const desc = description(product);
  return h('section', { class: 'product-summary' },
    ProductPhoto({ product, path: product.imagen, detailPath: product.image_detail, repository, signal,
      resolve: () => repository.mediaCards([product.id], signal).then(entries => {
        const media = entries.get(product.id);
        return media && { path: media.small, detailPath: media.detail };
      }).catch(() => null) }),
    h('div', { class: 'product-title' },
      h('p', { class: 'product-brand' }, product.marca || 'Sin marca'),
      h(quick ? 'h3' : 'h1', {}, product.estilo),
      h('p', { class: 'product-description' }, desc || [product.linea, product.sublinea].filter(Boolean).join(' · ')),
      ProductIntegrationStatus({ product })),
    h('div', { class: 'product-price' }, h('span', {}, 'Precio de la corrida'),
      editPrice ? h('button', { type: 'button', class: 'inventory-price-action', onclick: editPrice, 'aria-label': 'Actualizar precio' },
        h('strong', {}, formatPrice(price,currency))) : h('strong', {}, formatPrice(price,currency)),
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
    { label: 'Detalle', format: row => row.note || (row.total === null ? 'Existencia sin dato' : row.total ? 'Con existencia' : 'Sin existencia') },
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

export function ProductEditor({ kind, presentation, repository, detail, onSaved, currency, branch, initialPrice }) {
  const product = presentation.product;
  const changingPrice = kind === 'price';
  const blank = Object.fromEntries(Object.keys(EDIT_FIELDS).map(key => [key, product[key] || '']));
  let value = kind === 'fields' ? blank : kind === 'price' ? String(initialPrice ?? presentation.price ?? '') : kind === 'style' ? product.estilo : null;
  let reason = changingPrice ? 'Actualización de precio desde Inventario' : '';
  let pending;
  let saving = false;
  const message = h('p', { role: 'alert', class: 'product-edit-message' });
  const fields = kind === 'fields'
    ? Object.entries(EDIT_FIELDS).map(([field, label]) => Input({ id: 'edit-' + field, label, value: blank[field],
      onInput: next => { value = { ...value, [field]: next }; pending = null; } }))
    : Input({ id: 'edit-value', label: changingPrice ? 'Precio · '+(currency || 'MXN') : 'Nuevo estilo', value,
      onInput: next => { value = next; pending = null; } });
  async function save(intent) {
    saving = true;
    review.disabled = true;
    message.textContent = 'Guardando y esperando confirmación…';
    try {
      await repository.commit(intent, true, branch);
      dialog.close();
      Toast({ message: 'Cambio confirmado.' });
      onSaved();
    } catch (error) {
      if (error.code === 'catalog_pending') {
        Toast({ tone: 'warning', message: userError(error) });
        dialog.close();
        onSaved();
        return;
      }
      if (error.code === 'conflict' || error.code === 'duplicate') pending = null;
      message.textContent = userError(error, 'guardar el cambio');
    } finally { saving = false; review.disabled = false; }
  }
  const review = Button({ label: changingPrice ? 'Guardar precio' : 'Revisar alcance', kind: 'primary', onClick: () => {
    if (saving) return;
    try {
      message.textContent = '';
      const draft = kind === 'fields' ? Object.fromEntries(Object.entries(value).filter(([key, item]) => item !== blank[key])) : value;
      const intent = pending ||= repository.preview({ kind, value: draft, reason, productId: product.id }, detail);
      if (changingPrice && !intent.overwrite) { void save(intent); return; }
      ConfirmDialog({ title: changingPrice ? 'Confirmar precio para la corrida' : 'Confirmar cambio',
        description: editScopes[intent.kind] + ' · ' + intent.records.length +
          (intent.records.length === 1 ? ' ficha en el alcance.' : ' fichas en el alcance.') +
          (intent.overwrite ? ' Se reemplazará el valor existente.' : ''),
        content: changePreview(intent,currency), confirmLabel: changingPrice ? 'Aplicar precio' : 'Guardar cambio', onConfirm: () => save(intent) });
    } catch (error) { message.textContent = userError(error, 'revisar el cambio'); }
  } });
  const labels = { fields: 'Editar información', price: 'Actualizar precio', style: 'Corregir código de estilo' };
  const dialog = Drawer({ title: labels[kind],
    content: h('div', { class: 'product-form' }, fields,
      changingPrice ? h('p', { class: 'product-help' }, `${product.estilo} · ${product.corrida || 'Sin corrida'}. El precio se aplica a todos los colores de esta corrida.`)
        : Input({ id: 'edit-reason', label: 'Motivo del cambio', onInput: next => { reason = next; pending = null; } }), message),
    actions: [review] });
  dialog.classList.add('product-editor');
  return dialog;
}

export async function openInventoryPrice({ productId, repository, signal, currency, onSaved, branch }) {
  const detail = await repository.editScope({ id: productId, complete: false }, signal, 'price');
  signal.throwIfAborted();
  const product = detail.products.find(item => item.id === productId);
  if (!product) throw Error('La ficha dejó de estar disponible.');
  return ProductEditor({ kind: 'price', presentation: { product, price: product.precio }, repository, detail, currency, onSaved, branch });
}

export function ProductImageManager({ presentation, repository, signal, edit }) {
  const image = imagePath(presentation);
  return h('section', { class: 'product-tab-content' },
    h('div', { class: 'inventory-section-heading' }, h('div', {}, h('h2', {}, 'Fotografía de producto'),
      h('p', {}, presentation.product.estilo + ' · ' + presentation.product.color)),
    edit && Button({ label: 'Tomar foto', icon: 'camera', onClick: edit })),
    ProductPhoto({ product: presentation.product, path: image.path, detailPath: presentation.product.image_detail, repository, signal, className: 'product-photo--large' }),
    image.conflict && StatusBadge({ label: 'El color tiene más de una imagen en el catálogo', tone: 'warning' }),
    !image.path && h('p', { class: 'product-help' }, 'Este color aún no tiene fotografía.'),
    h('p', { class: 'product-help' }, 'La misma foto aplica a las fichas del estilo y color seleccionados.'));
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
    if (!signal.aborted) content.replaceChildren(ErrorState({ title: 'No se pudo consultar el historial', description: userError(error, 'consultar el historial'), retry: load }));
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
    if (!signal.aborted) content.replaceChildren(ErrorState({ title: 'No se pudo consultar la evidencia', description: userError(error, 'consultar la evidencia'), retry: load }));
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
  let management = false;
  if (repository.managementEditable) void repository.managementReady(signal).then(ready => {
    management = ready;
    if (ready && detail && !signal?.aborted) paint();
  }).catch(() => {});
  let selectedBranch = branch;
  let tab = initialTab;
  let paintRequest;
  let readRequest;
  let page = 0;
  let physical = false;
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
    const canPrice = repository.priceEditable && !dynamic && sources.length > 0;
    const canPhoto = repository.photoEditable;
    const edit = (kind, initialPrice) => async () => {
      try {
        const editableDetail = kind === 'fields' ? detail : await repository.editScope(detail, paintSignal, kind);
        if (paintSignal.aborted) return;
        ProductEditor({ kind, presentation, repository, detail: editableDetail, initialPrice, currency:context.organization?.currency, branch: selectedBranch, onSaved: () => {
          notifyChange?.();
          read();
        } });
      } catch (error) {
        if (!paintSignal.aborted) Toast({ tone: 'error', message: userError(error, 'abrir el editor') });
      }
    };
    const duplicate = () => openCatalogEditor({ repository, context, branch: selectedBranch, sourceId: product.id,
      onSaved: (next,options) => navigate(productHref(next)+(options.photos?'/fotos':'')) });
    const takePhoto = () => CaptureProductPhoto({ productId: product.id, style: product.estilo, color: product.color,
      repository, branch: selectedBranch, onSaved: () => { notifyChange?.(); read(); } });
    const editPhysical = op => () => openPhysicalEditor({ productId: product.id, branch: selectedBranch, repository, context, op,
      onSaved: () => { notifyChange?.(); read(); } });
    const canPhysical = physical && repository.physicalEditable;
    const panels = {
      locations: () => ProductLocations({ id: product.id, branch: selectedBranch, repository, context, signal: paintSignal, onSaved: notifyChange }),
      stock: () => ProductSizeMatrix({ presentation, branches }),
      general: () => h('section', { class: 'product-tab-content' },
        h('div', { class: 'inventory-section-heading' }, h('h2', {}, 'Información general'),
          canEdit && Button({ label: 'Editar datos', onClick: edit('fields') })),
        fieldList([['Tipo de producto', productTypes[productCategory(product)]], ['Línea', product.linea], ...Object.entries(EDIT_FIELDS).map(([key, label]) => [label, product[key]]),
          ['Código de barras', product.codigo_barras], ['Plantilla', product.plantilla], ['Forro', product.forro],
          ['Suela', product.suela], ['Tacón', product.tacon], ['Catálogo', product.catalogo]])),
      variants: () => variantList(detail),
      photos: () => ProductGallery({ product, repository, signal: paintSignal, branch: selectedBranch, context,
        onSaved: () => { notifyChange?.(); read(); },
        legacy: () => ProductImageManager({ presentation, repository, signal: paintSignal, edit: canPhoto ? takePhoto : null }) }),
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
      !repository.editable && !canPrice && !canPhoto && !repository.galleryEditable && !canPhysical && StatusBadge({ label: 'Solo consulta', tone: 'neutral', dot: false })),
      ProductSummary({ presentation, repository, signal: paintSignal, quick, currency:context.organization?.currency,
        editPrice: canPrice ? edit('price') : null }),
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
      (management || canEdit || canPrice || canPhoto || canPhysical) && h('div', { class: 'product-edit-actions' },
        canPrice && Button({ label: 'Actualizar precio', onClick: edit('price') }),
        canPrice && repository.suggestedPrice(product.id) && Button({ label: 'Revisar precio leído', onClick: edit('price', repository.suggestedPrice(product.id)) }),
        management && Button({ label: 'Duplicar presentación', onClick: duplicate }),
        management && Button({ label: 'Desactivar presentación', kind:'quiet', onClick: () => changeCatalogStatus({
          row:product,action:'deactivate',context,repository,branch:selectedBranch,onSaved:() => navigate('#/inventario'),
        }) }),
        canPhoto && Button({ label: 'Tomar foto', icon: 'camera', onClick: takePhoto }),
        canPhysical && Button({ label: 'Agregar talla', icon: 'plus', onClick: editPhysical('size') }),
        canPhysical && Button({ label: 'Registrar entrada', onClick: editPhysical('entry') }),
        canEdit && Button({ label: 'Corregir estilo', onClick: edit('style') })),
      h('div', { class: 'product-tabs' }, Tabs({ id: unique, label: 'Información de la ficha', values: [...tabs, ...(physical || tab === 'locations' ? [{ id: 'locations', name: 'Ubicaciones' }] : []),
          ...(repository.hasTrace ? [{ id: 'trace', name: 'Trazabilidad' }] : [])], current: tab,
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
      if (!current.aborted) root.replaceChildren(ErrorState({ title: 'No se pudo abrir la ficha', description: userError(error, 'abrir la ficha'), retry: read }));
    });
  }
  void repository.physicalReady?.(signal).then(ready => {
    if (!signal.aborted && ready) { physical = true; paint(); }
  }).catch(() => {});
  root.refresh = read;
  root.setBranch = value => { selectedBranch = value; paint(); };
  read();
  return root;
}
