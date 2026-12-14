import { navigate } from './navigation.mjs';
import { workflowError } from './errors.mjs';
import { Button, ConfirmDialog, Dialog, EmptyState, Input, PageHeader, Select, StatusBadge, h, replaceContents } from './components.mjs';
import { productHref } from './inventory-repository.mjs';
import { batchRows, columnNames, movementFilters, movementRows, operationNames, origins, PAGE_SIZE,
  signed, stateNames, stockRows, validateMapping } from './operations-domain.mjs';
import { collectPages } from './operations-service.mjs';
import { downloadReport, operationsFiles } from './operations-files.mjs';
import { integrationService } from './integration-service.mjs';
import { dayKey } from './data.mjs';
import { zipFiles } from './labels-export.mjs';

const date = value => value ? new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '—';
const options = entries => entries.map(([id, name]) => ({ id, name }));
const all = { id: '', name: 'Todos' };
const path = (key, detail = '') => '#/' + key + (detail ? '/' + detail : '');
const batchHref = batch => path(batch.kind === 'cut' ? 'integraciones' : 'movimientos', (batch.kind === 'cut' ? 'corte/' : 'recibo/') + batch.id);
const stateBadge = state => StatusBadge({ label: stateNames[state], tone: ['committed', 'reviewed'].includes(state) ? 'success' : 'neutral' });
const timestampCursor = (row, field = 'at') => ({ id: row.id, at: row[field] });
const discrepancyAction = row => ({
  'Sin fila externa': 'Solicitar un corte del alcance completo.',
  'Rastro mayor': 'Verificar el conteo y las entradas desde el corte.',
  'SAZ mayor': 'Verificar el conteo físico y los movimientos registrados.',
  'Coincide': 'Conservar como referencia del corte.',
})[row.verdict] || 'Resolver la identidad o corregir el archivo y preparar otro corte.';

function table(headers, rows, label) {
  return h('div', { class: 'operations-table-wrap', role:'region', tabindex:'0', 'aria-label':label },
    h('table', { 'aria-label': label, class: 'operations-table' },
      h('thead', {}, h('tr', {}, headers.map(label => h('th', { scope: 'col' }, label)))),
      h('tbody', {}, rows.map(row => h('tr', {}, row.map((cell, index) =>
        h('td', { 'data-label': headers[index] }, cell ?? '—')))))));
}

function metrics(entries) {
  return h('dl', { class: 'operations-metrics' }, entries.map(([name,value]) =>
    h('div', {}, h('dt', {}, name), h('dd', {}, value ?? '—'))));
}

function links(items, active) {
  return h('nav', { class: 'operations-tabs', 'aria-label': 'Vistas de operación' }, items.map(([label, href, selected]) =>
    h('a', { href, class: 'button button--' + (selected === active ? 'primary' : 'secondary'),
      'aria-current': selected === active ? 'page' : null }, label)));
}

export function createOperationsView({ service, context, onBranch, onChange, reportsOnly = false }) {
  const element = h('div', { class: 'module-page operations-page' });
  const operationDateLabel = context.demo ? 'Fecha de muestra' : 'Fecha oficial';
  const files = operationsFiles();
  const integration = integrationService(service);
  const life = new AbortController();
  let view;
  let routeKey;
  let branch = 'all';
  let issue = '';
  let notice = '';
  let busy = false;
  let request;
  let entries = [];
  let preview;
  let page = 0;
  let cursors = [null];
  let next = null;
  let operationFilters = {};
  let filterDraft = {};
  let selection;
  let worksheet;
  let mapping;
  let fileRead;
  let mode = 'sum';
  let cutoff = '';
  let reason = '';
  let report = 'stock';
  let initial = false;

  const isCut = () => view.route.key === 'integraciones';
  const screen = () => view.route.operationPage || (isCut() ? 'integrations' : view.route.key === 'reportes' ? 'reports' : 'history');
  const activeBranch = () => context.branches.find(item => item.id === branch);
  const mayWrite = () => context.canOperate && view.online && !busy;
  const maySubmit = () => mayWrite() && (!context.managed || context.workerReady !== false);
  const signal = () => AbortSignal.any([life.signal, AbortSignal.timeout(210_000)]);
  const reportPage = (cursor, sig, limit) => report === 'registry' ? service.registry(branch, cursor, sig, limit)
    : service.stock(branch, cursor, sig, limit, report === 'pending');

  function clearEntries() { entries = []; page = 0; cursors = [null]; next = null; }
  function clearFile() {
    files.close();
    selection = null; worksheet = null; mapping = null; fileRead = null; reason = '';
  }

  async function run(task, feedback) {
    if (busy || life.signal.aborted) return;
    const controller = new AbortController();
    const use = AbortSignal.any([controller.signal, signal()]);
    request = controller;
    busy = true; notice = ''; issue = '';
    render();
    try {
      await task(use);
      if (!use.aborted) notice = feedback || notice;
    } catch (error) {
      if (!controller.signal.aborted && !life.signal.aborted) issue = workflowError(error, 'completar la operación');
    } finally {
      if (request === controller) {
        busy = false; request = null; render();
      }
    }
  }

  function resetRequest() {
    request?.abort(); request = null; busy = false;
  }

  async function pageOf(query, cursor, sig) {
    const rows = await query(cursors[page], sig);
    sig.throwIfAborted();
    entries = rows.slice(0, PAGE_SIZE);
    next = rows.length > PAGE_SIZE ? cursor(entries.at(-1)) : null;
  }

  async function load(sig) {
    const limit = PAGE_SIZE + 1;
    switch (screen()) {
      case 'history':
        if (!operationFilters.wait) await pageOf((cursor, signal) => service.movements(branch, operationFilters, cursor, signal, limit),
          timestampCursor, sig);
        break;
      case 'imports':
      case 'cuts':
        await pageOf((cursor, signal) => screen() === 'cuts'
          ? integration.history('saz', branch, cursor, signal, limit)
          : service.batches('import', branch, cursor, signal, limit), row => timestampCursor(row, 'compared_at'), sig);
        break;
      case 'batch': {
        const id = view.route.batchId;
        if (!id) return;
        const found = await service.batch(branch, id, sig);
        sig.throwIfAborted();
        if (!found || found.kind !== (isCut() ? 'cut' : 'import')) throw Error('El lote no está disponible en esta sucursal.');
        preview = found;
        await pageOf((cursor, signal) => service.lines(found.branch_id, found.id, cursor, signal, limit), row => ({ position: row.position }), sig);
        break;
      }
      case 'reports':
        if (activeBranch()) await pageOf((cursor, signal) => reportPage(cursor, signal, limit),
          row => ({ product: row.product, size: row.size }), sig);
        break;
      default: break;
    }
  }

  function resetAndLoad() {
    clearEntries();
    preview = null;
    if (view.online) void run(load);
    else render();
  }

  function branchField(required = false) {
    return Select({ id: 'ops-branch', label: 'Sucursal', current: branch, disabled: busy,
      values: context.scoped ? context.branches : [{ id: 'all', name: required ? 'Selecciona una sucursal' : 'Todas las sucursales' }, ...context.branches],
      onChange: onBranch });
  }

  function pager() {
    if (!next && page === 0) return null;
    return h('div', { class: 'operations-actions operations-pager' },
      Button({ label: 'Anterior', disabled: busy || page === 0, onClick: () => { page--; void run(load); } }),
      h('span', {}, 'Página ' + (page + 1)),
      Button({ label: 'Siguiente', disabled: busy || !next, onClick: () => { page++; cursors[page] = next; void run(load); } }));
  }

  function movementDetail(row) {
    Dialog({ title: 'Detalle del movimiento', drawer: true,
      content: [
        metrics([['Existencia anterior',row.previous],['Variación',signed(row.delta)],['Existencia posterior',row.next]]),
        h('dl', { class: 'operations-detail' }, [['Estilo',row.style],['Color',row.color],['Talla',row.size],['Sucursal',row.branchName],
          [operationDateLabel,date(row.at)],['Motivo',row.reason || 'Sin motivo histórico'],['Usuario',row.actor],['Movimiento',row.id],
          ['Origen',origins[row.origin]],['Referencia',row.reference],['Sesión',row.session],['Lote de importación',row.batch || row.legacyBatch],
          ['Recibo de importación anterior',row.legacyRun],['Recibo de captura',row.receipt?.event]]
          .filter(([,value]) => value).map(([label,value]) => [h('dt', {}, label), h('dd', {}, value)])),
      ],
      actions: [
        (!context.scoped || context.demo) && Button({ label: 'Ver ficha', href: productHref(row.product) }),
        row.capture && Button({ label: 'Evidencia', href: path('revision', 'movimiento/' + row.id) }),
        row.session && Button({ label: 'Ver sesión', href: path('escaner', 'sesion/' + row.session) }),
        row.batch && Button({ label: 'Ver recibo', href: path('movimientos', 'recibo/' + row.batch) }),
      ].filter(Boolean),
    });
  }

  function history() {
    const textField = (field, label, type = 'text') => Input({ id: 'ops-' + field, label, type,
      value: filterDraft[field] || '', onInput: value => { filterDraft[field] = value; } });
    const select = (field, label, values) => Select({ id: 'ops-' + field, label, values: [all, ...options(Object.entries(values))],
      current: filterDraft[field] || '', onChange: value => { filterDraft[field] = value; } });
    return [
      h('section', { class: 'panel operations-panel' },
        h('form', { onsubmit: event => {
          event.preventDefault();
          if (busy) return;
          try { operationFilters = movementFilters(filterDraft); clearEntries(); void run(load); }
          catch (error) { issue = workflowError(error, 'leer el archivo'); render(); }
        } },
        h('div', { class: 'operations-fields operations-history-fields' }, branchField(), textField('query', 'Estilo exacto'),
          select('operation', 'Operación', operationNames), select('origin', 'Origen', origins),
          textField('from', 'Desde', 'datetime-local'), textField('to', 'Hasta (exclusiva)', 'datetime-local')),
        h('details', {}, h('summary', {}, 'Más filtros'), h('div', { class: 'operations-fields' },
          textField('product', 'UUID de ficha'), textField('actor', 'UUID de usuario'), textField('session', 'UUID de sesión'),
          textField('batch', 'Identificador de lote'), textField('reference', 'Referencia externa'))),
        h('div', { class: 'operations-actions' }, h('button', { class: 'button button--primary', type: 'submit', disabled: busy }, 'Consultar'),
          Button({ label: 'Limpiar filtros', disabled: busy, onClick: () => { filterDraft = {}; operationFilters = {}; resetAndLoad(); } }),
          Button({ label: 'Exportar CSV', disabled: busy || !entries.length, onClick: () => run(async sig => {
            const rows = await collectPages((cursor, limit) => service.movements(branch, operationFilters, cursor, sig, limit), timestampCursor, sig);
            const file = await files.run('csv', { rows: movementRows(rows) });
            sig.throwIfAborted();
            downloadReport(file, 'rastro-movimientos.csv');
          }) })))),
      h('section', { class: 'panel operations-panel' }, h('h2', {}, 'Historial de inventario'),
        operationFilters.wait && h('p', { role: 'status' }, 'Sigue escribiendo el estilo…'),
        entries.length ? table(['Fecha', 'Producto', 'Sucursal', 'Origen', 'Anterior', 'Variación', 'Posterior', 'Detalle'],
          entries.map(row => [date(row.at), h('div', {}, context.scoped&&!context.demo ? h('strong',{},row.style) : h('a', { href: productHref(row.product) }, row.style),
            h('small', {}, row.color + ' · ' + row.size)), row.branchName,
          h('div', {}, operationNames[row.operation] || row.operation, h('small', {}, origins[row.origin])),
          row.previous, signed(row.delta), row.next, Button({ label: 'Ver movimiento', onClick: () => movementDetail(row) })]), 'Movimientos confirmados')
          : !busy && !operationFilters.wait && EmptyState({ title: 'Sin movimientos en este alcance', icon: 'moves' }), pager()),
    ];
  }

  async function readSheet(name, sig) {
    worksheet = name;
    const loaded = await files.run('sheet', { sheet: name, cut: isCut() });
    sig.throwIfAborted();
    fileRead = loaded;
    mapping = { ...fileRead.mapping };
  }

  function openFile(file) {
    if (!file) return;
    clearFile();
    void run(async sig => {
      const parsed = await files.run('open', { file });
      sig.throwIfAborted();
      selection = parsed;
      await readSheet(parsed.sheets[0], sig);
    });
  }

  function fileDialog() {
    const cut = isCut();
    const chosen = activeBranch();
    const maySet = !context.managed || context.features?.legacySet && chosen?.code === 'NUEVO_LEON';
    const selectedMode = maySet ? mode : 'sum';
    const blocked = !cut && (chosen?.code === 'JUAREZ' || context.managed && !context.features?.bulk);
    const ready = chosen && !blocked && fileRead && (cut ? cutoff : validateMapping(fileRead.headers, mapping));
    return h('section', { class: 'panel operations-panel' },
      h('div', { class: 'operations-fields' }, branchField(true),
        cut ? Input({ id: 'ops-cutoff', label: 'Fecha y hora del corte', type: 'datetime-local', value: cutoff,
          disabled: busy, onInput: value => { cutoff = value; const button = element.querySelector('#ops-prepare'); if (button) button.disabled = !value || !fileRead || !maySubmit(); } })
          : Select({ id: 'ops-mode', label: 'Modo de carga', current: selectedMode, disabled: busy,
            values: options(maySet ? [['sum','Agregar cantidades'],['set','Establecer saldo objetivo']] : [['sum','Agregar cantidades']]),
            onChange: value => { mode = value; render(); } })),
      blocked && h('p', { class: 'operations-message' }, chosen?.code==='JUAREZ'
        ? 'JUÁREZ admite capturas individuales autorizadas. Usa el Escáner para esas entradas.' : 'La empresa tiene deshabilitada la carga masiva.'),
      !cut && h('p', { class: 'operations-muted' }, selectedMode === 'sum'
        ? context.demo ? 'Cada cantidad se suma al saldo de muestra de su talla.' : 'Cada cantidad se suma al saldo oficial de su talla.'
        : 'Cada cantidad reemplaza el saldo de esa talla. Un cero explícito establece saldo cero. Las tallas ausentes conservan su saldo.'),
      cut && h('p', { class: 'operations-muted' }, 'Compara el archivo con el saldo actual y guarda un corte para revisión. La fecha y hora se interpretan en la zona de este equipo.'),
      context.demo ? Button({id:'ops-demo-example',label:cut?'Usar corte de muestra':'Usar carga de muestra',kind:'primary',
        disabled:!chosen||blocked||!mayWrite(),onClick:()=>run(async()=>{navigate(batchHref(await service.example(branch,cut)));})}) :
      h('div', { class: 'field operations-file' }, h('label', { for: 'ops-file' }, cut ? 'Reporte de existencias SAZ' : 'Archivo de existencias'),
        h('input', { id: 'ops-file', class: 'field-control', type: 'file',
          accept: cut ? '.xls,.xlsx' : '.xlsx,.xls,.csv,.json', disabled: !chosen || blocked || !maySubmit(),
          onchange: event => openFile(event.target.files[0]) })),
      selection && h('div', { class: 'operations-file-summary' },
        h('p', {}, h('strong', {}, selection.file), fileRead ? ' · ' + fileRead.length.toLocaleString('es-MX') + ' filas' : ''),
        selection.sheets.length > 1 && Select({ id: 'ops-sheet', label: 'Hoja', current: worksheet, disabled: busy,
          values: options(selection.sheets.map(name => [name, name])), onChange: name => { fileRead = null; void run(sig => readSheet(name, sig)); } })),
      !cut && fileRead && h('fieldset', { class: 'operations-panel-fieldset' }, h('legend', {}, 'Correspondencia de columnas'),
        h('div', { class: 'operations-fields' }, Object.entries(columnNames).map(([key, label]) => Select({
          id: 'ops-map-' + key, label, current: mapping[key], disabled: busy,
          values: [{ id: '', name: 'Sin columna' }, ...fileRead.headers.map((name, index) => ({ id: String(index), name: name || 'Columna ' + (index + 1) }))],
          onChange: value => { mapping[key] = value; render(); },
        })))),
      h('div', { class: 'operations-actions' },
        !context.demo && Button({ id: 'ops-prepare', label: cut ? 'Comparar corte' : 'Validar y previsualizar', kind: 'primary', disabled: !ready || !maySubmit(),
          onClick: () => run(async sig => {
            const rows = await files.run(cut ? 'cut' : 'stock', { branch: chosen, mapping, mode: selectedMode });
            sig.throwIfAborted();
            const meta = { file: selection.file, hash: selection.hash, sheet: worksheet };
            const batch = cut ? await integration.prepare('saz', branch, { ...meta, cutoff: new Date(cutoff).toISOString() }, rows, sig)
              : await service.prepare(branch, { ...meta, mode: selectedMode, kind: 'import', mapping }, rows, sig);
            sig.throwIfAborted();
            navigate(batchHref(batch));
          }) }),
        !cut && Button({ label: 'Entrada individual', href: path('escaner') })));
  }

  function batches() {
    return h('section', { class: 'panel operations-panel' }, branchField(),
      h('h2', {}, screen() === 'cuts' ? 'Cortes registrados' : 'Importaciones registradas'),
      entries.length ? table(['Origen', operationDateLabel, 'Sucursal', 'Estado', 'Filas', 'Detalle'],
        entries.map(batch => [batch.source_file, date(batch.compared_at), context.branches.find(b => b.id === batch.branch_id)?.name,
          stateBadge(batch.status), batch.summary.lines, Button({ label: 'Abrir lote', href: batchHref(batch) })]), 'Lotes registrados')
        : !busy && EmptyState({ title: 'Sin lotes en esta sucursal', icon: 'report' }), pager());
  }

  function lineDetail(row) {
    Dialog({ title: 'Detalle por talla', drawer: true, content: [
      metrics([['Existencia Rastro',row.previous], [isCut() ? 'Existencia SAZ' : 'Cantidad del archivo', row.quantity],
        [isCut() ? 'Rastro menos SAZ' : 'Saldo propuesto', isCut() ? row.previous == null || row.quantity == null
          ? null : signed(row.previous - row.quantity) : row.proposed]]),
      h('dl', { class: 'operations-detail' }, [['Estilo', row.catalog_style || row.style], ['Color',row.catalog_color || row.color],
        ['Talla',row.size], ['Corrida',row.run], ['Resultado',row.verdict], ['Referencia externa',row.external_ref],
        ['Filas del archivo',row.source_rows?.join(', ')], ['Acción propuesta',isCut() ? discrepancyAction(row) : null]]
        .filter(([,value]) => value).map(([label,value]) => [h('dt', {}, label), h('dd', {}, value)])),
    ], actions: row.product_id ? [Button({ label: 'Abrir ficha', href: productHref(row.product_id) })] : [] });
  }

  function downloadBatch(format) {
    void run(async sig => {
      const batch = preview;
      const rows = await collectPages((cursor, limit) => service.lines(batch.branch_id, batch.id, cursor, sig, limit),
        row => ({ position: row.position }), sig);
      if (format === 'update') {
        const values = [['Estilo','Color','Talla','Pares Rastro','Pares SAZ','Pares faltantes','Referencia','Corte'],
          ...rows.filter(row => row.verdict === 'Rastro mayor' && row.product_id).map(row => [
            row.catalog_style,row.catalog_color,row.size,row.previous,row.quantity,row.previous-row.quantity,row.external_ref,batch.id])];
        const file = await files.run('sazUpdate', { rows: values });
        sig.throwIfAborted();
        downloadReport(file, 'saz-por-cargar-' + batch.id.slice(0,8) + '.xlsx');
      } else {
        const included = format === 'issues' ? rows.filter(row => !['Lista','Coincide','SAZ mayor','Rastro mayor','Sin fila externa'].includes(row.verdict)) : rows;
        const file = await files.run('csv', { rows: batchRows(batch, included) });
        sig.throwIfAborted();
        downloadReport(file, 'rastro-' + (format === 'issues' ? 'incidencias-' : isCut() ? 'corte-' : 'carga-') + batch.id.slice(0,8) + '.csv');
      }
    });
  }

  function confirmation() {
    const batch = preview;
    const isReview = batch.kind === 'cut';
    const note = reason.trim();
    if (note.length < 3 || note.length > 300) { issue = 'Escribe un motivo de 3 a 300 caracteres.'; render(); return; }
    ConfirmDialog({
      title: isReview ? 'Marcar el corte como revisado' : 'Confirmar carga de existencias',
      description: context.demo ? 'La operación se aplicará a los datos de esta demostración.' : isReview ? 'Se guarda tu nota y la fecha oficial de revisión.' :
        batch.summary.changes + ' tallas cambiarán en ' + context.branches.find(b => b.id === batch.branch_id)?.name + '. El servidor volverá a cotejar el saldo.',
      confirmLabel: isReview ? 'Confirmar revisión' : 'Confirmar existencias',
      onConfirm: () => run(async sig => {
        if (isReview) await integration.review(batch.branch_id,batch.id,note,sig);
        else { await service.commit(batch.branch_id,batch.id,note,sig);onChange?.(); }
        sig.throwIfAborted();
        reason = '';
        await load(sig);
      }, context.demo ? (isReview?'Revisión simulada.':'Carga simulada. Recibo de muestra disponible.') : isReview ? 'Revisión registrada.' : 'Carga confirmada. Recibo disponible.'),
    });
  }

  function detail() {
    if (!preview) return null;
    const batch = preview;
    const cut = batch.kind === 'cut';
    const summary = batch.summary;
    const allowed = cut ? batch.status === 'review' : batch.status === 'preview' && batch.actor === context.user.id && summary.ready > 0;
    return [
      h('section', { class: 'panel operations-panel operations-receipt' },
        h('div', { class: 'operations-receipt-heading' }, h('div', {}, h('h2', {}, batch.source_file),
          h('p', { class: 'operations-muted' }, context.branches.find(b => b.id === batch.branch_id)?.name, ' · ',
            cut ? 'Corte ' + date(batch.cutoff_at) : batch.mode === 'sum' ? 'Agregar cantidades' : 'Establecer saldo objetivo')),
        stateBadge(batch.status)),
        metrics(cut ? [['Coinciden',summary.matches],['Diferencias',summary.differences],['Sin fila externa',summary.withoutExternal],['Incidencias',summary.issues]]
          : [['Filas de origen',summary.sourceRows],['Tallas aplicables',summary.ready],['Cambios',summary.changes],['Excluidas',summary.issues]]),
        batch.receipt && h('p', {}, 'Recibo de inventario · ', signed(batch.receipt.netPairs), ' pares de variación neta'),
        batch.resolution && h('p', {}, h('strong', {}, 'Nota de revisión'), ' · ', batch.resolution.note),
        allowed && h('div', { class: 'operations-actions operations-confirm' },
          Input({ id: 'ops-reason', label: cut ? 'Nota de revisión' : 'Motivo de la carga', value: reason, disabled: !mayWrite(),
            onInput: value => { reason = value; } }),
          Button({ label: cut ? 'Marcar revisado' : 'Confirmar carga', id: 'ops-confirm', kind: 'primary',
            disabled: !(cut ? mayWrite() : maySubmit()) || Boolean(service.pending()), onClick: confirmation })),
        h('div', { class: 'operations-actions' },
          Button({ label: 'Descargar control CSV', disabled: busy, onClick: () => downloadBatch('control') }),
          summary.issues > 0 && Button({ label: 'Incidencias CSV', disabled: busy, onClick: () => downloadBatch('issues') }),
          cut && !context.demo && Button({ label: 'Excel por cargar', disabled: busy || batch.status !== 'reviewed' || !summary.toLoad, onClick: () => downloadBatch('update') })),
        h('details', {}, h('summary', {}, 'Identificación del lote'),
          h('dl', { class: 'operations-detail' }, h('dt', {}, 'Lote'), h('dd', {}, batch.id), h('dt', {}, operationDateLabel), h('dd', {}, date(batch.compared_at)),
            h('dt', {}, 'Archivo SHA-256'), h('dd', {}, batch.source_hash),
            batch.receipt && [h('dt', {}, 'Recibo'), h('dd', {}, batch.receipt.run), h('dt', {}, 'Confirmado'), h('dd', {}, date(batch.receipt.at)),
              h('dt', {}, 'Responsable'), h('dd', {}, batch.receipt.actor), h('dt', {}, 'Motivo'), h('dd', {}, batch.receipt.reason)],
            batch.resolution && [h('dt', {}, 'Revisó'), h('dd', {}, batch.resolution.actor), h('dt', {}, 'Revisado'), h('dd', {}, date(batch.resolution.at))]))),
      h('section', { class: 'panel operations-panel' },
        h('h2', {}, cut ? 'Comparación por talla' : 'Vista previa por talla'),
        table(['Estilo y color','Talla','Rastro',cut ? 'SAZ' : 'Archivo',cut ? 'Diferencia' : 'Objetivo','Resultado','Detalle'],
          entries.map(row => [h('div', {}, h('strong', {}, row.catalog_style || row.style || '—'), h('small', {}, row.catalog_color || row.color)),row.size,
            row.previous,row.quantity,cut ? row.quantity == null || row.previous == null ? null : signed(row.previous - row.quantity) : row.proposed,
            row.verdict, Button({ label: 'Ver talla', onClick: () => lineDetail(row) })]), cut ? 'Diferencias' : 'Registros validados'), pager()),
    ];
  }

  function downloadStock(workbook) {
    void run(async sig => {
      const pending = report === 'pending';
      const rows = await collectPages((cursor, limit) => reportPage(cursor,sig,limit),
        row => ({ product: row.product, size: row.size }), sig);
      if (workbook === 'structured') {
        const records = await service.stockRecords(rows.map(row => row.product), sig);
        const file = await files.run('structuredStock', { rows, records });
        sig.throwIfAborted();
        downloadReport(file, 'Inventario_Estructurado_' + activeBranch().code + '.xlsx');
      } else if (workbook === 'saz') {
        const result = await files.run('sazExport', { rows });
        sig.throwIfAborted();
        downloadReport(result.file, 'rastro-fichas-por-preparar-saz.xlsx');
        if (result.excluded) notice = result.excluded + ' fichas quedaron fuera del formato de preparación SAZ.';
      } else {
        const values = report === 'registry' ? [['Sucursal','Ficha','Estilo','Color','Talla','Registro SAZ','Saldo registrado','Referencia','Fecha de registro'],
          ...rows.map(row => [activeBranch()?.name,row.product,row.style,row.color,row.size,row.registered ? 'Vinculada' : 'Precargada',
            row.external,row.reference,row.registeredAt])] : stockRows(rows,activeBranch()?.name,pending);
        const blob = await files.run('csv', { rows: values });
        sig.throwIfAborted();
        downloadReport(blob, report === 'registry' ? 'rastro-registro-saz.csv' : pending ? 'rastro-pendientes-saz.csv' : 'rastro-existencias.csv');
      }
    });
  }

  function downloadToday(photos = false) {
    void run(async sig => {
      const date = dayKey(new Date());
      if (photos) {
        const images = await service.dailyPhotos(date, sig);
        sig.throwIfAborted();
        if (!Object.keys(images).length) { notice = 'Hoy aún no hay fotos de producto guardadas.'; return; }
        downloadReport(zipFiles(images), 'Fotos_Producto_' + date + '.zip');
        return;
      }
      const rows = await service.dailyStock(branch, date, sig);
      if (!rows.length) { notice = 'Hoy aún no hay capturas confirmadas en esta sucursal.'; return; }
      const records = await service.stockRecords(rows.map(row => row.product), sig, { includeInactive: true });
      const file = await files.run('structuredStock', { rows, records });
      sig.throwIfAborted();
      downloadReport(file, 'Capturas_' + activeBranch().code + '_' + date + '.xlsx');
    });
  }

  function downloadLocations() {
    void run(async signal => {
      const target = activeBranch();
      const rows = await collectPages((cursor, limit) => service.physicalReport(target.id, cursor, signal, limit), row => row.id, signal);
      const values = [['Sucursal','Estilo','Color','Corrida','Talla','Cuarto','Zona','Estante','Posición'],
        ...rows.map(row => [target.name,row.style,row.color,row.run,row.size,row.room,row.zone,row.shelf,row.position])];
      const csv = await files.run('csv', { rows: values });
      signal.throwIfAborted();
      downloadReport(csv, 'rastro-ubicaciones-' + target.code + '.csv');
    });
  }

  function reports() {
    const registered = report === 'registry';
    const pending = report === 'pending';
    const mixedUnits = !pending && entries.some(row => row.unit === 'pieza');
    return [
      h('section', { class: 'panel operations-panel' },
        h('div', { class: 'operations-fields' }, branchField(true), !reportsOnly && Select({
          id: 'ops-report', label: 'Reporte', current: report, disabled: busy,
          values: options([['stock', 'Existencias por estilo y talla'], ['pending','Pendientes SAZ por talla'], ['registry','Registro SAZ']]),
          onChange: value => { report = value; resetAndLoad(); },
        })),
        h('div', { class: 'operations-actions' },
          !context.demo && report === 'stock' && service.stockRecords && Button({ label: 'Descargar Excel estructurado', kind: 'primary',
            disabled: busy || !activeBranch() || !view.online, onClick: () => downloadStock('structured') }),
          report === 'stock' && service.physicalReport && Button({ label: 'Exportar ubicaciones', icon: 'download',
            disabled: busy || !activeBranch() || !view.online, onClick: downloadLocations }),
          report === 'stock' && service.dailyStock && Button({ label: 'Exportar capturas de hoy', icon: 'download',
            disabled: busy || !activeBranch() || !view.online, onClick: () => downloadToday() }),
          report === 'stock' && service.dailyPhotos && Button({ label: 'Exportar fotos de producto de hoy', icon: 'download',
            disabled: busy || !view.online, onClick: () => downloadToday(true) }),
          Button({ label: 'Descargar CSV', kind: context.demo ? 'primary' : 'secondary',
            disabled: busy || !entries.length || !view.online, onClick: () => downloadStock() }),
          !reportsOnly && !context.demo && report === 'pending' && activeBranch()?.code === 'JUAREZ' && Button({
            label: 'Excel de fichas SAZ', disabled: busy || !entries.length, onClick: () => downloadStock('saz'),
          }))),
      h('section', { class: 'panel operations-panel' },
        h('h2', {}, registered ? 'Fichas vinculadas y precargadas' : pending ? 'Pendientes SAZ' : 'Existencias'),
        entries.length ? table(['Ficha','Talla', ...(registered ? ['Registro SAZ','Saldo registrado','Referencia']
          : [mixedUnits ? 'Existencia' : 'Pares Rastro', ...(pending ? ['Registro SAZ','Saldo registrado','Diferencia'] : ['Marca','Corrida'])])],
          entries.map(row => {
            const status = row.registered ? 'Vinculada' : /precargado/i.test(row.state + row.source) ? 'Precargada' : 'Sin vínculo';
            const unit = row.unit === 'pieza' ? ['pieza', 'piezas'] : ['par', 'pares'];
            const known = row.pairs != null && row.pairs !== '' && Number.isFinite(Number(row.pairs));
            const quantity = !known ? 'Sin dato' : mixedUnits ? row.pairs + ' ' + unit[Number(row.pairs) === 1 ? 0 : 1] : row.pairs;
            return [h('div', {}, context.scoped&&!context.demo ? h('strong',{},row.style) : h('a', { href: productHref(row.product) }, row.style), h('small', {}, row.color)), row.size || '—',
              ...(registered ? [status,row.external,row.reference] : [quantity,
                ...(pending ? [status,row.external,known && row.external != null ? row.pairs - row.external : null] : [row.brand,row.run])])];
          }), 'Existencias por talla')
          : !busy && EmptyState({ title: activeBranch() ? 'Sin registros en este alcance' : 'Selecciona una sucursal', icon: 'report' }), pager()),
      !reportsOnly && h('section', { class: 'panel operations-panel' }, h('h2', {}, 'Historial y diferencias'),
        h('div', { class: 'operations-actions' },
          Button({ label: 'Movimientos', href: path('movimientos') }),
          Button({ label: 'Importaciones', href: path('movimientos','lotes') }),
          Button({ label: 'Conciliaciones e incidencias', href: path('integraciones','cortes') }))),
    ];
  }

  function integrations() {
    const adapter = integration.adapter('saz');
    return h('section', { class: 'panel operations-panel' }, h('h2', {}, adapter.name),
      h('p', { class: 'operations-muted' }, 'Compara cortes por sucursal y talla. Los archivos preparados se revisan antes de operarlos en SAZ.'),
      h('div', { class: 'operations-actions' },
        Button({ label: 'Nuevo corte', href: path('integraciones','nuevo'), kind: 'primary' }),
        Button({ label: 'Historial', href: path('integraciones','cortes') }),
        Button({ label: 'Consultar vinculadas y pendientes', href: path('reportes','saz') })));
  }

  function render() {
    if (!view || life.signal.aborted) return;
    const focus = element.contains(document.activeElement) ? document.activeElement.id : '';
    const current = screen();
    const cut = isCut();
    const title = cut ? 'Integraciones' : view.route.label;
    replaceContents(element, PageHeader({ title, description: cut ? 'Conciliación de existencias y archivos SAZ.' :
      current === 'reports' ? 'Existencias y actividad por sucursal.' : 'Consulta saldos anteriores, variaciones y recibos.',
      actions: current === 'history' && context.canOperate ? [Button({ label: 'Registrar entrada', href: path('escaner'), icon: 'scan' })] : [] }),
      cut ? links([['SAZ',path('integraciones'),'integrations'],['Nuevo corte',path('integraciones','nuevo'),'create'],
        ['Cortes',path('integraciones','cortes'),'cuts']], current === 'batch' ? 'cuts' : current)
        : view.route.key === 'movimientos' && links([['Historial',path('movimientos'),'history'],
          ['Cargar existencias',path('movimientos','carga'),'create'],['Lotes',path('movimientos','lotes'),'imports']],
        current === 'batch' ? 'imports' : current),
      !view.online && h('p', { class: 'operations-message', role: 'status' }, 'Conéctate para consultar o registrar operaciones.'),
      context.managed && context.workerReady === false &&
        h('p', { class: 'operations-message', role: 'status' }, 'El procesador está pendiente de habilitar para preparar archivos y confirmar cargas.'),
      busy && h('p', { class: 'operations-progress', role: 'status' }, 'Procesando…'),
      issue && h('p', { class: 'operations-message operations-message--error', role: 'alert' }, issue),
      notice && h('p', { class: 'operations-message operations-message--ok', role: 'status' }, notice),
      !reportsOnly && service.pending() && h('div', { class: 'operations-actions operations-message' },
        h('span', {}, 'Hay una confirmación pendiente de recuperar.'),
        Button({ label: 'Recuperar confirmación', disabled: !mayWrite() || (service.pending().action === 'commit' && !maySubmit()), onClick: () => run(async sig => {
          await service.recover(sig); await load(sig);
        }, 'Confirmación recuperada.') })),
      ({ history, create: fileDialog, imports: batches, cuts: batches, batch: detail, reports, integrations })[current]());
    if (focus) document.getElementById(focus)?.focus({ preventScroll: true });
  }

  return {
    releaseBlocked: () => busy || Boolean(selection || reason || routeKey && screen() === 'create' && cutoff),
    mount(next) {
      const wasOnline = view?.online;
      const previousBranch = view?.branch;
      view = next;
      const key = [next.route.key, next.route.operationPage, next.route.batchId, next.route.report].join(':');
      if (!initial || previousBranch !== next.branch) branch = next.branch;
      if (routeKey !== key || previousBranch !== next.branch) {
        initial = true; routeKey = key;
        resetRequest(); clearFile();
        if (next.route.key === 'reportes') report = !reportsOnly && next.route.report === 'saz' ? 'registry' : 'stock';
        resetAndLoad();
      } else if (!wasOnline && view.online && !busy) resetAndLoad();
      else render();
      return element;
    },
    leave() { resetRequest(); clearFile(); routeKey = null; },
    close() { life.abort(); request?.abort(); files.close(); },
  };
}
