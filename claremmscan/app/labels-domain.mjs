import { dynamicSizeKey, isDynamicType, productCategory } from './size-runs.mjs';
import { colorKey, sizeKey, styleKey } from './inventory-domain.mjs';

export const MAX_LABELS = 5000;
export const LABEL_FIELDS = { style: 'Estilo', color: 'Color', brand: 'Marca', size: 'Talla', sku: 'SKU',
  price: 'Precio', branch: 'Sucursal' };
export const labelStates = { available: 'Disponible', generated: 'Generada', sent: 'Enviada',
  printed: 'Impresión verificada', placed: 'Colocada', failed: 'Error de impresión', cancelled: 'Cancelada' };
export const reprintReasons = { damaged: 'Etiqueta dañada', fault: 'Error de impresión', price: 'Cambio de precio',
  product: 'Corrección de producto', lost: 'Etiqueta extraviada', other: 'Otro motivo autorizado' };

const base = { margin: 2, font: 'Helvetica', fontSize: 8, fields: ['style', 'color', 'size'], barcode: 'internal', qr: false };
export const templates = [
  { ...base, name: '40 × 25 mm', width: 40, height: 25 },
  { ...base, name: '50 × 30 mm', width: 50, height: 30, fields: [...base.fields, 'brand'] },
  { ...base, name: '60 × 40 mm', width: 60, height: 40, fields: [...base.fields, 'brand', 'price'] },
];

export function validateTemplate(draft) {
  const template = { ...draft, name: String(draft.name || '').trim(), width: Number(draft.width), height: Number(draft.height),
    margin: Number(draft.margin), fontSize: Number(draft.fontSize) };
  const { name, width, height, margin, font, fontSize, fields, barcode, qr, logo } = template;
  if (!name || name.length > 80 || ![width, height, margin, fontSize].every(Number.isFinite)
    || width < 30 || width > 120 || height < 18 || height > 100 || margin < 1 || margin > 8
    || !['Helvetica', 'Courier', 'Times'].includes(font) || fontSize < 7 || fontSize > 16
    || !Array.isArray(fields) || !fields.length || new Set(fields).size !== fields.length
    || fields.some(field => !Object.hasOwn(LABEL_FIELDS, field))
    || !['internal', 'commercial', 'none'].includes(barcode) || typeof qr !== 'boolean'
    || (logo && (typeof logo.data !== 'string' || logo.data.length > 68000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(logo.data)
      || !Number.isInteger(logo.width) || !Number.isInteger(logo.height) || logo.width < 1 || logo.height < 1
      || Math.max(logo.width, logo.height) > 300 || !logo.authorized))) {
    throw Error('Revisa las dimensiones, márgenes, tipografía, campos y logotipo autorizado.');
  }
  if (width - margin * 2 < 20) throw Error('Los márgenes dejan un ancho útil insuficiente.');
  return template;
}

const locationField = (location, field) => String(location?.[field] || '').trim();
export function placeText(location) {
  return [['room', 'Cuarto'], ['zone', 'Zona'], ['shelf', 'Estante']]
    .flatMap(([key, label]) => locationField(location, key) ? [label + ' ' + locationField(location, key)] : []).join(' · ');
}

export function flattenLabels(lines, facts, tracked = new Map(), currency) {
  const sequence = new Map();
  for (const row of lines) {
    const key = row.session + '/' + row.sequence;
    const distinct = sequence.get(key) || new Set();
    distinct.add(row.photo || row.capture);
    sequence.set(key, distinct);
  }
  return lines.flatMap(line => line.units.map(unit => {
    const product = facts.get(line.product);
    const current = tracked.get(unit.id);
    const corrida = globalThis.ClaremmCorridas.parseCorridaText(product?.corrida, product?.linea);
    const numer = Number(line.size);
    const assigned = (product?.runs || []).filter(run => Number(run.talla_inicial) === corrida.inicial
      && Number(run.talla_final) === corrida.final
      && globalThis.ClaremmCorridas.normalizeLine(run.linea) === globalThis.ClaremmCorridas.normalizeLine(product.linea));
    const step = assigned.length === 1 ? Number(assigned[0].incremento) : .5;
    const dynamic = isDynamicType(productCategory(product));
    const valid = dynamic ? Boolean(line.receipt?.movement_id && dynamicSizeKey(line.receipt.size) === dynamicSizeKey(line.size)
      && product?.size_run?.size_values.includes(dynamicSizeKey(line.size))) : Boolean(line.receipt?.movement_id && product && sizeKey(line.receipt.size) === sizeKey(line.size)
      && corrida.valid && assigned.length <= 1 && [.5, 1].includes(step) && numer >= corrida.inicial && numer <= corrida.final
      && ((numer - corrida.inicial) * 2) % (step * 2) === 0);
    return { ...line, ...unit, boxOrdinal: line.ordinal, unitOrdinal: unit.ordinal, ordinal: line.ordinal, snapshot: {
      ...(currency ? {currency} : {}),
      product: line.product, style: product?.estilo || line.style, color: product?.color || line.color, brand: product?.marca || '', size: line.size,
      ...(dynamic && { type: productCategory(product), unit: 'pieza', sizeSystem: product?.size_run?.size_system }),
      price: product?.precio ?? null, run: product?.corrida || '', barcode: product?.codigo_barras || '', sku: product?.sku || '',
    }, state: current?.state || 'available', valid, code: current?.code || '', batch: current?.latest_batch,
    requested: current?.latest_batch ? 1 : 0, placedAt: current?.placed_at,
    ambiguous: sequence.get(line.session + '/' + line.sequence).size > 1,
    changed: Boolean(product && (styleKey(product.estilo) !== styleKey(line.style) || colorKey(product.color) !== colorKey(line.color))),
    };
  }));
}

export function selectLabels(rows, filters) {
  const raw = String(filters.search || '').trim();
  const search = globalThis.ClaremmInventorySearch;
  const plan = search.plan(raw, { browse: true });
  if (plan.wait) return { rows: [], message: plan.message };
  const terms = plan.terms || [];
  const numericSize = /^[0-9]+[.,][05](?:0+)?$/.test(raw) ? sizeKey(raw) : '';
  const results = rows.filter(row => {
    if (filters.state && row.state !== filters.state) return false;
    for (const field of ['room', 'zone', 'shelf']) {
      if (filters[field] && !search.normalize(locationField(row.location, field)).includes(search.normalize(filters[field]))) return false;
    }
    const captured = row.capturedAt ? new Date(row.capturedAt).getTime() : NaN;
    if (filters.from && !(captured >= new Date(filters.from).getTime())) return false;
    if (filters.to && !(captured <= new Date(filters.to).getTime())) return false;
    if (!raw) return true;
    if (row.snapshot.type && dynamicSizeKey(raw) === dynamicSizeKey(row.size)) return true;
    if (numericSize) return sizeKey(row.size) === numericSize;
    if (/^\d+$/.test(raw)) return styleKey(row.snapshot.style) === styleKey(raw) || sizeKey(raw) === sizeKey(row.size);
    const values = Object.values(row.snapshot).map(search.normalize);
    return terms.every(term => values.some(value => value.includes(term)));
  });
  return { rows: results, message: '' };
}

export function orderLabels(rows, mode = 'physical') {
  if (mode === 'physical') return [...rows];
  const compare = new Intl.Collator('es-MX', { numeric: true }).compare;
  const time = row => row.capturedAt && new Date(row.capturedAt).getTime() || Infinity;
  return rows.map((row, index) => ({ row, index })).sort((a, b) => {
    if (mode === 'room') {
      for (const field of ['room', 'zone', 'shelf']) {
        const left = locationField(a.row.location, field);
        const right = locationField(b.row.location, field);
        if (left !== right) return !left ? 1 : !right ? -1 : compare(left, right);
      }
    }
    return time(a.row) - time(b.row) || a.index - b.index;
  }).map(entry => entry.row);
}

export const internalCode = value => /^R\d{9,12}$/.test(String(value || '').trim().toUpperCase())
  ? String(value).trim().toUpperCase() : '';
export const displayPrice = (value,currency='MXN') => Number(value) > 0
  ? new Intl.NumberFormat('es-MX', { style: 'currency', currency }).format(value) : '';

export function snapshotDifferences(saved, live) {
  if (!live) return ['Ficha inactiva o fuera de alcance'];
  const names = { style: 'Estilo', color: 'Color', brand: 'Marca', run: 'Corrida', price: 'Precio', barcode: 'Código de barras' };
  return Object.keys(names).filter(key => key === 'price' ? Number(saved[key]) !== Number(live[key]) : saved[key] !== live[key])
    .map(key => names[key]);
}
