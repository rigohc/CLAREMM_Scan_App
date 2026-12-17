import { inactiveLocation, locationFields, locationKey } from './physical-domain.mjs';
import { mediaNotInstalled } from './media-commands.mjs';
import {
  DETAIL_PAGE_SIZE, EDIT_FIELDS, EXCEL_ORDER, INVENTORY_PAGE_SIZES, LOADED_SAZ, MAX_EDIT_RECORDS, MAX_RESULTS, PAGE_SIZE, PENDING_SAZ, colorKey, defaultFilters, fieldsForQuery,
  identitySpellings, listItem, locationSearch, lookup, normalizeFilters, runStyleKey, sizeKey, sizeOnlySpec, styleKey, legacyRunKey,
} from './inventory-domain.mjs';

import { dynamicSizeKey, isDynamicType, productCategory } from './size-runs.mjs';

const DYNAMIC_RUN = 'size_run:corridas!products_size_run_scope_fkey(id,nombre,linea,product_type,size_system,size_values)';
const BASE_COLUMNS = 'id,estilo,color,marca,linea,sublinea,corrida,precio,estado,source_system,imagen,codigo_barras,updated_at,product_type';
const REGISTRY = 'registry:saz_product_registry(id,estilo,color)';
const LEVELS = 'variants:product_variants(id,size,levels:inventory_levels(branch_id,quantity))';
const DETAILS = 'acabado,proveedor,temporada,departamento,clasificacion,plantilla,suela,tacon,forro,descripcion,fecha_alta,catalogo';
const q = value => JSON.stringify(String(value));
const search = () => globalThis.ClaremmInventorySearch;
const like = (value, anywhere = false) => (anywhere ? '%' : '') + String(value).replace(/[\\%_*]/g, '\\$&') + '%';
const colorSpellings = value => {
  const canonical = colorKey(value);
  const spacing = { 'NEGRO BLANCO': ['NB', 'N/B'], 'BLANCO NEGRO': ['BN', 'B/N'], 'FIUSHA': ['FUCSIA', 'FUCHSIA'] };
  const accented = { CAFE: 'CAFÉ', LIMON: 'LIMÓN', OXIDO: 'ÓXIDO', PETROLEO: 'PETRÓLEO', METALICO: 'METÁLICO' };
  const display = canonical.split(' ').map(word => accented[word] || word).join(' ');
  return [...new Set([String(value).trim(), canonical, display, ...(spacing[canonical] || [])])];
};
const commonColors = new Set(['BEIGE', 'BLANCO', 'CAFE', 'GRIS', 'MARINO', 'NEGRO', 'ROJO', 'ROSA', 'TAN', 'VERDE', 'VINO']);
const sizeSpellings = size => {
  const number = Number(size);
  return [...new Set([String(number), size, size + '0', size.replace('.', ','), (size + '0').replace('.', ',')])];
};
export const productHref = id => '#/inventario/' + encodeURIComponent(id);
export const PHOTO_URL_SECONDS = 120;
export const PHOTO_CACHE_MS = (PHOTO_URL_SECONDS - 15) * 1000;

function afterCursor(query, column, direction, cursor) {
  if (!cursor) return query;
  const op = direction === 'asc' ? 'gt' : 'lt';
  return query.or(column + '.' + op + '.' + q(cursor.value) + ',and(' +
    column + '.eq.' + q(cursor.value) + ',id.' + op + '.' + q(cursor.id) + ')');
}

function applyText(builder, spec, normalizedKeys, exact = false) {
  if (['browse','size'].includes(spec.mode)) return builder;
  const terms = spec.terms.slice(0, 8);
  const first = [];
  const raw = spec.rawTerms[0];
  if (!exact) {
    if (normalizedKeys) first.push('rastro_inventory_style.eq.' + q(styleKey(raw)));
    else if (spec.keys.length) first.push('estilo.in.(' + spec.keys.map(q).join(',') + ')');
    first.push('codigo_barras.eq.' + q(raw));
    if (spec.allowPrefix) first.push('estilo.ilike.' + q(like(raw)));
  }
  const textGroup = (term, index) => {
    const rawTerm = spec.rawTerms[index];
    const alternatives = [...new Set([rawTerm, term])];
    const colors = colorSpellings(rawTerm);
    const lines = [...new Set([...alternatives, globalThis.ClaremmCorridas.normalizeLine(rawTerm)])];
    return [
      ...colors.map(value => 'color.ilike.' + q(like(value, index > 0))),
      ...['marca', 'sublinea', 'acabado', 'material', 'clasificacion'].flatMap(field => alternatives.map(value => field + '.ilike.' + q(like(value, index > 0)))),
      ...lines.map(value => 'linea.ilike.' + q(like(value, index > 0))),
    ];
  };
  if (!exact && spec.mode === 'text') first.push(...textGroup(terms[0], 0));
  const groups = [first, ...terms.slice(1).map((term, index) => textGroup(term, index + 1))].filter(group => group.length);
  if (!groups.length) return builder;
  return builder.or(groups.length === 1 ? groups[0].join(',') : 'and(' + groups.map(group => 'or(' + group.join(',') + ')').join(',') + ')');
}

function applySaz(builder, saz) {
  if (saz === 'all') return builder;
  const pending = 'estado.in.(' + PENDING_SAZ.map(q).join(',') + ')';
  const notPending = 'estado.not.in.(' + PENDING_SAZ.map(q).join(',') + ')';
  const loaded = 'estado.in.(' + LOADED_SAZ.map(q).join(',') + ')';
  const prefix = 'estado.ilike.' + q('%PRECARGADO EN SAZ%');
  return saz === 'loaded'
    ? builder.or('and(' + notPending + ',or(registry.not.is.null,source_system.eq.saz_precargado,' + loaded + ',' + prefix + '))')
    : builder.or(pending + ',and(registry.is.null,source_system.neq.saz_precargado,estado.not.ilike.' + q('%PRECARGADO EN SAZ%') + ')');
}

const listReadStats = new WeakMap();

async function request(builder, signal) {
  const stats = listReadStats.get(signal);
  const started = stats && performance.now();
  if (stats) stats.requests++;
  const response = await (signal ? builder.abortSignal(signal) : builder);
  if (stats) stats.networkMs += performance.now() - started;
  signal?.throwIfAborted();
  if (response.error) throw Object.assign(new Error(response.error.message || 'La consulta de inventario falló.'), {
    code: response.error.code, status: response.status,
  });
  return response.data || [];
}

export function scanPresentationCatalog(client, organization, invalidate) {
  const valueFor = reading => ({
    style: reading.style, color: reading.color, brand: reading.brand, material: reading.material, run: reading.run,
    type: reading.productType, size: reading.size, price: reading.price || null, barcode: reading.barcode || '',
  });
  async function call(name, args, signal) {
    const query = client.rpc(name, { p_org: organization, ...args });
    const { data, error } = await (signal ? query.abortSignal(signal) : query);
    if (error) throw Object.assign(Error(error.code === 'PGRST202' ?
      'El catálogo de tallas por tipo aún no está disponible en este entorno.' : error.message), { code: error.code, remote: true });
    return data;
  }
  return {
    styleHints: (value, branch, signal) => {
      const plan = search().plan(value);
      const style = styleKey(value);
      if (plan.wait || style.length < 3) return Promise.resolve([]);
      return call('rastro_scan_style_hints', { p_branch: branch, p_style: style, p_prefix: plan.allowPrefix || (plan.mode === 'text' && /^[A-Z]{3,}$/.test(style)) }, signal);
    },
    lookup: (reading, branch, signal) => call('rastro_scan_presentations', { p_branch: branch,
      p_style: styleKey(reading.style), p_type: reading.productType, p_brand: reading.brand || reading.brandCandidate || '' }, signal),
    define: (reading, branch, run, signal) => call('rastro_scan_define_run', { p_branch: branch,
      p_type: reading.productType, p_brand: reading.brand || '', p_name: run.name, p_system: run.system, p_sizes: run.sizes }, signal),
    async create(reading, branch, signal) {
      const id = await call('rastro_scan_create_presentation', { p_branch: branch, p_value: valueFor(reading) }, signal);
      invalidate();
      return id;
    },
    async createShoe(reading, branch, definition, signal) {
      const id = await call('rastro_scan_create_shoe', { p_branch: branch, p_value: valueFor(reading), p_definition: definition }, signal);
      invalidate();
      return id;
    },
  };
}

export function supabaseInventorySource(client, context, { normalizedKeys = false } = {}) {
  const organization = context.organization.id;
  const branches = context.branches.map(branch => branch.id);
  const excelOrders = new Map();
  const excelMatches = new Map();
  let mediaInstalled;
  const products = (columns, selection) => client.from('products').select(columns, selection).eq('organization_id', organization).eq('activo', true);
  const scopedCatalog = (args, signal) => request(client.rpc('rastro_branch_catalog', {
    p_org: organization, p_style: null, p_ids: null, ...args,
  }), signal);
  const scope = (query, branch, prefix = 'variants.levels') => {
    const field = prefix ? prefix + '.branch_id' : 'branch_id';
    return branch === 'all' ? query.in(field, branches) : query.eq(field, branch);
  };
  const sizeFilter = (query, alias, size) => {
    if (!sizeKey(size)) return query.eq(alias + '.size', size);
    return normalizedKeys ? query.eq(alias + '.rastro_inventory_size', size)
      : query.in(alias + '.size', sizeSpellings(size));
  };

  async function mediaRead(name, args, signal) {
    if (mediaInstalled === false || context.scoped) return null;
    try {
      const data = await request(client.rpc(name, { p_org: organization, ...args }), signal);
      mediaInstalled = true;
      return data;
    } catch (error) {
      if (!mediaNotInstalled(error)) throw error;
      mediaInstalled = false;
      return null;
    }
  }

  function listQuery({ filters, spec, branch, ids }, match, styles, projection) {
    const filterSize = sizeKey(filters.size) || dynamicSizeKey(filters.size);
    const size = filterSize || spec.globalSize;
    const secondarySize = filterSize && spec.globalSize && filterSize !== spec.globalSize ? spec.globalSize : '';
    const hasBranch = filters.availability === 'all' && branch !== 'all' && (spec.mode === 'browse' || Boolean(size));
    const withSaz = match && !['brand', 'brand-color'].includes(match) && !context.managed && !context.scoped &&
      context.branches.some(entry => entry.code === 'JUAREZ' && (branch === 'all' || branch === entry.id));
    const registry = withSaz ? 'registry:saz_product_registry(id,estilo,color,reported:saz_registered_stock(quantity))' : REGISTRY;
    const lean = projection !== 'full';
    const embeds = lean ? [projection === 'ids' ? 'id' : 'id,estilo,color,marca,precio'] : [BASE_COLUMNS, registry, LEVELS];
    if (lean && filters.saz !== 'all') embeds.push(REGISTRY);
    if (size || hasBranch) {
      embeds.push('matched:product_variants!inner(' + (hasBranch ? 'present:inventory_levels!inner()' : '') + ')');
    }
    if (secondarySize) {
      embeds.push('global_size:product_variants!inner(' + (hasBranch ? 'present:inventory_levels!inner()' : '') + ')');
    }
    if (filters.availability !== 'all') embeds.push('available:product_variants(present:inventory_levels!inner())');
    const locationFilter = !inactiveLocation(filters);
    if (locationFilter) embeds.push('physical:rastro_product_location_rows()');
    let query = products(embeds.join(','), projection === 'count' ? { count: 'exact', head: true } : undefined);
    if (!lean) query = scope(query, branch).gt('variants.levels.quantity', 0);
    if (!lean || filters.saz !== 'all') query = query.eq('registry.organization_id', organization);
    if (ids) query = query.in('id', ids);
    if (locationFilter) {
      query = scope(query, branch, 'physical');
      if (!filters.unlocated) {
        for (const [key] of locationFields) if (filters[key]) query = query.eq('physical.' + key + '_key', locationKey(filters[key]));
      }
      query = filters.unlocated ? query.is('physical', null) : query.not('physical', 'is', null);
    }
    if (withSaz && !lean) query = scope(query, branch, 'registry.reported').gt('registry.reported.quantity', 0);
    if (hasBranch) query = query.eq('matched.present.branch_id', branch).gt('matched.present.quantity', 0);
    if (size) query = sizeFilter(query, 'matched', size);
    if (filters.availability !== 'all') {
      query = scope(query, branch, 'available.present').gt('available.present.quantity', 0);
      if (size) query = sizeFilter(query, 'available', size);
      query = filters.availability === 'positive' ? query.not('available', 'is', null) : query.is('available', null);
    }
    if (secondarySize) {
      query = sizeFilter(query, 'global_size', secondarySize);
      if (hasBranch) query = query.eq('global_size.present.branch_id', branch).gt('global_size.present.quantity', 0);
    }
    if (filters.marca) query = filters.brandExact && normalizedKeys
      ? query.eq('rastro_inventory_brand', search().normalize(filters.marca))
      : query.ilike('marca', filters.brandExact ? like(filters.marca).slice(0, -1) : like(filters.marca));
    for (const key of ['sublinea','acabado','material','proveedor','corrida']) {
      if (filters[key]) query = query.ilike(key, like(filters[key]));
    }
    if (filters.productType) query = query.eq('product_type', filters.productType);
    if (filters.minPrice !== '') query = query.gte('precio', filters.minPrice);
    if (filters.maxPrice !== '') query = query.lte('precio', filters.maxPrice);
    if (filters.linea) {
      const lines = [...new Set([filters.linea, globalThis.ClaremmCorridas.normalizeLine(filters.linea)])];
      query = query.or(lines.map(value => 'linea.ilike.' + q(like(value))).join(','));
    }
    if (filters.color) {
      query = normalizedKeys ? query.eq('rastro_inventory_color', filters.color) :
        query.or(colorSpellings(filters.color).map(value => 'color.ilike.' + q(value)).join(','));
    }
    if (match === 'style') query = normalizedKeys ? query.eq('rastro_inventory_style', styleKey(spec.rawTerms[0])) :
      query.in('estilo', [...new Set([...spec.keys, spec.rawTerms[0]])]);
    if (match === 'literal-style') query = query.in('estilo', [...new Set([...spec.keys, spec.rawTerms[0]])]);
    if (match === 'barcode') query = query.eq('codigo_barras', spec.rawTerms[0]);
    if (match === 'brand' || match === 'brand-color') query = query.in('marca', [...new Set([spec.rawTerms[0], spec.terms[0]])]);
    if (match === 'brand-color') {
      query = normalizedKeys ? query.eq('rastro_inventory_color', colorKey(spec.rawTerms[1])) :
        query.or(colorSpellings(spec.rawTerms[1]).map(color => 'color.ilike.' + q(like(color).slice(0, -1))).join(','));
    }
    if (match === 'prefix') query = query.in('estilo', styles);
    if (match === 'full-prefix') query = normalizedKeys ? query.like('rastro_inventory_style', like(styleKey(spec.rawTerms[0]))) :
      query.ilike('estilo', like(spec.rawTerms[0]));
    if (match !== 'brand-color') query = applyText(query, spec, normalizedKeys, Boolean(match));
    query = applySaz(query, filters.saz);
    if (filters.saz !== 'all') query = query.eq('product_type','calzado');
    return { query, registry, withSaz };
  }

  async function listPage(options, signal, match, styles = []) {
    const { filters, spec, branch, cursor, limit, offset } = options;
    const indexedExact = match === 'literal-style' || (match === 'style' && spec.terms.length === 1 && /^[A-Z0-9-]*[0-9]/.test(spec.terms[0])) || match === 'barcode';
    const smallSuggestion = options.mode === 'suggestions' && match === 'prefix' && styles.length <= 12;
    const indexedBrand = ['brand','brand-color'].includes(match);
    const lean = (spec.mode !== 'browse' && !indexedExact && !smallSuggestion && !indexedBrand) || offset > 0;
    const { query: filtered, registry, withSaz } = listQuery(options, match, styles, lean ? 'keys' : 'full');
    const [column, direction] = filters.order.split(':');
    const ascending = direction === 'asc';
    const query = afterCursor(filtered, column, direction, cursor).order(column, { ascending }).order('id', { ascending });
    const rows = await request(offset > 0 ? query.range(offset, offset + limit - 1) : query.limit(limit), signal);
    if (!lean || !rows.length) return rows;
    let detail = scope(products([BASE_COLUMNS, registry, LEVELS].join(',')), branch)
      .eq('registry.organization_id', organization).gt('variants.levels.quantity', 0).in('id', rows.map(row => row.id));
    if (withSaz) detail = scope(detail, branch, 'registry.reported').gt('registry.reported.quantity', 0);
    const hydrated = new Map((await request(detail, signal)).map(row => [row.id, row]));
    return rows.flatMap(row => hydrated.has(row.id) ? [hydrated.get(row.id)] : []);
  }

  async function excelOrder(branch, signal) {
    const cached = excelOrders.get(branch);
    if (cached?.expiresAt > Date.now()) return cached.ids;
    const scope = { p_org: organization, p_branch: branch };
    const cuts = await request(client.rpc('rastro_ops_batches', {
      ...scope, p_kind: 'cut', p_before: null, p_id: null, p_limit: 30,
    }), signal);
    const sheet = cuts.find(cut => cut.source_file?.startsWith('Orden del Excel · '));
    if (!sheet) return null;
    const pageSize = 400;
    const lineCount = Number(sheet.summary?.lines);
    if (!Number.isInteger(lineCount) || lineCount < 1 || lineCount > 60_000) throw Error('El corte excede el tamaño admitido para este orden.');
    const products = new Set();
    for (let offset = 0; offset < lineCount; offset += pageSize * 4) {
      const offsets = Array.from({ length: Math.min(4, Math.ceil((lineCount - offset) / pageSize)) }, (_, i) => offset + i * pageSize);
      const pages = await Promise.all(offsets.map(p_after => request(client.rpc('rastro_ops_lines', {
        ...scope, p_id: sheet.id, p_after, p_limit: pageSize,
      }, { get: true }), signal)));
      for (const page of pages) for (const line of page) {
        if (line.product_id && line.source_rows?.length) products.add(line.product_id);
      }
    }
    signal?.throwIfAborted();
    const ids = [...products];
    excelOrders.set(branch, { ids, expiresAt: Date.now() + 120_000 });
    return ids;
  }

  async function styleHints(spec, branch, signal, prefix = true) {
    const target = branch === 'all' ? branches[0] : branch;
    const value = styleKey(spec.rawTerms[0]);
    if (!target || !(prefix ? /^[A-Z][A-Z0-9-]{2,79}$/ : /^[A-Z0-9-]{3,80}$/).test(value)) return null;
    try {
      return await request(client.rpc('rastro_scan_style_hints', {
        p_org: organization, p_branch: target, p_style: value, p_prefix: prefix,
      }, { get: true }), signal);
    } catch (error) {
      if (!['PGRST202', '42501'].includes(error.code)) throw error;
      return null;
    }
  }

  async function orderedMatches(ids, options, signal) {
    const key = JSON.stringify([options.branch, options.filters]);
    const cached = excelMatches.get(key);
    if (cached?.source === ids && cached.expiresAt > Date.now()) return cached.rows;
    const present = new Set();
    const blockSize = 100;
    for (let offset = 0; offset < ids.length; offset += blockSize * 4) {
      const groups = Array.from({ length: 4 }, (_, index) =>
        ids.slice(offset + index * blockSize, offset + (index + 1) * blockSize)).filter(group => group.length);
      const results = await Promise.all(groups.map(async group => {
        const { query } = listQuery({ ...options, ids: group }, undefined, [], 'ids');
        return request(query.limit(group.length), signal);
      }));
      for (const rows of results) for (const row of rows) present.add(row.id);
    }
    signal?.throwIfAborted();
    const matches = ids.flatMap((id, index) => present.has(id) ? [{ id, position: index + 1 }] : []);
    excelMatches.set(key, { source: ids, rows: matches, expiresAt: Date.now() + 30_000 });
    if (excelMatches.size > 8) excelMatches.delete(excelMatches.keys().next().value);
    return matches;
  }

  return {
    async managementReady(signal) {
      try {
        await request(products('material').limit(1), signal);
        return true;
      } catch (error) {
        if (['PGRST205','42P01','PGRST204','42703'].includes(error.code)) return false;
        throw error;
      }
    },
    async bulkCatalogReady(signal) {
      try {
        await this.catalogReferences('marca', '', '', false, signal);
        return true;
      } catch (error) {
        if (['PGRST202','42883'].includes(error.code)) return false;
        throw error;
      }
    },
    catalogNative: (kind, branch, prefix, after, signal) => request(client.rpc('rastro_catalog_native_references', {
      p_org: organization,p_branch: branch,p_kind: kind,p_prefix: prefix,p_after: after || null,
    }), signal),
    catalogReferences: (field, prefix, after, all, signal) => request(client.rpc('rastro_catalog_references', {
      p_org: organization, p_field: field, p_prefix: prefix, p_after: after, p_all: all,
    }), signal),
    async catalogInactive(query, after, signal) {
      const spec = fieldsForQuery(query);
      if (spec.wait) return [];
      let rows = client.from('products').select('id,estilo,color,marca,corrida,updated_at').eq('organization_id', organization).eq('activo', false);
      if (spec.mode !== 'browse') rows = normalizedKeys ? rows.eq('rastro_inventory_style', styleKey(spec.rawTerms[0]))
        : rows.in('estilo', spec.keys);
      if (after) rows = rows.gt('id', after);
      return request(rows.order('id').limit(31), signal);
    },
    async catalogRows({ ids, styles }, signal) {
      const columns = 'id,estilo,color,marca,acabado,material,linea,sublinea,departamento,clasificacion,proveedor,temporada,precio,descripcion,codigo_barras,corrida,product_type,size_run_id,updated_at,imagen';
      if (ids?.length) return request(products(columns).in('id', ids).limit(ids.length), signal);
      if (!styles?.length) return [];
      const groups = styles.slice(0, 40);
      const query = normalizedKeys ? products(columns).in('rastro_inventory_style', groups)
        : products(columns).in('estilo', [...new Set(groups.flatMap(identitySpellings))]);
      return request(query.order('id').limit(120), signal);
    },
    catalogPhotoRows(after, signal) {
      let query = products('id,estilo,color,corrida,imagen').not('imagen', 'is', null).neq('imagen', '');
      if (after) query = query.gt('id', after);
      return request(query.order('id').limit(101), signal);
    },
    catalogRuns: signal => request(client.from('corridas')
      .select('id,linea,nombre,product_type,talla_inicial,talla_final,incremento,size_values,size_brand')
      .eq('organization_id', organization).eq('activa', true).order('linea').order('id').limit(200), signal),
    async catalogSeed(id, signal) {
      const columns = 'id,estilo,color,marca,acabado,material,linea,sublinea,departamento,clasificacion,proveedor,temporada,precio,descripcion,codigo_barras,product_type,size_run_id,updated_at,imagen,variants:product_variants(size)';
      const row = (await request(products(columns).eq('id', id).limit(1), signal))[0];
      if (!row) return null;
      const facts = await this.physicalFacts(id, 'all', signal);
      return { ...row, run: row.size_run_id || facts?.run?.id || facts?.currentRun?.id || '' };
    },
    async barcodeMatch(code, signal) {
      const spec = fieldsForQuery(code);
      if (spec.wait || spec.rawTerms?.length !== 1) return [];
      return request(products(BASE_COLUMNS).eq('codigo_barras', spec.rawTerms[0]).order('id').limit(MAX_RESULTS), signal);
    },
    async physicalReady(signal) {
      try {
        await request(client.from('rastro_product_location_rows').select('id').limit(1), signal);
        return true;
      } catch (error) {
        if (['PGRST205','42P01','PGRST204'].includes(error.code)) return false;
        throw error;
      }
    },
    physicalFacts: (id, branch, signal) => request(client.rpc('rastro_physical_facts', {
      p_org: organization, p_product: id, p_branch: branch === 'all' ? null : branch,
    }), signal),
    physicalChoices: (branch, signal) => request(client.rpc('rastro_physical_choices', { p_org: organization, p_branch: branch }), signal),
    physicalCards: (ids, branch, filters, signal) => request(client.rpc('rastro_physical_cards',
      { p_org: organization, p_branch: branch === 'all' ? null : branch, p_ids: ids, p_filter: filters }), signal),
    clearExcelOrder() { excelOrders.clear(); excelMatches.clear(); },
    clearExcelMatches() { excelMatches.clear(); },
    async count(options, match, styles, signal) {
      const requestOptions = match === 'size' && options.spec.sizeFallback
        ? { ...options, spec: sizeOnlySpec(options.spec, options.spec.sizeFallback) } : options;
      const { query } = listQuery(requestOptions, match, styles, 'count');
      const response = await query.abortSignal(signal);
      if (response.error) throw Object.assign(Error('No se pudo contar las fichas.'), { code: response.error.code });
      return Number.isInteger(response.count) ? response.count : null;
    },
    async countExcel(options, signal) {
      const ids = await excelOrder(options.branch, signal);
      const filters = { ...options.filters, order: defaultFilters.order };
      if (!ids) return this.count({ ...options, filters }, undefined, [], signal);
      return (await orderedMatches(ids, { ...options, filters }, signal)).length;
    },
    async listExcel(options, signal) {
      const { branch, cursor, limit } = options;
      const ids = await excelOrder(branch, signal);
      const alphabetical = { ...options, filters: { ...options.filters, order: defaultFilters.order }, cursor: null };
      if (!ids) return { rows: await listPage({ ...alphabetical, cursor }, signal), ordered: false };
      if (!cursor && options.offset > 0) {
        const found = await orderedMatches(ids, alphabetical, signal);
        const window = found.slice(options.offset, options.offset + limit);
        if (!window.length) return { rows: [], ordered: true };
        const page = await listPage({ ...alphabetical, ids: window.map(row => row.id), limit: window.length, offset: 0 }, signal);
        const byId = new Map(page.map(row => [row.id, row]));
        return { rows: window.flatMap(({ id, position }) => byId.has(id) ? [{ ...byId.get(id), excelPosition: position }] : []), ordered: true };
      }
      const rows = [];
      let offset = cursor?.position || 0;
      while (offset < ids.length && rows.length < limit) {
        const end = Math.min(offset + (rows.length ? MAX_RESULTS : limit), ids.length);
        const window = ids.slice(offset, end);
        const page = await listPage({ ...alphabetical, ids: window, limit: window.length, offset: 0 }, signal);
        const byId = new Map(page.map(row => [row.id, row]));
        window.forEach((id, index) => {
          if (!byId.has(id)) return;
          rows.push({ ...byId.get(id), excelPosition: offset + index + 1 });
        });
        offset = end;
      }
      return { rows: rows.slice(0, limit), ordered: true };
    },
    async list(options, signal) {
      const { spec, cursor, mode, branch, searchMatch, searchStyles } = options;
      const tagged = (rows, match, styles) => rows.map(row => ({ ...row, searchMatch: match, ...(styles && { searchStyles: styles }) }));
      if (searchMatch === 'size' && spec.sizeFallback) {
        return tagged(await listPage({ ...options, spec:sizeOnlySpec(spec,spec.sizeFallback) },signal,'size'),'size');
      }
      if (searchMatch && searchMatch !== 'text') return tagged(await listPage(options, signal, searchMatch, searchStyles), searchMatch, searchStyles);
      if (spec.mode === 'size' || spec.mode === 'browse' || searchMatch === 'text' || cursor && !cursor.match) {
        return listPage(options, signal);
      }
      const first = spec.terms[0];
      const alpha = /^[A-Z]{3,}$/.test(first);
      const knownColor = spec.terms.length === 2 && commonColors.has(colorKey(spec.rawTerms[1]));
      const single = spec.terms.length === 1;
      const barcodeFirst = !cursor && single && /^(?:[0-9]{8}|[0-9]{12,14})$/.test(spec.rawTerms[0]);
      if (barcodeFirst) {
        const codes = await listPage(options, signal, 'barcode');
        if (codes.length) return tagged(codes, 'barcode');
      }
      let hints;
      if (alpha && !cursor && spec.mode === 'text') {
        if (!single || spec.globalSize) {
          const match = knownColor ? 'brand-color' : 'brand';
          const matches = await listPage(options, signal, match);
          if (matches.length) return tagged(matches, match);
        }
        if (single && mode === 'suggestions' && !spec.globalSize) {
          hints = await styleHints(spec, branch, signal);
          if (hints?.length) {
            const matches = await listPage(options, signal, 'prefix', hints);
            if (matches.length) return tagged(matches, 'prefix', hints);
          }
        }
      }
      let exactStyles;
      if (normalizedKeys && !cursor) {
        const exact = /^[0-9]{1,2}$/.test(first) || /^0+[0-9]+$/.test(spec.rawTerms[0])
          ? await listPage(options, signal, 'literal-style') : null;
        if (exact?.length) return tagged(exact, 'literal-style');
        exactStyles = await styleHints(spec, branch, signal, false);
        if (exactStyles?.length && exactStyles.length < 12) {
          const rows = await listPage(options, signal, 'prefix', exactStyles);
          if (rows.length) return tagged(rows, 'prefix', exactStyles);
        }
      }
      const match = cursor?.match || 'style';
      if ((exactStyles == null || exactStyles.length >= 12) && match !== 'prefix' && match !== 'full-prefix') {
        const rows = await listPage(options, signal, match);
        if (rows.length || cursor) return tagged(rows, match);
      }
      if (spec.mode === 'text') {
        if (alpha && !spec.globalSize) {
          if (single) {
            const brands = await listPage(options, signal, 'brand');
            if (brands.length) return tagged(brands, 'brand');
          }
          if (hints === undefined) hints = await styleHints(spec, branch, signal);
          if (hints?.length) {
            const prefix = hints.length < 12 || mode === 'suggestions' ? 'prefix' : 'full-prefix';
            const matches = await listPage(options, signal, prefix, hints);
            if (matches.length) return tagged(matches, prefix, hints);
          }
        }
        return listPage(options, signal);
      }
      if (spec.mode === 'prefix-estilo') {
        if (match !== 'full-prefix') {
          const styles = await styleHints(spec, branch, signal);
          if (styles?.length && (mode === 'suggestions' || styles.length < 12)) {
            return tagged(await listPage(options, signal, 'prefix', styles), 'prefix', styles);
          }
          if (styles && !styles.length) return tagged(await listPage(options, signal, 'barcode'), 'barcode');
        }
        return tagged(await listPage(options, signal, 'full-prefix'), 'full-prefix');
      }
      const codes = barcodeFirst ? [] : await listPage(options, signal, 'barcode');
      if (codes.length || !spec.sizeFallback) return tagged(codes, 'barcode');
      return tagged(await listPage({ ...options, spec:sizeOnlySpec(spec,spec.sizeFallback) },signal,'size'),'size');
    },

    async labelFacts(ids, signal) {
      const groupSize = context.scoped ? MAX_RESULTS : 60;
      const fetchGroups = async (values, load) => {
        const groups = Array.from({ length: Math.ceil(values.length / groupSize) }, (_, page) => values.slice(page * groupSize, (page + 1) * groupSize));
        const result = [];
        for (let index = 0; index < groups.length; index += 4) {
          signal?.throwIfAborted();
          const batch = await Promise.all(groups.slice(index, index + 4).map(load));
          result.push(...batch.flat());
        }
        return result;
      };
      if (context.scoped) {
        const rows = await fetchGroups(ids, group => scopedCatalog({ p_ids: group }, signal));
        return new Map(rows.map(({ product, runs }) => [product.id, { ...product, runs }]));
      }
      const records = await fetchGroups(ids, group => request(
        products('id,estilo,color,marca,linea,corrida,precio,codigo_barras,source_system').in('id', group), signal));
      const styles = [...new Set(records.map(row => runStyleKey(row.estilo)))];
      const rows = await fetchGroups(styles, group => request(client.from('estilo_corridas')
        .select('estilo_key,corridas!inner(linea,talla_inicial,talla_final,incremento)')
        .eq('organization_id', organization).eq('corridas.organization_id', organization).eq('corridas.activa', true)
        .in('estilo_key', group), signal));
      const runs = new Map();
      for (const row of rows) {
        const current = runs.get(row.estilo_key) || [];
        current.push(row.corridas);
        runs.set(row.estilo_key, current);
      }
      const dynamic = records.filter(row => isDynamicType(productCategory(row)));
      const details = dynamic.length ? await fetchGroups(dynamic.map(row => row.id), group => request(
        products('id,' + DYNAMIC_RUN).in('id', group), signal)) : [];
      const byId = new Map(details.map(row => [row.id, row.size_run]));
      return new Map(records.map(row => [row.id, { ...row, size_run: byId.get(row.id), runs: runs.get(runStyleKey(row.estilo)) || [] }]));
    },

    async captureLookup(style, keys, signal) {
      if (context.scoped) {
        const rows = await scopedCatalog({ p_style: style }, signal);
        const runs = new Map(rows.flatMap(row => row.runs).map(run => [run.id, run]));
        return { products: rows.slice(0, MAX_RESULTS).map(row => row.product), runs: [...runs.values()].slice(0, MAX_RESULTS),
          complete: rows.length <= MAX_RESULTS && runs.size <= MAX_RESULTS };
      }
      const base = products(BASE_COLUMNS + ',acabado,departamento');
      const query = normalizedKeys ? base.eq('rastro_inventory_style', style) : base.in('estilo', keys);
      const [rows, links] = await Promise.all([
        request(query.order('id').limit(MAX_RESULTS + 1), signal),
        request(client.from('estilo_corridas').select('corridas!inner(id,linea,talla_inicial,talla_final,incremento)')
          .eq('organization_id', organization).eq('estilo_key', runStyleKey(style))
          .eq('corridas.organization_id', organization).eq('corridas.activa', true).limit(MAX_RESULTS + 1), signal),
      ]);
      return { products: rows.slice(0, MAX_RESULTS), runs: links.map(link => link.corridas),
        complete: rows.length <= MAX_RESULTS && links.length <= MAX_RESULTS };
    },

    shoeRuns(lines, signal, size) {
      if (context.scoped) return Promise.resolve([]);
      const query = client.from('corridas').select('id,linea,talla_inicial,talla_final,incremento')
        .eq('organization_id', organization).eq('activa', true).lte('talla_inicial', size).gte('talla_final', size);
      return request((lines.length ? query.in('linea', lines) : query).order('linea').order('talla_inicial').limit(80), signal);
    },

    reviewPhotoScope(id, signal) {
      return request(client.rpc('rastro_review_photo_scope', { p_org: organization, p_product: id }, { get: true }), signal);
    },

    async detail(id, signal, cursor = null) {
      const [anchor] = await request(products(BASE_COLUMNS).eq('id', id).limit(1), signal);
      if (!anchor) return null;
      const keys = [...new Set([anchor.estilo, ...identitySpellings(anchor.estilo)])];
      const dynamic = isDynamicType(productCategory(anchor));
      if (dynamic) {
        const [record] = await request(scope(products([BASE_COLUMNS, DETAILS, LEVELS, DYNAMIC_RUN].join(',')).eq('id', id), 'all'), signal);
        return record ? { id, estilo: anchor.estilo, products: [record], runs: record.size_run ? [record.size_run] : [],
          next: null, complete: true } : null;
      }
      const group = products([BASE_COLUMNS, DETAILS, REGISTRY, LEVELS].join(',')).eq('product_type','calzado');
      const query = scope(normalizedKeys ? group.eq('rastro_inventory_style', styleKey(anchor.estilo)) : group.in('estilo', keys), 'all')
        .eq('registry.organization_id', organization).order('color').order('id').limit(DETAIL_PAGE_SIZE + 1);
      const [rows, links] = await Promise.all([
        request(afterCursor(query, 'color', 'asc', cursor), signal),
        request(client.from('estilo_corridas').select('orden,corridas!inner(id,linea,talla_inicial,talla_final,incremento)')
          .eq('organization_id', organization).eq('estilo_key', runStyleKey(anchor.estilo))
          .eq('corridas.organization_id', organization).eq('corridas.activa', true).order('orden').order('corrida_id'), signal),
      ]);
      const last = rows[DETAIL_PAGE_SIZE - 1];
      const next = rows.length > DETAIL_PAGE_SIZE ? { value: last.color, id: last.id } : null;
      return {
        id, estilo: anchor.estilo, products: rows.slice(0, DETAIL_PAGE_SIZE),
        runs: links.map(link => link.corridas), next, complete: !cursor && !next,
      };
    },

    async history(ids, branch, signal) {
      const groups = Array.from({ length: Math.ceil(ids.length / 40) }, (_, index) => ids.slice(index * 40, index * 40 + 40));
      const results = await Promise.all(groups.map(group => request(
        scope(client.from('inventory_movements_relational')
          .select('id,branch_id,created_at,created_by,operation,reason,previous_quantity,new_quantity,product_variants!inner(product_id,size)')
          .eq('organization_id', organization).in('product_variants.product_id', group), branch, '')
          .order('created_at', { ascending: false }).limit(20), signal)));
      return results.flat().sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id)).slice(0, 20);
    },

    gallery: (id, signal) => mediaRead('rastro_product_media_gallery', { p_product: id }, signal),
    mediaCards: (ids, signal) => mediaRead('rastro_product_media_cards', { p_products: ids }, signal),
    async photo(path) {
      const bucket = path.startsWith(organization + '/media/') ? 'product-media' : 'product-images';
      if (bucket === 'product-images' && !path.startsWith(organization + '/products/')) throw Error('La foto no pertenece a esta empresa.');
      const { data, error } = await client.storage.from(bucket).createSignedUrl(path, PHOTO_URL_SECONDS);
      if (error || !data?.signedUrl) throw Error('No se pudo abrir la foto.');
      return data.signedUrl;
    },
  };
}

async function physicalRpc(client, name, args) {
  const { data, error } = await client.rpc(name, args);
  if (error) throw inventoryError(({ '42501': 'permission', '40001': 'conflict', '23505': 'duplicate', '22023': 'validation', '22P02': 'validation' })[error.code] || error.code, error.message);
  return data;
}

function inventoryError(code, message) {
  return Object.assign(Error(message), { code });
}

export function rpcCatalogWriter(client, { photoOnly = false, priceAllowed = !photoOnly, physicalOnly = false } = {}) {
  return {
    photoOnly, managementAllowed: !physicalOnly, priceAllowed: !physicalOnly && priceAllowed, galleryAllowed: !physicalOnly, physicalAllowed: true, physicalOnly,
    async authorize(context) {
      const { data, error } = await client.auth.getUser();
      if (error || data?.user?.id !== context.user.id) {
        throw inventoryError(error && !error.status ? 'offline' : 'session', 'Verifica tu sesión para sincronizar.');
      }
    },
    async receipt(intent, context) {
      if (intent.kind === 'physical') return physicalRpc(client, 'rastro_physical_receipt', {
        p_org: context.organization.id, p_event: intent.eventId,
      });
      if (intent.kind === 'gallery') {
        const { data, error } = await client.rpc('rastro_product_media_receipt', {
          p_org: context.organization.id, p_event: intent.eventId,
        });
        if (error) throw inventoryError(error.code === '42501' ? 'permission' : 'save', 'No se pudo comprobar el recibo.');
        return data;
      }
      const { data, error } = await client.from('rastro_catalog_events').select('receipt')
        .eq('organization_id', context.organization.id).eq('actor_id', context.user.id)
        .eq('event_id', intent.eventId).maybeSingle();
      if (error) throw inventoryError(error.code === '42501' ? 'permission' : 'save', 'No se pudo comprobar el recibo.');
      return data?.receipt;
    },
    async commit(intent, context, guard = () => {}, media, branch) {
      if (intent.kind === 'reference') {
        guard();
        if (intent.nativeRevision) return physicalRpc(client, 'rastro_catalog_native_command', {
          p_org: context.organization.id,p_branch: branch,p_command: intent,
        });
        return physicalRpc(client, 'rastro_catalog_reference_command', { p_org: context.organization.id,
          p_field: intent.field, p_label: intent.label, p_active: intent.active, p_revision: intent.referenceRevision, p_event: intent.eventId });
      }
      if (intent.kind === 'management') {
        guard();
        if (['patch','price'].includes(intent.action)) return physicalRpc(client, 'rastro_catalog_batch_patch', {
          p_org: context.organization.id, p_branch: branch, p_command: intent,
        });
        return physicalRpc(client, 'rastro_catalog_manage', { p_org: context.organization.id, p_branch: branch, p_command: intent });
      }
      if (intent.kind === 'physical') {
        guard();
        return physicalRpc(client, 'rastro_physical_command', { p_org: context.organization.id, p_command: intent });
      }
      if (intent.kind === 'gallery') {
        for (const photo of intent.photos.filter(row => row.variants)) {
          const files = media?.[photo.id];
          if (!files?.original) throw inventoryError('validation', 'Falta el original de la fotografía pendiente.');
          for (const [kind, variant] of Object.entries(photo.variants)) {
            const file = kind === 'original' ? files.original : files[kind]?.blob;
            if (!(file instanceof Blob) || file.size !== variant.bytes || file.type !== variant.mime) {
              throw inventoryError('validation', 'La copia local de la variante está incompleta.');
            }
            guard();
            const bucket = kind === 'export' ? 'product-images' : 'product-media';
            const { error } = await client.storage.from(bucket).upload(variant.path, file, { upsert: false, contentType: variant.mime });
            if (error && !(String(error.statusCode) === '409' || ['Duplicate', 'ResourceAlreadyExists'].includes(error.code))) {
              throw inventoryError(['401', '403'].includes(String(error.statusCode)) ? 'permission' : 'upload',
                'La variante sigue pendiente de carga.');
            }
          }
        }
        guard();
        const { data: session } = await client.auth.getSession();
        if (!session?.session?.access_token) throw inventoryError('session', 'Vuelve a iniciar sesión para sincronizar.');
        const { productId, eventId, identity, image, revision, confirmExport, photos } = intent;
        const command = { productId, eventId, identity, image, revision, confirmExport, photos, branch, confirmed: true };
        const response = await fetch('/api/product-media', { method: 'POST', headers: {
          Authorization: 'Bearer ' + session.session.access_token, 'Content-Type': 'application/json',
        }, body: JSON.stringify({ organization: context.organization.id, command }) });
        const result = await response.json();
        if (!response.ok) throw inventoryError(result.code || 'save', result.message || 'No se pudo confirmar la galería.');
        return result;
      }
      if ((photoOnly && intent.kind !== 'image' && intent.kind !== 'price') || (intent.kind === 'price' && !priceAllowed)) {
        throw inventoryError('permission', 'Esta sesión no tiene permiso para ese cambio de catálogo.');
      }
      const { imageName, records, ...command } = intent;
      const organization = context.organization.id;
      if (command.kind === 'image') {
        const file = command.value;
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (![137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte)) {
          throw inventoryError('validation', 'El archivo no contiene una fotografía PNG válida.');
        }
        if (typeof createImageBitmap === 'function') {
          const bitmap = await createImageBitmap(file).catch(() => { throw inventoryError('validation', 'La fotografía PNG no se puede abrir.'); });
          bitmap.close();
        }
        const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
        const digest = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
        const path = organization + '/products/rastro/' + command.eventId + '/' + digest + '/' + imageName;
        guard();
        const { error } = await client.storage.from('product-images').upload(path, file, { upsert: false, contentType: 'image/png' });
        if (error && !['409', 'Duplicate', 'ResourceAlreadyExists'].includes(String(error.statusCode || error.code))) {
          throw inventoryError('upload', error.message || 'No se pudo preparar la fotografía.');
        }
        command.value = path;
      }
      guard();
      const { data, error } = await client.rpc('rastro_apply_catalog_command', {
        p_organization: organization, p_intent: { ...command, confirmed: true, records: records.map(({ id, revision }) => ({ id, revision })) },
      });
      if (error) {
        const code = ({ '23505': 'duplicate', '40001': 'conflict', '42501': 'permission', '22023': 'validation' })[error.code] || error.code || 'save';
        throw Object.assign(inventoryError(code, error.message || 'No se recibió confirmación del cambio.'), { status: error.status, remote: true });
      }
      return data;
    },
  };
}

export function catalogIntent(command, detail) {
  if (detail.complete === false && command.kind !== 'fields') {
    throw inventoryError('scope', 'La edición requiere consultar el alcance completo del estilo.');
  }
  const product = detail.products.find(row => row.id === command.productId);
  if (!product) throw inventoryError('not_found', 'La ficha dejó de estar disponible.');
  const reason = String(command.reason || '').trim();
  if (!reason || reason.length > 240) throw inventoryError('validation', 'Escribe un motivo de hasta 240 caracteres.');
  const kind = command.kind;
  const input = command.value;
  let value = input;
  let rows;
  let overwrite = false;
  let event;
  let imageName;
  const sharedPhoto = kind === 'image' && command.imageScope === 'style-color';
  if (kind === 'price') {
    const text = String(input ?? '').trim();
    if (!/^\d{1,12}([.,]\d{1,2})?$/.test(text)) throw inventoryError('validation', 'Escribe un precio válido con hasta dos decimales.');
    value = Number(text.replace(',', '.'));
    const group = legacyRunKey(product);
    if (!group && new Set(detail.products.map(legacyRunKey)).size > 1) {
      throw inventoryError('ambiguous', 'Selecciona una ficha con corrida explícita para actualizar el precio.');
    }
    rows = detail.products.filter(row => legacyRunKey(row) === group);
    overwrite = rows.some(row => Number(row.precio) > 0 && Number(row.precio) !== value);
    event = 'PriceConfirmed';
  } else if (kind === 'image') {
    if (!(input instanceof Blob) || input.type !== 'image/png' || input.size < 8 || input.size > 102400) {
      throw inventoryError('validation', 'La fotografía debe ser PNG de hasta 100 KB.');
    }
    if (sharedPhoto) rows = detail.products.filter(row => lookup(row) === lookup(product));
    else rows = isDynamicType(productCategory(product)) ? [product] :
      detail.products.filter(row => !isDynamicType(productCategory(row)) && lookup(row) === lookup(product));
    overwrite = rows.some(row => row.imagen);
    event = 'ImageAttached';
    const part = value => search().normalize(value).replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '');
    imageName = part(product.estilo) + '-' + part(colorKey(product.color)) + '.png';
  } else if (kind === 'style') {
    value = String(input || '').trim().toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9 -]{0,39}$/.test(value) || styleKey(value) === styleKey(product.estilo)) {
      throw inventoryError('validation', 'Escribe un código de estilo diferente y válido.');
    }
    rows = detail.products;
    if (rows.some(row => row.registry?.length || row.source_system === 'saz_precargado')) {
      throw inventoryError('saz_identity', 'El estilo tiene una relación SAZ. Confirma la identidad en conciliación antes de corregirlo.');
    }
    event = 'CatalogProductUpdated';
  } else if (kind === 'fields') {
    const fields = Object.entries(input || {});
    if (!fields.length || fields.some(([key, entry]) => !Object.hasOwn(EDIT_FIELDS, key) || typeof entry !== 'string' || entry.length > 160)) {
      throw inventoryError('validation', 'Revisa los campos que deseas guardar.');
    }
    value = Object.fromEntries(fields.map(([key, entry]) => [key, entry.trim()]));
    rows = [product];
    event = 'CatalogProductUpdated';
  } else throw inventoryError('validation', 'Operación de catálogo desconocida.');
  const changedFields = kind === 'fields' ? Object.keys(value) : [{ price: 'precio', image: 'imagen', style: 'estilo' }[kind]];
  return {
    kind, event, value, reason, productId: product.id, style: detail.estilo, imageName,
    ...(sharedPhoto && { imageScope: 'style-color' }),
    overwrite, records: rows.map(row => ({
      id: row.id, revision: row.updated_at, estilo: row.estilo, color: row.color, corrida: row.corrida,
      previous: Object.fromEntries(changedFields.map(field => [field, row[field] ?? ''])),
    })),
  };
}

export function createInventoryRepository({ source, traceSource, context, isOnline, writer, outbox, diagnostics, onChange = () => {}, now = Date.now }) {
  const cache = new Map();
  const photos = new Map();
  const reads = new Map();
  const writes = new Map();
  const retention = 30_000;
  let closed = false;
  const online = () => context.demo || isOnline();
  let resuming;
  let demoMediaOffline = false;
  const mediaOnline = () => context.demo ? !demoMediaOffline && globalThis.navigator?.onLine !== false : isOnline();
  const photoEditable = Boolean(writer && !writer.galleryOnly && !writer.physicalOnly && context.canOperate);
  const physicalEditable = Boolean(writer?.physicalAllowed && context.canOperate);
  const galleryEditable = Boolean(writer?.galleryAllowed && context.canOperate);
  const editable = photoEditable && !writer.photoOnly;
  const priceSuggestions = new Map();
  const priceEditable = context.demo ? Boolean(writer?.priceAllowed && context.canOperate)
    : photoEditable && (writer.priceAllowed ?? editable);
  const catalogDraftAllowed = Boolean(outbox && !context.scoped && ['admin','editor'].includes(context.role));
  const managementEditable = Boolean(writer?.managementAllowed && context.canOperate);
  const mayEdit = kind => ['management', 'reference'].includes(kind) ? managementEditable : kind === 'physical' ? physicalEditable : kind === 'gallery' ? galleryEditable : kind === 'image' ? photoEditable : kind === 'price' ? priceEditable : editable;
  const hasExcelOrder = branch => Boolean(source.listExcel && !context.scoped && !context.managed &&
    context.branches.some(entry => entry.id === branch && entry.code === 'NUEVO_LEON'));
  const revision = () => { if (closed) throw inventoryError('session', 'La sesión de inventario terminó.'); };

  function invalidate(clear = false) {
    for (const { controller } of reads.values()) controller.abort();
    reads.clear();
    source.clearExcelMatches?.();
    if (clear) { cache.clear(); photos.clear(); }
    else for (const entry of cache.values()) entry.at = 0;
  }

  function invalidateProducts(intent) {
    if (intent.kind === 'physical') { invalidate(); return; }
    if (!['price', 'image', 'gallery'].includes(intent.kind)) { invalidate(true); return; }
    const affected = new Set(intent.records.map(row => row.id));
    if (intent.kind === 'price') source.clearExcelMatches?.();
    const priceSensitive = filters => filters.order.startsWith('precio:') || filters.minPrice !== '' || filters.maxPrice !== '';
    for (const [key, entry] of cache) {
      const [type, scope] = JSON.parse(key);
      const rows = type === 'list' ? entry.value.rows : type === 'detail' || type === 'scan' ? entry.value?.products :
        type === 'barcode' ? entry.value : [];
      if ((type === 'media-cards' && scope.some(id => affected.has(id))) || (['detail', 'photo-scope', 'gallery'].includes(type) && affected.has(scope)) || rows?.some(row => affected.has(row.id)) ||
        (intent.kind === 'price' && ['list', 'total'].includes(type) && priceSensitive(scope))) cache.delete(key);
    }
    for (const [key, entry] of reads) {
      const [type] = JSON.parse(key);
      if (['detail', 'list', 'gallery', 'media-cards', 'barcode', 'scan'].includes(type) || (type === 'total' && intent.kind === 'price')) { entry.controller.abort(); reads.delete(key); }
    }
  }

  function get(key, fetch, signal, maxAge = Infinity, bank = cache) {
    revision();
    if (signal?.aborted) return Promise.reject(signal.reason);
    let saved = bank.get(key);
    if (saved && now() >= saved.expiresAt) {
      bank.delete(key);
      saved = undefined;
    }
    if (!online()) return saved ? Promise.resolve(saved.value) : Promise.reject(inventoryError('offline', 'Sin conexión. Esta consulta aún no se ha abierto en la sesión.'));
    if (saved && now() - saved.at < retention) return Promise.resolve(saved.value);
    let pending = reads.get(key);
    if (!pending) {
      const controller = new AbortController();
      const expiresAt = now() + maxAge;
      pending = { controller, consumers: 0 };
      pending.task = Promise.resolve().then(() => {
        controller.signal.throwIfAborted();
        return fetch(controller.signal);
      }).then(value => {
        controller.signal.throwIfAborted();
        bank.set(key, { value, at: now(), expiresAt });
        if (bank.size > (bank === photos ? 100 : 32)) bank.delete(bank.keys().next().value);
        return value;
      }).finally(() => { if (reads.get(key) === pending) reads.delete(key); });
      reads.set(key, pending);
    }
    pending.consumers++;
    return new Promise((resolve, reject) => {
      const release = () => {
        signal?.removeEventListener('abort', abort);
        pending.consumers--;
        if (!pending.consumers && reads.get(key) === pending) {
          pending.controller.abort();
          reads.delete(key);
        }
      };
      const abort = () => { release(); reject(signal.reason); };
      signal?.addEventListener('abort', abort, { once: true });
      pending.task.then(value => {
        if (signal?.aborted) return;
        release();
        resolve(value);
      }, error => {
        if (signal?.aborted) return;
        release();
        reject(error);
      });
    });
  }

  const safeBranch = (requested = 'all') => requested === 'all' || context.branches.some(branch => branch.id === requested) ? requested : null;
  const deniedBranch = () => Promise.reject(inventoryError('branch', 'La sucursal seleccionada no está disponible en esta sesión.'));
  const detailPage = (id, signal, cursor = null) =>
    get(JSON.stringify(['detail', id, cursor]), abort => source.detail(id, abort, cursor), signal);

  function listRequest(options) {
    const { cursor = null, count = 0, mode = 'catalog', offset = 0, searchMatch, searchStyles } = options;
    const pageSize = INVENTORY_PAGE_SIZES.includes(options.pageSize) ? options.pageSize : PAGE_SIZE;
    const filters = normalizeFilters(options.filters);
    const location = locationSearch(filters.query);
    if (location) Object.assign(filters, location);
    const spec = fieldsForQuery(location ? '' : filters.query, { sizes: true });
    const branch = safeBranch(options.branch);
    const useExcel = filters.order === EXCEL_ORDER.id && spec.mode === 'browse' && hasExcelOrder(branch);
    if (filters.order === EXCEL_ORDER.id && !useExcel) filters.order = defaultFilters.order;
    const suggestions = mode === 'suggestions' && spec.mode !== 'browse';
    const cap = suggestions ? MAX_RESULTS : Infinity;
    const remaining = Math.min(pageSize, cap - count);
    const cursorMatch = cursor?.match;
    const input = { filters, spec, branch, cursor, limit: remaining + 1, mode, offset,
      searchMatch: searchMatch || cursorMatch, searchStyles: searchStyles || cursor?.styles };
    return { input, suggestions, cap, remaining, useExcel, count,
      key: JSON.stringify(['list', filters, branch, cursor, count, mode, pageSize, offset, searchMatch, searchStyles]) };
  }

  return {
    editable, photoEditable, priceEditable, galleryEditable, physicalEditable, hasExcelOrder, organization: context.organization.id,
    managementEditable, catalogDraftAllowed,
    suggestPrice(id, price) { priceSuggestions.clear(); priceSuggestions.set(id, price); },
    suggestedPrice: id => priceSuggestions.get(id),
    managementReady(signal) {
      return managementEditable && source.managementReady
        ? get(JSON.stringify(['management-ready']), source.managementReady, signal, 60_000) : Promise.resolve(false);
    },
    bulkCatalogReady(signal) {
      return managementEditable && source.bulkCatalogReady
        ? get(JSON.stringify(['bulk-ready']), abort => source.bulkCatalogReady(abort), signal, 60_000) : Promise.resolve(false);
    },
    catalogRows(selection, signal) { return source.catalogRows(selection, signal); },
    catalogPhotoPage: managementEditable && !context.scoped && source.catalogPhotoRows
      ? async (after, signal) => {
        const records = await source.catalogPhotoRows(after, signal);
        const rows = records.slice(0, 100);
        return { rows, next: records.length > rows.length ? rows.at(-1).id : null };
      } : undefined,
    catalogInactive(query, after, signal) { return source.catalogInactive(query, after, signal); },
    catalogNative(kind, branch, prefix, after, signal) {
      return source.catalogNative(kind,branch,prefix,after,signal);
    },
    catalogReferences(field, prefix, after, all, signal) { return source.catalogReferences?.(field, prefix, after, all, signal) || Promise.resolve([]); },
    catalogRuns(signal) {
      return get(JSON.stringify(['catalog-runs']), source.catalogRuns, signal, 60_000);
    },
    catalogSeed(id, signal) {
      return get(JSON.stringify(['catalog-seed', id]), abort => source.catalogSeed(id, abort), signal, 30_000);
    },
    barcodeMatch(code, signal) {
      return source.barcodeMatch ? get(JSON.stringify(['barcode', code]), abort => source.barcodeMatch(code, abort), signal, 30_000) : Promise.resolve([]);
    },
    saveCatalogDraft(key, branch, values) {
      revision();
      if (!catalogDraftAllowed || !safeBranch(branch) || branch === 'all') throw inventoryError('permission', 'Selecciona una sucursal autorizada para guardar el borrador.');
      return outbox.saveDraft(branch + ':' + key, { ...values, draftOrigin:branch, draftKey:key });
    },
    catalogDrafts: () => outbox?.drafts() || Promise.resolve([]),
    catalogDraft: (key, branch) => outbox?.draft(branch + ':' + key),
    clearCatalogDraft: (key, branch) => outbox?.removeDraft(branch + ':' + key),
    physicalReady(signal) {
      return source.physicalReady ? get(JSON.stringify(['physical-ready']), source.physicalReady, signal) : Promise.resolve(false);
    },
    physicalFacts(id, branch, signal) {
      if (!safeBranch(branch)) return deniedBranch();
      return get(JSON.stringify(['physical-facts', id, branch]), abort => source.physicalFacts(id, branch, abort), signal);
    },
    physicalChoices(branch, signal) {
      if (!safeBranch(branch) || branch === 'all') return Promise.resolve([]);
      return get(JSON.stringify(['physical-choices', branch]), abort => source.physicalChoices(branch, abort), signal);
    },
    physicalCards(ids, branch, filters, signal) {
      if (!safeBranch(branch) || !source.physicalCards || !ids.length) return Promise.resolve([]);
      const selected = Object.fromEntries(locationFields.filter(([key]) => filters[key]).map(([key]) => [key, locationKey(filters[key])]));
      return get(JSON.stringify(['physical-cards', ids, branch, selected]), abort => source.physicalCards(ids, branch, selected, abort), signal);
    },
    gallery(id, signal) {
      if (!source.gallery) return Promise.resolve(null);
      return get(JSON.stringify(['gallery', id]), abort => source.gallery(id, abort), signal);
    },
    mediaCards(ids, signal) {
      if (!source.mediaCards || !ids.length) return Promise.resolve(new Map());
      const scope = [...new Set(ids)];
      return get(JSON.stringify(['media-cards', scope]), async abort => new Map(
        (await source.mediaCards(scope, abort) || []).map(row => [row.id, row])), signal);
    },
    demoMediaOffline: () => demoMediaOffline,
    setDemoMediaOffline(value) { if (context.demo) demoMediaOffline = value; },
    resumePendingCatalogChanges() {
      if (resuming || !outbox || !mediaOnline() || !(galleryEditable || physicalEditable || managementEditable) || closed) return resuming;
      resuming = outbox.list().then(async rows => {
        for (const row of rows) {
          if (closed || !mediaOnline()) break;
          if (['gallery', 'physical', 'management', 'reference'].includes(row.intent.kind) && mayEdit(row.intent.kind) && row.state !== 'review') await this.retryChange(row.intent.eventId).catch(() => {});
        }
      }).finally(() => { resuming = null; });
      return resuming;
    },
    releaseBlocked: () => writes.size > 0,
    invalidateCatalogChange({ kind, ids }) {
      if (!['price', 'image', 'gallery', 'physical'].includes(kind) || !Array.isArray(ids) || !ids.length || ids.length > MAX_EDIT_RECORDS ||
        !ids.every(id => typeof id === 'string')) return false;
      invalidateProducts({ kind, records: ids.map(id => ({ id })) });
      return true;
    },
    refreshExcelOrder() { source.clearExcelOrder?.(); },
    hasTrace: Boolean(traceSource),
    trace(ids, branch, signal) {
      if (!traceSource) return Promise.resolve([]);
      const selected = safeBranch(branch);
      if (!selected) return deniedBranch();
      return get(JSON.stringify(['trace', ids, selected]), abort => traceSource.trace(ids, selected, abort), signal);
    },
    invalidate,
    close() { closed = true; invalidate(true); writes.clear(); },
    peekList(options) {
      const saved = cache.get(listRequest(options).key);
      return saved?.expiresAt > now() ? { data: saved.value, fresh: now() - saved.at < retention } : null;
    },
    total(options, data, signal) {
      const { input, useExcel } = listRequest(options);
      if (data.suggestions || data.wait || !input.branch || !source.count) return Promise.resolve(null);
      const key = JSON.stringify(['total', input.filters, input.branch, data.searchMatch, data.searchStyles]);
      return get(key, abort => useExcel && source.countExcel ? source.countExcel(input, abort) :
        source.count(input, data.searchMatch === 'text' ? undefined : data.searchMatch, data.searchStyles || [], abort), signal);
    },
    list(options, signal) {
      const { input, suggestions, cap, remaining, useExcel, key, count } = listRequest(options);
      const { filters, spec, branch } = input;
      if (!branch) return deniedBranch();
      if (spec.wait) return Promise.resolve({ rows: [], wait: spec.message });
      if (filters.size && !dynamicSizeKey(filters.size)) return Promise.resolve({ rows: [], wait: 'Escribe una talla válida.' });
      if (remaining <= 0) return Promise.resolve({ rows: [], next: null });
      return get(key, async abort => {
        const branches = context.branches.filter(entry => branch === 'all' || entry.id === branch);
        if (!branches.length) return { rows: [], next: null, capped: false };
        const readStats = { requests: 0, networkMs: 0 };
        listReadStats.set(abort, readStats);
        const read = async () => useExcel ? source.listExcel(input, abort) : { rows: await source.list(input, abort) };
        let result;
        try { result = await (diagnostics ? diagnostics.observe('search', read) : read()); }
        finally { listReadStats.delete(abort); }
        const { rows: data, ordered } = result;
        const page = data.slice(0, remaining);
        const last = page.at(-1);
        const more = data.length > remaining;
        const capped = more && count + remaining >= cap;
        const next = more && !capped ? ordered ? { position: last.excelPosition } : { id: last.id, value: last[(useExcel ? defaultFilters.order : filters.order).split(':')[0]],
          ...(last.searchMatch && { match: last.searchMatch }), ...(last.searchStyles && { styles: last.searchStyles }) } : null;
        return {
          rows: page.map(row => listItem(row, branches, dynamicSizeKey(filters.size) || spec.globalSize ||
            (last?.searchMatch === 'size' ? spec.sizeFallback : ''))), next,
          capped, suggestions, ordered, readStats, searchMatch: last?.searchMatch || (spec.mode === 'browse' ? null : 'text'), searchStyles: last?.searchStyles,
        };
      }, signal);
    },
    labelFacts(ids, signal) {
      revision();
      if (!online()) return Promise.reject(inventoryError('offline', 'Conéctate para revisar las fichas del recorrido.'));
      return ids.length ? source.labelFacts([...new Set(ids)], signal) : Promise.resolve(new Map());
    },
    captureLookup(value, signal) {
      const style = styleKey(value);
      const spec = fieldsForQuery(style);
      if (!style || spec.wait) return Promise.resolve({ products: [], complete: !spec.wait, runs: [] });
      const keys = [...new Set([...identitySpellings(value), style])];
      return get(JSON.stringify(['scan', style]), abort => source.captureLookup(style, keys, abort), signal);
    },
    shoeRuns(lines, signal, size) {
      if (!source.shoeRuns) return Promise.resolve([]);
      const keys = [...lines].sort();
      return get(JSON.stringify(['shoeRuns', keys, size]), abort => source.shoeRuns(keys, abort, size), signal);
    },
    detail: detailPage,
    async reviewPhotoScope(id, signal, refresh = false) {
      revision();
      if (!photoEditable) throw inventoryError('permission', 'Se requieren permisos de catálogo para guardar fotos.');
      const key = JSON.stringify(['photo-scope', id]);
      if (refresh) cache.delete(key);
      const products = await get(key, abort => source.reviewPhotoScope(id, abort), signal);
      const anchor = products.find(product => product.id === id);
      if (products.length > MAX_EDIT_RECORDS) throw inventoryError('scope', 'El estilo y color superan 120 fichas. Solicita una revisión de catálogo.');
      if (!anchor) throw inventoryError('not_found', 'La ficha dejó de estar disponible.');
      return { id, estilo: anchor.estilo, products, complete: true };
    },
    async editScope(detail, signal, kind) {
      revision();
      if (!mayEdit(kind)) throw inventoryError('permission', 'La sesión solo puede consultar el catálogo.');
      if (detail.complete !== false) return detail;
      const first = await detailPage(detail.id, signal);
      if (!first) throw inventoryError('not_found', 'La ficha dejó de estar disponible.');
      const products = [...first.products];
      let next = first.next;
      while (next && products.length < MAX_EDIT_RECORDS) {
        const following = await detailPage(detail.id, signal, next);
        if (!following) throw inventoryError('scope', 'El alcance cambió. Vuelve a abrir la ficha.');
        products.push(...following.products);
        next = following.next;
      }
      if (next || products.length > MAX_EDIT_RECORDS) {
        throw inventoryError('scope', 'El estilo supera 120 fichas físicas. Requiere revisión para editar el grupo.');
      }
      if (new Set(products.map(row => row.id)).size !== products.length) {
        throw inventoryError('scope', 'El alcance cambió. Vuelve a abrir la ficha.');
      }
      return { ...first, products, next: null, complete: true };
    },
    history(ids, branch, signal) {
      const selected = safeBranch(branch);
      if (!selected) return deniedBranch();
      if (!ids.length) return Promise.resolve([]);
      return get(JSON.stringify(['history', ids, selected]), abort => source.history(ids, selected, abort), signal);
    },
    photo(path, signal, refresh = false) {
      const key = JSON.stringify(['photo', path]);
      if (refresh) photos.delete(key);
      return get(key, async abort => {
        const expiresAt = now() + PHOTO_CACHE_MS;
        const read = () => source.photo(path, abort);
        return { url: await (diagnostics ? diagnostics.observe('storage', read) : read()), expiresAt };
      }, signal, PHOTO_CACHE_MS, photos);
    },
    preview(command, detail) {
      revision();
      if (!mayEdit(command.kind)) throw inventoryError('permission', 'La sesión solo puede consultar el catálogo.');
      return { ...catalogIntent(command, detail), eventId: crypto.randomUUID() };
    },
    pendingChanges() {
      revision();
      return outbox ? outbox.list() : Promise.resolve([]);
    },
    discardChange(id) {
      revision();
      if (writes.has(id)) throw inventoryError('confirmation', 'Espera a que termine el envío.');
      return outbox?.remove(id);
    },
    async retryChange(id) {
      revision();
      const entry = (await outbox?.list())?.find(row => row.intent.eventId === id);
      if (!entry || entry.state === 'review') throw inventoryError('conflict', 'Revisa y vuelve a confirmar el cambio en la ficha.');
      if (!mayEdit(entry.intent.kind) || !safeBranch(entry.branch)) {
        await outbox.mark(id, 'review');
        throw inventoryError('permission', 'Tu cuenta ya no tiene acceso al cambio.');
      }
      return this.commit(entry.intent, true, entry.branch, entry.media);
    },
    commit(intent, confirmed, branch = 'all', media) {
      revision();
      if (!mayEdit(intent.kind) || !safeBranch(branch)) return Promise.reject(inventoryError('permission', 'La edición requiere permisos.'));
      if ((intent.kind === 'physical' && (branch === 'all' || branch !== intent.branch)) || (intent.kind === 'management' && branch === 'all')) return deniedBranch();
      if (!confirmed) return Promise.reject(inventoryError('confirmation', 'Confirma el alcance antes de guardar.'));
      if (writes.has(intent.eventId)) return writes.get(intent.eventId);
      const persist = outbox && ['image', 'price', 'fields', 'style', 'gallery', 'physical', 'management', 'reference'].includes(intent.kind);
      const id = intent.eventId;
      const promise = (async () => {
        let entry;
        if (persist) {
          try { entry = await outbox.keep(intent, branch, media); }
          catch { throw inventoryError('local_storage', 'No se pudo guardar el cambio en este dispositivo. Libera espacio y vuelve a intentarlo.'); }
        }
        try {
          revision();
          if (entry?.state === 'review') throw inventoryError('conflict', 'Revisa la ficha antes de guardar.');
          if (!(['gallery', 'physical', 'management', 'reference'].includes(intent.kind) ? mediaOnline() : online())) throw inventoryError('offline', 'Sin conexión.');
          let receipt;
          if (entry) {
            await writer.authorize?.(context);
            revision();
            await outbox.attempt(id);
            if (entry.attempts) receipt = await writer.receipt?.(intent, context);
          }
          revision();
          const send = () => writer.commit(intent, context, revision, entry?.media || media, branch);
          receipt ||= await (diagnostics ? diagnostics.observe(['image', 'gallery'].includes(intent.kind) ? 'storage' : 'catalog', send) : send());
          if (receipt?.eventId !== id || receipt.event !== intent.event || receipt.updated !== intent.records.length) {
            throw inventoryError('receipt', 'El servidor no confirmó el cambio.');
          }
          if (entry) {
            const remove = () => outbox.remove(id);
            await (diagnostics ? diagnostics.observe('storage', remove) : remove()).catch(() => {});
          }
          if (!closed) {
            invalidateProducts(intent);
            onChange(receipt, { kind: intent.kind, ids: intent.records.map(row => row.id) });
          }
          return receipt;
        } catch (error) {
          if (!entry) throw error;
          if (['conflict', 'permission', 'validation', 'duplicate', 'demo_session'].includes(error.code)) {
            await outbox.mark(id, 'review');
            throw error;
          }
          throw inventoryError('catalog_pending', ['image', 'gallery'].includes(intent.kind)
            ? 'La foto quedó guardada en este dispositivo. Puedes enviarla desde Cambios pendientes.'
            : 'El cambio quedó guardado en este dispositivo. Puedes enviarlo desde Cambios pendientes.');
        }
      })().finally(() => writes.delete(id));
      writes.set(id, promise);
      return promise;
    },
  };
}
