import {
  EDIT_FIELDS, LOADED_SAZ, PAGE_SIZE, PENDING_SAZ, colorKey, fieldsForQuery, listItem, lookup, normalizeFilters,
  runStyleKey, sizeKey, styleKey, legacyRunKey,
} from './inventory-domain.mjs';

const BASE_COLUMNS = 'id,estilo,color,marca,linea,sublinea,corrida,precio,estado,source_system,imagen,codigo_barras,updated_at';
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
const sizeSpellings = size => {
  const number = Number(size);
  return [...new Set([String(number), size, size + '0', size.replace('.', ','), (size + '0').replace('.', ',')])];
};
export const productHref = id => '#/inventario/' + encodeURIComponent(id);

function applyText(builder, spec) {
  if (spec.mode === 'browse') return builder;
  const terms = spec.terms.slice(0, 8);
  const first = [];
  if (spec.keys.length) first.push('estilo.in.(' + spec.keys.map(q).join(',') + ')');
  const raw = spec.rawTerms[0];
  first.push('codigo_barras.eq.' + q(raw));
  if (spec.allowPrefix) first.push('estilo.ilike.' + q(like(raw)));
  const textGroup = (term, index) => {
    const rawTerm = spec.rawTerms[index];
    const alternatives = [...new Set([rawTerm, term])];
    const colors = colorSpellings(rawTerm);
    const lines = [...new Set([...alternatives, globalThis.ClaremmCorridas.normalizeLine(rawTerm)])];
    return [
      ...colors.map(value => 'color.ilike.' + q(like(value, index > 0))),
      ...['marca', 'sublinea'].flatMap(field => alternatives.map(value => field + '.ilike.' + q(like(value, index > 0)))),
      ...lines.map(value => 'linea.ilike.' + q(like(value, index > 0))),
    ];
  };
  if (spec.mode === 'text' && !spec.globalSize) first.push(...textGroup(terms[0], 0));
  if (spec.globalSize) first.push('global_size.not.is.null');
  const groups = [first, ...terms.slice(1).map((term, index) => textGroup(term, index + 1))];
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

async function request(builder, signal) {
  const { data, error } = await (signal ? builder.abortSignal(signal) : builder);
  if (error) throw Object.assign(new Error(error.message || 'La consulta de inventario falló.'), { code: error.code });
  return data || [];
}

export function supabaseInventorySource(client, context) {
  const organization = context.organization.id;
  const branches = context.branches.map(branch => branch.id);
  const products = columns => client.from('products').select(columns).eq('organization_id', organization).eq('activo', true);
  const scope = (query, branch, prefix = 'variants.levels') => {
    const field = prefix ? prefix + '.branch_id' : 'branch_id';
    return branch === 'all' ? query.in(field, branches) : query.eq(field, branch);
  };

  return {
    async list({ filters, spec, branch, cursor, limit }, signal) {
      const hasBranch = branch !== 'all';
      const size = sizeKey(filters.size);
      const embeds = [BASE_COLUMNS, REGISTRY, LEVELS];
      if (size || hasBranch) embeds.push('matched:product_variants!inner(id' + (hasBranch ? ',present:inventory_levels!inner(branch_id)' : '') + ')');
      if (spec.globalSize) embeds.push('global_size:product_variants()');
      let query = scope(products(embeds.join(',')), branch).eq('registry.organization_id', organization);
      if (hasBranch) query = query.eq('matched.present.branch_id', branch).gt('matched.present.quantity', 0);
      if (size) query = query.in('matched.size', sizeSpellings(size));
      if (spec.globalSize) query = query.in('global_size.size', sizeSpellings(spec.globalSize));
      for (const field of ['marca', 'sublinea']) {
        if (filters[field]) query = query.ilike(field, like(filters[field]));
      }
      if (filters.linea) {
        const lines = [...new Set([filters.linea, globalThis.ClaremmCorridas.normalizeLine(filters.linea)])];
        query = query.or(lines.map(value => 'linea.ilike.' + q(like(value))).join(','));
      }
      if (filters.color) {
        query = query.or(colorSpellings(filters.color).map(value => 'color.ilike.' + q(value)).join(','));
      }
      query = applySaz(applyText(query, spec), filters.saz);
      const [column, direction] = filters.order.split(':');
      const ascending = direction === 'asc';
      const operator = ascending ? 'gt' : 'lt';
      if (cursor) query = query.or(column + '.' + operator + '.' + q(cursor.value) + ',and(' + column + '.eq.' + q(cursor.value) + ',id.' + operator + '.' + q(cursor.id) + ')');
      return request(query.order(column, { ascending }).order('id', { ascending }).limit(limit), signal);
    },

    async detail(id, signal) {
      const [anchor] = await request(products(BASE_COLUMNS).eq('id', id).limit(1), signal);
      if (!anchor) return null;
      const keys = search().estiloKeys(anchor.estilo);
      const [rows, links] = await Promise.all([
        request(scope(products([BASE_COLUMNS, DETAILS, REGISTRY, LEVELS].join(',')).in('estilo', keys), 'all')
          .eq('registry.organization_id', organization).order('color').order('id').limit(121), signal),
        request(client.from('estilo_corridas').select('orden,corridas!inner(id,linea,talla_inicial,talla_final,incremento)')
          .eq('organization_id', organization).eq('estilo_key', runStyleKey(anchor.estilo))
          .eq('corridas.organization_id', organization).eq('corridas.activa', true).order('orden').order('corrida_id'), signal),
      ]);
      if (rows.length > 120) throw Error('El estilo tiene demasiadas fichas físicas para abrirlo en una sola consulta.');
      return {
        id, estilo: anchor.estilo, products: rows.filter(row => row.id === id || styleKey(row.estilo) === styleKey(anchor.estilo)),
        runs: links.map(link => link.corridas),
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

    async photo(path) {
      if (!path.startsWith(organization + '/products/')) throw Error('La foto no pertenece a esta empresa.');
      const { data, error } = await client.storage.from('product-images').createSignedUrl(path, 120);
      if (error || !data?.signedUrl) throw Error('No se pudo abrir la foto.');
      return data.signedUrl;
    },
  };
}

function inventoryError(code, message) {
  return Object.assign(Error(message), { code });
}

export function rpcCatalogWriter(client) {
  return {
    async commit(intent, context) {
      const { imageName, ...command } = intent;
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
        const { error } = await client.storage.from('product-images').upload(path, file, { upsert: false, contentType: 'image/png' });
        if (error && !['409', 'Duplicate', 'ResourceAlreadyExists'].includes(String(error.statusCode || error.code))) throw error;
        command.value = path;
      }
      const { data, error } = await client.rpc('rastro_apply_catalog_command', {
        p_organization: organization, p_intent: { ...command, confirmed: true },
      });
      if (error) {
        const code = ({ '23505': 'duplicate', '40001': 'conflict', '42501': 'permission', '22023': 'validation' })[error.code] || 'save';
        throw inventoryError(code, error.message || 'No se recibió confirmación del cambio.');
      }
      return data;
    },
  };
}

export function catalogIntent(command, detail) {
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
    rows = detail.products.filter(row => lookup(row) === lookup(product));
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
    if (!fields.length || fields.some(([key, entry]) => !(key in EDIT_FIELDS) || typeof entry !== 'string' || entry.length > 160)) {
      throw inventoryError('validation', 'Revisa los campos que deseas guardar.');
    }
    value = Object.fromEntries(fields.map(([key, entry]) => [key, entry.trim()]));
    rows = [product];
    event = 'CatalogProductUpdated';
  } else throw inventoryError('validation', 'Operación de catálogo desconocida.');
  return {
    kind, event, value, reason, productId: product.id, style: detail.estilo, imageName,
    overwrite, records: rows.map(({ id, updated_at: revision, color, corrida }) => ({ id, revision, color, corrida })),
  };
}

export function createInventoryRepository({ source, context, isOnline, writer, onChange = () => {} }) {
  const cache = new Map();
  const reads = new Map();
  const writes = new Map();
  const retention = 30_000;
  let closed = false;
  const online = () => context.demo || isOnline();
  const editable = Boolean(writer && context.canOperate);
  const revision = () => { if (closed) throw inventoryError('session', 'La sesión de inventario terminó.'); };

  function invalidate(clear = false) {
    for (const { controller } of reads.values()) controller.abort();
    reads.clear();
    if (clear) cache.clear();
    else for (const entry of cache.values()) entry.at = 0;
  }

  function get(key, fetch, signal) {
    revision();
    if (signal?.aborted) return Promise.reject(signal.reason);
    const saved = cache.get(key);
    if (!online()) return saved ? Promise.resolve(saved.value) : Promise.reject(inventoryError('offline', 'Sin conexión. Esta consulta aún no se ha abierto en la sesión.'));
    if (saved && Date.now() - saved.at < retention) return Promise.resolve(saved.value);
    let pending = reads.get(key);
    if (!pending) {
      const controller = new AbortController();
      pending = { controller, consumers: 0 };
      pending.task = Promise.resolve().then(() => {
        controller.signal.throwIfAborted();
        return fetch(controller.signal);
      }).then(value => {
        controller.signal.throwIfAborted();
        cache.set(key, { value, at: Date.now() });
        if (cache.size > 32) cache.delete(cache.keys().next().value);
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

  const safeBranch = requested => requested === 'all' || context.branches.some(branch => branch.id === requested) ? requested : 'all';

  return {
    editable,
    invalidate,
    close() { closed = true; invalidate(true); writes.clear(); },
    list(options, signal) {
      const { cursor = null, count = 0 } = options;
      const filters = normalizeFilters(options.filters);
      const spec = fieldsForQuery(filters.query);
      const branch = safeBranch(options.branch);
      if (spec.wait) return Promise.resolve({ rows: [], wait: spec.message });
      if (filters.size && !sizeKey(filters.size)) return Promise.resolve({ rows: [], wait: 'Escribe una talla entera o media válida.' });
      const remaining = Math.min(PAGE_SIZE, spec.cap - count);
      if (remaining <= 0) return Promise.resolve({ rows: [], next: null });
      const limit = remaining + (count + remaining < spec.cap ? 1 : 0);
      return get(JSON.stringify(['list', filters, branch, cursor, count]), async abort => {
        const branches = context.branches.filter(entry => branch === 'all' || entry.id === branch);
        if (!branches.length) return { rows: [], next: null, capped: false };
        const data = await source.list({ filters, spec, branch, cursor, limit }, abort);
        const page = data.slice(0, remaining);
        const last = page.at(-1);
        const next = data.length > remaining ? { id: last.id, value: last[filters.order.split(':')[0]] } : null;
        return {
          rows: page.map(row => listItem(row, branches)), next,
          capped: Number.isFinite(spec.cap) && count + page.length >= spec.cap,
        };
      }, signal);
    },
    detail(id, signal) {
      return get(JSON.stringify(['detail', id]), abort => source.detail(id, abort), signal);
    },
    history(ids, branch, signal) {
      if (!ids.length) return Promise.resolve([]);
      return get(JSON.stringify(['history', ids, safeBranch(branch)]), abort => source.history(ids, safeBranch(branch), abort), signal);
    },
    photo(path, signal) {
      return get(JSON.stringify(['photo', path]), abort => source.photo(path, abort), signal);
    },
    preview(command, detail) {
      revision();
      if (!editable) throw inventoryError('permission', 'La sesión solo puede consultar el catálogo.');
      return { ...catalogIntent(command, detail), eventId: crypto.randomUUID() };
    },
    commit(intent, confirmed) {
      revision();
      if (!editable || !online()) return Promise.reject(inventoryError('permission', 'La edición requiere permisos y conexión.'));
      if (!confirmed) return Promise.reject(inventoryError('confirmation', 'Confirma el alcance antes de guardar.'));
      if (writes.has(intent.eventId)) return writes.get(intent.eventId);
      const promise = Promise.resolve().then(() => writer.commit(intent, context)).then(receipt => {
        revision();
        if (receipt?.eventId !== intent.eventId || receipt.event !== intent.event || receipt.updated < 1) {
          throw inventoryError('receipt', 'El servidor no confirmó el cambio. Vuelve a consultar e intenta con la misma operación.');
        }
        invalidate(true);
        onChange(receipt);
        return receipt;
      }).finally(() => writes.delete(intent.eventId));
      writes.set(intent.eventId, promise);
      return promise;
    },
  };
}
