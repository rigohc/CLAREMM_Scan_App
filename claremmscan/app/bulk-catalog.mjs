import { Button, Drawer, Input, Select, h, replaceContents } from './components.mjs';
import { colorKey, fieldsForQuery, legacyRunKey, styleKey } from './inventory-domain.mjs';
import { catalogValues, managementIntent } from './catalog-management.mjs';
import { downloadReport, operationsFiles } from './operations-files.mjs';
import { physicalIntent, physicalSize, sizeFits } from './physical-domain.mjs';
import { labelPrice, productCategory, referenceKey } from './size-runs.mjs';
import { workflowError } from './errors.mjs';
import { protectReleaseWork } from './release-work.mjs';

export const commercialFields = {
  marca: 'Marca', linea: 'Línea', sublinea: 'Sublínea', proveedor: 'Proveedor', temporada: 'Temporada',
  acabado: 'Acabado', material: 'Material', departamento: 'Departamento', clasificacion: 'Clasificación', descripcion: 'Descripción',
};
const ops = { create: 'Crear productos', patch: 'Actualizar productos', price: 'Actualizar precios',
  commercial: 'Información comercial', size: 'Incorporar variantes', location: 'Asignar ubicaciones' };
const identity = { id: 'Ficha ID', estilo: 'Estilo', color: 'Color' };
const specs = {
  create: { estilo: 'Estilo', color: 'Color', product_type: 'Tipo de producto', ...commercialFields,
    precio: 'Precio', run: 'Corrida ID', sizes: 'Tallas', codigo_barras: 'Código de barras' },
  patch: { ...identity, ...commercialFields },
  commercial: { ...identity, ...commercialFields },
  price: { ...identity, precio: 'Precio' },
  size: { ...identity, sizes: 'Tallas' },
  location: { ...identity, room: 'Cuarto', zone: 'Zona', shelf: 'Estante', position: 'Posición' },
};
const sameRun = (row, anchor) => legacyRunKey(row) === legacyRunKey(anchor) && productCategory(row) === productCategory(anchor) &&
  (row.size_run_id || '') === (anchor.size_run_id || '') &&
  (productCategory(anchor) !== 'calzado' || referenceKey(row.linea) === referenceKey(anchor.linea));
const scopePrice = row => JSON.stringify([styleKey(row.estilo), legacyRunKey(row), productCategory(row),
  row.size_run_id || '', productCategory(row) === 'calzado' ? referenceKey(row.linea) : '']);

export function parseCatalogRows(matrix, kind) {
  const [head, ...rows] = matrix;
  const fields = specs[kind];
  const headers = (head || []).map(referenceKey);
  if (new Set(headers).size !== headers.length || headers.some(title => !Object.values(fields).some(value => referenceKey(value) === title))) {
    throw Error('Elimina columnas desconocidas, repetidas o de existencias. Usa la plantilla de esta operación.');
  }
  if (!headers.includes(referenceKey(fields.id || fields.estilo)) &&
    !(headers.includes('ESTILO') && headers.includes('COLOR'))) throw Error('Incluye Ficha ID o las columnas Estilo y Color.');
  if (kind === 'create' && !['ESTILO','COLOR','MARCA','TIPO DE PRODUCTO'].every(field => headers.includes(field))) {
    throw Error('Incluye Estilo, Color, Marca y Tipo de producto.');
  }
  return rows.map((cells, index) => ({ line: index + 2, input: Object.fromEntries(Object.entries(fields).map(([key,title]) =>
    [key, String(cells[headers.indexOf(referenceKey(title))] ?? '').trim()])) }))
    .filter(row => Object.values(row.input).some(Boolean));
}

export function batchIntent(action, rows, changes) {
  const [anchor] = rows;
  const patch = action === 'patch' ? { patch: changes } : { price: changes, overwrite: true };
  return { kind: 'management', action, confirmed: true, event: action === 'price' ? 'PriceConfirmed' : 'CatalogProductUpdated',
    eventId: crypto.randomUUID(), productId: anchor.id, style: anchor.estilo, reason: 'Vista previa confirmada en Inventario',
    records: rows.map(row => ({ id: row.id, revision: row.updated_at, color: row.color, corrida: row.corrida })), ...patch };
}

export async function previewCatalog(rows, { kind, repository, branch, signal, selectedRows }) {
  const catalog = new Map();
  const rowsFor = async (key, values, size) => {
    for (let index = 0; index < values.length; index += size) {
      signal?.throwIfAborted();
      const result = await repository.catalogRows({ [key]: values.slice(index,index + size) }, signal);
      for (const row of result) catalog.set(row.id, row);
      if (key === 'styles' && result.length >= 120 && size > 1) {
        await rowsFor('styles', values.slice(index,index + size), 1);
      }
    }
  };
  const productIds = new Set(rows.map(row => row.input.id).filter(Boolean));
  if (selectedRows?.length) selectedRows.forEach(id => productIds.add(id));
  await rowsFor('ids', [...productIds], 100);
  const styleKeys = new Set(rows.map(row => row.input.estilo).filter(value => value && !fieldsForQuery(value).wait).map(styleKey));
  if (kind === 'price') for (const row of catalog.values()) styleKeys.add(styleKey(row.estilo));
  await rowsFor('styles', [...styleKeys], 12);
  const styles = new Map();
  const counts = new Map();
  const priceScopes = new Map();
  const importedBarcodes = new Set();
  const identityKey = row => JSON.stringify([styleKey(row.estilo),colorKey(row.color)]);
  for (const item of catalog.values()) {
    const key = styleKey(item.estilo);
    if (!styles.has(key)) styles.set(key, []);
    styles.get(key).push(item);
  }
  const targetKey = input => input.id || identityKey(input);
  for (const { input } of rows) counts.set(targetKey(input),(counts.get(targetKey(input)) || 0) + 1);
  const output = [];
  for (const row of rows) {
    signal?.throwIfAborted();
    const input = row.input;
    const label = [input.estilo,input.color].filter(Boolean).join(' · ') || input.id;
    const result = (state,message,intents = [],diff = []) => ({ ...row, label, state, message, intents, diff });
    try {
      if (counts.get(targetKey(input)) > 1) { output.push(result('Conflicto','Ficha repetida en el archivo.')); continue; }
      if (!input.id && (!input.estilo || fieldsForQuery(input.estilo).wait || !input.color)) {
        output.push(result('Error','Completa el estilo y el color o usa Ficha ID.')); continue;
      }
      const sameStyle = styles.get(styleKey(input.estilo)) || [];
      const matches = input.id ? [catalog.get(input.id)].filter(Boolean) : sameStyle.filter(item => colorKey(item.color) === colorKey(input.color));
      if (kind === 'create') {
        if (matches.length) { output.push(result('Conflicto','El estilo y color ya existe.')); continue; }
        const converted = catalogValues({ ...input, product_type: referenceKey(input.product_type).toLowerCase() });
        if (input.codigo_barras && (importedBarcodes.has(input.codigo_barras) ||
          (await repository.barcodeMatch(input.codigo_barras,signal)).length)) {
          output.push(result('Conflicto','Código de barras repetido.')); continue;
        }
        if (input.codigo_barras) importedBarcodes.add(input.codigo_barras);
        output.push(result('Nueva','Alta con existencia cero.',[managementIntent('create',converted)]));
        continue;
      }
      if (matches.length !== 1) {
        output.push(result('Requiere revisión',matches.length ? 'Hay varias presentaciones. Usa Ficha ID.' : 'No se encontró la ficha.')); continue;
      }
      const [target] = matches;
      if (input.id && ((input.estilo && styleKey(input.estilo)!==styleKey(target.estilo)) ||
        (input.color && colorKey(input.color)!==colorKey(target.color)))) {
        output.push(result('Conflicto','Ficha ID, estilo y color no coinciden.')); continue;
      }
      if (kind === 'price') {
        const price = labelPrice(input.precio);
        if (!price) { output.push(result('Error','Indica un precio válido.')); continue; }
        const group = (styles.get(styleKey(target.estilo)) || []).filter(item => sameRun(item,target));
        if (!group.length || group.length >= 120) { output.push(result('Requiere revisión','No se pudo delimitar la corrida.')); continue; }
        const key = scopePrice(target);
        const prior = priceScopes.get(key);
        if (prior) {
          if (prior.price !== price) {
            Object.assign(prior.row,{ state: 'Conflicto', message: 'La corrida tiene precios distintos en el archivo.', intents: [] });
            output.push(result('Conflicto','La corrida tiene precios distintos en el archivo.'));
          } else output.push(result('Sin cambios','La misma corrida ya está en esta vista previa.'));
          continue;
        }
        const diff = group.filter(item => Number(item.precio)!==Number(price)).map(item => ({
          label: [item.estilo,item.color,item.corrida].join(' · '), before: item.precio, after: price,
        }));
        const item = diff.length ? result('Actualización',group.length + ' fichas de la misma corrida.',
          [batchIntent('price',group,price)],diff) : result('Sin cambios','El precio coincide.');
        priceScopes.set(key,{ price,row:item });
        output.push(item);
      } else if (kind === 'size' || kind === 'location') {
        const facts = await repository.physicalFacts(target.id,branch,signal);
        if (kind === 'size') {
          const sizes = input.sizes.split(/[;\n]+/).map(size => physicalSize(facts.product,size)).filter(Boolean);
          if (!sizes.length || sizes.length > 100 || sizes.some(size => !sizeFits(facts.product,facts.run,size))) {
            output.push(result('Error','Indica tallas válidas dentro de la corrida.')); continue;
          }
          const added = [...new Set(sizes)].filter(size => !facts.variants.some(row => physicalSize(facts.product,row.size) === size));
          output.push(added.length ? result('Actualización','Nuevas tallas en cero: ' + added.join(', '),
            added.map(size => physicalIntent(facts,branch,'size',{ size }))) : result('Sin cambios','Las tallas ya existen.'));
        } else {
          const { room,zone,shelf,position } = input;
          if (!room || !shelf) { output.push(result('Error','Completa cuarto y estante.')); continue; }
          const already = facts.locations.some(place => !place.variant_id && [room,zone,shelf,position].map(referenceKey)
            .every((value,index) => value === referenceKey(place[['room','zone','shelf','position'][index]])));
          output.push(already ? result('Sin cambios','La ubicación ya está asignada.') : result('Actualización','Asignación de ubicación.',
            [physicalIntent(facts,branch,'assign',{ place:{ room,zone,shelf },position })],
            [{ label, before: facts.locations.map(place => [place.room,place.shelf].join(' · ')).join(', '), after: [room,zone,shelf,position].filter(Boolean).join(' · ') }]));
        }
      } else {
        const patch = Object.fromEntries(Object.keys(commercialFields).filter(key => input[key] && input[key] !== target[key]).map(key => [key,input[key]]));
        const diff = Object.entries(patch).map(([key,value]) => ({ label: commercialFields[key],before: target[key],after:value }));
        output.push(diff.length ? result('Actualización','Datos comerciales.',[batchIntent('patch',[target],patch)],diff)
          : result('Sin cambios','Los valores coinciden.'));
      }
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      output.push(result('Error',workflowError(error,'preparar la fila')));
    }
  }
  return output;
}

export function openBulkCatalog({ repository, context, branch, ids, onSaved }) {
  const files = operationsFiles();
  const task = new AbortController();
  let mode = ids?.length ? 'patch' : 'create';
  let origin = branch === 'all' ? context.branches[0]?.id : branch;
  let parameters = {};
  let matrix;
  let preview = [];
  let busy = false;
  const status = h('p', { role: 'status' }, ids?.length ? ids.length + ' fichas seleccionadas.' : 'Elige una plantilla y prepara el archivo.');
  const form = h('div', { class: 'inventory-filter-form' });
  const results = h('div', { class: 'scan-list' });
  const file = h('input', { id: 'catalog-bulk-file', type: 'file', accept: '.xlsx,.csv', onchange: () => open(file.files[0]) });
  const check = Button({ label: 'Vista previa', onClick: prepare });
  const apply = Button({ label: 'Aplicar cambios de catálogo', kind: 'primary', disabled: true, onClick: applyChanges });
  const header = Select({ id:'catalog-bulk-mode', label: 'Operación', current: mode,
    values: Object.entries(ops).filter(([id]) => !ids || !['create','size','commercial'].includes(id)).map(([id,name]) => ({ id,name })),
    onChange: value => { mode = value; matrix = null; parameters = {}; reset(); paintFields(); } });
  const originField = Select({ id:'catalog-bulk-branch', label: 'Sucursal de operación', current: origin, values: context.branches,
    onChange: value => { origin = value; reset(); } });
  const dialog = Drawer({ title: ids ? 'Editar selección' : 'Importar catálogo', content: h('div', { class: 'product-tab-content' },
    h('div', { class: 'inventory-filter-form' }, header, originField), ids ? form : h('div', { class: 'scan-actions' },
      h('label', { for:file.id }, 'Archivo Excel o CSV'), file, Button({ label: 'Descargar plantilla', icon: 'download', onClick: template })),
    status, results), actions: [Button({ label: 'Descargar incidencias', onClick: issues }), check, apply] });
  dialog.addEventListener('close', () => { task.abort(); files.close(); }, { once:true });
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });

  function reset() { preview = []; paint(); }
  function paint() {
    apply.disabled = busy || !preview.some(row => row.intents.length);
    replaceContents(results, preview.slice(0, 80).map(row => h('section', { class:'inventory-pending-item' },
      h('strong', {}, (row.line ? 'Fila ' + row.line + ' · ' : '') + row.state + ' · ' + row.label),
      h('p', {}, row.message), row.diff?.length > 0 && h('details', {}, h('summary', {}, 'Valores anteriores y nuevos'),
        h('ul', {}, row.diff.map(diff => h('li', {}, [diff.label, diff.before ?? '', '→', diff.after].join(' · '))))))));
  }
  function lock(active) {
    busy = active;
    [header,originField,form].forEach(node => { node.inert = active; });
    file.disabled = check.disabled = active;
    dialog.querySelector('.overlay-heading button').disabled = active;
    paint();
  }
  function paintFields() {
    const input = (key,label) => Input({ id:'catalog-bulk-' + key,label,onInput: value => { parameters[key] = value; reset(); } });
    replaceContents(form, mode === 'price' ? input('precio','Precio (MXN)') : mode === 'location' ?
      [['room','Cuarto'],['zone','Zona'],['shelf','Estante'],['position','Posición']].map(([key,label]) => input(key,label)) :
      Object.entries(commercialFields).filter(([key]) => !['descripcion'].includes(key)).map(([key,label]) => input(key,label)));
  }
  async function template() {
    try { downloadReport(await files.run('namedXlsx',{ name:ops[mode],rows:[Object.values(specs[mode])] }), 'Rastro_Catalogo_' + mode + '.xlsx'); }
    catch (error) { status.textContent = workflowError(error,'generar la plantilla'); }
  }
  async function open(blob) {
    if (!blob) return;
    lock(true);
    try {
      matrix = await files.run('catalogMatrix',{ file:blob });
      status.textContent = 'Archivo leído. Genera la vista previa.';
      reset();
    } catch (error) { matrix = null; status.textContent = workflowError(error,'leer el archivo'); }
    finally { if (dialog.open) lock(false); }
  }
  async function prepare() {
    lock(true);
    status.textContent = 'Consultando fichas y revisiones…';
    try {
      const cleaned = Object.fromEntries(Object.entries(parameters).map(([key,value]) => [key,value.trim()]));
      if (!ids && !matrix) throw Error('Selecciona un archivo.');
      const rows = ids ? ids.map(id => ({ input:{ id,...cleaned } })) : parseCatalogRows(matrix,mode);
      preview = await previewCatalog(rows,{ kind:mode,repository,branch:origin,signal:task.signal });
      if (ids && mode === 'patch') {
        const changes = preview.filter(row => row.intents.length);
        if (changes.length) {
          const group = changes.map(row => ({ id:row.input.id, estilo:row.label, updated_at:row.intents[0].records[0].revision }));
          const combined = batchIntent('patch',group,Object.fromEntries(Object.entries(cleaned).filter(([,value]) => value)));
          changes.slice(1).forEach(row => { row.intents = []; });
          changes[0].intents = [combined];
        }
      }
      const counts = new Map();
      for (const row of preview) counts.set(row.state, (counts.get(row.state)||0)+1);
      status.textContent = [...counts].map(([name,count]) => count + ' · ' + name).join(' / ') || 'El archivo no contiene datos.';
    } catch (error) { status.textContent = workflowError(error,'preparar la vista previa'); }
    finally { if (dialog.open) lock(false); }
  }
  async function applyChanges() {
    lock(true);
    let applied = 0;
    let queued = 0;
    try {
      await protectReleaseWork(async () => {
        for (const row of preview) {
          for (const intent of row.intents) {
            if (task.signal.aborted) return;
            try { applied += (await repository.commit(intent,true,origin)).updated; }
            catch (error) {
              if (error.code === 'catalog_pending') { queued++; row.state = 'Pendiente'; }
              else { row.state = 'Conflicto'; row.message = workflowError(error,'aplicar la fila'); }
            }
          }
          row.intents = [];
        }
      });
      status.textContent = applied + ' cambios confirmados. ' + queued + ' operaciones guardadas para sincronizar.';
      await onSaved?.();
    } finally { if (dialog.open) lock(false); }
  }
  async function issues() {
    const rows = preview.filter(row => ['Error','Conflicto','Requiere revisión'].includes(row.state));
    if (!rows.length) { status.textContent = 'La vista previa no tiene incidencias para descargar.'; return; }
    const columns = Object.entries(specs[mode]);
    try {
      downloadReport(await files.run('namedXlsx',{ name:'Incidencias',rows:[[...columns.map(([,label]) => label),'Estado','Motivo'],
        ...rows.map(row => [...columns.map(([key]) => row.input[key] || ''),row.state,row.message])] }), 'Rastro_Catalogo_Incidencias.xlsx');
    } catch (error) { status.textContent = workflowError(error,'descargar incidencias'); }
  }
  if (ids) paintFields();
  return dialog;
}
