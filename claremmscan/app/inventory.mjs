import { openBulkCatalog } from './bulk-catalog.mjs';
import { openCatalogReferences, openInactiveCatalog } from './catalog-admin.mjs';
import { openCatalogEditor } from './catalog-management.mjs';
import { locationInputs, openPhysicalEditor } from './physical-inventory.mjs';
import { locationFields, locationLabel } from './physical-domain.mjs';
import { navigate as navigateRoute } from './navigation.mjs';
import { BranchSelector, Button, ConfirmDialog, DataTable, Drawer, EmptyState, ErrorState, Icon, Input, PageHeader, SearchInput, Select, Skeleton, StatusBadge, Toast, h, replaceContents } from './components.mjs';
import { defaultFilters, EXCEL_ORDER, INVENTORY_PAGE_SIZES, INVENTORY_QUERY_BUDGET, fieldsForQuery, inventorySearchDelay, normalizeFilters, ORDER_OPTIONS, PAGE_SIZE } from './inventory-domain.mjs';
import { inventoryUnit, isDynamicType, productCategory, productTypes } from './size-runs.mjs';
import { productHref } from './inventory-repository.mjs';
import { ProductDetail, ProductIntegrationStatus, formatPairs, formatPrice, openInventoryPrice } from './product.mjs';
import { CaptureProductPhoto } from './product-photo.mjs';
import { photoLoader, ProductPhoto } from './product-media.mjs';
import { errorKind, userError } from './errors.mjs';

const inventoryFilters = [
  ['marca', 'Marca', 'Ej. MIRLO'], ['color', 'Color', 'Ej. NEGRO'], ['linea', 'Línea', 'Ej. NIÑAS'],
  ['sublinea', 'Sublínea', 'Ej. BOTA'], ['size', 'Talla', 'Ej. 21.5 o XL'],
  ['acabado', 'Acabado', 'Ej. LISO'], ['material', 'Material', 'Ej. PIEL'],
  ['proveedor', 'Proveedor', ''], ['corrida', 'Corrida', 'Ej. 21.5-27.0'],
  ['minPrice', 'Precio mínimo', ''], ['maxPrice', 'Precio máximo', ''],
];
const sazFilters = [{ id: 'all', name: 'Todos los estados' }, { id: 'pending', name: 'Pendientes SAZ' }, { id: 'loaded', name: 'En SAZ' }];

export function createInventoryView({ repository, context, isOnline, onBranch, recognition }) {
  const panel = h('div', { class: 'module-page inventory-page' });
  let filters = { ...defaultFilters };
  let display = matchMedia('(width < 48rem)').matches ? 'cards' : 'table';
  let branch = 'all';
  let page = 0;
  const pagePreference = 'rastro-inventory-page:' + JSON.stringify([context.organization.id, context.user?.id]);
  let pageSize = PAGE_SIZE;
  try {
    const preferred = Number(localStorage.getItem(pagePreference));
    if (INVENTORY_PAGE_SIZES.includes(preferred)) pageSize = preferred;
  } catch { /* The preference is optional on devices that block storage. */ }
  let total = null;
  let counting;
  let latestOptions;
  let jumpToEnd = false;
  let countFailed = false;
  let searchMatch;
  let searchStyles;
  let mode = 'catalog';
  let cursors = [null];
  let selected = new Set();
  let request;
  let debounce;
  let productRequest;
  let quickRequest;
  let quickDialog;
  let catalogRequest;
  let catalogDialog;
  let pendingDialog;
  let managementDialog;
  let photoSearchDialog;
  let visiblePhotos;
  let loadPhoto;
  let mediaPage;
  let complementaryData;
  let countDelay;
  let physical = false;
  let bulkReady = false;
  let physicalPage;
  let showLocation = false;
  const locationPreference = 'rastro-location-column:' + JSON.stringify([context.organization.id, context.user?.id]);
  try { showLocation = localStorage.getItem(locationPreference) === 'yes'; } catch { /* Optional preference. */ }
  let pendingPhotos = new Set();
  let network;
  let detailId;
  let detailTab;
  let detailView;
  let initialized = false;
  let waiting = false;

  const results = h('div', { class: 'inventory-results', 'aria-live': 'polite' });
  const pagination = h('div', { class: 'inventory-pagination' });
  const searchStatus = h('span', { class: 'inventory-search-status', role: 'status' });
  const controls = h('div', { class: 'inventory-controls' });
  const applied = h('div', { class: 'inventory-applied' });
  const tools = h('div', { class: 'inventory-view-controls' });
  const status = h('div', { class: 'inventory-result-meta' });
  const connection = h('p', { class: 'offline-note', hidden: true }, 'Sin conexión. Se muestran las consultas abiertas en esta sesión.');
  const pendingButton = Button({ label: 'Cambios pendientes', icon: 'refresh', onClick: openPending });
  let pendingRows = [];
  const createButton = Button({ id: 'inventory-new-product', label: 'Nuevo producto', icon: 'plus', kind: 'primary',
    onClick: () => { managementDialog = openCatalogEditor({ repository, context, branch, onSaved: (id,options) => navigateRoute(productHref(id)+(options.photos?'/fotos':'')) }); } });
  createButton.hidden = !(context.offline && repository.catalogDraftAllowed);
  const lookupButton = recognition && Button({ id: 'inventory-photo-search', label: 'Buscar por foto', icon: 'camera', iconOnly: true,
    onClick: async () => {
      try {
        const { openPhotoSearch } = await import('./inventory-photo-search.mjs');
        if (!panel.isConnected || photoSearchDialog?.open) return;
        photoSearchDialog = openPhotoSearch({ recognition, repository, context, branch, onOpen: (id, price) => {
          if (price) repository.suggestPrice(id, price);
          navigate(id);
        } });
      } catch (error) { Toast({ tone: 'error', message: userError(error, 'abrir la búsqueda por foto') }); }
    } });
  if (repository.managementEditable) void repository.managementReady().then(ready => { createButton.hidden = !ready; }).catch(() => {});
  const draftsButton=repository.catalogDraftAllowed && Button({ label:'Borradores de catálogo',kind:'quiet',onClick:async () => {
    const list=await repository.catalogDrafts().catch(() => []);
    managementDialog=Drawer({ title:'Borradores de catálogo',content:h('div',{ class:'scan-list' },
      list.length ? list.map(item => h('section',{ class:'inventory-pending-item' },
        h('strong',{},[item.estilo,item.color].filter(Boolean).join(' · ') || 'Producto nuevo'),
        Button({ label:'Abrir borrador',onClick:() => {
          managementDialog.close();
          managementDialog=openCatalogEditor({ repository,context,branch:item.draftOrigin,sourceId:item.source?.id,initial:{ draftId:item.draftKey },
            onSaved:(id,options) => navigateRoute(productHref(id)+(options.photos?'/fotos':'')) });
        } }))) : h('p',{},'Sin borradores guardados en este dispositivo.')) });
  } });
  const managementTools = h('div', { class: 'scan-actions', hidden: !draftsButton },draftsButton);
  const openImport = ids => {
    managementDialog = openBulkCatalog({ repository, context, branch, ids, onSaved: () => { resetPage(); load(); } });
  };
  const exportPhotos = async ids => {
    try {
      const { openCatalogPhotoExport } = await import('./catalog-photo-export.mjs');
      if (panel.isConnected && !managementDialog?.open) managementDialog = openCatalogPhotoExport({ repository, ids, branch, filters });
    } catch (error) { Toast({ tone: 'error', message: userError(error, 'abrir la exportación de fotografías') }); }
  };
  if (repository.managementEditable) void repository.managementReady().then(ready => {
    if (ready) {
      managementTools.hidden = false;
      managementTools.append(Button({ label:'Productos inactivos',kind:'quiet',onClick:() => {
        managementDialog=openInactiveCatalog({ repository,context,branch,onSaved:load });
      } }),Button({ label:'Exportar fotografías',icon:'download',kind:'quiet',onClick:() => exportPhotos() }));
    }
    return repository.bulkCatalogReady();
  }).then(ready => {
    if (!ready) return;
    bulkReady=true;
    managementTools.hidden=false;
    managementTools.prepend(Button({ label:'Importar catálogo',icon:'upload',kind:'quiet',onClick:() => openImport() }),
      Button({ label:'Referencias de catálogo',kind:'quiet',onClick:() => {
        managementDialog=openCatalogReferences({ repository,context,branch });
      } }));
  }).catch(() => {});
  const query = SearchInput({ id: 'inventory-query', label: 'Buscar inventario', hideLabel: true,
    placeholder: 'Estilo, marca, color, talla o código de barras',
    onInput: value => {
      filters.query = value;
      mode = value.trim() ? 'suggestions' : 'catalog';
      selected.clear();
      resetPage();
      request?.abort();
      clearTimeout(debounce);
      const delay = inventorySearchDelay(value);
      if (!delay || repository.peekList({ filters, branch, mode, pageSize })) { load(); return; }
      setSearchStatus('Escribiendo…', true);
      debounce = setTimeout(load, delay);
    } });
  query.append(searchStatus);
  const input = query.querySelector('input');
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      completeSearch();
    } else if (event.key === 'ArrowDown' && !results.inert) {
      const first = results.querySelector('.inventory-open-product');
      if (first) { event.preventDefault(); first.focus(); }
    }
  });
  results.addEventListener('keydown', event => {
    if (event.key === 'Escape') { input.focus(); return; }
    if (!['ArrowUp','ArrowDown'].includes(event.key)) return;
    const links = [...results.querySelectorAll('.inventory-open-product')];
    const index = links.indexOf(event.target);
    if (index === -1) return;
    event.preventDefault();
    (links[index + (event.key === 'ArrowDown' ? 1 : -1)] || input).focus();
  });
  let lastData;
  let quickId;

  function resetPage() {
    page = 0;
    cursors = [null];
    total = null;
    countFailed = jumpToEnd = false;
    clearTimeout(countDelay);
    counting?.abort();
    counting = latestOptions = null;
    searchMatch = searchStyles = undefined;
  }
  function completeSearch() {
    mode = 'catalog';
    resetPage();
    load();
  }
  function updateFilters(patch) {
    filters = normalizeFilters({ ...filters, ...patch });
    if (Object.keys(patch).some(key => key !== 'order')) selected.clear();
    resetPage();
    renderControls();
    load();
  }
  function openFilters() {
    const draft = { ...filters };
    const locationGroup = h('div', { class: 'inventory-filter-form' });
    let choicesVersion = 0;
    const paintLocations = (places = []) => replaceContents(locationGroup,
      locationInputs('inventory-filter', draft, places),
      h('label', { class: 'inventory-filter-check' }, h('input', { type: 'checkbox', checked: draft.unlocated,
        onchange: event => { draft.unlocated = event.target.checked; } }), 'Productos sin ubicación'));
    const loadLocations = async requested => {
      if (!physical) return;
      const version = ++choicesVersion;
      const scopes = requested === 'all' ? context.branches.map(b => b.id) : [requested];
      const places = (await Promise.all(scopes.map(id => repository.physicalChoices(id).catch(() => [])))).flat();
      if (version === choicesVersion) paintLocations(places);
    };
    if (physical) paintLocations();
    void loadLocations(branch);
    const form = h('div', { class: 'inventory-filter-form' },
      BranchSelector({ branches: context.branches, current: branch, id: 'inventory-filter-branch', compact: false,
        onChange: value => { draft.branch = value; void loadLocations(value); } }),
      inventoryFilters.map(([key, label, placeholder]) => [
        Input({ id: 'inventory-filter-' + key, label, placeholder, value: draft[key], onInput: value => { draft[key] = value; } }),
        key === 'marca' && h('label', { class: 'inventory-filter-check' },
          h('input', { class: 'inventory-check', type: 'checkbox', checked: draft.brandExact,
            onchange: event => { draft.brandExact = event.target.checked; } }), 'Coincidencia exacta de marca'),
      ]),
      Select({ id: 'inventory-filter-type', label: 'Tipo de producto', current: draft.productType,
        values: [{ id: '', name: 'Todos los tipos' }, ...Object.entries(productTypes).map(([id,name]) => ({ id, name }))],
        onChange: value => { draft.productType = value; } }),
      Select({ id: 'inventory-filter-availability', label: 'Existencia', current: draft.availability,
        values: [{ id: 'all', name: 'Predeterminada' }, { id: 'positive', name: 'Con existencia' }, { id: 'empty', name: 'Sin existencia' }],
        onChange: value => { draft.availability = value; } }),
      physical && locationGroup,
      Select({ id: 'inventory-filter-saz', label: 'Estado SAZ', values: sazFilters, current: draft.saz, onChange: value => { draft.saz = value; } }));
    const drawer = Drawer({ title: 'Filtros de inventario', content: form, actions: [
      Button({ label: 'Limpiar', onClick: () => {
        drawer.close();
        updateFilters({ ...defaultFilters, query: filters.query, order: filters.order });
        if (branch !== 'all') onBranch('all');
      } }),
      Button({ label: 'Aplicar filtros', kind: 'primary', onClick: () => {
        const { branch: nextBranch, ...next } = draft;
        drawer.close();
        updateFilters(next);
        if (nextBranch && nextBranch !== branch) onBranch(nextBranch);
      } }),
    ] });
  }

  function renderControls() {
    const activeFilters = [...inventoryFilters, ...(physical ? locationFields : [])].filter(([key]) => filters[key]);
    const count = activeFilters.length + Number(filters.unlocated) + Number(filters.saz !== 'all') +
      Number(Boolean(filters.productType)) + Number(filters.availability !== 'all');
    tools.replaceChildren(
      Button({ id: 'inventory-table-view', label: 'Vista de tabla', icon: 'menu', iconOnly: true, pressed: display === 'table',
        onClick: () => switchView('table') }),
      Button({ id: 'inventory-card-view', label: 'Vista de tarjetas', icon: 'grid', iconOnly: true, pressed: display === 'cards',
        onClick: () => switchView('cards') }));
    controls.replaceChildren(h('div', { class: 'inventory-search-group' }, query, lookupButton),
      Button({ id: 'inventory-open-filters', label: count ? 'Filtros (' + count + ')' : 'Filtros', icon: 'filters', onClick: openFilters }),
      Select({ id: 'inventory-sort', label: 'Orden', compact: true, current: filters.order,
        values: repository.hasExcelOrder(branch) ? [EXCEL_ORDER, ...ORDER_OPTIONS] : ORDER_OPTIONS, onChange: order => updateFilters({ order }) }),
      tools);
    replaceContents(applied,
      BranchSelector({ branches: context.branches, current: branch, id: 'inventory-branch', onChange: onBranch }),
      activeFilters.map(([key, label]) => Button({ label: label + (key === 'marca' && filters.brandExact ? ' exacta' : '') + ' · ' + filters[key], trailing: 'close', kind: 'quiet',
        title: 'Quitar filtro de ' + label, onClick: () => updateFilters({ [key]: '' }) })),
      filters.unlocated && Button({ label: 'Sin ubicación', trailing: 'close', kind: 'quiet',
        onClick: () => updateFilters({ unlocated: false }) }),
      physical && Button({ id: 'inventory-location-column', label: showLocation ? 'Ocultar ubicación' : 'Mostrar ubicación',
        kind: 'quiet', pressed: showLocation, onClick: () => {
          showLocation = !showLocation;
          try { localStorage.setItem(locationPreference, showLocation ? 'yes' : 'no'); } catch { /* Optional preference. */ }
          renderControls();
          if (lastData) renderResults(lastData);
        } }),
      filters.saz !== 'all' && Button({ label: sazFilters.find(item => item.id === filters.saz).name,
        trailing: 'close', kind: 'quiet', onClick: () => updateFilters({ saz: 'all' }) }),
      filters.productType && Button({ label: productTypes[filters.productType], trailing: 'close', kind: 'quiet',
        onClick: () => updateFilters({ productType: '' }) }),
      filters.availability !== 'all' && Button({ label: filters.availability === 'positive' ? 'Con existencia' : 'Sin existencia',
        trailing: 'close', kind: 'quiet', onClick: () => updateFilters({ availability: 'all' }) }));
  }
  function switchView(next) {
    display = next;
    renderControls();
    if (!waiting && lastData) renderResults(lastData);
    document.getElementById(next === 'table' ? 'inventory-table-view' : 'inventory-card-view')?.focus({ preventScroll: true });
  }

  function setSearchStatus(message, stale = false) {
    searchStatus.textContent = message;
    results.inert = stale;
    status.inert = stale;
    pagination.inert = stale;
    results.classList.toggle('inventory-results--pending', stale);
    results.setAttribute('aria-busy', String(stale));
  }

  function navigate(id) { navigateRoute(productHref(id)); }
  function showQuick(id) {
    if (matchMedia('(width < 48rem)').matches) { navigate(id); return; }
    closeQuick();
    quickId = id;
    quickRequest = new AbortController();
    const content = ProductDetail({ id, repository, context, branch, quick: true, signal: quickRequest.signal, isOnline, notifyChange: load });
    quickDialog = Drawer({ title: 'Vista rápida', content });
    quickDialog.classList.add('inventory-quick');
    const current = quickRequest;
    quickDialog.addEventListener('close', () => current.abort(), { once: true });
  }
  function closeQuick() {
    quickRequest?.abort();
    quickDialog?.close();
    quickId = null;
  }

  function closeCatalogAction() {
    catalogRequest?.abort();
    if (catalogDialog?.open) catalogDialog.close();
  }

  async function refreshPending() {
    try {
      pendingRows = await repository.pendingChanges();
      pendingButton.textContent = 'Cambios pendientes' + (pendingRows.length ? ` (${pendingRows.length})` : '');
      const next = new Set(pendingRows.filter(row => ['image', 'gallery'].includes(row.intent.kind)).flatMap(row => row.intent.records.map(record => record.id)));
      if (next.size !== pendingPhotos.size || [...next].some(id => !pendingPhotos.has(id))) {
        pendingPhotos = next;
        if (lastData && !waiting && !results.inert && panel.isConnected) renderResults(lastData);
      }
    } catch (error) {
      if (error.code !== 'session') console.warn('Rastro: leer cambios locales', error);
    }
  }

  function openPending() {
    const content = h('div', { class: 'product-form', 'aria-live': 'polite' }, h('p', {}, 'Consultando este dispositivo…'));
    pendingDialog = Drawer({ title: 'Cambios pendientes', content });
    const dialog = pendingDialog;
    const previews = new Set();
    const clearPreviews = () => { for (const url of previews) URL.revokeObjectURL(url); previews.clear(); };
    dialog.addEventListener('close', clearPreviews, { once: true });
    const labels = { price: 'Precio', image: 'Foto', gallery: 'Galería', physical: 'Inventario físico', fields: 'Información', style: 'Estilo' };
    async function render() {
      try { pendingRows = await repository.pendingChanges(); }
      catch (error) { if (dialog.open) replaceContents(content, ErrorState({ description: userError(error, 'consultar cambios pendientes'), retry: render })); return; }
      if (!dialog.open) return;
      clearPreviews();
      const reconnect = context.demo && repository.demoMediaOffline() && Button({ label: 'Simular reconexión', onClick: async () => {
        repository.setDemoMediaOffline(false);
        await repository.resumePendingCatalogChanges();
        await refreshPending();
        await render();
      } });
      replaceContents(content, reconnect, pendingRows.length ? pendingRows.map(({ intent, state, branch: origin, media }) => {
        const id = intent.eventId;
        const record = intent.records.find(item => item.id === intent.productId);
        const message = h('p', { class: 'product-help', role: 'status' });
        const branchName = context.branches.find(item => item.id === origin)?.name;
        const newest = media?.thumbnail?.blob || Object.values(media || {})[0]?.thumbnail?.blob;
        const picture = newest instanceof Blob ? URL.createObjectURL(newest) : null;
        if (picture) previews.add(picture);
        const retry = Button({ label: 'Enviar', disabled: !isOnline(), onClick: async () => {
          retry.disabled = true;
          message.textContent = 'Comprobando alcance y recibo…';
          try {
            await repository.retryChange(id);
            Toast({ message: 'Cambio confirmado.' });
            load();
            await refreshPending();
            await render();
          } catch (error) {
            const next = await repository.pendingChanges().catch(() => []);
            if (next.some(item => item.intent.eventId === id && item.state === 'review')) {
              await render();
            } else if (dialog.open) {
              message.textContent = userError(error, 'enviar el cambio');
              retry.disabled = !isOnline();
            }
          }
        } });
        return h('section', { class: 'inventory-pending-item' },
          picture && h('span', { class: 'product-photo inventory-thumbnail' },
            h('img', { src: picture, alt: 'Vista previa de la foto pendiente', loading: 'lazy', decoding: 'async' })),
          h('strong', {}, [labels[intent.kind] || 'Catálogo', intent.style || intent.values?.estilo, record?.color || intent.values?.color].filter(Boolean).join(' · ')),
          h('p', { class: 'product-help' }, [record?.corrida, branchName, `${intent.records.length} fichas`].filter(Boolean).join(' · ')),
          StatusBadge({ label: state === 'review' ? 'Requiere revisión' : 'Guardado en este dispositivo', tone: 'warning' }),
          h('div', { class: 'scan-actions' },
            state === 'review' ? (intent.kind !== 'management' || intent.sourceId) && Button({ label: 'Revisar ficha', onClick: () => { dialog.close(); navigate(intent.sourceId || intent.productId); } }) : retry,
            Button({ label: 'Quitar pendiente', kind: 'quiet', onClick: () => ConfirmDialog({
              title: 'Quitar cambio pendiente', description: 'Se quitará la copia local de este cambio.',
              confirmLabel: 'Quitar pendiente', onConfirm: async () => {
                try { await repository.discardChange(id); await refreshPending(); await render(); }
                catch (error) { message.textContent = userError(error, 'quitar el cambio'); }
              },
            }) })), message);
      }) : h('p', {}, 'No hay cambios pendientes en este dispositivo.'));
    }
    void render();
  }

  async function editPrice(row) {
    closeCatalogAction();
    catalogRequest = new AbortController();
    const { signal } = catalogRequest;
    try {
      catalogDialog = await openInventoryPrice({ productId: row.id, repository, signal,
        currency: context.organization?.currency, branch, onSaved: () => { void refreshPending(); load(); } });
    } catch (error) {
      if (!signal.aborted) Toast({ tone: 'error', message: userError(error, 'abrir el editor de precio') });
    }
  }

  function priceCell(row) {
    const price = formatPrice(row.precio, context.organization?.currency);
    if (!repository.priceEditable || row.stockState === 'pending' || isDynamicType(productCategory(row))) return price;
    return h('button', { type: 'button', class: 'inventory-price-action', onclick: () => void editPrice(row),
      'aria-label': 'Actualizar precio de ' + row.estilo + ' ' + row.color }, price);
  }

  function photoAction(row) {
    if (row.stockState === 'pending') return null;
    return Button({ label: 'Tomar foto', icon: 'camera', kind: 'quiet', title: 'Tomar foto de ' + row.estilo + ' ' + row.color,
      onClick: () => {
        closeCatalogAction();
        catalogDialog = CaptureProductPhoto({ productId: row.id, style: row.estilo, color: row.color, repository, branch,
          onSaved: () => { void refreshPending(); load(); } });
      } });
  }
  function thumbnail(row, card = false) {
    const photoSignal = visiblePhotos.signal;
    const data = lastData;
    return ProductPhoto({ product: row, path: row.imagen, detailPath: row.image_detail, repository, signal: visiblePhotos.signal,
      resolve: () => {
        photoSignal.throwIfAborted();
        mediaPage ??= repository.mediaCards(data.rows.map(item => item.id), photoSignal).catch(() => new Map());
        return mediaPage.then(paths => {
          const media = paths.get(row.id);
          return media && { path: card ? media.small : media.thumbnail, detailPath: media.detail };
        });
      }, load: loadPhoto, pending: pendingPhotos.has(row.id), className: 'inventory-thumbnail' });
  }

  function locationAction(row) {
    if (repository.physicalEditable) return Button({ label: 'Asignar ubicación', kind: 'quiet', onClick: () => {
      closeCatalogAction();
      catalogDialog = openPhysicalEditor({ productId: row.id, branch, context, repository, op: 'assign',
        onSaved: () => { void refreshPending(); load(); } });
    } });
    return null;
  }

  function locationCell(row) {
    const summary = h('span', {}, 'Consultando…');
    const token = visiblePhotos.signal;
    void physicalPage.then(groups => {
      if (token.aborted) return;
      const places = groups?.get(row.id) || [];
      summary.textContent = groups === null ? 'Ubicación pendiente de consulta'
        : places.length ? locationLabel(places[0]) + (places.length > 1 ? ' · Ver más' : '') : 'Sin ubicación';
    });
    const href = productHref(row.id) + '/ubicaciones';
    return h('div', { class: 'physical-location-cell' }, Button({ label: 'Consultar ubicación', href, kind: 'quiet' }), summary, locationAction(row));
  }

  function selectRow(row, value) {
    if (value) selected.add(row.id);
    else selected.delete(row.id);
    renderStatus();
    for (const element of results.querySelectorAll('input[data-product-id]')) {
      element.checked = selected.has(element.dataset.productId);
    }
    const all = results.querySelector('#inventory-select-all');
    if (all) {
      const count = (lastData?.rows || []).filter(item => selected.has(item.id)).length;
      all.checked = count === lastData?.rows.length;
      all.indeterminate = count > 0 && !all.checked;
    }
  }
  function checkbox(row) {
    return h('input', { id: 'inventory-select-' + row.id, class: 'inventory-check', type: 'checkbox', checked: selected.has(row.id), 'data-product-id': row.id,
      'aria-label': 'Seleccionar ' + row.estilo + ' ' + row.color + ' ' + (row.corrida || ''),
      onchange: event => selectRow(row, event.target.checked) });
  }
  function primaryAction(row, card = false) {
    return h('button', { type: 'button', class: 'inventory-open-product', onclick: () => showQuick(row.id) },
      h('span', {}, h('strong', {}, row.estilo), card && h('small', {}, row.marca || 'Sin marca')), Icon('right', 16));
  }
  function stockIndicator(row, card = false) {
    if (row.stockState === 'unknown') return 'Existencia sin dato';
    if (row.pairs === null) return 'Existencia pendiente de consulta';
    const unit = inventoryUnit(productCategory(row));
    const units = value => value === 1 ? unit : unit === 'par' ? 'pares' : 'piezas';
    const outside = row.outsidePairs ? row.outsidePairs + ' fuera de corrida' : '';
    return h('span', { class: 'inventory-stock', title: outside || null },
      h('strong', { class: row.pairs ? null : 'stock-zero' }, formatPairs(row.pairs)), card && ' ' + units(row.pairs),
      row.requestedSize && h('small', { class: 'inventory-size-stock' },
        'Talla ' + row.requestedSize + ' · ' + formatPairs(row.requestedPairs) + ' ' + units(row.requestedPairs)),
      outside && h('small', {}, outside),
      row.sazPairs > 0 && h('small', {}, formatPairs(row.sazPairs) + ' en SAZ'));
  }
  function cards(rows) {
    return h('div', { class: 'inventory-cards' }, rows.map(row =>
      h('article', { class: 'inventory-card' },
        h('div', { class: 'inventory-card-heading' }, thumbnail(row, true), primaryAction(row, true), checkbox(row)),
        h('p', { class: 'inventory-card-context' }, [row.color, row.linea, row.corrida].filter(Boolean).join(' · ')),
        h('div', { class: 'inventory-card-footer' },
          stockIndicator(row, true),
          h('span', {}, priceCell(row)),
          ProductIntegrationStatus({ product: row }),
          repository.photoEditable && photoAction(row)),
        physical && showLocation && locationCell(row))));
  }
  function table(rows) {
    const selectAll = h('input', { id: 'inventory-select-all', class: 'inventory-check', type: 'checkbox', 'aria-label': 'Seleccionar fichas de esta página',
      checked: rows.every(row => selected.has(row.id)), onchange: event => {
        const { checked } = event.target;
        for (const row of rows) {
          if (checked) selected.add(row.id);
          else selected.delete(row.id);
        }
        renderResults(lastData);
        document.getElementById('inventory-select-all')?.focus({ preventScroll: true });
      } });
    selectAll.indeterminate = !selectAll.checked && rows.some(row => selected.has(row.id));
    return h('div', { class: 'inventory-table' }, DataTable({ label: 'Fichas del inventario', rows, columns: [
      { label: selectAll, dataLabel: 'Seleccionar', format: checkbox },
      { label: 'Imagen', format: thumbnail },
      { label: 'Estilo', format: row => primaryAction(row) }, { label: 'Color', key: 'color' },
      { label: 'Marca', key: 'marca' }, { label: 'Corrida de ficha', format: row => row.corrida || '—' },
      { label: 'Existencia', numeric: true, format: row => stockIndicator(row, true) },
      { label: 'Precio', numeric: true, format: priceCell },
      { label: 'Estado SAZ', format: row => ProductIntegrationStatus({ product: row }) },
      ...(repository.photoEditable ? [{ label: 'Fotografía', format: photoAction }] : []),
      ...(physical && showLocation ? [{ label: 'Ubicación', format: locationCell }] : []),
    ] }));
  }

  function renderStatus() {
    const count = lastData?.rows.length || 0;
    replaceContents(status,
      h('p', {}, count ? count + (count === 1 ? ' ficha en esta página' : ' fichas en esta página') : '',
        lastData?.ordered && ' · Fichas vinculadas al corte del Excel'),
      selected.size > 0 && h('div', { class: 'inventory-selection' },
        StatusBadge({ label: selected.size + ' seleccionadas', tone: 'info', dot: false }),
        bulkReady && Button({ label:'Editar selección',kind:'quiet',onClick:() => openImport([...selected]) }),
        !managementTools.hidden && Button({ label:'Exportar fotos seleccionadas',kind:'quiet',onClick:() => exportPhotos([...selected]) }),
        selected.size === 1 && Button({ label: 'Abrir ficha', kind: 'quiet', onClick: () => navigate([...selected][0]) }),
        Button({ label: 'Limpiar selección', kind: 'quiet', onClick: () => { selected.clear(); renderResults(lastData); } })));
  }

  function turnPage(next) {
    if (next < 0 || next === page || (total !== null && next >= Math.ceil(total / pageSize))) return;
    page = next;
    load();
  }

  function requestTotal() {
    if (counting || !latestOptions || !lastData?.rows.length || !isOnline()) return;
    const controller = new AbortController();
    counting = controller;
    countFailed = false;
    if (!waiting) renderPagination(lastData);
    const budget = latestOptions.filters.order === EXCEL_ORDER.id ? 15_000 : 6_500;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(budget)]);
    void repository.total(latestOptions, lastData, signal).then(count => {
      if (!controller.signal.aborted) {
        if (count === null) countFailed = true;
        else total = count;
      }
    }).catch(() => { if (!controller.signal.aborted) countFailed = true; }).finally(() => {
      if (counting !== controller) return;
      counting = null;
      const last = total === null ? page : Math.max(0, Math.ceil(total / pageSize) - 1);
      if (jumpToEnd && last !== page) {
        jumpToEnd = false;
        turnPage(last);
      } else {
        jumpToEnd = false;
        if (!waiting && lastData) renderPagination(lastData);
      }
    });
  }

  function renderPagination(data) {
    if (!data.rows.length) { replaceContents(pagination); return; }
    const pages = total === null ? null : Math.ceil(total / pageSize);
    const first = Math.max(0, Math.min(page - 2, (pages ?? page + 3) - 5));
    const shown = pages ? Math.min(5, pages - first) : 0;
    const nav = (label, id, target, disabled) => Button({ label, id, disabled, onClick: () => turnPage(target) });
    const size = Select({ id: 'inventory-page-size', label: 'Por página', compact: true, current: String(pageSize),
      values: INVENTORY_PAGE_SIZES.map(size => ({ id: String(size), name: String(size) })), onChange: value => {
        pageSize = Number(value);
        try { localStorage.setItem(pagePreference, value); } catch { /* The page size still applies to this view. */ }
        resetPage();
        load();
      } });
    const direct = pages > 1 && h('form', { class: 'inventory-direct-page', onsubmit: event => {
      event.preventDefault();
      const target = Number(event.currentTarget.elements.pagina.value) - 1;
      if (Number.isInteger(target)) turnPage(target);
    } }, h('label', {}, 'Ir a página', h('input', { type: 'number', name: 'pagina', value: page + 1, min: 1, max: pages, required: true })),
    h('button', { type: 'submit', class: 'button button--quiet' }, 'Ir'));
    replaceContents(pagination, h('div', { class: 'inventory-pages' },
      h('span', {}, `${page * pageSize + 1}–${page * pageSize + data.rows.length} ${total === null ? 'fichas' : 'de ' + total + ' fichas'}`,
        ` · Página ${page + 1}` + (pages ? ` de ${pages}` : ''),
        data.capped ? ' · Hay más coincidencias en el catálogo' : data.suggestions ? ' · Sugerencias' :
          total === null ? jumpToEnd ? ' · Buscando la última página…' : counting ? ' · Calculando total…' : ' · Total pendiente' : ''),
      h('div', { class: 'inventory-navigation' },
        nav('Primera', 'inventory-first', 0, page === 0), nav('Anterior', 'inventory-previous', page - 1, page === 0),
        ...Array.from({ length: shown }, (_, index) => {
          const target = first + index;
          return h('button', { type: 'button', class: 'button button--quiet', 'aria-label': 'Página ' + (target + 1),
            'aria-current': target === page ? 'page' : null, onclick: () => turnPage(target) }, target + 1);
        }),
        nav('Siguiente', 'inventory-next', page + 1, !data.next),
        Button({ label: 'Última', id: 'inventory-last', disabled: data.suggestions || (pages ? page === pages - 1 : !isOnline() || jumpToEnd),
          onClick: () => {
            if (pages) { turnPage(pages - 1); return; }
            jumpToEnd = true;
            requestTotal();
            renderPagination(data);
          } })),
      !data.suggestions && h('div', { class: 'inventory-page-settings' }, size, direct)),
    data.suggestions && Button({ label: 'Buscar en todo el catálogo', kind: 'quiet', onClick: completeSearch }));
  }

  function renderResults(data) {
    if (complementaryData !== data || visiblePhotos?.signal.aborted) {
      visiblePhotos?.abort();
      visiblePhotos = new AbortController();
      loadPhoto = photoLoader(visiblePhotos.signal);
      complementaryData = data;
      mediaPage = physicalPage = undefined;
    }
    lastData = data;
    renderStatus();
    if (!data.rows.length) {
      replaceContents(pagination);
      replaceContents(results, EmptyState({ title: data.wait || 'No se encontraron fichas',
        description: data.wait ? 'Puedes buscar también por marca, color o código de barras.' : 'Prueba otro término o cambia los filtros.', icon: 'search' }));
      return;
    }
    if (physical && showLocation && !physicalPage) {
      physicalPage = repository.physicalCards(data.rows.map(row => row.id), branch, filters, visiblePhotos.signal).then(rows => {
        const groups = new Map();
        for (const row of rows) {
          if (!groups.has(row.product_id)) groups.set(row.product_id, []);
          groups.get(row.product_id).push(row);
        }
        return groups;
      }).catch(() => null);
    }
    replaceContents(results, display === 'cards' ? cards(data.rows) : table(data.rows));
    renderPagination(data);
  }

  function load() {
    clearTimeout(debounce);
    request?.abort();
    request = new AbortController();
    const signal = request.signal;
    clearTimeout(countDelay);
    const started = performance.now();
    const queryId = crypto.randomUUID();
    const route = fieldsForQuery(filters.query, { sizes: true }).mode;
    const measure = (outcome, rows = null, renderMs = null, readStats = {}) => {
      if (performance.getEntriesByName('rastro:inventario').length >= 100) performance.clearMeasures('rastro:inventario');
      performance.measure('rastro:inventario', { start: started, detail: { queryId, mode, route, outcome, rows, renderMs, ...readStats } });
    };
    const cursor = cursors[page];
    const options = { filters: { ...filters }, branch, cursor, count: page * pageSize, mode, pageSize,
      offset: cursor ? 0 : page * pageSize, searchMatch, searchStyles };
    const accept = (data, outcome) => {
      waiting = false;
      if (page > 0 && !data.rows.length && !data.wait) {
        resetPage();
        load();
        return;
      }
      if (data.next) cursors[page + 1] = data.next;
      latestOptions = options;
      searchMatch = data.searchMatch;
      searchStyles = data.searchStyles;
      setSearchStatus('');
      const renderStart = performance.now();
      renderResults(data);
      measure(outcome, data.rows.length, performance.now() - renderStart, outcome === 'network' ? data.readStats : undefined);
      if (!data.wait && !data.suggestions && data.rows.length) {
        if (!data.next && (page === 0 || cursors[page])) {
          total = page * pageSize + data.rows.length;
          renderPagination(data);
        } else if (total === null && !countFailed) {
          clearTimeout(countDelay);
          countDelay = setTimeout(() => { if (!signal.aborted) requestTotal(); }, 400);
        }
        if (data.next && isOnline() && !navigator.connection?.saveData) {
          const next = { ...options, cursor: data.next, offset: 0, count: (page + 1) * pageSize, searchMatch, searchStyles };
          setTimeout(() => {
            if (!signal.aborted && !repository.peekList(next)) {
              void repository.list(next, AbortSignal.any([signal, AbortSignal.timeout(2500)])).catch(() => {});
            }
          }, 150);
        }
      }
    };
    const saved = repository.peekList(options);
    if (saved) {
      accept(saved.data, 'cache');
      if (saved.fresh || !isOnline()) return;
    }
    waiting = true;
    setSearchStatus(saved ? 'Actualizando…' : 'Consultando…', !saved && Boolean(lastData?.rows.length));
    if (!lastData?.rows.length) replaceContents(results, h('div', { class: 'inventory-loading', role: 'status' }, Skeleton(), 'Consultando inventario…'));
    const sourceSignal = AbortSignal.any([signal, AbortSignal.timeout(INVENTORY_QUERY_BUDGET[mode])]);
    void repository.list(options, sourceSignal).then(data => {
      if (signal.aborted) return;
      accept(data, 'network');
    }).catch(error => {
      if (signal.aborted) { measure('cancelled'); return; }
      const kind = errorKind(error);
      measure(kind);
      waiting = false;
      const message = userError(error, 'consultar el inventario');
      if (saved) { setSearchStatus(message); return; }
      if (lastData?.rows.length) {
        setSearchStatus(mode === 'suggestions'
          ? 'Se muestran los resultados anteriores. Pulsa Intro para buscar.'
          : message + ' Se muestran los resultados anteriores.', true);
        return;
      }
      setSearchStatus('');
      replaceContents(pagination);
      replaceContents(results, ErrorState({ description: message,
        retry: load,
      }));
    });
  }

  function mount(view) {
    const branchChanged = branch !== view.branch;
    if (branchChanged) {
      visiblePhotos?.abort();
      branch = view.branch;
      filters.order = repository.hasExcelOrder(branch) ? EXCEL_ORDER.id : defaultFilters.order;
      resetPage();
      lastData = null;
      replaceContents(results);
      replaceContents(pagination);
      selected.clear();
      initialized = false;
    }
    connection.hidden = view.online || context.demo;
    if (network !== view.online) {
      if (network !== undefined && view.online) repository.invalidate();
      network = view.online;
      initialized = false;
      if (view.route.productId && detailId === view.route.productId) detailView?.refresh();
      if (quickId && quickDialog?.open) quickDialog.querySelector('.product-detail')?.refresh();
    }
    const next = view.route.productId;
    if (next) {
      visiblePhotos?.abort();
      initialized = false;
      if (next !== detailId || !detailView || detailTab !== view.route.productTab) {
        closeQuick();
        productRequest?.abort();
        productRequest = new AbortController();
        detailId = next;
        detailTab = view.route.productTab;
        detailView = ProductDetail({ id: next, repository, context, branch, signal: productRequest.signal, isOnline,
          initialTab: detailTab,
          notifyChange: () => { initialized = false; } });
      } else if (branchChanged) detailView.setBranch(branch);
      return detailView;
    }
    detailId = null;
    detailView = null;
    productRequest?.abort();
    if (!initialized) {
      initialized = true;
      void repository.physicalReady().then(ready => {
        if (ready && !physical && initialized) {
          physical = true;
          renderControls();
          if (lastData && panel.isConnected) renderResults(lastData);
        }
      }).catch(() => {});
      renderControls();
      void refreshPending();
      load();
    }
    return panel;
  }

  panel.append(PageHeader({ title: 'Inventario', description: 'Catálogo, corridas y existencias por sucursal.',
    actions: [createButton, (!context.demo || repository.galleryEditable) && pendingButton, Button({ label: 'Actualizar', icon: 'refresh', id: 'inventory-refresh', onClick: () => {
      repository.refreshExcelOrder(); repository.invalidate(); resetPage(); load();
    } })] }),
    managementTools, connection, h('section', { class: 'inventory-list panel' }, controls, applied, status, results, pagination));
  return {
    mount, openFilters,
    refresh({ invalidate = true } = {}) {
      if (invalidate) {
        counting?.abort();
        counting = null;
        countFailed = false;
        total = null;
        repository.invalidate(true);
      }
      initialized = panel.isConnected;
      if (initialized) { load(); void refreshPending(); }
      detailView?.refresh();
      if (quickDialog?.open) quickDialog.querySelector('.product-detail')?.refresh();
    },
    leave() {
      request?.abort();
      clearTimeout(countDelay);
      clearTimeout(debounce);
      counting?.abort();
      counting = null;
      jumpToEnd = false;
      visiblePhotos?.abort();
      initialized = false;
      if (pendingDialog?.open) pendingDialog.close();
      if (managementDialog?.open) managementDialog.close();
      if (photoSearchDialog?.open) photoSearchDialog.close();
      closeCatalogAction();
      closeQuick();
      if (detailId) {
        productRequest?.abort();
        detailId = null;
        detailView = null;
      }
    },
    close() { this.leave(); request?.abort(); clearTimeout(debounce); repository.close(); },
  };
}
