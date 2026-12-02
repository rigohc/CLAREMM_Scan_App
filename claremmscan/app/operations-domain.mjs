import { sizeKey, styleKey } from './inventory-domain.mjs';
export { sizeKey };

const search = () => globalThis.ClaremmInventorySearch;
export const MAX_OPERATION_ROWS = 50_000;
export const MAX_FILE_SIZE = 24 * 1024 * 1024;
export const PAGE_SIZE = 30;
const text = value => String(value ?? '').trim();
const normalizedHeader = value => search().normalize(value).toLowerCase().replace(/[^a-z0-9]/g, '');

const columns = {
  style: ['estilo', 'style', 'codigo', 'codigoestilo'], color: ['color'],
  size: ['talla', 'size'], quantity: ['cantidad', 'quantity', 'qty', 'pares', 'existencia'],
  barcode: ['codigodebarras', 'codigobarras', 'barcode', 'ean', 'upc'], sku: ['sku'],
  externalRef: ['referenciaexterna', 'referencia', 'externalref'],
};
export const columnNames = {
  style: 'Estilo', color: 'Color', size: 'Talla', quantity: 'Cantidad',
  barcode: 'Código de barras', sku: 'SKU externo', externalRef: 'Referencia externa',
};
export const operationNames = { add: 'Entrada', set: 'Saldo establecido', adjustment: 'Ajuste', sale: 'Venta',
  transfer_in: 'Transferencia entrante', transfer_out: 'Transferencia saliente', initial_import: 'Importación inicial' };
export const origins = { import: 'Carga de Rastro', scanner: 'Escáner', api: 'API', entry: 'Entrada manual', historic: 'Histórico' };
export const stateNames = { preview: 'Vista previa', committed: 'Confirmada', review: 'Por revisar', reviewed: 'Revisado' };
export const signed = value => value > 0 ? '+' + value : String(value ?? '—');
export function detectColumns(headers) {
  const keys = headers.map(normalizedHeader);
  return Object.fromEntries(Object.entries(columns).map(([name, aliases]) => {
    const matches = keys.flatMap((key, index) => aliases.includes(key) ? [index] : []);
    return [name, matches.length === 1 ? String(matches[0]) : ''];
  }));
}

export function validateMapping(headers, map) {
  const selected = Object.values(map).filter(value => value !== '');
  return selected.every(value => /^\d+$/.test(value) && Number(value) < headers.length)
    && new Set(selected).size === selected.length && map.size !== '' && map.quantity !== ''
    && ((map.style !== '' && map.color !== '') || map.barcode !== '' || map.sku !== '');
}

export function normalizeStockRows(matrix, mapping, mode) {
  const rows = [];
  for (let index = 1; index < matrix.length; index++) {
    const row = matrix[index];
    if (!row.some(value => text(value))) continue;
    const get = name => text(row[mapping[name]]);
    const style = get('style');
    const color = get('color');
    const inputSize = get('size');
    const size = sizeKey(inputSize);
    const rawQuantity = get('quantity');
    const quantity = /^\d{1,9}$/.test(rawQuantity) ? Number(rawQuantity) : null;
    const barcode = get('barcode');
    const sku = get('sku');
    const externalRef = get('externalRef') || sku;
    const issue = sku && !((style && color) || barcode) ? 'SKU sin vínculo confirmado'
      : !size ? 'Talla inválida'
        : quantity === null || (mode === 'sum' && quantity === 0) ? 'Cantidad inválida'
          : Boolean(style) !== Boolean(color) || (!style && !barcode) ? 'Faltan datos de identidad'
            : '';
    rows.push({ row: index + 1, style, color, size: size || inputSize, quantity, barcode, externalRef, issue });
  }
  return checkedRows(rows);
}

export function checkedRows(rows) {
  if (!rows.length || rows.length > MAX_OPERATION_ROWS) throw Error('El archivo debe contener de 1 a 50 000 registros utilizables.');
  return rows;
}

export function movementFilters(values) {
  const { query, from, to, ...attributes } = values;
  const result = Object.fromEntries(Object.entries(attributes).filter(([, value]) => value));
  for (const field of ['product', 'actor', 'session', 'movement']) {
    if (result[field] && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(result[field])) {
      throw Error('Los filtros de usuario, ficha, sesión y movimiento usan su UUID completo.');
    }
  }
  if (text(query)) {
    const plan = search().plan(query);
    if (plan.wait) return { wait: true };
    const keys = plan.keys || plan.estiloKeys || [];
    const makeKey = styleKey;
    result.style = makeKey(query);
    result.styles = [...new Set([result.style, ...keys.map(makeKey)])];
  }
  if (from) result.from = new Date(from).toISOString();
  if (to) result.to = new Date(to).toISOString();
  if (result.from && result.to && result.from >= result.to) throw Error('La fecha final debe ser posterior a la inicial.');
  return result;
}

export function movementRows(rows) {
  return [['Movimiento', 'Fecha oficial', 'Sucursal', 'Estilo', 'Color', 'Talla', 'Tipo', 'Origen',
    'Anterior', 'Variación', 'Posterior', 'Motivo', 'Usuario', 'Sesión', 'Lote', 'Referencia'],
  ...rows.map(row => [row.id, row.at, row.branchName, row.style, row.color, row.size, operationNames[row.operation] || row.operation,
    origins[row.origin], row.previous, row.delta, row.next, row.reason, row.actor, row.session, row.batch || row.legacyBatch, row.reference])];
}

export function batchRows(batch, rows) {
  const cut = batch.kind === 'cut';
  return [['Lote', 'Archivo', 'Huella', 'Fecha del corte', 'Fecha oficial', 'Sucursal', 'Estado del lote', 'Revisión',
    'Filas originales', 'Ficha', 'Estilo', 'Color', 'Talla', cut ? 'SAZ' : 'Cantidad del archivo',
    'Rastro anterior', cut ? 'Rastro menos SAZ' : 'Saldo propuesto', 'Resultado', 'Referencia externa', 'Movimiento', 'Corrida'],
  ...rows.map(row => [batch.id,batch.source_file,batch.source_hash,batch.cutoff_at,batch.compared_at,batch.branch_id,
    stateNames[batch.status], batch.resolution?.note, row.source_rows?.join(', '),row.product_id,row.style,row.color,row.size,row.quantity,row.previous,
    cut ? row.previous == null || row.quantity == null ? null : row.previous - row.quantity : row.proposed,
    row.verdict,row.external_ref,row.movement_id,row.run])];
}

export function stockRows(rows, branch, pending) {
  const extended = !pending && rows.some(row => row.type && row.type !== 'calzado');
  return [['Sucursal','Ficha','Estilo','Color','Marca','Talla','Corrida','Existencia Rastro','Registro SAZ','Existencia registrada','Diferencia', ...(extended ? ['Tipo', 'Unidad', 'Sistema de talla', 'Acabado', 'Código de barras', 'Precio'] : [])],
    ...rows.map(row => [branch,row.product,row.style,row.color,row.brand,row.size,row.run,row.pairs,
      pending ? row.registered ? 'Vinculada' : /precargado/i.test(row.state + row.source) ? 'Precargada' : 'Sin vínculo' : '',
      pending ? row.external : '', pending ? row.pairs - row.external : '',
      ...(extended ? [row.type || 'calzado',row.unit || 'par',row.sizeSystem,row.material,row.barcode,row.price] : [])])];
}
