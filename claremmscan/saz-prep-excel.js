'use strict';

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ClaremmSazPrepExcel = api;
}(typeof window !== 'undefined' ? window : globalThis, function () {
  const DEFAULT_TEMPORADA = 'CLAREMM 26';
  const DEFAULT_DEPARTAMENTO = 'CALZADO';
  const INVENTORY_SHEET = 'Inventario';
  const RESUMEN_SHEET = 'Resumen Inventario';
  const FIXED_HEADERS = Object.freeze([
    'Estilo',
    'Color',
    'Precio de venta',
    'Marca',
    'Proveedor',
    'Temporada',
    'Sublinea',
    'Departamento',
    'Clasificacion',
    'Linea',
    'Corrida de tallas',
    'Material/Acabado',
    'Suela',
    'Plantillas',
    'Tacon',
    'Forro',
    'Catalogo',
    'Status',
    'Observaciones',
    'Costo',
  ]);
  const SIZE_HEADERS = Object.freeze((() => {
    const sizes = [];
    for (let size = 10; size <= 31 + 1e-9; size += 0.5) sizes.push(size.toFixed(1));
    return sizes;
  })());
  const INVENTORY_HEADERS = Object.freeze([...FIXED_HEADERS, ...SIZE_HEADERS, 'Total Existencia']);
  const RESUMEN_HEADERS = Object.freeze(['Marca', 'Línea', 'Sublínea', 'Modelos / Estilos', 'Total Pares en Existencia']);
  const TEXT_FILL = Object.freeze([
    'marca', 'proveedor', 'temporada', 'sublinea', 'departamento', 'clasificacion',
    'linea', 'corrida', 'acabado', 'suela', 'plantilla', 'tacon', 'forro', 'catalogo',
  ]);

  function text(value) {
    return String(value ?? '').trim();
  }

  function normalize(value) {
    return text(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ');
  }

  function compactEstilo(value) {
    return normalize(value).replace(/\s+/g, '').replace(/^0+(?=\d)/, '');
  }

  function colorKey(value) {
    const color = normalize(value);
    return ({'NB':'NEGRO BLANCO','N/B':'NEGRO BLANCO','BN':'BLANCO NEGRO','B/N':'BLANCO NEGRO','FUCSIA':'FIUSHA','FUCHSIA':'FIUSHA'})[color] || color;
  }

  function fichaKey(estilo, color) {
    return `${compactEstilo(estilo)}|${colorKey(color)}`;
  }

  function isJuarezBranch(name) {
    const value = normalize(name).replace(/_/g, ' ');
    if (!value) return false;
    if (value === 'MATRIZ') return true;
    return value.includes('JUAREZ');
  }

  function sizeKey(value) {
    const raw = normalize(value).replace(',', '.');
    return /^\d+(?:\.\d+)?$/.test(raw) ? String(Number(raw)).replace(/^(\d+)$/, '$1.0') : raw;
  }

  function inventoryHeaders(rows) {
    const sizes = new Set(SIZE_HEADERS);
    for (const row of rows) for (const size of Object.keys(row.qtyBySize || {})) if (size) sizes.add(sizeKey(size));
    return [...FIXED_HEADERS, ...[...sizes].sort((a, b) => a.localeCompare(b, 'es', { numeric: true })), 'Total Existencia'];
  }

  function moneyCell(value) {
    const number = Number(value);
    return number > 0 ? `$${number.toFixed(2)}` : '';
  }

  function todayNote(date = new Date()) {
    const valid = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
    const dd = String(valid.getDate()).padStart(2, '0');
    const mm = String(valid.getMonth() + 1).padStart(2, '0');
    const yy = String(valid.getFullYear()).slice(-2);
    return `${dd}/${mm}/${yy}`;
  }

  function addSizeQty(qtyBySize, size, quantity) {
    const key = sizeKey(size);
    const qty = Math.trunc(Number(quantity) || 0);
    if (!key || qty <= 0) return qtyBySize;
    qtyBySize[key] = (qtyBySize[key] || 0) + qty;
    return qtyBySize;
  }

  function mergeQtyBySize(primary, secondary) {
    const out = { ...(primary || {}) };
    for (const [size, quantity] of Object.entries(secondary || {})) {
      const key = sizeKey(size);
      const qty = Math.trunc(Number(quantity) || 0);
      if (!key || qty <= 0) continue;
      out[key] = Math.max(Number(out[key] || 0), qty);
    }
    return out;
  }

  function sumQtyBySize(primary, secondary) {
    const out = { ...(primary || {}) };
    for (const [size, quantity] of Object.entries(secondary || {})) {
      const key = sizeKey(size);
      const qty = Math.trunc(Number(quantity) || 0);
      if (!key || qty <= 0) continue;
      out[key] = (Number(out[key] || 0) || 0) + qty;
    }
    return out;
  }

  function fichaRank(row) {
    return (Number(row?.precio) > 0 ? 1000 : 0)
      + (typeof row?.imagen === 'string' && text(row.imagen) ? 400 : 0)
      + (Number(row?.pares) || pairsFromSizes(row?.qtyBySize) || 0)
      + (text(row?.ficha_id) ? 10 : 0);
  }

  function absorbFichaRow(target, source, qtyMode = 'sum') {
    const next = target || { ...source, qtyBySize: { ...(source?.qtyBySize || {}) } };
    if (!target) {
      next.pares = pairsFromSizes(next.qtyBySize);
      return next;
    }
    next.qtyBySize = qtyMode === 'max'
      ? mergeQtyBySize(next.qtyBySize, source?.qtyBySize)
      : sumQtyBySize(next.qtyBySize, source?.qtyBySize);
    next.pares = pairsFromSizes(next.qtyBySize);
    if (!(Number(next.precio) > 0) && Number(source?.precio) > 0) next.precio = source.precio;
    if (!(typeof next.imagen === 'string' && text(next.imagen)) && typeof source?.imagen === 'string' && text(source.imagen)) next.imagen = source.imagen;
    if (!text(next.ficha_id) && text(source?.ficha_id)) next.ficha_id = source.ficha_id;
    else if (fichaRank(source) > fichaRank(next) && text(source?.ficha_id)) next.ficha_id = source.ficha_id;
    for (const field of TEXT_FILL) if (!text(next[field]) && text(source?.[field])) next[field] = text(source[field]);
    if (!text(next.linea) && text(source?.tipo)) next.linea = text(source.tipo);
    if (!text(next.acabado) && text(source?.material)) next.acabado = text(source.material);
    next.sin_imagen = Boolean(next.sin_imagen) && Boolean(source?.sin_imagen);
    next.sin_precio = Boolean(next.sin_precio) && Boolean(source?.sin_precio);
    if (Number(next.precio) > 0) next.sin_precio = false;
    if ((typeof next.imagen === 'string' && text(next.imagen)) || next.sin_imagen === false) {
      if (typeof next.imagen === 'string' && text(next.imagen)) next.sin_imagen = false;
    }
    return next;
  }

  function collapseFichaRows(rows, qtyMode = 'sum') {
    const byKey = new Map();
    for (const row of rows || []) {
      const key = fichaKey(row.estilo, row.color);
      byKey.set(key, absorbFichaRow(byKey.get(key), row, qtyMode));
    }
    return [...byKey.values()].map(row => ({
      ...row,
      pares: pairsFromSizes(row.qtyBySize),
      sin_precio: Boolean(row.sin_precio) && !(Number(row.precio) > 0),
      sin_imagen: Boolean(row.sin_imagen) && !(typeof row.imagen === 'string' && text(row.imagen)),
    }));
  }

  function pairsFromSizes(qtyBySize) {
    return Object.values(qtyBySize || {}).reduce((sum, quantity) => sum + Math.trunc(Number(quantity) || 0), 0);
  }

  function toInventoryRow(row, note, sizes = inventoryHeaders([row || {}]).slice(FIXED_HEADERS.length, -1)) {
    const qtyBySize = sumQtyBySize({}, row?.qtyBySize);
    const observaciones = text(row?.observaciones) || note || '';
    const sheetRow = {
      Estilo: text(row?.estilo),
      Color: text(row?.color),
      'Precio de venta': moneyCell(row?.precio),
      Marca: text(row?.marca),
      Proveedor: text(row?.proveedor),
      Temporada: text(row?.temporada) || DEFAULT_TEMPORADA,
      Sublinea: text(row?.sublinea),
      Departamento: text(row?.departamento) || DEFAULT_DEPARTAMENTO,
      Clasificacion: text(row?.clasificacion),
      Linea: text(row?.linea || row?.tipo),
      'Corrida de tallas': text(row?.corrida),
      'Material/Acabado': text(row?.acabado || row?.material),
      Suela: text(row?.suela),
      Plantillas: text(row?.plantilla || row?.plantillas),
      Tacon: text(row?.tacon),
      Forro: text(row?.forro),
      Catalogo: text(row?.catalogo),
      Status: row?.status == null || row?.status === '' ? 1 : row.status,
      Observaciones: observaciones,
      Costo: moneyCell(row?.costo),
    };
    let total = 0;
    for (const size of sizes) {
      const qty = Math.trunc(Number(qtyBySize[size] || 0));
      sheetRow[size] = qty > 0 ? qty : '';
      total += qty;
    }
    sheetRow['Total Existencia'] = total;
    return sheetRow;
  }

  function canPrepareNewFicha(products, registeredIds, canonical) {
    return !products.some(product => /^(PENDIENTE EN SAZ|PRECARGADO SIN STOCK)$/i.test(String(product.estado || ''))
      || !/PENDIENTE DE SAZ/i.test(String(product.estado || '')) && (registeredIds.has(product.id)
        || product.source_system === 'saz_precargado' || /CARGADO EN SAZ|REGISTRADO EN SAZ|PRECARGADO EN SAZ/i.test(String(product.estado || ''))))
      && (!String(canonical?.imagen || '').trim() || !(Number(canonical?.precio) > 0));
  }

  function toInventoryRows(rows, date) {
    const note = todayNote(date);
    const fichas = collapseFichaRows(rows, 'sum');
    const sizes = inventoryHeaders(fichas).slice(FIXED_HEADERS.length, -1);
    return fichas.map(row => toInventoryRow(row, note, sizes));
  }

  function toResumenRows(inventoryRows) {
    const groups = new Map();
    for (const row of inventoryRows || []) {
      const marca = text(row.Marca);
      const linea = text(row.Linea);
      const sublinea = text(row.Sublinea);
      const key = `${normalize(marca)}|${normalize(linea)}|${normalize(sublinea)}`;
      const current = groups.get(key) || {
        Marca: marca,
        'Línea': linea,
        'Sublínea': sublinea,
        'Modelos / Estilos': 0,
        'Total Pares en Existencia': 0,
      };
      current['Modelos / Estilos'] += 1;
      current['Total Pares en Existencia'] += Number(row['Total Existencia'] || 0);
      groups.set(key, current);
    }
    return [...groups.values()].sort((left, right) => {
      const order = [
        normalize(left.Marca).localeCompare(normalize(right.Marca), 'es'),
        normalize(left['Línea']).localeCompare(normalize(right['Línea']), 'es'),
        normalize(left['Sublínea']).localeCompare(normalize(right['Sublínea']), 'es'),
      ];
      return order.find(value => value) || 0;
    });
  }

  function mergeGapRows(catalogRows, localRows, skipKeys) {
    const skip = new Set(skipKeys || []);
    const byKey = new Map();
    for (const row of collapseFichaRows(catalogRows, 'sum')) {
      const key = fichaKey(row.estilo, row.color);
      byKey.set(key, { ...row, qtyBySize: { ...(row.qtyBySize || {}) }, origen: row.origen || 'catalogo' });
    }
    for (const row of collapseFichaRows(localRows, 'sum')) {
      const key = fichaKey(row.estilo, row.color);
      if (skip.has(key)) continue;
      const current = byKey.get(key);
      if (!current) {
        byKey.set(key, { ...row, qtyBySize: { ...(row.qtyBySize || {}) } });
        continue;
      }
      current.origen = 'ambos';
      absorbFichaRow(current, row, 'max');
      current.pares = pairsFromSizes(current.qtyBySize);
      if (!current.sin_imagen && !current.sin_precio) byKey.delete(key);
    }
    return sortPrepRows([...byKey.values()]);
  }

  function prepRank(row) {
    const sinPrecio = Boolean(row?.sin_precio);
    const sinImagen = Boolean(row?.sin_imagen);
    if (sinPrecio && !sinImagen) return 0;
    if (sinPrecio && sinImagen) return 1;
    if (sinImagen) return 2;
    return 3;
  }

  function sortPrepRows(rows) {
    return [...(rows || [])].sort((left, right) => {
      const rank = prepRank(left) - prepRank(right);
      if (rank) return rank;
      return normalize(`${left.estilo} ${left.color}`).localeCompare(normalize(`${right.estilo} ${right.color}`), 'es');
    });
  }

  const TABLE_HEADERS = Object.freeze(['Estilo', 'Color', 'Marca', 'Corrida', 'Precio', 'Pares', 'Imagen', 'Falta', 'Estado SAZ', 'Acciones']);

  function isPrepGap(row) {
    return Boolean(row?.sin_imagen) || Boolean(row?.sin_precio);
  }

  function gapLabel(row) {
    if (row?.sin_precio && row?.sin_imagen) return 'Precio e imagen';
    if (row?.sin_precio) return 'Precio';
    if (row?.sin_imagen) return 'Imagen';
    return '';
  }

  function groupLocalGaps(items, { imageNames, imageNameFor, priceOf } = {}) {
    const names = new Set(imageNames || []);
    const groups = new Map();
    for (const item of items || []) {
      if (!isJuarezBranch(item.sucursal)) continue;
      const key = fichaKey(item.estilo, item.color);
      const current = groups.get(key) || {
        estilo: item.estilo,
        color: item.color,
        marca: item.marca || '',
        linea: item.linea || '',
        acabado: item.material || '',
        corrida: item.corrida || '',
        proveedor: item.proveedor || '',
        precio: 0,
        qtyBySize: {},
        pending: false,
      };
      addSizeQty(current.qtyBySize, item.talla, item.cantidad);
      const price = priceOf ? priceOf(item.precio) : Number(item.precio) || 0;
      if (price > current.precio) current.precio = price;
      if (!item.saz_cargado) current.pending = true;
      if (item.marca) current.marca = item.marca;
      if (item.linea) current.linea = item.linea;
      if (item.material) current.acabado = item.material;
      if (item.corrida) current.corrida = item.corrida;
      groups.set(key, current);
    }
    const rows = [];
    for (const row of groups.values()) {
      if (!row.pending) continue;
      const imageKey = imageNameFor ? imageNameFor(row) : `${normalize(row.estilo).replace(/[^A-Z0-9]+/g, '-')}-${normalize(row.color).replace(/[^A-Z0-9]+/g, '-')}.png`;
      const sin_imagen = !names.has(imageKey);
      const sin_precio = !(row.precio > 0);
      if (!sin_imagen && !sin_precio) continue;
      rows.push({
        ...row,
        pares: pairsFromSizes(row.qtyBySize),
        sin_imagen,
        sin_precio,
        estado_saz: 'Pendiente de SAZ',
        origen: 'escaner',
      });
    }
    return rows;
  }

  function fichaMatchesQuery(ficha, query, scope, planned) {
    if (planned?.wait) return false;
    if (planned?.mode === 'exact-estilo') {
      const compact = compactEstilo(ficha.estilo);
      const keys = planned.keys || [];
      return keys.some(key => compact === compactEstilo(key) || normalize(ficha.estilo) === normalize(key));
    }
    if (planned?.mode === 'prefix-estilo') {
      const prefix = compactEstilo(planned.terms?.[0] || query);
      return Boolean(prefix) && compactEstilo(ficha.estilo).startsWith(prefix);
    }
    const needle = normalize(query);
    if (!needle) return true;
    const haystack = scope === 'style'
      ? normalize(ficha.estilo)
      : normalize([ficha.estilo, ficha.color, ficha.marca, ficha.linea, ficha.corrida, ficha.proveedor].join(' '));
    return needle.split(/\s+/).filter(Boolean).every(term => haystack.includes(term));
  }

  function filterFichas(rows, query, scope, planned) {
    const source = Array.isArray(rows) ? rows : [];
    if (!normalize(query)) return source;
    if (!planned || planned.wait || planned.mode === 'idle' || !planned.ready) return [];
    return source.filter(ficha => fichaMatchesQuery(ficha, query, scope, planned));
  }

  function createSearchIndex() {
    let snapshot = [];
    let entries = [];
    let byCompact = new Map();

    function rebuild(rows) {
      snapshot = Array.isArray(rows) ? rows : [];
      byCompact = new Map();
      const normalizedValues = new Map();
      const normalizedField = value => {
        if (value == null || value === '') return '';
        const previous = normalizedValues.get(value);
        if (previous !== undefined) return previous;
        const normalized = normalize(value);
        normalizedValues.set(value, normalized);
        return normalized;
      };
      entries = snapshot.map(row => {
        const raw = String(row.estilo ?? '');
        const estilo = /^[A-Z0-9-]+$/.test(raw) ? raw : normalize(raw);
        const compact = estilo[0] === '0' || estilo.includes(' ') ? estilo.replace(/\s+/g, '').replace(/^0+(?=\d)/, '') : estilo;
        const haystack = `${estilo} ${normalizedField(row.color)} ${normalizedField(row.marca)} ${normalizedField(row.linea)} ${normalizedField(row.corrida)} ${normalizedField(row.proveedor)}`;
        const entry = { row, estilo, compact, haystack };
        const bucket = byCompact.get(compact);
        if (Array.isArray(bucket)) bucket.push(entry);
        else byCompact.set(compact, bucket ? [bucket, entry] : entry);
        return entry;
      });
      return snapshot.length;
    }

    function lookup(query, scope, planned) {
      if (!normalize(query)) return snapshot;
      if (!planned || planned.wait || planned.mode === 'idle' || !planned.ready) return [];
      if (planned.mode === 'exact-estilo') {
        const keys = new Set((planned.keys || []).map(compactEstilo).filter(Boolean));
        return [...keys].flatMap(key => byCompact.get(key) || []).map(entry => entry.row);
      }
      if (planned.mode === 'prefix-estilo') {
        const prefix = compactEstilo(planned.terms?.[0] || query);
        if (!prefix) return [];
        return entries.filter(entry => entry.compact.startsWith(prefix)).map(entry => entry.row);
      }
      const terms = normalize(query).split(/\s+/).filter(Boolean);
      if (!terms.length) return snapshot;
      return entries.filter(entry => terms.every(term => (scope === 'style' ? entry.estilo : entry.haystack).includes(term))).map(entry => entry.row);
    }

    return { rebuild, lookup, size: () => snapshot.length };
  }

  function toRelationalResult(ficha, branch) {
    const sizes = Object.entries(ficha?.qtyBySize || {})
      .map(([size, quantity]) => ({ size, quantity: Math.trunc(Number(quantity) || 0) }))
      .filter(item => item.quantity > 0)
      .sort((left, right) => Number(left.size) - Number(right.size));
    const pares = Number(ficha?.pares) || pairsFromSizes(ficha?.qtyBySize);
    const juarez = branch && (branch.id || branch.code || branch.name)
      ? branch
      : { id: '', code: 'JUAREZ', name: 'CLAREMM ZAPATERIA JUAREZ' };
    const catalogId = text(ficha?.ficha_id);
    return {
      product: {
        id: catalogId || `local:${fichaKey(ficha?.estilo, ficha?.color)}`,
        estilo: ficha?.estilo || '',
        color: ficha?.color || '',
        marca: ficha?.marca || '',
        proveedor: ficha?.proveedor || '',
        temporada: ficha?.temporada || '',
        sublinea: ficha?.sublinea || '',
        departamento: ficha?.departamento || '',
        clasificacion: ficha?.clasificacion || '',
        linea: ficha?.linea || '',
        corrida: ficha?.corrida || '',
        acabado: ficha?.acabado || '',
        precio: Number(ficha?.precio || 0),
        imagen: typeof ficha?.imagen === 'string' ? ficha.imagen : '',
      },
      branch: juarez,
      branchStocks: [{ branch: juarez, sizes, totalQuantity: pares }],
      sizes,
      totalQuantity: pares,
      sazRegistered: false,
      sazPreloaded: false,
      imageUrl: '',
      notice: catalogId
        ? 'Toca un dato para corregirlo. Igual que al buscar por estilo.'
        : 'Ficha solo local. Inicia sesión para editarla en el catálogo.',
    };
  }

  function applyFichaPatch(rows, patch) {
    if (!patch) return rows || [];
    const key = fichaKey(patch.estilo, patch.color);
    return sortPrepRows((rows || []).map(row => {
      if (fichaKey(row.estilo, row.color) !== key) return row;
      const next = { ...row, qtyBySize: { ...(row.qtyBySize || {}) } };
      if (patch.precio != null && Number(patch.precio) > 0) {
        next.precio = Number(patch.precio);
        next.sin_precio = false;
      }
      if (patch.sin_precio === false) next.sin_precio = false;
      if (patch.sin_imagen === false || patch.imagen) next.sin_imagen = false;
      for (const field of TEXT_FILL) {
        if (text(patch[field])) next[field] = text(patch[field]);
      }
      if (text(patch.acabado || patch.material)) next.acabado = text(patch.acabado || patch.material);
      if (text(patch.ficha_id)) next.ficha_id = text(patch.ficha_id);
      if (typeof patch.imagen === 'string' && text(patch.imagen) && patch.imagen !== 'true') next.imagen = text(patch.imagen);
      if (patch.qtyBySize) next.qtyBySize = mergeQtyBySize(next.qtyBySize, patch.qtyBySize);
      if (patch.talla) addSizeQty(next.qtyBySize, patch.talla, patch.cantidad || 1);
      next.pares = pairsFromSizes(next.qtyBySize);
      return next;
    }).filter(isPrepGap));
  }

  return {
    colorKey,
    inventoryHeaders,
    DEFAULT_TEMPORADA,
    DEFAULT_DEPARTAMENTO,
    INVENTORY_SHEET,
    RESUMEN_SHEET,
    FIXED_HEADERS,
    SIZE_HEADERS,
    INVENTORY_HEADERS,
    RESUMEN_HEADERS,
    TABLE_HEADERS,
    fichaKey,
    isJuarezBranch,
    sizeKey,
    addSizeQty,
    mergeQtyBySize,
    sumQtyBySize,
    collapseFichaRows,
    pairsFromSizes,
    todayNote,
    toInventoryRow,
    canPrepareNewFicha,
    toInventoryRows,
    toResumenRows,
    mergeGapRows,
    prepRank,
    sortPrepRows,
    isPrepGap,
    gapLabel,
    groupLocalGaps,
    fichaMatchesQuery,
    filterFichas,
    createSearchIndex,
    toRelationalResult,
    applyFichaPatch,
  };
}));
