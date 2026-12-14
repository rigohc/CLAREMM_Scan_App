import { dynamicSizeKey, isDynamicType, productCategory, productTypes } from './size-runs.mjs';

const search = () => globalThis.ClaremmInventorySearch;
const runsCore = () => globalThis.ClaremmCorridas;
const saz = () => globalThis.ClaremmSazPrepExcel;

export const styleKey = value => search().compactEstilo(value);
export const colorKey = value => saz().colorKey(value);
export const sizeKey = value => {
  const text = String(value ?? '').trim();
  if (!/^\d{1,12}(?:[.,]\d{1,12})?$/.test(text)) return '';
  const [whole, decimal = ''] = text.replace(',', '.').split('.');
  if (!/^(?:0*|50*)$/.test(decimal) || Number(text.replace(',', '.')) <= 0) return '';
  return String(Number(whole)) + (decimal.startsWith('5') ? '.5' : '.0');
};
export const lookup = product => JSON.stringify([styleKey(product.estilo), colorKey(product.color)]);
export const runStyleKey = value => styleKey(value).replace(/-/g, '');
export const runKey = value => {
  const key = search().normalize(value).replace(/[–—]/g, '-').replace(/\s+/g, '');
  const range = key.match(/^([\d.,]+)-([\d.,]+)$/);
  if (range) {
    const sizes = range.slice(1).map(sizeKey);
    if (sizes.every(Boolean)) return sizes.map(size => size.replace(/\.0$/, '')).join('-');
  }
  return key.replace(/(\d+)\.0(?!\d)/g, '$1');
};
export const matchKey = (style, color, brand) => [style, color, brand].map(search().normalize).join('|');
export const sazRegistryKey = (style, color) => [style, color].map(search().normalize).join('|');
export const identitySpellings = value => search().estiloKeys(value).filter(key => styleKey(key) === styleKey(value));
export const legacyRunKey = product => runKey(product.corrida);
export const MAX_RESULTS = 40;
export const PAGE_SIZE = 20;
export const INVENTORY_PAGE_SIZES = [20, 50, 100];
export const INVENTORY_SEARCH_DELAY = 220;
export const INVENTORY_QUERY_BUDGET = Object.freeze({ suggestions: 1800, catalog: 8000 });
const standaloneSizes = /^(?:XS|XXS|S|CH|M|G|L|XL|XXL|XXXL|XG|XXG|[2-6]X[GL]|UNITALLA|UNICA)$/;
const decimalSize = /^[0-9]+[.,][0-9]+$/;
export const DETAIL_PAGE_SIZE = 40;
export const MAX_EDIT_RECORDS = 120;
export const PENDING_SAZ = ['PENDIENTE EN SAZ', 'PENDIENTE DE SAZ', 'PRECARGADO SIN STOCK'];
export const LOADED_SAZ = ['YA PRECARGADO EN SAZ'];
export const EDIT_FIELDS = {
  marca: 'Marca', proveedor: 'Proveedor', temporada: 'Temporada', sublinea: 'Sublínea',
  departamento: 'Departamento', clasificacion: 'Clasificación', acabado: 'Acabado',
};
export const ORDER_OPTIONS = [
  { id: 'estilo:asc', name: 'Estilo A–Z' }, { id: 'estilo:desc', name: 'Estilo Z–A' },
  { id: 'marca:asc', name: 'Marca A–Z' }, { id: 'precio:desc', name: 'Mayor precio' },
  { id: 'precio:asc', name: 'Menor precio' },
];
export const EXCEL_ORDER = { id: 'excel:asc', name: 'Orden del Excel' };
export const defaultFilters = {
  query: '', marca: '', brandExact: false, color: '', acabado: '', material: '', linea: '', sublinea: '',
  proveedor: '', productType: '', corrida: '', size: '', minPrice: '', maxPrice: '', availability: 'all',
  room: '', zone: '', shelf: '', unlocated: false, saz: 'all', order: 'estilo:asc',
};

export function sizeOnlySpec(spec, size) {
  return { ...spec, ready: true, wait: false, message: '', mode: 'size', keys: [], terms: [],
    rawTerms: [], allowPrefix: false, globalSize: size, sizeFallback: '' };
}

export function fieldsForQuery(value, { sizes = false } = {}) {
  const query = String(value || '').trim().slice(0, 100);
  const planned = search().plan(query, { browse: true });
  const rawTerms = query.split(/\s+/).filter(Boolean);
  const first = planned.terms[0] || '';
  if (sizes) {
    const last = planned.terms.at(-1) || '';
    const lastSize = dynamicSizeKey(last);
    if (lastSize && ((rawTerms.length === 1 && (decimalSize.test(last) || standaloneSizes.test(last))) ||
      (first === 'TALLA' && rawTerms.length === 2))) return sizeOnlySpec(planned, lastSize);
    if (!planned.wait && rawTerms.length > 1 && lastSize && (decimalSize.test(last) || standaloneSizes.test(last))) {
      return { ...planned, keys: identitySpellings(first), rawTerms: rawTerms.slice(0, -1),
        terms: planned.terms.slice(0, -1), globalSize: lastSize, sizeFallback: '' };
    }
  }
  if (planned.wait) return planned;
  const globalSize = decimalSize.test(first) ? sizeKey(first) : '';
  const sizeFallback = sizes && rawTerms.length === 1 && /^[1-9][0-9]?$/.test(first) ? dynamicSizeKey(first) : '';
  return { ...planned, keys: identitySpellings(first), rawTerms, globalSize, sizeFallback };
}

export function inventorySearchDelay(value) {
  const spec = fieldsForQuery(value, { sizes: true });
  if (spec.mode === 'browse' || spec.wait) return 0;
  return spec.globalSize || spec.mode === 'exact-estilo' || /[0-9]/.test(spec.terms[0]) ? 80 : INVENTORY_SEARCH_DELAY;
}

export function normalizeFilters(value = {}) {
  const filters = { ...defaultFilters, ...value };
  for (const field of ['query', 'marca', 'color', 'linea', 'sublinea', 'acabado', 'material', 'proveedor', 'corrida', 'size', 'room', 'zone', 'shelf']) filters[field] = String(filters[field] ?? '').trim().slice(0, 100);
  for (const key of ['minPrice','maxPrice']) {
    const digits = String(filters[key] ?? '').trim();
    filters[key] = /^\d{1,12}(?:[.,]\d{1,2})?$/.test(digits) ? digits.replace(',', '.') : '';
  }
  if (!Object.hasOwn(productTypes, filters.productType)) filters.productType = '';
  if (!['all','positive','empty'].includes(filters.availability)) filters.availability = 'all';
  filters.unlocated = filters.unlocated === true;
  if (filters.color) filters.color = colorKey(filters.color);
  filters.brandExact = Boolean(filters.marca && filters.brandExact === true);
  if (!['all', 'pending', 'loaded'].includes(filters.saz)) filters.saz = 'all';
  if (filters.order !== EXCEL_ORDER.id && !ORDER_OPTIONS.some(option => filters.order === option.id)) filters.order = defaultFilters.order;
  return filters;
}

export function locationSearch(query) {
  const match = /^(cuarto|zona|estante)\s+(.+)$/i.exec(query);
  if (match) return { [{ cuarto: 'room', zona: 'zone', estante: 'shelf' }[match[1].toLowerCase()]]: match[2] };
  if (/^(?:productos\s+)?sin ubicaci[oó]n$/i.test(query)) return { unlocated: true };
  return null;
}

export function integrationStatus(product) {
  if (isDynamicType(productCategory(product))) return { key: 'outside', label: 'Fuera del flujo SAZ', tone: 'neutral' };
  const state = search().normalize(product.estado);
  if (state === 'PRECARGADO SIN STOCK') return { key: 'pending', label: 'Precargado sin stock', tone: 'warning' };
  if (PENDING_SAZ.includes(state)) return { key: 'pending', label: 'Pendiente en SAZ', tone: 'warning' };
  if (product.registry?.length) return { key: 'loaded', label: 'Registrado en SAZ', tone: 'success' };
  if (product.source_system === 'saz_precargado' || state.includes('PRECARGADO EN SAZ')) {
    return { key: 'loaded', label: 'Precargado en SAZ', tone: 'success' };
  }
  return { key: 'pending', label: 'Pendiente en SAZ', tone: 'warning' };
}

function stockQuantity(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const quantity = Number(value);
  return Number.isFinite(quantity) && quantity >= 0 ? quantity : null;
}

const addStock = (sum, quantity) => sum === null || quantity === null ? null : sum + quantity;
const stockTotal = quantities => quantities.reduce(addStock, 0);

export function listItem(product, branches, requestedSize = '') {
  const allowed = new Set(branches.map(branch => branch.id));
  const run = runsCore().parseCorridaText(product.corrida, product.linea);
  const dynamic = isDynamicType(productCategory(product));
  const stockKnown = Array.isArray(product.variants);
  let pairs = 0;
  let outsidePairs = 0;
  let requestedPairs = 0;
  let stockUnknown = false;
  const sizes = new Set();
  for (const variant of stockKnown ? product.variants : []) {
    const normalized = dynamic ? dynamicSizeKey(variant.size) : sizeKey(variant.size);
    const inside = dynamic || !run.valid || runsCore().corridaContainsSize(run, normalized);
    if (!Array.isArray(variant.levels)) stockUnknown = true;
    for (const level of Array.isArray(variant.levels) ? variant.levels : []) {
      if (!allowed.has(level.branch_id)) continue;
      const quantity = stockQuantity(level.quantity);
      if (quantity === null) stockUnknown = true;
      if (!quantity) continue;
      if (inside) {
        if (requestedSize && normalized === requestedSize) requestedPairs += quantity;
        pairs += quantity;
        if (normalized) sizes.add(normalized);
      } else outsidePairs += quantity;
    }
  }
  const sazPairs = (product.registry || []).reduce((total, registry) =>
    total + (registry.reported || []).reduce((sum, level) => sum + (stockQuantity(level.quantity) ?? 0), 0), 0);
  const stockState = !stockKnown ? 'pending' : stockUnknown ? 'unknown' : 'known';
  return { ...product, stockState, pairs: stockState === 'known' ? pairs : null, outsidePairs, sazPairs, sizeCount: sizes.size,
    integration: integrationStatus(product), ...(requestedSize && { requestedSize, requestedPairs: stockState === 'known' ? requestedPairs : null }) };
}

function rowRun(product, allRuns) {
  const parsed = runsCore().parseCorridaText(product.corrida, product.linea);
  if (!parsed.valid) return null;
  const matches = allRuns.filter(run => Number(run.inicial) === parsed.inicial && Number(run.final) === parsed.final);
  const line = runsCore().normalizeLine(product.linea);
  return matches.find(run => run.linea === line) || (matches.length === 1 ? matches[0] : null);
}

export function presentRuns(detail, products) {
  const dynamic = detail.runs.filter(run => run.size_values?.length);
  if (dynamic.length) return dynamic;
  const canonical = detail.runs.map(row => ({
    id: row.id, linea: runsCore().normalizeLine(row.linea), inicial: Number(row.talla_inicial),
    final: Number(row.talla_final), incremento: Number(row.incremento), canonical: true,
  })).filter(run => runsCore().validateCorrida(run).valid);
  if (canonical.length) return canonical;
  const legacy = new Map();
  for (const product of products) {
    const parsed = runsCore().parseCorridaText(product.corrida, product.linea);
    if (!parsed.valid) continue;
    const id = ['legacy', parsed.linea, parsed.inicial, parsed.final, parsed.incremento].join(':');
    legacy.set(id, { ...parsed, id, canonical: false });
  }
  return [...legacy.values()].sort((a, b) => a.inicial - b.inicial || a.final - b.final);
}

export function productColors(detail) {
  return [...new Map(detail.products.map(product => [colorKey(product.color), product.color])).entries()]
    .map(([id, name]) => ({ id, name }));
}

export function productPresentation(detail, color, runId) {
  const products = detail.products.filter(product => colorKey(product.color) === color);
  const runs = presentRuns(detail, products);
  const preferred = products.find(product => product.id === detail.id) || products[0];
  if (isDynamicType(productCategory(preferred))) {
    return { products, product: preferred, run: preferred.size_run || null, runs, sources: products,
      price: Number(preferred.precio), priceConflict: false };
  }
  const run = runs.find(run => run.id === runId) || rowRun(preferred || {}, runs) || runs[0] || null;
  const sources = run ? products.filter(product => rowRun(product, runs)?.id === run.id) : products;
  const product = sources.find(entry => entry.id === preferred?.id) || sources[0] || preferred;
  const prices = new Set(sources.length ? detail.products.filter(entry => legacyRunKey(entry) === legacyRunKey(product))
    .map(entry => Number(entry.precio)) : []);
  return { products, product, run, runs, sources, price: prices.size === 1 ? [...prices][0] : null, priceConflict: prices.size > 1 };
}

export function buildSizeMatrix(presentation, branches) {
  const { products, runs, run } = presentation;
  if (isDynamicType(productCategory(presentation.product))) {
    const observed = new Map();
    for (const variant of presentation.product.variants || []) {
      const size = dynamicSizeKey(variant.size) || variant.size;
      const quantities = observed.get(size) || branches.map(() => 0);
      for (const level of variant.levels || []) {
        const index = branches.findIndex(branch => branch.id === level.branch_id);
        if (index >= 0) quantities[index] = addStock(quantities[index], stockQuantity(level.quantity));
      }
      observed.set(size, quantities);
    }
    const materialize = (size, note = '') => {
      const quantities = observed.get(size) || branches.map(() => 0);
      return { size, quantities, total: stockTotal(quantities), note };
    };
    const sizes = run?.size_values || [];
    const rows = sizes.map(size => materialize(size));
    const discrepancy = [...observed.keys()].filter(size => !sizes.includes(size)).map(size => materialize(size, 'Fuera de la corrida'));
    const totals = branches.map((_, index) => stockTotal(rows.map(row => row.quantities[index])));
    return { rows, discrepancy, totals, total: stockTotal(totals), unit: 'pieza' };
  }
  const branchIds = new Set(branches.map(branch => branch.id));
  const observed = new Map();
  for (const product of products) {
    const exact = rowRun(product, runs);
    for (const variant of product.variants || []) {
      const size = sizeKey(variant.size) || String(variant.size ?? '').trim() || 'Talla sin dato';
      if (!observed.has(size)) observed.set(size, { size, quantities: new Map(), origins: new Set(), records: 0 });
      const entry = observed.get(size);
      entry.records++;
      if (exact && runsCore().corridaContainsSize(exact, size)) entry.origins.add(exact.id);
      for (const level of variant.levels || []) {
        if (!branchIds.has(level.branch_id)) continue;
        const previous = entry.quantities.has(level.branch_id) ? entry.quantities.get(level.branch_id) : 0;
        entry.quantities.set(level.branch_id, addStock(previous, stockQuantity(level.quantity)));
      }
    }
  }
  const empty = size => ({ size, quantities: new Map(), records: 0 });
  const materialize = entry => {
    const quantities = branches.map(branch => entry.quantities.has(branch.id) ? entry.quantities.get(branch.id) : 0);
    return { size: entry.size, quantities, total: stockTotal(quantities), records: entry.records, note: entry.note || '' };
  };
  const discrepancy = [];
  const bySize = new Map();
  for (const entry of observed.values()) {
    const eligible = runs.filter(candidate => runsCore().corridaContainsSize(candidate, entry.size));
    const owner = eligible.find(candidate => entry.origins.has(candidate.id)) || eligible[0];
    if (!owner) discrepancy.push({ ...entry, note: runs.length ? 'Fuera de las corridas' : 'Sin corrida asignada' });
    else {
      if (entry.origins.size > 1) discrepancy.push({ ...entry, note: 'Talla compartida en más de una ficha de corrida' });
      if (owner.id === run?.id) bySize.set(entry.size, entry);
    }
  }
  const rows = [];
  if (run) {
    for (let doubled = run.inicial * 2; doubled <= run.final * 2; doubled += run.incremento * 2) {
      const size = (doubled / 2).toFixed(1);
      const picked = bySize.get(size);
      const eligible = runs.filter(candidate => runsCore().corridaContainsSize(candidate, size));
      const entry = observed.get(size);
      const owner = eligible.find(candidate => entry?.origins.has(candidate.id)) || eligible[0];
      rows.push(materialize(picked || {
        ...empty(size), note: entry && owner?.id !== run.id ? 'Saldo en la otra corrida' : '',
      }));
    }
  }
  const totals = branches.map((_, index) => stockTotal(rows.map(row => row.quantities[index])));
  return { rows, discrepancy: discrepancy.map(materialize), totals, total: stockTotal(totals) };
}
