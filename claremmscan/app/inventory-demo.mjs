import { matchesLocations } from './physical-domain.mjs';
import { DETAIL_PAGE_SIZE, colorKey, integrationStatus, runStyleKey, sizeOnlySpec, styleKey } from './inventory-domain.mjs';
import { dynamicSizeKey, productCategory } from './size-runs.mjs';

const branchIds = ['demo-jrz', 'demo-nl'];
const brands = ['FLEXI', 'PIRMA', 'COQUETA', 'COSHI-COSHI', 'MIRLO', 'RIK-LAND'];
const colors = ['NEGRO', 'CAFÉ', 'BLANCO', 'ROJO', 'MARINO'];
const stamp = '2026-11-24T17:00:00Z';
const levels = (id, entries) => entries.map(([size, juarez, nuevoLeon], index) => ({
  id: id + '-v' + index, size: String(size),
  levels: [juarez, nuevoLeon].map((quantity, branch) => ({ branch_id: branchIds[branch], quantity: quantity || 0 })),
}));
const makeProduct = (id, fields, stock) => ({
  id, estilo: id, color: 'NEGRO', marca: 'COSHI-COSHI', linea: 'NIÑAS', sublinea: 'BOTA',
  corrida: '18.0-21.5', precio: 659, estado: 'PENDIENTE EN SAZ', source_system: 'scanner',
  imagen: '', codigo_barras: '', actualizado: stamp, updated_at: stamp, proveedor: 'COSHI',
  departamento: 'CALZADO', clasificacion: 'CASUAL', acabado: 'SINTÉTICO', temporada: 'CLAREMM 26',
  descripcion: '', registry: [], variants: levels(id, stock), ...fields,
});
const examples = [
  makeProduct('cos901-negro', { estilo: 'COS901', corrida: '12.0-17.5', precio: 629, codigo_barras: '7501000234567', descripcion: 'Bota casual de cierre lateral.' },
    [['15.5', 1], ['16.5', 1], ['17', 1], ['17.5', 1]]),
  makeProduct('cos901-negro-mediana', { estilo: 'COS901', descripcion: 'Bota casual de cierre lateral.' },
    [['18', 2], ['18.5', 2], ['19', 2], ['19.5', 3], ['20', 2], ['20.5', 2], ['21', 2], ['21.0', 1], ['21.5', 1, 1]]),
  makeProduct('cos901-negro-grande', { estilo: 'COS901', corrida: '21.5-27.0', precio: 689, descripcion: 'Bota casual de cierre lateral.' },
    [['22', 1, 2], ['26', 1], ['26.5', 1], ['28', 1]]),
  makeProduct('cos901-rosa', { estilo: 'COS901', color: 'ROSA', corrida: '12.0-17.5', precio: 629 }, [['17', 2, 1], ['17.5', 1, 2]]),
  makeProduct('cos901-beige', { estilo: 'COS901', color: 'BEIGE', precio: 659 }, [['18.5', 2], ['19.5', 0, 2]]),
  makeProduct('000034-negro', { estilo: '034', marca: 'PIRMA', linea: 'DAMAS', sublinea: 'TENIS', corrida: '23.0-28.0',
    precio: 849, estado: 'REGISTRADO EN SAZ', registry: [{ id: 'saz-34', estilo: '034', color: 'NEGRO' }] }, [['24', 2, 1], ['26.5', 4]]),
  makeProduct('435501-negro', { estilo: '435501', marca: 'COQUETA', precio: 599 }, [['18.5', 5, 1], ['20.5', 1, 2]]),
  makeProduct('mir808-rojo', { estilo: 'MIR808', marca: 'MIRLO', color: 'ROJO', corrida: '12.0-17.5',
    estado: 'REGISTRADO EN SAZ', registry: [{ id: 'saz-mir808', estilo: 'MIR808', color: 'ROJO' }] }, [['14', 2, 1], ['17.5', 2]]),
];
export const demoRuns = new Map([['COS901', [
  { id: 'cos-niñas', linea: 'NIÑAS', talla_inicial: 12, talla_final: 17.5, incremento: 0.5 },
  { id: 'cos-mediana', linea: 'NIÑAS', talla_inicial: 18, talla_final: 21.5, incremento: 0.5 },
  { id: 'cos-grande', linea: 'NIÑAS', talla_inicial: 21.5, talla_final: 27, incremento: 0.5 },
]]]);

export function demoProducts(count = 82) {
  return [...structuredClone(examples), ...Array.from({ length: Math.max(0, count - examples.length) }, (_, index) => {
    const style = 'RA' + (100000 + index);
    const color = colors[index % colors.length];
    const brand = brands[index % brands.length];
    const registered = index % 4 === 0;
    return makeProduct(style, {
      estilo: style, color, marca: brand, linea: index % 2 ? 'DAMA' : 'JOVEN', sublinea: index % 3 ? 'TENIS' : 'BOTA',
      corrida: index % 2 ? '22.0-27.0' : '21.5-24.5', precio: 400 + (index * 7 % 450), proveedor: brand,
      codigo_barras: String(7502000000000 + index), estado: registered ? 'REGISTRADO EN SAZ' : 'PENDIENTE EN SAZ',
      registry: registered ? [{ id: 'saz-' + style, estilo: style, color }] : [],
    }, [['22.5', index % 9, index % 2], ['23', index % 3, index % 4], ['23.5', (index + 1) % 6, 0]]);
  })];
}

const normalized = value => globalThis.ClaremmInventorySearch.normalize(value);
export function memoryInventorySource({ catalog, runs = demoRuns, movements = [] }) {
  let reference;
  let byStyle;
  let byId;
  let byBarcode;
  let termsById;
  let orders;
  function index() {
    const rows = catalog();
    if (reference === rows) return rows;
    reference = rows;
    byId = new Map(rows.map(row => [row.id, row]));
    byStyle = new Map();
    byBarcode = new Map();
    termsById = new Map();
    orders = new Map();
    const terms = new Map();
    const normalizedTerm = value => {
      if (!terms.has(value)) terms.set(value, normalized(value));
      return terms.get(value);
    };
    for (const row of rows) {
      const key = styleKey(row.estilo);
      if (!byStyle.has(key)) byStyle.set(key, []);
      byStyle.get(key).push(row);
      if (row.codigo_barras) byBarcode.set(row.codigo_barras, row);
      termsById.set(row.id, [row.marca, row.linea, row.sublinea, row.color, row.acabado, row.material, row.clasificacion].map(normalizedTerm));
    }
    return rows;
  }
  const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  return {
    async list({ filters, spec, branch, cursor, limit, offset = 0, searchMatch }, signal) {
      const rows = index();
      const [column, order] = filters.order.split(':');
      const direction = order === 'asc' ? 1 : -1;
      if (searchMatch === 'size' && spec.sizeFallback) spec = sizeOnlySpec(spec, spec.sizeFallback);
      const first = spec.terms[0];
      const sort = (a, b) => (compare(a[column], b[column]) || compare(a.id, b.id)) * direction;
      let indexed;
      if (spec.mode === 'exact-estilo') {
        const candidates = spec.keys.flatMap(key => byStyle.get(styleKey(key)) || []);
        const barcode = byBarcode.get(spec.rawTerms[0]);
        if (barcode) candidates.push(barcode);
        indexed = [...new Set(candidates)].sort(sort);
      } else {
        if (!orders.has(filters.order)) orders.set(filters.order, [...rows].sort(sort));
        indexed = orders.get(filters.order);
      }
      const tail = spec.terms.slice(1);
      const keys = new Set(spec.keys.map(styleKey));
      const match = (row, term, start) => termsById.get(row.id).some(field => start ? field.startsWith(term) : field.includes(term));
      const accepts = row => {
        if (row.activo === false) return false;
        if (cursor && (compare(row[column], cursor.value) || compare(row.id, cursor.id)) * direction <= 0) return false;
        const variants = row.variants;
        const matchesBranch = variant => branch === 'all' || variant.levels.some(level => level.branch_id === branch && level.quantity > 0);
        const matchesSize = value => variants.some(variant => dynamicSizeKey(variant.size) === value && matchesBranch(variant));
        if (spec.globalSize && !(filters.availability === 'all' ? matchesSize(spec.globalSize) : variants.some(v => dynamicSizeKey(v.size) === spec.globalSize))) return false;
        if (spec.mode !== 'browse' && spec.mode !== 'size') {
          const code = row.codigo_barras === spec.rawTerms[0];
          const text = spec.mode === 'text' && match(row, first, true);
          const style = text ? '' : styleKey(row.estilo);
          const styleMatch = keys.has(style) || ((spec.allowPrefix || /^[A-Z]{3,}$/.test(first)) && style.startsWith(first));
          if (!(code || styleMatch || text) || !tail.every(term => match(row, term, false))) return false;
        }
        if (filters.color && colorKey(row.color) !== filters.color) return false;
        if (filters.marca && filters.brandExact && normalized(row.marca) !== normalized(filters.marca)) return false;
        if (['marca', 'linea', 'sublinea'].some(field => filters[field] && !normalized(row[field]).startsWith(normalized(filters[field])))) return false;
        if (filters.saz !== 'all' && integrationStatus(row).key !== filters.saz) return false;
        if (filters.size && !variants.some(variant => dynamicSizeKey(variant.size) === dynamicSizeKey(filters.size) &&
          (filters.availability !== 'all' || matchesBranch(variant)))) return false;
        if (filters.availability === 'all' && spec.mode === 'browse' && branch !== 'all' && !variants.some(matchesBranch)) return false;
        for (const key of ['acabado','material','proveedor','corrida']) {
          if (filters[key] && !normalized(row[key]).startsWith(normalized(filters[key]))) return false;
        }
        if (filters.productType && productCategory(row) !== filters.productType) return false;
        if (filters.minPrice !== '' && row.precio < Number(filters.minPrice)) return false;
        if (filters.maxPrice !== '' && row.precio > Number(filters.maxPrice)) return false;
        if (filters.availability !== 'all') {
          const available = variants.some(v => (!filters.size && !spec.globalSize ||
            dynamicSizeKey(v.size) === (dynamicSizeKey(filters.size) || spec.globalSize)) &&
            v.levels.some(level => (branch === 'all' || level.branch_id === branch) && level.quantity > 0));
          if (available !== (filters.availability === 'positive')) return false;
        }
        return matchesLocations(row, filters, branch);
      };
      const filtered = [];
      for (const row of indexed) {
        if (accepts(row)) {
          if (offset > 0) offset--;
          else filtered.push(row);
        }
        if (filtered.length === limit) break;
      }
      signal?.throwIfAborted();
      if (!filtered.length && !cursor && spec.sizeFallback) {
        const matched = await this.list({ filters, spec: sizeOnlySpec(spec, spec.sizeFallback), branch, limit }, signal);
        return matched.map(row => ({ ...row, searchMatch: 'size' }));
      }
      return searchMatch === 'size' ? filtered.map(row => ({ ...row, searchMatch: 'size' })) : filtered;
    },
    async count(options, searchMatch, _styles, signal) {
      return (await this.list({ ...options, cursor: null, offset: 0, limit: Infinity, searchMatch }, signal)).length;
    },
    async captureLookup(style, _keys, signal) {
      index();
      signal?.throwIfAborted();
      const products = (byStyle.get(style) || []).filter(row => row.activo !== false);
      return { products: products.slice(0, 40), complete: products.length <= 40, runs: runs.get(runStyleKey(style)) || [] };
    },
    async detail(id, signal, cursor) {
      index();
      signal?.throwIfAborted();
      const row = byId.get(id);
      if (!row || row.activo === false) return null;
      const style = styleKey(row.estilo);
      const rows = byStyle.get(style).filter(item => item.activo !== false).sort((a, b) => compare(a.color, b.color) || compare(a.id, b.id))
        .filter(product => !cursor || (compare(product.color, cursor.value) || compare(product.id, cursor.id)) > 0);
      const last = rows[DETAIL_PAGE_SIZE - 1];
      const next = rows.length > DETAIL_PAGE_SIZE ? { value: last.color, id: last.id } : null;
      return { id, estilo: row.estilo, products: rows.slice(0, DETAIL_PAGE_SIZE), runs: runs.get(style) || [], next, complete: !cursor && !next };
    },
    async history(ids, branch) {
      return movements.filter(row => ids.includes(row.product_variants.product_id) && (branch === 'all' || branch === row.branch_id)).slice(0, 20);
    },
    async photo(path) { return path; },
  };
}

export function demoInventorySource() {
  const rows = demoProducts();
  const movements = rows.slice(0, 14).flatMap((row, index) => row.variants[0].levels.filter(level => level.quantity > 0).map(level => ({
    id: row.id + level.branch_id, branch_id: level.branch_id, operation: 'add', reason: 'Captura de muestra',
    created_at: new Date(Date.now() - (index + 1) * 3_600_000).toISOString(),
    previous_quantity: 0, new_quantity: level.quantity,
    product_variants: { product_id: row.id, size: row.variants[0].size },
  })));
  return memoryInventorySource({ catalog: () => rows, movements });
}
