import { Button, ConfirmDialog, Dialog, EmptyState, Input, PageHeader, Select, StatusBadge, h, replaceContents } from './components.mjs';
import { LABEL_FIELDS, MAX_LABELS, displayPrice, internalCode, labelStates, orderLabels, placeText, reprintReasons,
  selectLabels, snapshotDifferences, templates, validateTemplate } from './labels-domain.mjs';
import { downloadLabelFile, labelScene, labelSvg, openLabelPrint, validateLabelBatch } from './labels-render.mjs';
import { buildLabelFile } from './labels-export.mjs';
import { canvasBlob } from './recognition.mjs';
import { productHref } from './inventory-repository.mjs';

const dateFormat = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
const date = value => value && Number.isFinite(Date.parse(value)) ? dateFormat.format(new Date(value)) : '';
const options = entries => entries.map(([id, name]) => ({ id, name }));
const empty = label => ({ id: '', name: label });
const status = state => StatusBadge({ label: labelStates[state], tone: state === 'placed' ? 'success'
  : state === 'failed' ? 'error' : ['printed', 'sent'].includes(state) ? 'info' : 'neutral', dot: false });
const actionText = { create: 'Lote generado', send: 'Enviado al navegador', print: 'Impresión verificada', place: 'Colocación confirmada',
  cancel: 'Cancelación', fail: 'Error registrado', incident: 'Incidencia' };
const labelsPerPage = 30;

function errorText(error) {
  return error?.message || 'No se completó la operación de etiquetas.';
}
function safeRead(key) {
  try { return JSON.parse(localStorage.getItem(key) || '{}'); }
  catch { return {}; }
}
function safeWrite(key, data) {
  try { localStorage.setItem(key, JSON.stringify(data)); } catch { /* The current filters remain in memory. */ }
}

async function logoFile(file) {
  if (!file || file.size > 4 * 1024 * 1024) throw Error('Selecciona una imagen de hasta 4 MB.');
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 300 / Math.max(bitmap.width, bitmap.height));
    const canvas = h('canvas', { width: Math.max(1, Math.round(bitmap.width * scale)), height: Math.max(1, Math.round(bitmap.height * scale)) });
    const painter = canvas.getContext('2d', { alpha: false });
    painter.fillStyle = 'white';
    painter.fillRect(0, 0, canvas.width, canvas.height);
    painter.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await canvasBlob(canvas, .8);
    if (blob.size > 51000) throw Error('El logotipo comprimido debe pesar hasta 51 KB.');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return { data: btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join('')), width: canvas.width, height: canvas.height, authorized: true };
  } finally { bitmap.close(); }
}

export function createLabelsView({ source, context }) {
  const element = h('div', { class: 'module-page labels-page' });
  const key = 'rastro-label-filters-v1:' + JSON.stringify([context.organization.id, context.user.id]);
  const filters = { search: '', room: '', zone: '', shelf: '', from: '', to: '', state: '', order: 'physical', ...safeRead(key) };
  const scopeKey = key + ':scope';
  const savedScope = safeRead(scopeKey);
  let nextView;
  let branch = context.branches.some(item => item.id === savedScope.branch) ? savedScope.branch : '';
  let session = branch && savedScope.session || '';
  let rememberedBatch = branch && savedScope.batch || '';
  let sessions = [];
  let rows = [];
  let batches = [];
  let templatesSaved = [];
  let templateRef;
  let draft = structuredClone(templates[0]);
  let templateDirty = false;
  let logoPermission = false;
  let selected = new Set();
  let selectedBatchUnits = new Set();
  let manualOrder = [];
  let focusUnit = '';
  let labelListPage = 0;
  let manualPage = 0;
  let itemListPage = 0;
  let batch;
  let tab = ['route', 'batches', 'template'].includes(savedScope.tab) ? savedScope.tab : 'route';
  let walking = false;
  let issue = '';
  let notice = '';
  let busy = false;
  let loaded = false;
  let closed = false;
  let previewUrl;
  let previewPhoto;
  let photoError;
  let request;
  const life = new AbortController();
  const writable = () => source.canWrite && nextView?.online && !busy;
  const branchName = () => context.branches.find(item => item.id === branch)?.name || 'Sucursal';
  const selectedItems = items => items.filter(item => selectedBatchUnits.has(item.id));

  function keepScope() { safeWrite(scopeKey, { branch, session, tab, batch: batch?.id || rememberedBatch }); }
  function keepFilters() { safeWrite(key, filters); }
  function operationSignal() { return AbortSignal.any([life.signal, AbortSignal.timeout(75_000)]); }

  async function run(task, resultMessage = '') {
    if (busy || closed) return;
    busy = true;
    issue = '';
    notice = '';
    render();
    try {
      await task();
      notice = resultMessage || notice;
    } catch (error) { if (!life.signal.aborted) issue = errorText(error); }
    finally { busy = false; render(); }
  }

  function clearPhoto() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = undefined;
    previewPhoto = undefined;
    photoError = undefined;
  }

  async function refreshRoute(signal = operationSignal()) {
    const [newRows, newBatches] = session ? await Promise.all([
      source.route(session, branch, signal), source.batches(branch, session, signal),
    ]) : [[], []];
    rows = newRows;
    batches = newBatches;
  }

  async function refresh() {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    const signal = AbortSignal.any([controller.signal, operationSignal()]);
    if (!branch || !nextView?.online && !context.demo) return;
    const [sessionRows, templateRows] = await Promise.all([source.sessions(branch, signal), source.templates(branch, signal)]);
    if (signal.aborted) return;
    sessions = sessionRows;
    templatesSaved = templateRows;
    if (!sessions.some(item => item.id === session)) session = sessions[0]?.id || '';
    await refreshRoute(signal);
    const id = batch?.id || rememberedBatch;
    if (id && batches.some(entry => entry.id === id)) batch = await source.batch(id, branch, signal);
    else rememberedBatch = '';
    loaded = true;
    keepScope();
  }

  async function openBatch(batchId, unit) {
    if (!batchId) return;
    batch = await source.batch(batchId, branch, operationSignal());
    rememberedBatch = batch.id;
    selectedBatchUnits = unit ? new Set([unit]) : new Set();
    focusUnit = unit || '';
    itemListPage = 0;
    tab = 'batches';
    keepScope();
  }

  async function changeScope(id) {
    if (id === branch) return;
    branch = id;
    session = '';
    loaded = false;
    templateRef = null;
    await changeSession('');
  }

  async function changeSession(id) {
    if (!busy && loaded && id === session) return;
    session = id;
    rows = [];
    batches = [];
    loaded = false;
    batch = null;
    rememberedBatch = '';
    keepScope();
    walking = false;
    focusUnit = '';
    selected = new Set();
    manualOrder = [];
    labelListPage = 0;
    clearPhoto();
    await run(refresh);
  }

  const selectControl = (id, label, values, current, onChange, disabled = false) => Select({ id, label, values, current, onChange, disabled });
  function navigation() {
    return h('nav', { class: 'labels-tabs', 'aria-label': 'Secciones de Etiquetas' },
      ...[['route', 'Recorrido'], ['batches', 'Lotes'], ['template', 'Plantilla']].map(([id, label]) =>
        Button({ id: 'label-tab-' + id, label, pressed: tab === id, kind: tab === id ? 'primary' : 'secondary', onClick: () => { tab = id; keepScope(); render(); } })));
  }

  function scope() {
    return h('section', { class: 'panel label-panel label-scope' },
      selectControl('label-branch', 'Sucursal', context.branches, branch, id => void changeScope(id), busy),
      selectControl('label-session', 'Sesión', [empty(sessions.length ? 'Selecciona una sesión' : 'Sin sesiones'), ...sessions.map(record => ({
        id: record.id, name: [date(record.body.startedAt || record.received_at), placeText(record.body.location)].filter(Boolean).join(' · '),
      }))], session, id => void changeSession(id), busy),
      Button({ label: 'Actualizar', onClick: () => run(refresh), disabled: busy || !nextView?.online && !context.demo }));
  }

  function scanInput() {
    const seek = async value => {
      const code = internalCode(value);
      if (!code) throw Error('Usa el código interno de Rastro que comienza con R.');
      const result = await source.lookup(code, branch, operationSignal());
      if (!result) throw Error('Esta unidad no está disponible en la sucursal seleccionada.');
      const otherSession = result.rastro_scan_captures.session_id;
      if (session !== otherSession) { session = otherSession; await refreshRoute(); }
      await openBatch(result.latest_batch, result.id);
    };
    return h('form', { class: 'label-scan', onsubmit: event => {
      event.preventDefault();
      const value = event.currentTarget.querySelector('input').value;
      void run(() => seek(value));
    } },
    Input({ id: 'label-code', label: 'Escanear referencia Rastro', placeholder: 'R000000001' }),
    h('button', { type: 'submit', class: 'button button--secondary', disabled: busy || !source.canWrite || !nextView?.online }, 'Localizar'),
    typeof BarcodeDetector === 'function' && h('label', { class: 'button button--secondary label-file' }, 'Leer foto',
      h('input', { type: 'file', accept: 'image/*', capture: 'environment', 'aria-label': 'Leer código desde una foto',
        onchange: event => {
          const file = event.target.files[0];
          if (!file) return;
          void run(async () => {
            const bitmap = await createImageBitmap(file);
            try {
              const detector = new BarcodeDetector();
              const result = await detector.detect(bitmap);
              await seek(result.find(item => internalCode(item.rawValue))?.rawValue);
            } finally { bitmap.close(); }
          });
        } })));
  }

  function metrics() {
    const stages = [['Disponible', 'available'], ['Pendientes del lote', ['generated', 'sent', 'failed']],
      ['Impresas sin colocar', 'printed'], ['Colocadas', 'placed']];
    return h('div', { class: 'label-metrics' }, stages.map(([label, states]) => h('div', { class: 'panel label-metric' },
      h('small', {}, label), h('strong', {}, String(rows.filter(row => [states].flat().includes(row.state) && (row.state !== 'available' || row.valid)).length)))));
  }

  function filterPanel() {
    const field = (name, label, type) => Input({ id: 'label-filter-' + name, label, type, value: filters[name],
      onInput: value => { filters[name] = value; labelListPage = 0; manualPage = 0; keepFilters(); render(); } });
    return h('section', { class: 'panel label-panel label-filters', 'aria-label': 'Filtros del recorrido' },
      field('search', 'Estilo, color, marca o talla', 'search'), field('from', 'Desde', 'datetime-local'), field('to', 'Hasta', 'datetime-local'),
      field('room', 'Cuarto'), field('zone', 'Zona'), field('shelf', 'Estante'),
      selectControl('label-filter-state', 'Estado', [empty('Todos'), ...options(Object.entries(labelStates))], filters.state, value => {
        filters.state = value; labelListPage = 0; manualPage = 0; keepFilters(); render();
      }),
      selectControl('label-order', 'Orden del recorrido', options([['physical', 'Secuencia capturada'], ['room', 'Cuarto, zona y estante'],
        ['time', 'Fecha y hora'], ['manual', 'Selección manual']]), filters.order, value => {
        filters.order = value; labelListPage = 0; manualPage = 0; keepFilters(); render();
      }));
  }

  function manualArrangement(id, direction) {
    const ids = manualOrder.filter(key => selected.has(key));
    const index = ids.indexOf(id);
    if (index < 0 || index + direction < 0 || index + direction >= ids.length) return;
    [ids[index], ids[index + direction]] = [ids[index + direction], ids[index]];
    manualOrder = ids;
    render();
  }

  function check(row, value) {
    if (value) { selected.add(row.id); if (!manualOrder.includes(row.id)) manualOrder.push(row.id); }
    else selected.delete(row.id);
    manualPage = Math.min(manualPage, Math.max(0, Math.ceil(selected.size / labelsPerPage) - 1));
    render();
  }
  const routeSelection = shown => {
    const ids = new Map(shown.map(row => [row.id, row]));
    return filters.order === 'manual' ? manualOrder.filter(id => selected.has(id) && ids.has(id)).map(id => ids.get(id))
      : shown.filter(row => selected.has(row.id));
  };

  function generate(items, kind, reason = '', note = '', templateInput = draft) {
    if (!writable()) return;
    return run(async () => {
      if (items.length > MAX_LABELS) throw Error('El lote admite hasta 5 000 etiquetas.');
      const live = new Map(rows.map(item => [item.id, item]));
      const prepared = items.map(item => {
        const current = live.get(item.id) || item;
        return { ...current, code: item.code || 'R000000001',
          snapshot: { ...current.snapshot, branchName: branchName() } };
      });
      const template = validateLabelBatch(templateInput, prepared);
      const response = await source.command(branch, { action: 'create', batch: crypto.randomUUID(), session,
        kind, reason, note, order: kind === 'reprint' && tab === 'batches' ? batch.route_order : filters.order,
        template, units: items.map(item => item.id) }, operationSignal());
      selected.clear();
      manualOrder = [];
      await refreshRoute();
      await openBatch(response.batch);
    }, kind === 'reprint' ? 'Reimpresión preparada.' : 'Lote preparado.');
  }

  function requestReprint(items) {
    let reason = 'damaged';
    let note = '';
    const original = tab === 'batches' && batch ? batch.template : null;
    let sourceTemplate = original ? 'original' : 'designer';
    const dialog = Dialog({ title: 'Solicitar reimpresión', content: [
      h('p', {}, items.length + ' unidad(es) del recorrido. La solicitud queda en el historial de cada unidad.'),
      original && selectControl('label-reprint-template', 'Formato', options([
        ['original', 'Plantilla del lote original'], ['designer', 'Plantilla del diseñador'],
      ]), sourceTemplate, value => { sourceTemplate = value; }),
      selectControl('label-reprint-reason', 'Motivo', options(Object.entries(reprintReasons)), reason, value => { reason = value; }),
      Input({ id: 'label-reprint-note', label: 'Observaciones', onInput: value => { note = value; } }),
    ], actions: [Button({ label: 'Generar reimpresión', kind: 'primary', onClick: () => {
      if (reason === 'other' && !note.trim()) {
        dialog.querySelector('#label-reprint-note').setCustomValidity('Especifica el motivo autorizado.');
        dialog.querySelector('#label-reprint-note').reportValidity();
        dialog.querySelector('#label-reprint-note').setCustomValidity('');
        return;
      }
      dialog.close();
      void generate(items, 'reprint', reason, note, sourceTemplate === 'original' ? original : draft);
    } })] });
  }

  function itemPreview(item, template = draft) {
    if (!item) return h('p', { class: 'label-muted' }, 'Selecciona una unidad para previsualizarla.');
    try {
      const scene = labelScene(template, { ...item, code: item.code || 'R000000001',
        snapshot: { ...item.snapshot, branchName: item.snapshot.branchName || branchName() } });
      return h('figure', { class: 'label-preview' }, labelSvg(scene),
        h('figcaption', {}, template.width + ' × ' + template.height + ' mm', !item.code ? ' · Referencia de muestra' : '',
          scene.truncated.length ? ' · Campos acortados ' + scene.truncated.map(field => LABEL_FIELDS[field]).join(', ') : ''));
    } catch (error) { return h('p', { class: 'label-error' }, errorText(error)); }
  }

  function exportControl(items, name) {
    return h('div', { class: 'label-actions' },
      ...[['xlsx', 'Excel de recorrido'], ['csv', 'CSV']].map(([kind, label]) => Button({ label, disabled: !items.length || busy,
        onClick: () => run(async () => downloadLabelFile(await buildLabelFile(kind, items, undefined, life.signal), name + '.' + kind)) })));
  }

  function table(items, { mode, visibleSelection, printedPage, onPage, toggle } = {}) {
    const page = items.slice(printedPage * labelsPerPage, printedPage * labelsPerPage + labelsPerPage);
    const scopeName = mode === 'batch' ? 'lote' : 'recorrido';
    return h('div', { class: 'label-table-wrap' },
      h('div', { class: 'label-actions label-page-controls' },
        h('span', { class: 'label-muted' }, items.length ? (printedPage * labelsPerPage + 1) + '–' +
          (printedPage * labelsPerPage + page.length) + ' de ' + items.length : '0 unidades'),
        Button({ label: 'Anterior', disabled: printedPage === 0, onClick: () => onPage(printedPage - 1) }),
        Button({ label: 'Siguiente', disabled: (printedPage + 1) * labelsPerPage >= items.length, onClick: () => onPage(printedPage + 1) })),
      h('table', { class: 'label-table', 'aria-label': 'Unidades del ' + scopeName },
        h('thead', {}, h('tr', {}, ['', 'Producto', 'Ubicación', 'Estado'].map(title => h('th', { scope: 'col' }, title)))),
        h('tbody', {}, page.map(row => h('tr', { class: row.id === focusUnit ? 'label-selected' : '' },
          h('td', {}, h('input', { type: 'checkbox', checked: visibleSelection.has(row.id),
            'aria-label': 'Seleccionar ' + row.snapshot.style + ' ' + (row.unitOrdinal || row.position), onchange: event => toggle(row, event.target.checked) })),
          h('td', {}, h('button', { class: 'text-link', type: 'button', onclick: () => { focusUnit = row.id; render(); } }, row.snapshot.style),
            h('div', { class: 'label-muted' }, [row.snapshot.color, row.snapshot.size, row.snapshot.brand].filter(Boolean).join(' · '))),
          h('td', {}, placeText(row.location) || 'Ubicación sin registrar',
            h('div', { class: 'label-muted' }, row.photo ? 'Foto ' + row.sequence + ' · Caja ' + row.boxOrdinal : 'Sin fotografía registrada')),
          h('td', {}, status(row.state), row.note && h('div', { class: 'label-muted' }, row.note),
            row.valid === false && h('p', { class: 'label-error' }, 'Revisar ficha o talla')))))));
  }

  function picture(item) {
    const id = item?.photo;
    if (!id) { if (previewPhoto) clearPhoto(); return h('p', { class: 'label-muted' }, 'Sin fotografía registrada.'); }
    if (previewPhoto !== id) {
      clearPhoto();
      previewPhoto = id;
      source.evidence(id, operationSignal()).then(blob => {
        if (closed || previewPhoto !== id) return;
        if (blob) previewUrl = URL.createObjectURL(blob);
        else photoError = 'La fotografía está pendiente de respaldo.';
        render();
      }).catch(error => {
        if (closed || previewPhoto !== id) return;
        photoError = errorText(error); render();
      });
    }
    return previewUrl ? h('img', { src: previewUrl, alt: 'Fotografía original de la captura', class: 'label-evidence' })
      : h('p', { class: 'label-muted' }, photoError || 'Consultando fotografía…');
  }

  function unitInfo(item) {
    return item && h('div', { class: 'label-unit-info' },
      h('h3', {}, item.snapshot.style + ' · ' + item.snapshot.size),
      h('p', {}, [item.snapshot.color, item.snapshot.brand, displayPrice(item.snapshot.price,item.snapshot.currency)].filter(Boolean).join(' · ')),
      h('p', { class: 'label-muted' }, [placeText(item.location) || 'Ubicación sin registrar', date(item.capturedAt) || 'Fecha sin registrar'].join(' · ')),
      item.placedAt && h('p', { class: 'label-muted' }, 'Última colocación · ' + date(item.placedAt)),
      item.changed && h('p', { class: 'label-advice' }, 'La ficha cambió desde la captura. El lote utilizará el catálogo vigente.'),
      h('div', { class: 'label-actions' },
        tab === 'route' && item.batch && Button({ label: 'Ver lote', onClick: () => run(() => openBatch(item.batch, item.id)), kind: 'quiet' }),
        item.snapshot.product && Button({ label: 'Ver ficha', href: productHref(item.snapshot.product), kind: 'quiet' }),
        item.capture && source.canWrite && Button({ label: 'Ver captura', href: '#/revision/' + encodeURIComponent(item.capture), kind: 'quiet' })));
  }

  function routeScreen() {
    const filtered = selectLabels(rows, filters);
    const shown = orderLabels(filtered.rows, filters.order);
    const picked = routeSelection(shown);
    const available = shown.filter(row => row.valid && row.state === 'available');
    const item = shown.find(row => row.id === focusUnit) || picked[0] || shown[0];
    const eligible = picked.filter(row => row.valid && row.state === 'available');
    const reprintable = picked.filter(row => row.valid && ['printed', 'placed', 'failed', 'cancelled', 'generated'].includes(row.state));
    const manual = filters.order === 'manual' && picked.length > 0;
    const firstManual = manualPage * labelsPerPage;
    const manualPageItems = picked.slice(firstManual, firstManual + labelsPerPage);
    const ambiguous = rows.some(row => row.ambiguous);
    return [metrics(), filterPanel(),
      ambiguous && h('p', { class: 'label-advice' },
        'Hay secuencias iguales de capturas distintas. Confirma la organización por ubicación, fecha o selección manual si el orden físico es ambiguo.'),
      filtered.message && h('p', { class: 'label-muted' }, filtered.message),
      h('div', { class: 'label-workspace' },
        h('section', { class: 'panel label-panel' },
          h('div', { class: 'label-heading' }, h('h2', {}, 'Unidades confirmadas'), h('span', { class: 'label-muted' }, picked.length + ' seleccionadas')),
          h('div', { class: 'label-actions' },
            Button({ label: 'Seleccionar disponibles', disabled: !available.length, onClick: () => {
              const order = new Set(manualOrder);
              for (const row of available.slice(0, MAX_LABELS)) { selected.add(row.id); order.add(row.id); }
              manualOrder = [...order];
              render();
            } }),
            Button({ label: 'Limpiar selección', disabled: !selected.size, onClick: () => { selected.clear(); manualOrder = []; manualPage = 0; render(); } }),
            Button({ label: 'Generar lote', id: 'label-generate', kind: 'primary',
              disabled: !writable() || !eligible.length || eligible.length !== picked.length, onClick: () => generate(eligible, 'initial') }),
            Button({ label: 'Reimprimir', disabled: !writable() || !reprintable.length || reprintable.length !== picked.length,
              onClick: () => requestReprint(reprintable) })),
          manual && h('section', { 'aria-label': 'Orden manual' },
            h('div', { class: 'label-actions' },
              h('span', { class: 'label-muted' }, 'Orden seleccionado · ' + (firstManual + 1) + '–' + (firstManual + manualPageItems.length)),
              Button({ label: 'Anterior', disabled: manualPage === 0, onClick: () => { manualPage--; render(); } }),
              Button({ label: 'Siguiente', disabled: firstManual + labelsPerPage >= picked.length, onClick: () => { manualPage++; render(); } })),
            h('ol', { class: 'label-manual-order', start: firstManual + 1 }, manualPageItems.map((row, index) => h('li', {},
              h('span', {}, row.snapshot.style + ' · ' + row.snapshot.size + ' · ' + (placeText(row.location) || 'Sin ubicación')),
              h('div', { class: 'label-actions' },
                Button({ label: 'Subir', disabled: firstManual + index === 0, onClick: () => manualArrangement(row.id, -1) }),
                Button({ label: 'Bajar', disabled: firstManual + index + 1 >= picked.length, onClick: () => manualArrangement(row.id, 1) })))))),
          !shown.length ? EmptyState({ title: loaded ? 'Sin unidades para este recorrido' : 'Consultando sesiones…', icon: 'tag' })
            : table(shown, { mode: 'route', visibleSelection: selected, printedPage: labelListPage,
              onPage: page => { labelListPage = page; render(); }, toggle: check }),
          exportControl(picked.length ? picked : shown, 'rastro-recorrido')),
        h('aside', { class: 'panel label-panel label-preview-side' }, h('h2', {}, 'Vista previa'), unitInfo(item), itemPreview(item)))];
  }

  function updateTemplate(mutator) { mutator(draft); templateDirty = true; render(); }
  function templateScreen() {
    const example = rows.find(item => item.id === focusUnit) || rows[0];
    const picker = [...templates.map((entry, index) => ({ id: 'standard-' + index, name: entry.name })),
      ...templatesSaved.map(entry => ({ id: entry.id, name: entry.template.name }))];
    const setPreset = id => {
      templateRef = templatesSaved.find(item => item.id === id);
      draft = structuredClone(templateRef ? templateRef.template : templates[Number(id.split('-').at(-1))] || templates[0]);
      templateDirty = false;
      render();
    };
    const control = (field, label, type = 'text') => Input({ id: 'label-template-' + field, label, type, value: draft[field],
      onInput: value => updateTemplate(template => { template[field] = value; }) });
    const saveTemplate = duplicate => run(async () => {
      if (example) validateLabelBatch(draft, [{ ...example, code: example.code || 'R000000001',
        snapshot: { ...example.snapshot, branchName: branchName() } }]);
      const template = validateTemplate(draft);
      const id = duplicate ? crypto.randomUUID() : templateRef?.id || crypto.randomUUID();
      await source.command(branch, { action: 'template', templateId: id, version: duplicate ? 0 : templateRef?.version || 0, template }, operationSignal());
      templatesSaved = await source.templates(branch, operationSignal());
      templateRef = templatesSaved.find(entry => entry.id === id);
      templateDirty = false;
    }, 'Plantilla guardada.');
    return h('div', { class: 'label-workspace' },
      h('section', { class: 'panel label-panel' }, h('h2', {}, 'Diseño de etiqueta'),
        selectControl('label-template-preset', 'Formato', [empty('Elegir formato'), ...picker], templateRef?.id || '', setPreset),
        h('div', { class: 'label-fields' }, control('name', 'Nombre'), control('width', 'Ancho (mm)', 'number'),
          control('height', 'Alto (mm)', 'number'), control('margin', 'Margen (mm)', 'number'),
          selectControl('label-template-font', 'Tipografía', options([['Helvetica','Helvetica'], ['Courier','Courier'], ['Times','Times']]),
            draft.font, value => updateTemplate(template => { template.font = value; })),
          control('fontSize', 'Texto (pt)', 'number')),
        h('fieldset', { class: 'label-options' }, h('legend', {}, 'Campos impresos'), Object.entries(LABEL_FIELDS).map(([field, label]) =>
          h('label', {}, h('input', { type: 'checkbox', checked: draft.fields.includes(field), onchange: event => {
            const next = new Set(draft.fields);
            if (event.target.checked) next.add(field); else next.delete(field);
            updateTemplate(template => { template.fields = Object.keys(LABEL_FIELDS).filter(id => next.has(id)); });
          } }), label))),
        selectControl('label-template-barcode', 'Código de barras', options([['internal','Code 128 interno'], ['commercial','Código comercial existente'],
          ['none','Sin código de barras']]), draft.barcode, value => updateTemplate(template => { template.barcode = value; })),
        h('label', { class: 'label-check' }, h('input', { type: 'checkbox', checked: draft.qr,
          onchange: event => updateTemplate(template => { template.qr = event.target.checked; }) }), 'QR con referencia de Rastro'),
        h('fieldset', { class: 'label-options' }, h('legend', {}, 'Logotipo'), h('label', {},
          h('input', { type: 'checkbox', checked: logoPermission, onchange: event => { logoPermission = event.target.checked; render(); } }),
          'Tengo autorización para usar la imagen'),
        h('input', { type: 'file', accept: 'image/*', 'aria-label': 'Logotipo autorizado', disabled: !logoPermission || busy,
          onchange: event => { const file = event.target.files[0]; if (file) void run(async () => { draft.logo = await logoFile(file); templateDirty = true; }); } }),
        draft.logo && Button({ label: 'Quitar logotipo', onClick: () => updateTemplate(template => { delete template.logo; }) })),
        h('div', { class: 'label-actions' },
          Button({ label: 'Guardar plantilla', kind: 'primary', disabled: !writable(), onClick: () => saveTemplate(false) }),
          templateRef && Button({ label: 'Guardar copia', disabled: !writable(), onClick: () => saveTemplate(true) }))),
      h('aside', { class: 'panel label-panel label-preview-side' }, h('h2', {}, 'Vista previa'),
        itemPreview(example), h('p', { class: 'label-muted' }, 'El tamaño de la vista se adapta a la pantalla. El PDF conserva los milímetros definidos.')));
  }

  async function transition(action, units, note = '') {
    const result = await source.command(branch, { action, batch: batch.id, version: batch.version,
      units: units.map(item => item.id), note }, operationSignal());
    await refreshRoute();
    await openBatch(result.batch);
    return result;
  }
  function noteDialog(title, action, targets) {
    let note = '';
    const dialog = Dialog({ title, content: [h('p', {}, targets.length + ' unidad(es) seleccionadas.'),
      Input({ id: 'label-operation-note', label: 'Motivo u observaciones', onInput: value => { note = value; } })],
    actions: [Button({ label: 'Registrar', kind: 'primary', onClick: () => {
      if (!note.trim()) {
        const field = dialog.querySelector('#label-operation-note');
        field.setCustomValidity('Escribe el motivo.');
        field.reportValidity();
        field.setCustomValidity('');
        return;
      }
      dialog.close();
      void run(() => transition(action, targets, note), actionText[action]);
    } })] });
  }

  function sendToPrinter(items) {
    let windowTarget;
    if (!writable()) return;
    if (context.demo) return run(() => transition('send',items), 'Envío simulado. Puedes verificar la impresión de muestra.');
    try {
      validateLabelBatch(batch.template, items);
      windowTarget = window.open('', '_blank', 'popup,width=840,height=680');
      if (!windowTarget) throw Error('Permite la ventana de impresión del navegador.');
    } catch (error) { issue = errorText(error); render(); return; }
    const template = batch.template;
    void run(async () => {
      let sent = false;
      try {
        await transition('send', items);
        sent = true;
        await openLabelPrint(template, items, windowTarget,
          (spec, labels) => buildLabelFile('pdf', labels, spec, life.signal));
      } catch (error) {
        windowTarget.close();
        if (sent && !source.pending()) {
          try { await transition('fail', items, 'Error en navegador: ' + errorText(error).slice(0, 250)); } catch { /* The operator can reconcile the sent attempt. */ }
        }
        throw error;
      }
    }, 'Envío registrado. Verifica la salida antes de confirmar la impresión.');
  }

  function batchOperations(batch, selected) {
    const universe = selected.length ? selected : batch.items;
    const state = (...states) => universe.filter(item => states.includes(item.state));
    const printable = state('generated','failed');
    const sent = state('sent');
    const printed = state('printed');
    const cancellable = state('generated','sent','failed','printed');
    const reprints = state('generated','failed','printed','placed','cancelled');
    const driftIds = new Set(batch.drift.map(item => item.unit_id));
    const stale = printable.some(item => driftIds.has(item.id));
    return h('div', { class: 'label-actions label-batch-actions' },
      Button({ label: printable.length > 200 ? 'Abrir PDF e imprimir' : 'Enviar a impresión', id: 'label-send', kind: 'primary',
        disabled: !writable() || !printable.length || stale, onClick: () => sendToPrinter(printable) }),
      Button({ label: 'Descargar PDF', disabled: !writable() || !printable.length || stale, onClick: () => run(async () => {
        const fresh = await source.batch(batch.id, branch, operationSignal());
        const changed = new Set(fresh.drift.map(entry => entry.unit_id));
        if (printable.some(item => changed.has(item.id)) || fresh.version !== batch.version) {
          batch = fresh;
          throw Error('El lote o el catálogo cambió. Revisa los datos actualizados.');
        }
        downloadLabelFile(await buildLabelFile('pdf', printable, fresh.template, life.signal), 'rastro-lote-' + fresh.id + '.pdf');
      }) }),
      Button({ label: 'Verificar impresión', id: 'label-print-verify', disabled: !writable() || !sent.length, onClick: () => ConfirmDialog({
        title: context.demo?'Verificar impresión simulada':'Verificar impresión física', description: context.demo?'Avanza el estado de las etiquetas de muestra.':'Confirma que salieron ' + sent.length + ' etiquetas legibles.',
        confirmLabel: 'Confirmar impresión', onConfirm: () => run(() => transition('print', sent), actionText.print),
      }) }),
      Button({ label: 'Confirmar colocación', id: 'label-place', disabled: !writable() || !printed.length, onClick: () => ConfirmDialog({
        title: 'Confirmar colocación', description: 'Confirma que colocaste ' + printed.length + ' etiquetas.',
        confirmLabel: 'Confirmar colocación', onConfirm: () => run(() => transition('place', printed), actionText.place),
      }) }),
      Button({ label: 'Fallo de impresión', disabled: !writable() || !sent.length, onClick: () => noteDialog('Registrar fallo de impresión', 'fail', sent) }),
      Button({ label: 'Cancelar solicitud', disabled: !writable() || !cancellable.length, onClick: () => noteDialog('Cancelar solicitud', 'cancel', cancellable) }),
      Button({ label: 'Reimprimir', disabled: !writable() || !reprints.length, onClick: () => requestReprint(reprints) }));
  }

  function batchHistory() {
    return h('details', { class: 'label-history' }, h('summary', {}, 'Historial de operaciones'),
      h('ol', {}, batch.events.map(entry => h('li', {},
        h('strong', {}, actionText[entry.action] || entry.action),
        h('div', { class: 'label-muted' }, date(entry.recorded_at) + ' · ' + entry.actor + ' · ' + (entry.result.count || 0) + ' unidad(es)'),
        entry.note && h('p', {}, entry.note)))));
  }

  function batchScreen() {
    const highlighted = batch?.items.find(item => item.id === focusUnit) || batch?.items[0];
    const selected = batch ? selectedItems(batch.items) : [];
    const changes = batch?.drift?.length || 0;
    return [h('section', { class: 'panel label-panel label-scope' },
      selectControl('label-batch', 'Lote', [empty(batches.length ? 'Selecciona un lote' : 'Sin lotes en esta sesión'), ...batches.map(entry => ({
        id: entry.id, name: date(entry.created_at) + ' · ' + entry.item_count + ' · ' + (entry.kind === 'reprint' ? 'Reimpresión' : entry.template.name),
      }))], batch?.id || '', id => { if (id) void run(() => openBatch(id)); else { batch = null; rememberedBatch = ''; keepScope(); render(); } }, busy),
      Button({ label: 'Modo recorrido', disabled: !batch, onClick: () => {
        walking = true;
        render();
        window.scrollTo({ top: 0 });
      } })),
    !batch ? h('section', { class: 'panel' }, EmptyState({ title: 'Selecciona un lote', description: 'Consulta sus solicitudes, intentos y colocaciones.', icon: 'tag' }))
      : walking ? walkScreen() : h('div', { class: 'label-workspace' },
        h('section', { class: 'panel label-panel' },
          h('div', { class: 'label-heading' }, h('h2', {}, batch.kind === 'reprint' ? 'Reimpresión' : 'Lote de etiquetas'),
            h('span', { class: 'label-muted' }, batch.item_count + ' unidad(es)')),
          h('p', { class: 'label-muted' }, [date(batch.created_at), batch.template.name, reprintReasons[batch.reason], batch.note].filter(Boolean).join(' · ')),
          changes > 0 && h('div', { class: 'label-advice', role: 'status' },
            h('strong', {}, changes + ' etiqueta(s) desactualizadas'),
            h('p', {}, 'El catálogo vigente difiere de la instantánea. Usa reimpresión para generar una versión actualizada.'),
            h('p', {}, [...new Set(batch.drift.flatMap(entry => snapshotDifferences(entry.previous, entry.current_data)))].join(' · '))),
          batchOperations(batch, selected),
          table(batch.items, { mode: 'batch', visibleSelection: selectedBatchUnits, printedPage: itemListPage,
            onPage: page => { itemListPage = page; render(); },
            toggle: (row, value) => { if (value) selectedBatchUnits.add(row.id); else selectedBatchUnits.delete(row.id); render(); } }),
          exportControl(selected.length ? selected : batch.items, 'rastro-lote-' + batch.id), batchHistory()),
        h('aside', { class: 'panel label-panel label-preview-side' }, h('h2', {}, 'Vista del lote'),
          unitInfo(highlighted), itemPreview(highlighted, batch.template)))];
  }

  function walkScreen() {
    const candidates = batch.items.filter(item => item.state !== 'cancelled');
    const item = candidates.find(row => row.id === focusUnit) || candidates.find(row => row.state === 'printed')
      || candidates.find(row => row.state !== 'placed');
    if (!item) return h('section', { class: 'panel label-panel' }, EmptyState({ title: 'Recorrido terminado', icon: 'check' }));
    const next = candidates.slice(candidates.indexOf(item) + 1).find(row => row.state !== 'placed')
      || candidates.find(row => row.id !== item.id && row.state !== 'placed');
    return h('section', { class: 'panel label-panel label-walk' }, h('div', { class: 'label-heading' }, h('h2', {}, 'Siguiente unidad'), status(item.state)),
      unitInfo(item), picture(item), h('div', { class: 'label-actions' },
        Button({ label: 'Colocar y continuar', kind: 'primary', disabled: !writable() || item.state !== 'printed',
          onClick: () => run(() => transition('place', [item]), 'Colocación confirmada.') }),
        Button({ label: 'Siguiente unidad', disabled: !next, onClick: () => { focusUnit = next.id; render(); } }),
        Button({ label: 'Incidencia', disabled: !writable(), onClick: () => noteDialog('Registrar incidencia', 'incident', [item]) }),
        Button({ label: 'Reimpresión', disabled: !writable() || item.state === 'sent', onClick: () => requestReprint([item]) })));
  }

  function render() {
    if (!nextView || closed) return;
    const focused = document.activeElement;
    const id = element.contains(focused) && focused.id;
    const cursor = id && ['text', 'search'].includes(focused.type) ? [focused.selectionStart, focused.selectionEnd] : null;
    const inDemo = context.demo;
    const walkingBatch = tab === 'batches' && walking && batch;
    replaceContents(element, PageHeader({ title: 'Etiquetas',
      description: walkingBatch ? 'Recorrido · ' + branchName() : 'Prepara y sigue las etiquetas del recorrido físico.',
      actions: walkingBatch ? [Button({ label: 'Volver al lote', onClick: () => { walking = false; render(); } })] : [] }),
      !nextView.online && !inDemo && h('p', { class: 'label-advice' }, 'Sin conexión. Los lotes se pueden recuperar al reconectar.'),
      h('div', { role: issue ? 'alert' : 'status' }, issue && h('p', { class: 'label-error' }, issue), notice && h('p', { class: 'label-notice' }, notice)),
      source.pending() && h('div', { class: 'label-advice label-actions' },
        h('span', {}, 'Hay una operación pendiente de recuperar.'),
        Button({ label: 'Recuperar operación', disabled: !writable(), onClick: () => run(async () => {
          const result = await source.retry(operationSignal());
          await refresh();
          if (result?.batch && batches.some(row => row.id === result.batch)) await openBatch(result.batch);
        }, 'Operación recuperada. Comprueba el estado del lote.') })),
      walkingBatch ? [walkScreen(), scanInput()] : [scope(), navigation(), scanInput(),
        tab === 'route' ? routeScreen() : tab === 'batches' ? batchScreen() : templateScreen()]);
    const target = id && document.getElementById(id);
    if (target && element.contains(target)) {
      target.focus({ preventScroll: true });
      if (cursor && target.setSelectionRange) target.setSelectionRange(...cursor);
    }
  }

  return {
    releaseBlocked: () => busy || templateDirty,
    mount(view) {
      const wasOnline = nextView?.online;
      nextView = view;
      branch ||= context.branches.some(item => item.id === view.branch) ? view.branch : context.branches[0]?.id;
      if (!loaded && !busy && (view.online || context.demo) || !wasOnline && view.online && !busy) void run(refresh);
      else render();
      return element;
    },
    leave() { clearPhoto(); },
    close() { closed = true; life.abort(); clearPhoto(); },
  };
}
