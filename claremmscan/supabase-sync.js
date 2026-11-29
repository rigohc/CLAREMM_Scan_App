'use strict';

(() => {
  const QUEUE_KEY = 'claremmscan-relational-captures-v1:';
  const OWNER_KEY = 'claremmscan-cloud-owner-v1';
  const BUCKET = 'product-images';
  const DEFAULT_BRANCH = 'CLAREMM ZAPATERIA JUAREZ';
  const store = window.ClaremmStore;
  let client = null;
  let user = null;
  let syncing = false;
  let flushPromise = null;
  let branchStockContext = null;
  let branchStockContextPromise = null;
  let inventoryContext = null;
  const inventorySearchCache = new Map();
  const SEARCH_CACHE_MS = 15000;
  const SEARCH_CACHE_LIMIT = 24;
  let searchCacheVersion = 0;
  const relationalImageUrls = new Map();
  const PRODUCT_EDIT_FIELDS = ['precio', 'marca', 'proveedor', 'temporada', 'sublinea', 'departamento', 'clasificacion', 'linea', 'corrida', 'acabado'];
  const PRODUCT_CATALOG_SELECT = 'id,estilo,color,marca,proveedor,temporada,sublinea,departamento,clasificacion,linea,corrida,acabado,precio,source_system,estado,imagen,activo,observaciones,forro,catalogo,status,costo';
  const inventorySearch = () => window.ClaremmInventorySearch;
  let catalogSearchAbort = null;
  const cancelRelationalInventorySearch = () => catalogSearchAbort?.abort();
  const invalidateRelationalInventory = () => {
    searchCacheVersion++;
    inventorySearchCache.clear();
  };
  const beginCatalogSearch = () => {
    cancelRelationalInventorySearch();
    catalogSearchAbort = typeof AbortController === 'function' ? new AbortController() : null;
    return catalogSearchAbort?.signal || null;
  };
  const withSignal = (queryBuilder, signal) => (signal && typeof queryBuilder.abortSignal === 'function' ? queryBuilder.abortSignal(signal) : queryBuilder);
  const isAbortError = error => error?.name === 'AbortError' || /aborted|AbortError/i.test(String(error?.message || error || ''));
  const checkSearchCancellation = signal => {
    if (signal?.aborted) throw signal.reason || Object.assign(new Error('Consulta cancelada.'), { name: 'AbortError' });
  };
  const plannedSearch = (query, options) => inventorySearch()?.plan?.(query, options) || null;

  const byId = id => document.getElementById(id);
  const captureKeys = owner => Object.keys(localStorage).filter(key => key.startsWith(`${QUEUE_KEY}${owner}:`));
  const authRedirectUrl = () => {
    const url = new URL(window.location.href);
    url.hash = '';
    url.search = '';
    url.pathname = url.pathname.replace(/index\.html$/, '');
    return url.toString();
  };
  const authErrorFromFragment = () => {
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const code = params.get('error_code');
    if (!code) return '';
    if (code === 'otp_expired') return 'El enlace de confirmación venció o ya fue utilizado. Escribe tu correo y pulsa “Reenviar correo”.';
    return params.get('error_description') || 'No se pudo confirmar el correo. Solicita un enlace nuevo.';
  };
  const initialAuthError = authErrorFromFragment();
  const clearAuthFragment = () => {
    if (!/access_token=|refresh_token=|error_code=|error_description=/.test(window.location.hash)) return;
    window.history.replaceState(null, document.title, `${window.location.pathname}${window.location.search}`);
  };
  const chunks = (values, size) => Array.from({ length: Math.ceil(values.length / size) }, (_, i) => values.slice(i * size, (i + 1) * size));
  const catalogText = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase().replace(/\s+/g, ' ');
  const catalogPrice = value => { const raw = String(value ?? '').trim().replace(/[^0-9,.-]/g, ''); if (!raw) return NaN; const comma = raw.lastIndexOf(','), dot = raw.lastIndexOf('.'); const normalized = comma > dot ? raw.replace(/\./g, '').replace(',', '.') : raw.replace(/,/g, ''); return Number(normalized); };
  const productLookupKey = value => `${catalogText(value?.estilo)}|${catalogText(value?.color)}`;
  const compactEstilo = value => catalogText(value).replace(/\s+/g, '').replace(/^0+(?=\d)/, '');
  const corridaStyleKey = estilo => compactEstilo(estilo).replace(/-/g, '');
  const inventoryColor = value => {
    if (window.ClaremmSazPrepExcel) return window.ClaremmSazPrepExcel.colorKey(value);
    const color = catalogText(value);
    return ({'NB':'NEGRO BLANCO','N/B':'NEGRO BLANCO','BN':'BLANCO NEGRO','B/N':'BLANCO NEGRO','FUCSIA':'FIUSHA','FUCHSIA':'FIUSHA'})[color] || color;
  };
  const catalogCorrida = value => catalogText(value).replace(/[–—]/g, '-').replace(/\s+/g, '').replace(/(\d+)\.0(?!\d)/g, '$1');
  const matchesStyleCorrida = (product, estilo, corrida) => compactEstilo(product.estilo) === compactEstilo(estilo) && catalogCorrida(product.corrida) === catalogCorrida(corrida);
  const colorTokens = value => catalogText(value).replace(/[\/\-_,+|.]/g, ' ').replace(/\s+/g, ' ').trim();
  const foldedColor = value => {
    const tokens = colorTokens(value);
    if (tokens === 'B N' || tokens === 'BN') return 'BLANCO NEGRO';
    if (tokens === 'N B' || tokens === 'NB') return 'NEGRO BLANCO';
    return tokens.split(' ').filter(Boolean).sort().join(' ');
  };
  const sazCatalog = () => window.ClaremmSazCatalog;
  const sazResolve = (field, value) => sazCatalog()?.resolve?.(field, value) || catalogText(value);
  const colorsMatch = (left, right) => {
    if (sazCatalog()?.matches) return sazCatalog().matches('color', left, right);
    return Boolean(foldedColor(left) && foldedColor(left) === foldedColor(right));
  };
  const isNuevoFicha = (product, totalQuantity = 0) => Boolean(product)
    && !String(product.imagen || '').trim()
    && !(Number(product.precio) > 0)
    && !(Number(totalQuantity) > 0);
  const isSazStockAuditPending = product => /^(PENDIENTE EN SAZ|PRECARGADO SIN STOCK)$/i.test(String(product.estado || ''));
  const catalogSazFlags = (context, product, totalQuantity = 0) => {
    const sazStockAuditPending = isSazStockAuditPending(product);
    const sazPreloadedWithoutStock = /^PRECARGADO SIN STOCK$/i.test(String(product.estado || ''));
    const explicitPending = sazStockAuditPending || /PENDIENTE DE SAZ/i.test(String(product.estado || ''));
    const sazRegistered = !explicitPending && context.registryByKey.get(productLookupKey(product)) === product.id;
    const sazPreloaded = !explicitPending && (product.source_system === 'saz_precargado' || /PRECARGADO EN SAZ/i.test(String(product.estado || '')));
    return { sazRegistered, sazPreloaded, sazStockAuditPending, sazPreloadedWithoutStock, isNew: isNuevoFicha(product, totalQuantity) };
  };
  const compactLookupKey = value => `${compactEstilo(value?.estilo)}|${inventoryColor(value?.color)}`;
  const productLookupKeys = value => {
    const estilos = [...new Set([catalogText(value?.estilo), compactEstilo(value?.estilo)].filter(Boolean))];
    const colors = [...new Set([catalogText(value?.color), colorTokens(value?.color), foldedColor(value?.color), catalogText(sazResolve('color', value?.color))].filter(Boolean))];
    const keys = [];
    for (const estilo of estilos) for (const color of colors) keys.push(`${estilo}|${color}`);
    return keys;
  };
  const catalogScore = product => (
    (Number(product.precio) > 0 ? 1000 : 0) +
    (String(product.imagen || '').trim() ? 400 : 0) +
    (product.source_system === 'saz_registered' ? 220 : 0) +
    (/^0+\d/.test(String(product.estilo || '')) ? 80 : 0) +
    (catalogText(product.marca) && catalogText(product.marca) !== 'NAN' && catalogText(product.marca) !== 'CLAREMM' ? 25 : 0)
  );
  const pickCanonicalProduct = candidates => {
    if (!candidates.length) return null;
    return [...candidates].sort((left, right) => catalogScore(right) - catalogScore(left) || String(left.id).localeCompare(String(right.id)))[0];
  };
  const candidatesFor = (context, row) => {
    const seen = new Set();
    const candidates = [];
    const add = product => {
      if (!product || seen.has(product.id)) return;
      seen.add(product.id);
      candidates.push(product);
    };
    for (const key of productLookupKeys(row)) {
      for (const product of context.productsByKey.get(key) || []) add(product);
    }
    const estilo = compactEstilo(row?.estilo);
    if (estilo) {
      for (const product of context.productsByEstilo?.get(estilo) || []) {
        if (colorsMatch(product.color, row.color)) add(product);
      }
    }
    return candidates.filter(product => compactLookupKey(product) === compactLookupKey(row));
  };
  const productsOfEstilo = (context, estilo) => context.products.filter(product => product.activo !== false && compactEstilo(product.estilo) === compactEstilo(estilo));
  const imageNamePart = value => catalogText(value).replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '');
  const catalogImageName = value => {
    const estilo = imageNamePart(value?.estilo), color = imageNamePart(value?.color);
    if (!estilo || !color) return '';
    return `${estilo}-${color}.png`;
  };
  const asPngBlob = blob => {
    if (!(blob instanceof Blob)) throw new Error('La imagen debe estar en formato PNG.');
    return blob.type === 'image/png' ? blob : new Blob([blob], { type: 'image/png' });
  };
  const resolveCaptureBranch = (context, sucursal) => {
    const name = catalogText(sucursal || DEFAULT_BRANCH).replace(/^MATRIZ$/, 'JUAREZ');
    return context.branches.find(branch => catalogText(branch.name) === name)
      || context.branches.find(branch => catalogText(branch.code) === name);
  };
  const estiloSearchValues = value => inventorySearch()?.estiloKeys?.(value) || [...new Set([catalogText(value), compactEstilo(value)].filter(Boolean))];
  const looksLikeEstilo = value => /\d/.test(catalogText(value));
  const rememberProducts = (context, products) => {
    if (!context.productsByEstilo) context.productsByEstilo = new Map();
    if (!context.queriedEstilos) context.queriedEstilos = new Set();
    for (const product of products || []) {
      const existing = context.productsById.get(product.id);
      if (existing) {
        Object.assign(existing, product);
        continue;
      }
      context.products.push(product);
      context.productsById.set(product.id, product);
      const estiloKey = compactEstilo(product.estilo);
      if (estiloKey) {
        if (!context.productsByEstilo.has(estiloKey)) context.productsByEstilo.set(estiloKey, []);
        context.productsByEstilo.get(estiloKey).push(product);
      }
      for (const key of productLookupKeys(product)) {
        if (!context.productsByKey.has(key)) context.productsByKey.set(key, []);
        context.productsByKey.get(key).push(product);
      }
    }
  };
  const rememberVariants = (context, variants) => {
    for (const variant of variants || []) {
      const list = context.variantsByProduct.get(variant.product_id) || [];
      if (!list.some(item => item.id === variant.id)) list.push({ id: variant.id, product_id: variant.product_id, size: String(variant.size) });
      context.variantsByProduct.set(variant.product_id, list);
    }
  };
  const inventoryProductQuery = context => client.from('products')
    .select(`${PRODUCT_CATALOG_SELECT},product_variants(size,inventory_levels(branch_id,quantity)),saz_product_registry(lookup_key)`)
    .eq('organization_id', context.organization.id).eq('activo', true).gt('product_variants.inventory_levels.quantity', 0);

  async function queryProductsByEstilo(context, estilo, limit, signal, fresh = false, includeInventory = false) {
    const planned = plannedSearch(estilo);
    if (planned && !planned.ready) return [];
    const values = planned?.keys?.length ? planned.keys : estiloSearchValues(estilo);
    const cap = Math.min(Number(limit) || planned?.limit || 40, planned?.limit || 40, 40);
    if (!values.length) return [];
    const products = () => includeInventory ? inventoryProductQuery(context) : client.from('products')
      .select(PRODUCT_CATALOG_SELECT).eq('organization_id', context.organization.id).eq('activo', true);
    if (!context.queriedEstilos) context.queriedEstilos = new Set();
    if (!context.productsByEstilo) context.productsByEstilo = new Map();
    const compact = compactEstilo(estilo);
    if (!fresh && compact && context.queriedEstilos?.has(compact)) {
      const keys = new Set(values.map(compactEstilo).filter(Boolean));
      if (/^\d+$/.test(compact)) keys.add(`PI${compact}`);
      const seen = new Set();
      return [...keys].flatMap(key => context.productsByEstilo?.get(key) || []).filter(product => {
        if (seen.has(product.id)) return false;
        seen.add(product.id);
        return true;
      }).slice(0, cap);
    }
    const exact = await withSignal(products()
      .in('estilo', values)
      .limit(cap), signal);
    if (exact.error) throw exact.error;
    let rows = exact.data || [];
    if (!rows.length && /^\d+$/.test(compact) && compact.length >= 2) {
      const padded = compact.padStart(Math.max(6, compact.length), '0');
      const prefixed = await withSignal(products()
        .or(`estilo.eq.PI${compact},estilo.eq."${padded}"`)
        .limit(cap), signal);
      if (prefixed.error) throw prefixed.error;
      rows = prefixed.data || [];
    }
    if (!rows.length && planned?.allowPrefix && !/^\d+[eE]\d+$/.test(catalogText(estilo))) {
      const prefix = catalogText(estilo);
      const loose = await withSignal(products()
        .ilike('estilo', `${prefix}%`)
        .limit(cap), signal);
      if (loose.error) throw loose.error;
      rows = loose.data || [];
    }
    if (context.products) {
      rememberProducts(context, rows);
      if (compact) context.queriedEstilos.add(compact);
      for (const product of rows) {
        const key = compactEstilo(product.estilo);
        if (key) context.queriedEstilos.add(key);
      }
    }
    return rows.slice(0, cap);
  }
  async function queryProductsFallback(context, term, limit = 40, signal) {
    const planned = plannedSearch(term);
    if (planned && (planned.mode === 'exact-estilo' || planned.allowPrefix || !planned.ready)) return [];
    const resolvedColor = sazResolve('color', term);
    const value = catalogText(resolvedColor && catalogText(resolvedColor) !== catalogText(term) ? resolvedColor : term);
    if (!value || looksLikeEstilo(value) || value.length < 3) return [];
    const cap = Math.min(Number(limit) || 40, 40);
    const { data, error } = await withSignal(client.from('products').select(PRODUCT_CATALOG_SELECT)
      .eq('organization_id', context.organization.id)
      .eq('activo', true)
      .or(`color.ilike."${value}%",marca.ilike."${value}%",linea.ilike."${value}%"`)
      .limit(cap), signal);
    if (error) throw error;
    rememberProducts(context, data || []);
    return data || [];
  }
  async function loadVariantsFor(context, productIds, { refresh = false } = {}) {
    if (!context.variantsLoaded) context.variantsLoaded = new Set();
    const ids = [...new Set(productIds || [])].filter(Boolean);
    const needed = refresh ? ids : ids.filter(id => !context.variantsLoaded.has(id));
    if (refresh) for (const id of needed) context.variantsByProduct.delete(id);
    for (const group of chunks(needed, 200)) {
      if (!group.length) continue;
      const { data, error } = await client.from('product_variants').select('id,product_id,size').in('product_id', group);
      if (error) throw error;
      rememberVariants(context, data || []);
      for (const id of group) context.variantsLoaded.add(id);
    }
  }
  async function stockTotalsByProduct(context, productIds) {
    await loadVariantsFor(context, productIds);
    const totals = new Map((productIds || []).map(id => [id, 0]));
    const variantToProduct = new Map();
    for (const productId of productIds || []) {
      for (const variant of context.variantsByProduct.get(productId) || []) variantToProduct.set(variant.id, productId);
    }
    const variantIds = [...variantToProduct.keys()];
    for (const group of chunks(variantIds, 200)) {
      if (!group.length) continue;
      const { data, error } = await client.from('inventory_levels').select('variant_id,quantity').in('variant_id', group).gt('quantity', 0);
      if (error) throw error;
      for (const row of data || []) {
        const productId = variantToProduct.get(row.variant_id);
        if (!productId) continue;
        totals.set(productId, (totals.get(productId) || 0) + Number(row.quantity || 0));
      }
    }
    return totals;
  }
  async function findCatalogProducts(context, query, scope = 'all', limit, signal, fresh = false) {
    await sazCatalog()?.ready;
    const planned = plannedSearch(query);
    if (planned && !planned.ready) return [];
    const terms = planned?.terms?.length ? planned.terms : catalogText(query).split(' ').filter(Boolean);
    if (!terms.length) return [];
    const cap = Math.min(Number(limit) || planned?.limit || 40, planned?.limit || 40, 40);
    let products = await queryProductsByEstilo(context, terms[0], cap, signal, fresh);
    if (!products.length && scope !== 'style' && planned?.mode === 'text') products = await queryProductsFallback(context, terms[0], cap, signal);
    const matcher = inventorySearch()?.matchesPlannedProduct;
    return products.filter(product => {
      if (matcher && planned) return matcher(product, planned) || (scope !== 'style' && planned.mode === 'text' && (colorsMatch(product.color, terms[0]) || sazCatalog()?.matches?.('marca', product.marca, terms[0])));
      const compactProduct = compactEstilo(product.estilo);
      return terms.every(term => compactEstilo(term) && compactProduct === compactEstilo(term));
    }).slice(0, cap);
  }
  async function ensureProductById(context, productId) {
    if (!productId) return null;
    if (context.productsById.has(productId)) return context.productsById.get(productId);
    const { data, error } = await client.from('products').select(PRODUCT_CATALOG_SELECT).eq('id', productId).maybeSingle();
    if (error) throw error;
    if (data) rememberProducts(context, [data]);
    return data || null;
  }
  async function ensureNuevoLeonBranch(organization, branches) {
    const list = branches || [];
    if (list.some(branch => catalogText(branch.code) === 'NUEVO_LEON' || catalogText(branch.name).includes('NUEVO LEON'))) return list;
    const { data, error } = await client.from('branches').upsert({
      organization_id: organization.id,
      code: 'NUEVO_LEON',
      name: 'Zapateria CLAREMM Nuevo Leon',
      active: true,
    }, { onConflict: 'organization_id,code' }).select('id,code,name,active').maybeSingle();
    if (error || !data) return list;
    return [...list, data].sort((left, right) => catalogText(left.name).localeCompare(catalogText(right.name)));
  }
  const setCloudStatus = (message, kind = '') => {
    const el = byId('cloudStatus');
    if (!el) return;
    el.textContent = message;
    el.className = kind;
  };
  const cloudErrorMessage = error => {
    const code = String(error?.code || '');
    const message = String(error?.message || error || 'Error desconocido');
    if (code === 'PGRST204' || /(?:marca|sucursal|saz_cargado|origen).*column|column.*(?:marca|sucursal|saz_cargado|origen)/i.test(message)) {
      return 'Falta actualizar las columnas de inventario en Supabase. Ejecuta supabase/saz-status-migration.sql en el SQL Editor; no borrará ni mezclará tus registros.';
    }
    if (code === 'PGRST205' || code === '42P01') {
      return 'Falta crear la tabla de inventario. Ejecuta supabase/schema.sql en el SQL Editor de Supabase.';
    }
    if (message.toLowerCase().includes('bucket') && message.toLowerCase().includes('not found')) {
      return 'Falta crear el almacén de imágenes. Ejecuta supabase/schema.sql en el SQL Editor de Supabase.';
    }
    if (/rate limit|too many requests|email rate/i.test(message)) {
      return 'Supabase limitó temporalmente los correos. Espera unos minutos antes de volver a intentarlo.';
    }
    return message;
  };

  function updateAuthUi() {
    byId('cloudSignedOut').hidden = !!user;
    byId('cloudSignedIn').hidden = !user;
    byId('cloudUser').textContent = user?.email || '';
    byId('cloudSync').disabled = !user || syncing;
    byId('cloudLogout').disabled = !user;
    document.dispatchEvent(new CustomEvent('claremm-cloud-session', { detail: { signedIn: !!user } }));
  }

  async function pagedQuery(createQuery) {
    const rows = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await createQuery().range(from, from + 999);
      if (error) throw error;
      rows.push(...(data || []));
      if (!data || data.length < 1000) return rows;
    }
  }

  async function readInventoryContext(userId) {
    const { data: memberships, error: membershipError } = await client.from('organization_members')
      .select('is_default,organizations(id,name)').eq('user_id', userId);
    if (membershipError) throw membershipError;
    const available = (memberships || []).filter(row => row.organizations);
    const organization = (available.find(row => catalogText(row.organizations.name) === 'CLAREMM')
      || available.find(row => row.is_default) || available[0])?.organizations;
    if (!organization) throw new Error('Tu cuenta no pertenece a la organización CLAREMM.');
    const { data: branches, error: branchError } = await client.from('branches').select('id,code,name,active')
      .eq('organization_id', organization.id).eq('active', true).order('name');
    if (branchError) throw branchError;
    return { userId, organization, branches: branches || [] };
  }

  function loadInventoryContext(force = false) {
    if (!client || !user) return Promise.reject(new Error('Inicia sesión para consultar el catálogo por sucursal.'));
    const userId = user.id;
    if (!force && inventoryContext?.userId === userId) return inventoryContext.promise;
    const entry = { userId, promise: readInventoryContext(userId) };
    inventoryContext = entry;
    entry.promise.then(context => {
      if (inventoryContext === entry) entry.branches = context.branches;
    }, () => { if (inventoryContext === entry) inventoryContext = null; });
    return entry.promise;
  }

  function indexRegistry(registry) {
    const registryByKey = new Map(), registryRowsByKey = new Map();
    for (const row of registry) {
      const exact = catalogText(row.lookup_key);
      registryByKey.set(exact, row.product_id);
      registryRowsByKey.set(exact, row);
      const [estilo, color = ''] = exact.split('|');
      const compact = `${compactEstilo(estilo)}|${catalogText(color)}`;
      if (!registryByKey.has(compact)) registryByKey.set(compact, row.product_id);
      if (!registryRowsByKey.has(compact)) registryRowsByKey.set(compact, row);
    }
    return { registryByKey, registryRowsByKey };
  }

  async function loadBranchStockContextNow(force) {
    const base = await loadInventoryContext(force);
    const { userId, organization, branches } = base;
    const [nextBranches, registry] = await Promise.all([
      ensureNuevoLeonBranch(organization, branches),
      pagedQuery(() => client.from('saz_product_registry').select('id,product_id,lookup_key,estilo,color,source_files,last_registered_at').eq('organization_id', organization.id)),
    ]);
    if (user?.id !== userId) throw new Error('La sesión cambió durante la consulta.');
    base.branches = nextBranches;
    if (inventoryContext?.userId === userId) inventoryContext.branches = nextBranches;
    const previous = branchStockContext?.userId === userId ? branchStockContext : null;
    const productsByEstilo = previous?.productsByEstilo || new Map();
    if (!previous?.productsByEstilo && previous?.products?.length) {
      for (const product of previous.products) {
        const estiloKey = compactEstilo(product.estilo);
        if (!estiloKey) continue;
        if (!productsByEstilo.has(estiloKey)) productsByEstilo.set(estiloKey, []);
        productsByEstilo.get(estiloKey).push(product);
      }
    }
    branchStockContext = {
      userId, organization, branches: nextBranches, products: previous?.products || [],
      productsById: previous?.productsById || new Map(), productsByKey: previous?.productsByKey || new Map(),
      productsByEstilo, queriedEstilos: previous?.queriedEstilos || new Set(),
      ...indexRegistry(registry), variantsByProduct: previous?.variantsByProduct || new Map(),
      variantsLoaded: previous?.variantsLoaded || new Set(),
    };
    return branchStockContext;
  }

  async function loadBranchStockContext(force = false) {
    if (!client || !user) throw new Error('Inicia sesión para consultar el catálogo por sucursal.');
    if (!force && branchStockContext?.userId === user.id) return branchStockContext;
    const userId = user.id;
    const previous = branchStockContextPromise;
    if (previous?.userId === userId) {
      if (!force) return previous.promise;
      await previous.promise;
      if (user?.id !== userId) throw new Error('La sesión cambió durante la consulta.');
    }
    const entry = { userId, promise: loadBranchStockContextNow(force) };
    branchStockContextPromise = entry;
    try {
      return await entry.promise;
    } finally {
      if (branchStockContextPromise === entry) branchStockContextPromise = null;
    }
  }

  function resolveCatalogProduct(context, row) {
    if (row?.productId && context.productsById.has(row.productId)) return { product: context.productsById.get(row.productId), reason: '', siblings: productsOfEstilo(context, row.estilo) };
    const candidates = candidatesFor(context, row);
    const siblings = productsOfEstilo(context, row.estilo);
    const registeredId = productLookupKeys(row).map(key => context.registryByKey.get(key)).find(id => id && context.productsById.has(id));
    if (registeredId) return { product: context.productsById.get(registeredId), reason: '', siblings };
    const product = pickCanonicalProduct(candidates);
    if (product) return { product, reason: '', siblings };
    const similar = [...new Set(siblings.map(item => item.color).filter(Boolean))].slice(0, 6);
    const reason = siblings.length
      ? `El estilo ${catalogText(row.estilo)} sí existe (${similar.join(', ') || 'otros colores'}). No hay ficha con color ${catalogText(row.color)}.`
      : 'No existe este estilo y color en el catálogo.';
    return { product: null, reason, siblings };
  }

  async function searchBranchCatalog(query) {
    const planned = plannedSearch(query);
    if (planned && !planned.ready) return [];
    const context = await loadBranchStockContext();
    const products = await findCatalogProducts(context, query, 'all', planned?.limit || 40);
    const productIds = products.map(product => product.id);
    await loadVariantsFor(context, productIds);
    const totals = await stockTotalsByProduct(context, productIds);
    return products.map(product => ({
      ...product,
      sizes: (context.variantsByProduct.get(product.id) || []).map(variant => variant.size),
      totalQuantity: totals.get(product.id) || 0,
      ...catalogSazFlags(context, product, totals.get(product.id) || 0),
    }));
  }

  async function signedRelationalImage(path, refresh = false) {
    if (!path) return '';
    if (!refresh && relationalImageUrls.has(path)) return relationalImageUrls.get(path);
    const { data, error } = await client.storage.from(BUCKET).createSignedUrl(path, 3600);
    if (error) throw error;
    const url = data?.signedUrl || '';
    relationalImageUrls.set(path, url);
    return url;
  }

  const sizeKeyOf = value => {
    const raw = catalogText(value).replace(',', '.');
    return /^\d+(?:\.\d+)?$/.test(raw) ? String(Number(raw)).replace(/^(\d+)$/, '$1.0') : raw;
  };

  function mergeBranchStocks(left, right) {
    const byId = new Map();
    for (const stock of [...(left || []), ...(right || [])]) {
      const id = stock?.branch?.id || stock?.branch?.code || stock?.branch?.name;
      if (!id) continue;
      const current = byId.get(id);
      if (!current) {
        byId.set(id, { branch: stock.branch, quantities: new Map() });
      }
      const qty = byId.get(id).quantities;
      for (const item of stock.sizes || []) {
        const size = sizeKeyOf(item.size) || String(item.size || '');
        const quantity = Math.trunc(Number(item.quantity) || 0);
        if (!size || quantity <= 0) continue;
        qty.set(size, (qty.get(size) || 0) + quantity);
      }
    }
    return [...byId.values()].map(({ branch, quantities }) => ({
      branch,
      sizes: [...quantities].map(([size, quantity]) => ({ size, quantity })).sort((a, b) => a.size.localeCompare(b.size, 'es', { numeric: true })),
      totalQuantity: [...quantities.values()].reduce((sum, quantity) => sum + quantity, 0),
    }));
  }

  function mergeDuplicateSearchResults(results) {
    const byKey = new Map();
    for (const result of results || []) {
      const key = compactLookupKey(result.product);
      const current = byKey.get(key);
      if (!current) {
        byKey.set(key, {
          ...result,
          branchStocks: mergeBranchStocks(result.branchStocks, []),
        });
        continue;
      }
      current.product = pickCanonicalProduct([current.product, result.product]);
      current.branchStocks = mergeBranchStocks(current.branchStocks, result.branchStocks);
      current.totalQuantity = current.branchStocks.reduce((sum, stock) => sum + Number(stock.totalQuantity || 0), 0);
      current.branch = current.branchStocks.find(stock => stock.totalQuantity > 0)?.branch || current.branch;
      current.imageUrl = current.imageUrl || result.imageUrl;
      current.sazRegistered = Boolean(current.sazRegistered || result.sazRegistered);
      current.sazPreloaded = Boolean(current.sazPreloaded || result.sazPreloaded);
      current.sazStockAuditPending = Boolean(current.sazStockAuditPending || result.sazStockAuditPending);
      current.sazPreloadedWithoutStock = Boolean(current.sazPreloadedWithoutStock || result.sazPreloadedWithoutStock);
      current.notice = 'Misma ficha unida: estilo + color. Las tallas se suman; si no existía, se agrega.';
    }
    return [...byKey.values()].map(result => ({
      ...result,
      sizes: result.branchStocks.flatMap(stock => stock.sizes.map(item => ({
        ...item, branch: stock.branch.name, branchCode: stock.branch.code,
      }))),
    }));
  }

  async function listRelationalStock() {
    const context = await loadBranchStockContext();
    const branches = new Map(context.branches.map(branch => [branch.id, branch]));
    const levels = await pagedQuery(() => client.from('inventory_levels')
      .select(`branch_id,variant_id,quantity,product_variants!inner(size,products!inner(${PRODUCT_CATALOG_SELECT},organization_id))`)
      .eq('product_variants.products.organization_id', context.organization.id)
      .eq('product_variants.products.activo', true)
      .in('branch_id', [...branches.keys()]).gt('quantity', 0).order('branch_id').order('variant_id'));
    const groups = new Map();
    for (const level of levels) {
      const { products: product, size } = level.product_variants;
      const key = `${level.branch_id}|${compactLookupKey(product)}`;
      if (!groups.has(key)) groups.set(key, { branch: branches.get(level.branch_id), products: new Map(), sizes: [] });
      const group = groups.get(key);
      group.products.set(product.id, product);
      group.sizes.push({ size, quantity: level.quantity });
    }
    return [...groups.values()].flatMap(group => {
      const product = pickCanonicalProduct([...group.products.values()]);
      const [stock] = mergeBranchStocks([group], []);
      return stock.sizes.map(item => ({
        sucursal: stock.branch.name, estilo: product.estilo, color: inventoryColor(product.color), talla: item.size,
        cantidad: item.quantity, marca: product.marca, linea: product.linea, precio: product.precio,
        material: product.acabado, notas: product.observaciones, estado: product.estado,
      }));
    });
  }

  async function loadStyleRuns(context, products, signal) {
    const keys = [...new Set(products.map(product => corridaStyleKey(product.estilo)).filter(Boolean))].slice(0, 40);
    const byStyle = new Map();
    if (!keys.length) return byStyle;
    const { data, error } = await withSignal(client.from('estilo_corridas')
      .select('estilo_key,orden,fuente,corridas!inner(linea,talla_inicial,talla_final,incremento)')
      .eq('organization_id', context.organization.id)
      .eq('corridas.activa', true)
      .in('estilo_key', keys)
      .order('orden')
      .order('corrida_id'), signal);
    if (isAbortError(error)) throw error;
    if (error) return byStyle;
    for (const row of data || []) {
      if (!row.corridas) continue;
      const runs = byStyle.get(row.estilo_key) || [];
      runs.push({ ...row.corridas, fuente: row.fuente });
      byStyle.set(row.estilo_key, runs);
    }
    return byStyle;
  }

  async function hydrateRelationalRuns(results) {
    if (!results?.length) return [];
    const context = await loadInventoryContext();
    const byStyle = await loadStyleRuns(context, results.map(result => result.product));
    return results.map(result => ({ ...result, corridas: byStyle.get(corridaStyleKey(result.product.estilo)) || [] }));
  }

  const relationalPlan = (query, scope, sazFilter) => plannedSearch(query, { browse: scope === 'all' && sazFilter === 'all' });
  const searchCacheKey = (planned, scope, sazFilter, options) =>
    JSON.stringify([user?.id, planned.mode, planned.terms, planned.mode === 'text' ? scope : '', sazFilter, options.includeEmpty !== false]);

  function peekRelationalInventory(query, scope = 'all', sazFilter = 'all', options = {}) {
    const planned = relationalPlan(query, scope, sazFilter);
    if (!user || !planned?.ready) return null;
    const key = searchCacheKey(planned, scope, sazFilter, options);
    const entry = inventorySearchCache.get(key);
    if (!entry) return null;
    inventorySearchCache.delete(key);
    if (Date.now() - entry.at >= SEARCH_CACHE_MS) return null;
    inventorySearchCache.set(key, entry);
    return JSON.parse(entry.results);
  }

  async function browseInventorySeed(context, limit, signal) {
    const branch = context.branches.find(item => catalogText(item.code) === 'JUAREZ') || context.branches[0];
    if (!branch) return [];
    const rows = await catalogRows(client.from('inventory_levels')
      .select('product_variants!inner(products!inner(id,estilo))')
      .eq('branch_id', branch.id).gt('quantity', 0)
      .eq('product_variants.products.organization_id', context.organization.id)
      .eq('product_variants.products.activo', true).order('variant_id').limit(limit * 4), signal);
    const products = rows.map(level => level.product_variants?.products).filter(Boolean);
    return [...new Map(products.map(product => [product.id, product])).values()].slice(0, limit);
  }

  async function findInventoryProducts(context, planned, scope, seed, signal) {
    if (planned.mode === 'browse') {
      const query = inventoryProductQuery(context);
      const ordered = seed.length ? query.in('id', seed.map(product => product.id)) : query.order('estilo').order('color');
      return catalogRows(ordered.limit(planned.limit), signal);
    }
    if (planned.mode !== 'text' || scope === 'style') {
      const products = await queryProductsByEstilo(context, planned.terms[0], planned.limit, signal, true, true);
      return products.filter(product => inventorySearch().matchesPlannedProduct(product, planned));
    }
    const quote = value => JSON.stringify(value);
    const pattern = (value, atStart) => quote((atStart ? '' : '%') + String(value).replace(/[%_*]/g, '\\$&') + '%');
    const groups = planned.terms.map((term, index) => {
      const color = sazResolve('color', term);
      const line = sazResolve('linea', term);
      const like = value => pattern(value, index === 0);
      const tests = [`estilo.eq.${quote(term)}`, `color.ilike.${like(term)}`, `marca.ilike.${like(term)}`, `linea.ilike.${like(term)}`];
      if (color && color !== term) tests.push(`color.ilike.${like(color)}`);
      if (line && line !== term) tests.push(`linea.ilike.${like(line)}`);
      return tests.join(',');
    });
    const filter = groups.length === 1 ? groups[0] : `and(${groups.map(group => `or(${group})`).join(',')})`;
    return catalogRows(inventoryProductQuery(context).or(filter).limit(planned.limit), signal);
  }

  async function catalogRows(query, signal) {
    const { data, error } = await withSignal(query, signal);
    if (error) throw error;
    return data || [];
  }

  async function inventoryProductsAndRuns(context, planned, scope, signal) {
    const seed = planned.mode === 'browse' ? await browseInventorySeed(context, planned.limit, signal) : [];
    const first = planned.terms[0];
    const prescan = planned.mode === 'exact-estilo' || planned.mode === 'prefix-estilo';
    const keys = prescan ? [...planned.keys] : seed.map(product => product.estilo);
    const compact = compactEstilo(first);
    if (prescan && /^\d{2,}$/.test(compact)) keys.push(`PI${compact}`);
    const known = new Set(keys.map(corridaStyleKey));
    const [products, runs] = await Promise.all([
      findInventoryProducts(context, planned, scope, seed, signal),
      loadStyleRuns(context, keys.map(estilo => ({ estilo })), signal),
    ]);
    const missing = products.filter(product => !known.has(corridaStyleKey(product.estilo)));
    for (const [key, value] of await loadStyleRuns(context, missing, signal)) runs.set(key, value);
    return { products, runs };
  }

  async function searchRelationalInventory(query, scope = 'all', sazFilter = 'all', options = {}) {
    const planned = relationalPlan(query, scope, sazFilter);
    if (!planned?.ready) return [];
    const cached = peekRelationalInventory(query, scope, sazFilter, options);
    if (cached) return cached;
    const key = searchCacheKey(planned, scope, sazFilter, options);
    const version = searchCacheVersion;
    const signal = beginCatalogSearch();
    try {
      const context = await loadInventoryContext();
      checkSearchCancellation(signal);
      const includeEmpty = options.includeEmpty !== false;
      const { products, runs: runsByStyle } = await inventoryProductsAndRuns(context, planned, scope, signal);
      checkSearchCancellation(signal);
      const branchById = new Map(context.branches.map(branch => [branch.id, branch]));
      const grouped = products.map(({ product_variants, saz_product_registry, ...product }) => {
        const registry = indexRegistry((saz_product_registry || []).map(row => ({ ...row, product_id: product.id })));
        const stocks = new Map();
        let totalQuantity = 0;
        for (const variant of product_variants || []) {
          for (const level of variant.inventory_levels || []) {
            const branch = branchById.get(level.branch_id);
            const quantity = Number(level.quantity) || 0;
            if (!branch || quantity <= 0) continue;
            if (!stocks.has(branch.id)) stocks.set(branch.id, { branch, sizes: [], totalQuantity: 0 });
            const stock = stocks.get(branch.id);
            stock.sizes.push({ size: variant.size, quantity });
            stock.totalQuantity += quantity;
            totalQuantity += quantity;
          }
        }
        return { product, stocks, totalQuantity, flags: catalogSazFlags(registry, product, totalQuantity) };
      });
      const juarez = context.branches.find(branch => catalogText(branch.code) === 'JUAREZ') || context.branches[0];
      const mapped = grouped
        .filter(result => includeEmpty || result.totalQuantity > 0)
        .map(result => {
          const branchStocks = context.branches.map(branch => {
            const stock = result.stocks.get(branch.id);
            return {
              branch,
              sizes: [...(stock?.sizes || [])].sort((a, b) => Number(a.size) - Number(b.size)),
              totalQuantity: stock?.totalQuantity || 0,
            };
          });
          const juarezStock = branchStocks.find(item => catalogText(item.branch.code) === 'JUAREZ');
          const branch = sazFilter === 'prep'
            ? (juarez || juarezStock?.branch || context.branches[0])
            : (branchStocks.find(item => item.totalQuantity > 0)?.branch || juarez || context.branches[0]);
          const sizes = sazFilter === 'prep'
            ? (juarezStock?.sizes || []).map(size => ({ ...size, branch: juarez?.name || 'JUAREZ', branchCode: 'JUAREZ' }))
            : branchStocks.flatMap(item => item.sizes.map(size => ({ ...size, branch: item.branch.name, branchCode: item.branch.code })));
          return {
            product: result.product,
            corridas: runsByStyle.get(corridaStyleKey(result.product.estilo)) || [],
            branch,
            branchStocks: sazFilter === 'prep' ? branchStocks.filter(item => catalogText(item.branch.code) === 'JUAREZ') : branchStocks,
            sizes,
            totalQuantity: sazFilter === 'prep' ? (juarezStock?.totalQuantity || 0) : result.totalQuantity,
            ...result.flags,
            imageUrl: result.product.imagen ? relationalImageUrls.get(result.product.imagen) || '' : '',
          };
        });
      const results = mergeDuplicateSearchResults(mapped)
        .filter(result => {
          const loaded = !result.sazStockAuditPending && (result.sazRegistered || result.sazPreloaded);
          if (sazFilter === 'loaded') return loaded;
          if (sazFilter === 'pending') return !loaded;
          if (sazFilter === 'prep') return !loaded && (!result.product.imagen || !(Number(result.product.precio) > 0));
          return true;
        })
        .sort((a, b) => catalogText(`${a.product.estilo}|${a.product.color}`).localeCompare(catalogText(`${b.product.estilo}|${b.product.color}`)));
      if (version === searchCacheVersion) {
        if (inventorySearchCache.size >= SEARCH_CACHE_LIMIT) inventorySearchCache.delete(inventorySearchCache.keys().next().value);
        inventorySearchCache.set(key, { at: Date.now(), results: JSON.stringify(results) });
      }
      return results;
    } catch (error) {
      if (isAbortError(error)) {
        error.aborted = true;
        throw error;
      }
      throw error;
    }
  }

  async function hydrateRelationalImages(results) {
    const paths = [...new Set((results || []).map(result => result.product?.imagen).filter(Boolean))];
    const missing = paths.filter(path => !relationalImageUrls.has(path));
    if (missing.length) {
      try {
        const { data, error } = await client.storage.from(BUCKET).createSignedUrls(missing, 3600);
        if (error) throw error;
        for (const item of data || []) {
          if (item?.path && item.signedUrl) relationalImageUrls.set(item.path, item.signedUrl);
        }
      } catch {
        await Promise.all(missing.map(path => signedRelationalImage(path).catch(() => '')));
      }
    }
    return (results || []).map(result => ({
      ...result,
      imageUrl: result.product?.imagen ? relationalImageUrls.get(result.product.imagen) || result.imageUrl || '' : '',
    }));
  }

  async function addRelationalStock({ productId, branchId, size, quantity, reason, eventKey = crypto.randomUUID() }) {
    const qty = Number(quantity), nextSize = sizeKeyOf(size);
    if (!Number.isSafeInteger(qty) || qty < 1) throw new Error('La cantidad debe ser un entero de al menos 1.');
    if (!/^\d+\.[05]$/.test(nextSize) || Number(nextSize) <= 0) throw new Error('Escribe una talla entera o media válida.');
    const { data, error } = await client.rpc('claremm_increase_stock', {
      p_product: productId, p_branch: branchId, p_size: nextSize,
      p_quantity: qty, p_reason: reason, p_event_key: eventKey,
    }).single();
    if (error) throw error;
    invalidateRelationalInventory();
    return { added: qty, size: data.size, quantity: data.quantity, variantId: data.variant_id };
  }

  async function uploadRelationalProductImage({ productId, blob, preserveExisting = false }) {
    if (!client || !user) throw new Error('Inicia sesión antes de guardar una imagen.');
    const png = asPngBlob(blob);
    if (png.size > 100 * 1024) throw new Error('La imagen supera el límite de 100 KB.');
    const context = await loadBranchStockContext();
    const product = await ensureProductById(context, productId);
    if (!product) throw new Error('No se encontró el producto en el catálogo relacional.');
    const fileName = catalogImageName(product);
    if (!fileName) throw new Error('La foto debe nombrarse con estilo y color. Completa ambos datos de la ficha.');
    const ofStyle = await queryProductsByEstilo(context, product.estilo, 200);
    const matchingProducts = ofStyle.filter(item => compactLookupKey(item) === compactLookupKey(product));
    if (preserveExisting && matchingProducts.some(item => item.imagen)) return { path: '' };
    const path = `${context.organization.id}/products/${fileName}`;
    const { error: uploadError } = await client.storage.from(BUCKET).upload(path, png, { contentType: 'image/png', upsert: !preserveExisting, cacheControl: '60' });
    if (preserveExisting && uploadError && !/^(409|Duplicate)$/.test(String(uploadError.statusCode || uploadError.code || ''))) throw uploadError;
    if (preserveExisting && uploadError) {
      // A prior attempt reached Storage. Link the existing PNG without replacing it.
      for (const group of chunks(matchingProducts.map(item => item.id), 200)) {
        const { error } = await client.from('products').update({ imagen: path }).eq('organization_id', context.organization.id).in('id', group).eq('imagen', '');
        if (error) throw error;
      }
      invalidateRelationalInventory();
      return { path: '' };
    }
    if (uploadError) throw uploadError;
    for (const group of chunks(matchingProducts.map(item => item.id), 200)) {
      let query = client.from('products').update({ imagen: path }).eq('organization_id', context.organization.id).in('id', group);
      if (preserveExisting) query = query.eq('imagen', '');
      const { error: productError } = await query;
      if (productError) throw productError;
    }
    invalidateRelationalInventory();
    for (const item of matchingProducts) item.imagen = path;
    await store.putImageFromCloud(fileName, png).catch(() => {});
    relationalImageUrls.delete(path);
    const signedUrl = await signedRelationalImage(path, true);
    return { path, fileName, imageUrl: `${signedUrl}${signedUrl.includes('?') ? '&' : '?'}v=${Date.now()}`, size: png.size };
  }


  async function updateRelationalStylePrice(estilo, precio, corrida) {
    if (!client || !user) throw new Error('Inicia sesión antes de actualizar precios.');
    const value = catalogPrice(precio);
    if (!Number.isFinite(value) || value < 0) throw new Error('Escribe un precio válido.');
    const context = await loadBranchStockContext();
    const ofStyle = await queryProductsByEstilo(context, estilo, 500);
    let matchingProducts = ofStyle.filter(product => matchesStyleCorrida(product, estilo, corrida));
    if (!catalogCorrida(corrida)) {
      const runs = new Set(ofStyle.map(product => catalogCorrida(product.corrida)));
      if (runs.size === 1) matchingProducts = ofStyle;
      else throw new Error('El precio solo se actualiza si coinciden estilo y corrida. Esta búsqueda tiene más de una corrida.');
    }
    if (!matchingProducts.length) throw new Error('No hay fichas con ese estilo y corrida.');
    for (const group of chunks(matchingProducts.map(product => product.id), 200)) {
      if (!group.length) continue;
      const { error } = await client.from('products').update({ precio: value }).eq('organization_id', context.organization.id).in('id', group);
      if (error) throw error;
    }
    invalidateRelationalInventory();
    for (const product of matchingProducts) product.precio = value;
    return { updated: matchingProducts.length, precio: value, estilo, corrida: matchingProducts[0]?.corrida || corrida || '' };
  }

  async function updateRelationalProductField({ productId, field, value }) {
    if (!client || !user) throw new Error('Inicia sesión antes de editar la ficha.');
    if (!PRODUCT_EDIT_FIELDS.includes(field)) throw new Error('Ese dato no se edita desde la ficha.');
    const context = await loadBranchStockContext();
    const product = await ensureProductById(context, productId);
    if (!product) throw new Error('No se encontró el producto en el catálogo relacional.');
    if (field === 'precio') return updateRelationalStylePrice(product.estilo, value, product.corrida);
    const next = sazCatalog()?.resolve?.(field, value) || String(value ?? '').trim();
    const { error } = await client.from('products').update({ [field]: next }).eq('id', productId).eq('organization_id', context.organization.id);
    if (error) throw error;
    invalidateRelationalInventory();
    product[field] = next;
    return { updated: 1, field, value: next, estilo: product.estilo };
  }

  async function duplicateRelationalProduct({ productId, color, precio, corrida, size, quantity, blob }) {
    if (!client || !user) throw new Error('Inicia sesión antes de duplicar una ficha.');
    const context = await loadBranchStockContext();
    const source = await ensureProductById(context, productId);
    if (!source) throw new Error('No se encontró la ficha original.');
    const nextColor = sazResolve('color', color);
    const nextCorrida = String(corrida ?? '').trim();
    const nextSize = String(size ?? '').trim().replace(',', '.');
    const qty = Math.trunc(Number(quantity));
    const value = catalogPrice(precio);
    if (!nextColor) throw new Error('Escribe el color de la nueva ficha.');
    if (catalogText(source.color) === nextColor) throw new Error('Cambia el color. Ese estilo y color ya está en esta ficha.');
    if (!nextCorrida) throw new Error('Escribe la corrida a la que va a pertenecer.');
    if (!Number.isFinite(Number(nextSize)) || Number(nextSize) <= 0) throw new Error('Escribe una talla válida.');
    if (!Number.isInteger(qty) || qty < 1) throw new Error('La cantidad debe ser un entero de al menos 1.');
    if (!Number.isFinite(value) || value < 0) throw new Error('Escribe un precio válido. Si es otra corrida, ajústalo aquí.');
    const ofStyle = await queryProductsByEstilo(context, source.estilo, 200);
    const existing = ofStyle.find(product => colorsMatch(product.color, nextColor) || compactLookupKey(product) === `${compactEstilo(source.estilo)}|${nextColor}`);
    if (existing) throw new Error(`Ya existe ${source.estilo} · ${existing.color}. Abre esa ficha en lugar de duplicar.`);
    const juarez = context.branches.find(branch => catalogText(branch.code) === 'JUAREZ') || context.branches[0];
    if (!juarez) throw new Error('No se encontró la sucursal JUÁREZ para guardar la talla.');
    const payload = {
      organization_id: context.organization.id,
      source_system: 'ficha_duplicate',
      source_id: `${catalogText(source.estilo)}|${nextColor}|${Date.now()}`,
      match_key: [source.estilo, nextColor, source.marca].map(catalogText).join('|'),
      estilo: catalogText(source.estilo),
      color: nextColor,
      precio: value,
      marca: source.marca || '',
      proveedor: source.proveedor || '',
      temporada: source.temporada || '',
      sublinea: source.sublinea || '',
      departamento: source.departamento || '',
      clasificacion: source.clasificacion || '',
      linea: source.linea || '',
      corrida: nextCorrida,
      acabado: source.acabado || '',
      activo: true,
      imagen: '',
    };
    const { data: created, error: createError } = await client.from('products').insert(payload).select(PRODUCT_CATALOG_SELECT).single();
    if (createError) throw createError;
    rememberProducts(context, [created]);
    const added = await addRelationalStock({
      productId: created.id,
      branchId: juarez.id,
      size: nextSize,
      quantity: qty,
      reason: `Ficha duplicada desde ${source.estilo} · ${source.color}`,
    });
    let priced = { updated: 1, precio: value, corrida: nextCorrida };
    try {
      priced = await updateRelationalStylePrice(created.estilo, value, nextCorrida);
    } catch (error) {
      priced = { updated: 1, precio: value, corrida: nextCorrida, warning: error.message };
    }
    const fileName = catalogImageName({ estilo: created.estilo, color: nextColor });
    let imageUrl = '', imageMessage = fileName
      ? `Sin foto todavía. Se guardará como ${fileName}.`
      : 'Sin imagen. Toma o elige una foto de este color.';
    if (blob) {
      try {
        const savedImage = await uploadRelationalProductImage({ productId: created.id, blob });
        imageUrl = savedImage.imageUrl;
        imageMessage = `Imagen ${savedImage.fileName} · ${(savedImage.size / 1024).toFixed(1)} KB`;
      } catch (error) {
        imageMessage = `Ficha guardada, pero la foto no se subió: ${error.message}`;
      }
    }
    const product = context.productsById.get(created.id) || { ...created, precio: priced.precio, corrida: nextCorrida };
    return {
      product,
      branch: juarez,
      sizes: [{ size: added.size, quantity: added.quantity }],
      totalQuantity: added.quantity,
      ...catalogSazFlags(context, product, added.quantity),
      fileName: catalogImageName(product) || fileName,
      imageUrl,
      imageMessage,
      notice: catalogCorrida(nextCorrida) === catalogCorrida(source.corrida)
        ? `Ficha duplicada. El precio se aplicó a ${priced.updated} color(es) de ${product.estilo} corrida ${nextCorrida}.`
        : `Ficha duplicada en corrida ${nextCorrida}. El precio quedó en este grupo de estilo y corrida.`,
    };
  }

  async function syncCaptureToCatalog(item, eventKey) {
    if (!client || !user) throw new Error('Inicia sesión para sincronizar la captura.');
    const estilo = catalogText(item?.estilo), color = inventoryColor(item?.color);
    const qty = Number(item.cantidad), size = sizeKeyOf(item.talla);
    if (!estilo || !color || !/^\d+\.[05]$/.test(size) || Number(size) <= 0 || !Number.isSafeInteger(qty) || qty < 1) {
      throw new Error('Captura sin estilo, color, talla válida o cantidad entera positiva.');
    }
    const context = await loadBranchStockContext();
    const branch = resolveCaptureBranch(context, item.sucursal);
    if (!branch) throw new Error('No se encontró la sucursal de la captura.');
    await findCatalogProducts(context, `${estilo} ${color}`.trim(), 'all', 40, null, true);
    let product = resolveCatalogProduct(context, { ...item, color }).product;
    if (!product) {
      const payload = {
        organization_id: context.organization.id,
        source_system: 'app_capture',
        source_id: compactLookupKey({ estilo, color }),
        match_key: [estilo, color, catalogText(item.marca)].join('|'),
        estilo,
        color,
        precio: Math.max(0, catalogPrice(item.precio) || 0),
        marca: sazResolve('marca', item.marca),
        linea: sazResolve('linea', item.linea) || catalogText(item.linea),
        corrida: sazCatalog()?.resolve?.('corrida', item.corrida) || String(item.corrida || '').trim(),
        acabado: sazResolve('acabado', item.material || item.acabado),
        temporada: catalogText(item.temporada) || sazCatalog()?.DEFAULT_TEMPORADA || '',
        departamento: sazResolve('departamento', item.departamento) || 'CALZADO',
        observaciones: String(item.notas || ''),
        activo: true,
        imagen: '',
      };
      const { data, error } = await client.from('products').upsert(payload, { onConflict: 'organization_id,source_system,source_id', ignoreDuplicates: true }).select(PRODUCT_CATALOG_SELECT).maybeSingle();
      if (error) throw error;
      if (data) rememberProducts(context, [data]);
      const stored = data || (await queryProductsByEstilo(context, estilo, 40, null, true)).find(row => compactLookupKey(row) === compactLookupKey({ estilo, color }));
      if (!stored) throw new Error('La ficha se creó en otra sesión. Reintenta la captura.');
      product = context.productsById.get(stored.id) || stored;
    } else {
      const patch = {};
      if (!(Number(product.precio) > 0) && catalogPrice(item.precio) > 0) patch.precio = catalogPrice(item.precio);
      if (!catalogText(product.marca) && catalogText(item.marca)) patch.marca = sazResolve('marca', item.marca);
      if (!catalogText(product.linea) && catalogText(item.linea)) patch.linea = sazResolve('linea', item.linea) || catalogText(item.linea);
      if (!catalogText(product.acabado) && catalogText(item.material || item.acabado)) patch.acabado = sazResolve('acabado', item.material || item.acabado);
      if (!catalogCorrida(product.corrida) && String(item.corrida || '').trim()) patch.corrida = String(item.corrida).trim();
      if (Object.keys(patch).length) {
        let query = client.from('products').update(patch).eq('id', product.id).eq('organization_id', context.organization.id);
        if (patch.precio) query = query.eq('precio', 0);
        const { error } = await query;
        if (error) throw error;
        Object.assign(product, patch);
      }
    }
    await addRelationalStock({
      productId: product.id, branchId: branch.id, size, quantity: qty, eventKey,
      reason: `Captura scanner · ${estilo} · ${color}`,
    });
    const fileName = catalogImageName(product);
    if (fileName) {
      const localBlob = item.imageKey ? await store.getProductImage(item.imageKey) : null;
      if (localBlob && !product.imagen) {
        const savedImage = await uploadRelationalProductImage({ productId: product.id, blob: localBlob, preserveExisting: true });
        if (savedImage.path) {
          await store.putImageFromCloud(fileName, localBlob);
          product.imagen = savedImage.path;
        }
      }
      if (item.imageKey) await store.deleteImageFromCloud(item.imageKey);
    }
    return { product };
  }

  async function getRelationalStylePrice(estilo, corrida, color) {
    const context = await loadBranchStockContext();
    const ofStyleAll = await queryProductsByEstilo(context, estilo, 500);
    let run = corrida;
    if (!catalogCorrida(run) && color) {
      const hit = ofStyleAll.find(product => colorsMatch(product.color, color) || catalogText(product.color) === catalogText(color));
      run = hit?.corrida || '';
    }
    if (!catalogCorrida(run)) {
      const ofStyle = ofStyleAll.filter(product => Number(product.precio) > 0);
      const runs = new Set(ofStyle.map(product => catalogCorrida(product.corrida)));
      if (runs.size !== 1) return '';
      run = ofStyle[0]?.corrida || '';
    }
    const prices = ofStyleAll.filter(product => matchesStyleCorrida(product, estilo, run)).map(product => Number(product.precio)).filter(price => Number.isFinite(price) && price > 0);
    if (!prices.length) return '';
    const frequency = new Map();
    for (const price of prices) frequency.set(price, (frequency.get(price) || 0) + 1);
    return String([...frequency].sort((a, b) => b[1] - a[1])[0][0]);
  }

  async function validateBranchStockRows(rows) {
    const context = await loadBranchStockContext();
    const estilos = [...new Set((rows || []).map(row => catalogText(row.estilo)).filter(Boolean))];
    for (const estilo of estilos) await queryProductsByEstilo(context, estilo, 500);
    const known = [], unknown = [];
    for (const row of rows || []) {
      const resolved = resolveCatalogProduct(context, row);
      if (resolved.product) {
        known.push({ ...row, productId: resolved.product.id, product: resolved.product, estiloExists: true });
        continue;
      }
      const missing = ['marca', 'linea', 'material'].filter(field => !catalogText(row[field]));
      const estiloExists = Boolean(resolved.siblings?.length);
      const template = estiloExists ? pickCanonicalProduct(resolved.siblings) : null;
      const canCreate = !candidatesFor(context, row).length;
      const ready = canCreate && (estiloExists || (!missing.length && row.createProduct === true));
      unknown.push({
        ...row,
        marca: catalogText(row.marca) || catalogText(template?.marca),
        linea: catalogText(row.linea) || catalogText(template?.linea),
        material: catalogText(row.material) || catalogText(template?.acabado),
        precio: row.precio || (Number(template?.precio) > 0 ? String(template.precio) : ''),
        reason: resolved.reason,
        canCreate,
        estiloExists,
        similarColors: (resolved.siblings || []).map(item => item.color).filter(Boolean),
        missingFields: estiloExists ? [] : missing,
        willCreate: ready,
        templateId: template?.id || '',
      });
    }
    return { known, unknown };
  }

  async function createAuthorizedProducts(rows, context) {
    const groups = new Map();
    for (const row of rows) {
      const key = productLookupKey(row);
      if (!groups.has(key)) groups.set(key, row);
    }
    const payload = [...groups].map(([key, row]) => {
      const template = pickCanonicalProduct(productsOfEstilo(context, row.estilo)) || {};
      const precio = catalogPrice(row.precio);
      return {
      organization_id: context.organization.id,
      source_system: 'branch_import',
      source_id: key,
        match_key: [row.estilo, row.color, row.marca || template.marca].map(catalogText).join('|'),
        estilo: catalogText(row.estilo || template.estilo),
        color: sazResolve('color', row.color),
        precio: Number.isFinite(precio) && precio > 0 ? precio : Math.max(0, Number(template.precio) || 0),
        marca: sazResolve('marca', row.marca) || catalogText(template.marca),
        proveedor: sazResolve('proveedor', template.proveedor),
        temporada: catalogText(template.temporada) || sazCatalog()?.DEFAULT_TEMPORADA || '',
        sublinea: sazResolve('sublinea', template.sublinea),
        departamento: catalogText(template.departamento) || 'CALZADO',
        clasificacion: sazResolve('clasificacion', template.clasificacion),
        linea: sazResolve('linea', row.linea) || catalogText(template.linea),
        corrida: sazCatalog()?.resolve?.('corrida', template.corrida) || String(template.corrida || '').trim(),
        acabado: sazResolve('acabado', row.material) || catalogText(template.acabado),
        observaciones: String(row.notas || ''),
        activo: true,
      };
    });
    for (const group of chunks(payload, 200)) {
      const { data, error } = await client.from('products').upsert(group, { onConflict: 'organization_id,source_system,source_id' }).select(PRODUCT_CATALOG_SELECT);
      if (error) throw error;
      rememberProducts(context, data || []);
    }
    return payload.length;
  }

  async function applyBranchStock({ branchId, rows, mode = 'set', allowCreate = false, sourceName = 'captura individual' }) {
    invalidateRelationalInventory();
    if (!client || !user) throw new Error('Inicia sesión antes de guardar existencias.');
    let context = await loadBranchStockContext();
    const branch = context.branches.find(item => item.id === branchId);
    if (!branch) throw new Error('La sucursal seleccionada no existe o está inactiva.');
    const isJuarez = catalogText(branch.code) === 'JUAREZ' || catalogText(branch.name) === catalogText(DEFAULT_BRANCH);
    let validation = await validateBranchStockRows(rows);
    const creatable = validation.unknown.filter(row => row.willCreate);
    let createdProducts = 0;
    if (allowCreate && creatable.length) {
      createdProducts = await createAuthorizedProducts(creatable, context);
      validation = await validateBranchStockRows(rows);
    }
    const consolidated = new Map();
    for (const row of validation.known) {
      const size = sizeKeyOf(row.talla), key = `${row.productId}|${size}`;
      if (!consolidated.has(key)) consolidated.set(key, { ...row, size, cantidad: 0 });
      consolidated.get(key).cantidad += Math.max(0, Number(row.cantidad) || 0);
    }
    const stockRows = [...consolidated.values()], missingVariants = [];
    await loadVariantsFor(context, [...new Set(stockRows.map(row => row.productId))], { refresh: true });
    const equivalentVariants = row => (context.variantsByProduct.get(row.productId) || [])
      .filter(variant => sizeKeyOf(variant.size) === row.size)
      .sort((a, b) => Number(b.size === row.size) - Number(a.size === row.size) || a.id.localeCompare(b.id));
    for (const row of stockRows) {
      if (!equivalentVariants(row).length) missingVariants.push({ product_id: row.productId, size: row.size });
    }
    for (const group of chunks(missingVariants, 200)) {
      if (!group.length) continue;
      const { error } = await client.from('product_variants').upsert(group, { onConflict: 'product_id,size' });
      if (error) throw error;
    }
    if (missingVariants.length) await loadVariantsFor(context, [...new Set(stockRows.map(row => row.productId))], { refresh: true });
    for (const row of stockRows) {
      row.variantIds = equivalentVariants(row).map(variant => variant.id);
      if (!row.variantIds.length) throw new Error(`No se pudo preparar la talla ${row.size} de ${row.estilo} ${row.color}.`);
    }
    const current = new Map();
    for (const group of chunks([...new Set(stockRows.flatMap(row => row.variantIds))], 200)) {
      if (!group.length) continue;
      const { data, error } = await client.from('inventory_levels').select('variant_id,quantity').eq('branch_id', branch.id).in('variant_id', group);
      if (error) throw error;
      for (const row of data || []) current.set(row.variant_id, Number(row.quantity || 0));
    }
    const levels = [], movements = [], protectedRows = [], unchangedRows = [];
    let appliedRows = 0;
    for (const row of stockRows) {
      const previous = row.variantIds.reduce((sum, id) => sum + (current.get(id) || 0), 0);
      const next = mode === 'add' ? previous + row.cantidad : row.cantidad;
      if (isJuarez && next < previous) {
        protectedRows.push({ ...row, previous, next, reason: `JUÁREZ no baja: la talla ${row.size} tiene ${previous} y no se deja en ${next}.` });
        continue;
      }
      if (next === previous) {
        unchangedRows.push({ ...row, previous, next, reason: `La talla ${row.size} ya tiene ${previous}.` });
        continue;
      }
      const operation = isJuarez || mode === 'add' ? 'add' : 'set';
      const event = operation === 'add' ? 'StockIncreased' : 'StockSet';
      appliedRows++;
      let remaining = next - previous;
      for (const variantId of row.variantIds) {
        const before = current.get(variantId) || 0;
        const delta = Math.max(-before, remaining);
        if (!delta) continue;
        const after = before + delta;
        levels.push({ branch_id: branch.id, variant_id: variantId, quantity: after, updated_by: user.id });
        movements.push({ organization_id: context.organization.id, branch_id: branch.id, variant_id: variantId, operation, previous_quantity: before, quantity: operation === 'add' ? delta : after, new_quantity: after, reason: `${event} · Carga por sucursal · ${sourceName}`, import_key: `branch-stock:${crypto.randomUUID()}`, created_by: user.id });
        remaining -= delta;
        if (!remaining) break;
      }
    }
    for (const group of chunks(levels, 200)) {
      const { error } = await client.from('inventory_levels').upsert(group, { onConflict: 'branch_id,variant_id' });
      if (error) throw error;
    }
    for (const group of chunks(movements, 200)) {
      const { error } = await client.from('inventory_movements_relational').insert(group);
      if (error) throw error;
    }
    invalidateRelationalInventory();
    const remainingUnknown = (await validateBranchStockRows(rows)).unknown;
    return {
      branch,
      event: isJuarez || mode === 'add' ? 'StockIncreased' : 'StockSet',
      appliedRows,
      appliedPairs: movements.reduce((sum, movement) => sum + Math.abs(Number(movement.new_quantity || 0) - Number(movement.previous_quantity || 0)), 0),
      createdProducts,
      protectedRows,
      unchangedRows,
      unknown: remainingUnknown,
    };
  }

  async function listRecentBranchStock(branchId, limit = 100) {
    const context = await loadBranchStockContext();
    if (!branchId) return [];
    const maxRows = Math.max(100, Math.min(500, limit * 4));
    const { data: movements, error } = await client.from('inventory_movements_relational')
      .select('created_at,variant_id')
      .eq('organization_id', context.organization.id)
      .eq('branch_id', branchId)
      .in('operation', ['add', 'set', 'initial_import'])
      .order('created_at', { ascending: false })
      .limit(maxRows);
    if (error) throw error;
    const variantIds = [...new Set((movements || []).map(row => row.variant_id).filter(Boolean))];
    if (!variantIds.length) return [];
    const variants = [];
    for (const group of chunks(variantIds, 200)) {
      const { data, error: variantError } = await client.from('product_variants').select('id,product_id,size').in('id', group);
      if (variantError) throw variantError;
      variants.push(...(data || []));
    }
    const variantById = new Map(variants.map(row => [row.id, row]));
    const productIds = [...new Set(variants.map(row => row.product_id).filter(Boolean))];
    const products = [];
    for (const group of chunks(productIds, 200)) {
      const { data, error: productError } = await client.from('products').select('id,estilo,color,precio,imagen,source_system,estado').in('id', group);
      if (productError) throw productError;
      products.push(...(data || []));
    }
    const productById = new Map(products.map(row => [row.id, row]));
    const grouped = new Map();
    for (const movement of movements || []) {
      const variant = variantById.get(movement.variant_id);
      const product = productById.get(variant?.product_id);
      if (!product) continue;
      if (!grouped.has(product.id) && grouped.size >= limit) continue;
      if (!grouped.has(product.id)) grouped.set(product.id, { product, estilo: product.estilo, color: product.color, sizes: [], seen: new Set() });
      const group = grouped.get(product.id);
      const size = String(variant.size || '').trim();
      if (size && !group.seen.has(size)) {
        group.seen.add(size);
        group.sizes.push(size);
      }
    }
    return [...grouped.values()].map(row => ({
      id: row.product.id,
      estilo: row.estilo,
      color: row.color,
      sizes: [...row.sizes].sort((left, right) => Number(left) - Number(right)),
      precio: row.product.precio,
      imagen: row.product.imagen || '',
      isNew: isNuevoFicha(row.product, row.sizes.length),
    }));
  }

  async function recordCaptures(rows) {
    const owner = user?.id || localStorage.getItem(OWNER_KEY);
    if (!owner) throw new Error('Inicia sesión en este dispositivo antes de capturar.');
    const key = `${QUEUE_KEY}${owner}:${crypto.randomUUID()}`;
    localStorage.setItem(key, JSON.stringify(rows.map(row => ({ row, id: crypto.randomUUID() }))));
    if (user && navigator.onLine !== false) {
      try {
        if (flushPromise) await flushPromise.catch(() => {});
        await flushQueue();
      } catch (error) {
        setCloudStatus(`Capturas pendientes de sincronizar: ${cloudErrorMessage(error)}`, 'warn');
      }
    }
    return { pending: localStorage.getItem(key) ? rows.length : 0 };
  }

  function flushQueue() {
    if (!client || !user) return Promise.resolve();
    if (flushPromise) return flushPromise;
    const owner = user.id;
    syncing = true;
    updateAuthUi();
    flushPromise = (async () => {
      let firstError;
      for (const key of captureKeys(owner)) {
        try {
          const stored = localStorage.getItem(key);
          if (!stored) continue;
          for (const change of JSON.parse(stored)) {
            if (user?.id !== owner) return;
            await syncCaptureToCatalog(change.row, change.id);
          }
          localStorage.removeItem(key);
        } catch (error) { firstError ||= error; }
      }
      if (firstError) throw firstError;
      setCloudStatus('Capturas sincronizadas con el inventario relacional.', 'ok');
    })().finally(() => {
      syncing = false;
      flushPromise = null;
      updateAuthUi();
    });
    return flushPromise;
  }



  async function syncRelationalImages() {
    const context = await loadBranchStockContext(), localImages = await store.listProductImages();
    const localByName = new Map(localImages.map(image => [image.name, image.blob])), groups = new Map(), canonicalNames = new Set();
    for (const product of context.products) {
      const key = productLookupKey(product);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(product);
    }
    for (const products of groups.values()) {
      const product = products[0], name = catalogImageName(product), path = products.map(item => item.imagen).find(Boolean) || '';
      let blob = null;
      if (path) {
        const downloaded = await client.storage.from(BUCKET).download(path);
        if (!downloaded.error) blob = downloaded.data;
      }
      if (blob) {
        await store.putImageFromCloud(name, blob);
        canonicalNames.add(name);
        if (products.some(item => item.imagen !== path)) await uploadRelationalProductImage({ productId: product.id, blob });
      } else if (localByName.has(name)) {
        blob = localByName.get(name);
        await uploadRelationalProductImage({ productId: product.id, blob });
        canonicalNames.add(name);
      }
    }
    return canonicalNames;
  }

  async function listAllProductImages() {
    if (!user) return { images: await store.listProductImages(), cloudComplete: false };
    await syncRelationalImages();
    return { images: await store.listProductImages(), cloudComplete: true };
  }


  async function syncAll() {
    if (!user || syncing) return;
    await flushQueue();
  }

  async function handleSession(session) {
    const nextUser = session?.user || null;
    const changed = user?.id !== nextUser?.id;
    user = nextUser;
    if (changed) {
      branchStockContext = null;
      branchStockContextPromise = null;
      inventoryContext = null;
      cancelRelationalInventorySearch();
      invalidateRelationalInventory();
      relationalImageUrls.clear();
    }
    updateAuthUi();
    if (!changed && user) return;
    if (user) {
      const previousOwner = localStorage.getItem(OWNER_KEY);
      if (previousOwner && previousOwner !== user.id) {
        store.clearSazPrepCatalog?.();
        await store.clearImagesFromCloud();
      }
      localStorage.setItem(OWNER_KEY, user.id);
      setCloudStatus(`Sesión iniciada como ${user.email}.`);
      loadInventoryContext().then(() => store.renderBranchOptions?.()).catch(() => {});
      try { await syncAll(); }
      catch (error) { setCloudStatus(`No se pudo sincronizar: ${cloudErrorMessage(error)}`, 'warn'); }
      if (byId('inventorySazFilter')?.value === 'prep') store.refreshSazPrepCatalog?.().catch(() => {});
    } else {
      store.clearSazPrepCatalog?.();
      setCloudStatus(client ? 'Inicia sesión para respaldar y sincronizar el inventario.' : 'Supabase no está configurado; los datos siguen guardándose localmente.', 'muted');
    }
  }

  const REVIEW_PREFIX = 'CLAREMM_REVIEW:';
  function parseReviewMeta(descripcion) {
    const raw = String(descripcion || '');
    const index = raw.indexOf(REVIEW_PREFIX);
    if (index < 0) return null;
    try { return JSON.parse(raw.slice(index + REVIEW_PREFIX.length)); }
    catch { return null; }
  }
  function writeReviewMeta(descripcion, review) {
    const raw = String(descripcion || '');
    const index = raw.indexOf(REVIEW_PREFIX);
    const notes = index < 0 ? raw.trim() : raw.slice(0, index).trim();
    const body = REVIEW_PREFIX + JSON.stringify(review);
    return notes ? `${notes}\n${body}` : body;
  }

  async function listCatalogReview({ branch = '', estado = 'pendiente' } = {}) {
    if (!client || !user) throw new Error('Inicia sesión para ver la revisión pendiente.');
    const context = await loadBranchStockContext();
    const { data, error } = await client.from('products')
      .select('id,estilo,color,marca,linea,acabado,precio,estado,descripcion,created_at,source_system,imagen')
      .eq('organization_id', context.organization.id)
      .like('descripcion', '%CLAREMM_REVIEW:%')
      .limit(1000);
    if (error) throw error;
    const wantedStatus = catalogText(estado);
    const wantedBranch = catalogText(branch).replace(/ /g, '_');
    const products = (data || []).map(product => ({ product, review: parseReviewMeta(product.descripcion) })).filter(row => {
      if (!row.review) return false;
      if (wantedStatus && wantedStatus !== 'TODOS' && catalogText(row.review.status) !== wantedStatus) return false;
      if (wantedBranch && catalogText(row.review.branch_code).replace(/ /g, '_') !== wantedBranch) return false;
      return true;
    });
    await loadVariantsFor(context, products.map(row => row.product.id));
    const branchId = wantedBranch ? (context.branches.find(item => catalogText(item.code).replace(/ /g, '_') === wantedBranch)?.id || '') : '';
    const variantIds = products.flatMap(row => (context.variantsByProduct.get(row.product.id) || []).map(variant => variant.id));
    const levels = [];
    for (const group of chunks(variantIds, 200)) {
      if (!group.length) continue;
      let query = client.from('inventory_levels').select('branch_id,variant_id,quantity').in('variant_id', group).gt('quantity', 0);
      if (branchId) query = query.eq('branch_id', branchId);
      const { data: rows, error: levelError } = await query;
      if (levelError) throw levelError;
      levels.push(...(rows || []));
    }
    const quantityByProduct = new Map();
    const sizesByProduct = new Map();
    const variantToProduct = new Map();
    for (const row of products) {
      for (const variant of context.variantsByProduct.get(row.product.id) || []) variantToProduct.set(variant.id, { productId: row.product.id, size: String(variant.size) });
    }
    for (const level of levels) {
      const info = variantToProduct.get(level.variant_id);
      if (!info) continue;
      quantityByProduct.set(info.productId, (quantityByProduct.get(info.productId) || 0) + Number(level.quantity || 0));
      if (!sizesByProduct.has(info.productId)) sizesByProduct.set(info.productId, []);
      sizesByProduct.get(info.productId).push({ size: info.size, quantity: Number(level.quantity || 0) });
    }
    return products.map(row => ({
      ficha_id: row.product.id,
      estilo: row.product.estilo,
      color: row.product.color,
      marca: row.product.marca || '',
      tipo: row.product.linea || '',
      tipo_inferido: Boolean(row.review.tipo_inferido),
      material: row.product.acabado || '',
      label_material: row.review.label_material || '',
      precio: Number(row.product.precio || 0),
      precio_origen: row.review.precio_origen || '',
      estado_revision: row.review.status || 'pendiente',
      kind: row.review.kind || 'created',
      batch_id: row.review.batch_id || '',
      created_at: row.product.created_at,
      estado_saz: row.product.estado === 'PRECARGADO SIN STOCK' ? 'Precargado sin stock'
        : row.product.estado === 'PENDIENTE EN SAZ' ? 'Pendiente en SAZ'
        : /CARGADO EN SAZ|PRECARGADO EN SAZ/i.test(String(row.product.estado || '')) ? 'En SAZ' : 'Pendiente de SAZ',
      tallas: (sizesByProduct.get(row.product.id) || []).map(item => item.size),
      pares: quantityByProduct.get(row.product.id) || 0,
      imagen: row.product.imagen || '',
    }));
  }

  async function reviewCatalogProduct(productId, { precio, tipo, material, motivo, marcarRevisado = true } = {}) {
    if (!client || !user) throw new Error('Inicia sesión para corregir la ficha.');
    const context = await loadBranchStockContext();
    const current = context.productsById.get(productId) || (await client.from('products').select('id,descripcion,precio,linea,acabado,estilo,color,marca,imagen').eq('id', productId).single()).data;
    if (!current) throw new Error('No existe esa ficha.');
    const patch = {};
    if (precio != null && precio !== '') patch.precio = catalogPrice(precio);
    if (tipo != null) patch.linea = catalogText(tipo) ? sazResolve('linea', tipo) || String(tipo).trim() : current.linea;
    if (material != null) patch.acabado = catalogText(material) ? sazResolve('acabado', material) || String(material).trim() : current.acabado;
    const review = { ...(parseReviewMeta(current.descripcion) || {}), motivo: String(motivo || '').trim(), reviewed_at: new Date().toISOString() };
    if (marcarRevisado) review.status = 'revisado';
    patch.descripcion = writeReviewMeta(current.descripcion, review);
    const { data, error } = await client.from('products').update(patch).eq('id', productId).select('id,estilo,color,marca,linea,acabado,precio,estado,descripcion,created_at,imagen').single();
    if (error) throw error;
    invalidateRelationalInventory();
    rememberProducts(context, [data]);
    return data;
  }

  async function listSazPrepGaps(onProgress) {
    if (!client || !user) throw new Error('Inicia sesión para incluir el catálogo relacional.');
    const prep = window.ClaremmSazPrepExcel;
    const sizeKey = prep?.sizeKey || (value => {
      const number = Number(String(value ?? '').trim().replace(',', '.'));
      return Number.isFinite(number) ? number.toFixed(1) : '';
    });
    const fichaKey = prep?.fichaKey || ((estilo, color) => `${compactEstilo(estilo)}|${catalogText(color)}`);
    const context = await loadBranchStockContext(true);
    const juarez = context.branches.find(branch => catalogText(branch.code) === 'JUAREZ');
    if (!juarez) throw new Error('No está configurada la sucursal JUÁREZ.');
    const registeredIds = new Set(context.registryByKey.values());
    onProgress?.('Leyendo existencias de JUÁREZ…');
    const levels = await pagedQuery(() => client.from('inventory_levels').select('variant_id,quantity').eq('branch_id', juarez.id).gt('quantity', 0));
    if (!levels.length) return { rows: [], skipKeys: [] };
    const variantIds = [...new Set(levels.map(level => level.variant_id).filter(Boolean))];
    const variants = [];
    for (let index = 0; index < variantIds.length; index += 100) {
      onProgress?.(`Leyendo tallas JUÁREZ ${index + 1}…`);
      const { data, error } = await client.from('product_variants').select('id,product_id,size').in('id', variantIds.slice(index, index + 100));
      if (error) throw error;
      variants.push(...(data || []));
    }
    const productIds = [...new Set(variants.map(variant => variant.product_id).filter(Boolean))];
    const extraSelect = `${PRODUCT_CATALOG_SELECT},costo,suela,plantilla,tacon,forro,catalogo,status,observaciones,activo`;
    const products = [];
    for (let index = 0; index < productIds.length; index += 100) {
      onProgress?.(`Leyendo fichas JUÁREZ ${index + 1}…`);
      const group = productIds.slice(index, index + 100);
      let { data, error } = await client.from('products').select(extraSelect).in('id', group);
      if (error) {
        const fallback = await client.from('products').select(`${PRODUCT_CATALOG_SELECT},activo`).in('id', group);
        if (fallback.error) {
          const last = await client.from('products').select(PRODUCT_CATALOG_SELECT).in('id', group);
          if (last.error) throw last.error;
          data = last.data;
        } else data = fallback.data;
      }
      products.push(...(data || []));
    }
    const qtyByProductSize = new Map();
    const variantById = new Map(variants.map(variant => [variant.id, variant]));
    for (const level of levels) {
      const variant = variantById.get(level.variant_id);
      const size = sizeKey(variant?.size);
      const quantity = Math.trunc(Number(level.quantity) || 0);
      if (!variant || !size || quantity <= 0) continue;
      if (!qtyByProductSize.has(variant.product_id)) qtyByProductSize.set(variant.product_id, {});
      const bag = qtyByProductSize.get(variant.product_id);
      bag[size] = (bag[size] || 0) + quantity;
    }
    const groups = new Map();
    for (const product of products) {
      if (product.activo === false) continue;
      const key = fichaKey(product.estilo, product.color);
      const current = groups.get(key) || { products: [], qtyBySize: {} };
      current.products.push(product);
      const qtyBySize = qtyByProductSize.get(product.id) || {};
      for (const [size, quantity] of Object.entries(qtyBySize)) {
        const sized = sizeKey(size);
        const qty = Math.trunc(Number(quantity) || 0);
        if (!sized || qty <= 0) continue;
        current.qtyBySize[sized] = (current.qtyBySize[sized] || 0) + qty;
      }
      groups.set(key, current);
    }
    const rows = [];
    const skipKeys = [];
    for (const [key, group] of groups) {
      const canonical = pickCanonicalProduct(group.products);
      const inSaz = group.products.some(product => !/PENDIENTE DE SAZ/i.test(String(product.estado || ''))
        && (registeredIds.has(product.id) || product.source_system === 'saz_precargado' || /CARGADO EN SAZ|REGISTRADO EN SAZ|PRECARGADO EN SAZ/i.test(String(product.estado || ''))));
      const sinImagen = !String(canonical?.imagen || '').trim();
      const sinPrecio = !(Number(canonical?.precio) > 0);
      const pares = Object.values(group.qtyBySize).reduce((sum, quantity) => sum + Math.trunc(Number(quantity) || 0), 0);
      // Use the audit workbook for these fichas. This export uses full branch
      // stock and could duplicate pairs already in SAZ.
      if (group.products.some(isSazStockAuditPending) || inSaz || (!sinImagen && !sinPrecio)) {
        skipKeys.push(key);
        continue;
      }
      if (pares <= 0) continue;
      const product = canonical;
      rows.push({
        ficha_id: product.id,
        estilo: product.estilo,
        color: product.color,
        marca: product.marca || '',
        proveedor: product.proveedor || '',
        temporada: product.temporada || '',
        sublinea: product.sublinea || '',
        departamento: product.departamento || '',
        clasificacion: product.clasificacion || '',
        linea: product.linea || '',
        corrida: product.corrida || '',
        acabado: product.acabado || '',
        suela: product.suela || '',
        plantilla: product.plantilla || '',
        tacon: product.tacon || '',
        forro: product.forro || '',
        catalogo: product.catalogo || '',
        status: product.status == null ? 1 : product.status,
        observaciones: product.observaciones || '',
        costo: Number(product.costo || 0),
        precio: Number(product.precio || 0),
        imagen: product.imagen || '',
        qtyBySize: group.qtyBySize,
        pares,
        sin_imagen: sinImagen,
        sin_precio: sinPrecio,
        estado_saz: 'Pendiente de SAZ',
        origen: 'catalogo',
      });
    }
    return { rows, skipKeys };
  }

  async function warmSazReconcileCatalog(context, parsed, onProgress) {
    const values = [...new Set((parsed.products || []).flatMap(row => estiloSearchValues(row.estilo)).filter(Boolean))];
    for (let index = 0; index < values.length; index += 50) {
      onProgress?.(`Buscando catálogo ${Math.min(index + 50, values.length)}/${values.length}…`);
      const { data, error } = await client.from('products').select(PRODUCT_CATALOG_SELECT).eq('organization_id', context.organization.id).in('estilo', values.slice(index, index + 50));
      if (error) throw error;
      rememberProducts(context, data || []);
      for (const value of values.slice(index, index + 50)) {
        const key = compactEstilo(value);
        if (key) context.queriedEstilos.add(key);
      }
    }
  }

  function classifySazReconcile(context, parsed) {
    const missing = [], scanner = [], preloaded = [];
    for (const item of parsed.products || []) {
      const candidates = candidatesFor(context, item).filter(product => product.activo !== false);
      const registered = productLookupKeys(item).map(key => context.registryRowsByKey?.get(key)).find(Boolean);
      const registeredId = registered?.product_id;
      const canonical = candidates.find(product => product.id === registeredId) || pickCanonicalProduct(candidates);
      if (!canonical) { missing.push(item); continue; }
      const row = { item, candidates, canonical, registered };
      if (canonical.source_system === 'saz_precargado' || /PRECARGADO EN SAZ/i.test(String(canonical.estado || ''))) preloaded.push(row);
      else scanner.push(row);
    }
    return { missing, scanner, preloaded };
  }

  async function stockSnapshotForProducts(branchId, productIds) {
    const variants = [];
    for (const group of chunks([...new Set(productIds)], 100)) {
      if (!group.length) continue;
      const { data, error } = await client.from('product_variants').select('id,product_id,size').in('product_id', group);
      if (error) throw error;
      variants.push(...(data || []));
    }
    const levels = [];
    for (const group of chunks(variants.map(row => row.id), 100)) {
      if (!group.length) continue;
      const { data, error } = await client.from('inventory_levels').select('variant_id,quantity').eq('branch_id', branchId).in('variant_id', group);
      if (error) throw error;
      levels.push(...(data || []));
    }
    const levelByVariant = new Map(levels.map(row => [row.variant_id, Number(row.quantity || 0)]));
    const variantByKey = new Map(), quantitiesByProduct = new Map();
    for (const variant of variants) {
      const size = sizeKeyOf(variant.size), key = `${variant.product_id}|${size}`;
      const current = variantByKey.get(key);
      if (!current || (levelByVariant.get(variant.id) || 0) > (levelByVariant.get(current.id) || 0)) variantByKey.set(key, variant);
      if (!quantitiesByProduct.has(variant.product_id)) quantitiesByProduct.set(variant.product_id, new Map());
      const quantities = quantitiesByProduct.get(variant.product_id);
      quantities.set(size, (quantities.get(size) || 0) + (levelByVariant.get(variant.id) || 0));
    }
    return { variantByKey, quantitiesByProduct };
  }

  function sazFichaStock(snapshot, row) {
    const quantities = new Map();
    for (const product of row.candidates) {
      for (const [size, count] of snapshot.quantitiesByProduct.get(product.id) || []) {
        quantities.set(size, (quantities.get(size) || 0) + count);
      }
    }
    return quantities;
  }

  function sazStockStatus(snapshot, row, preloaded) {
    const hasGap = [...sazFichaStock(snapshot, row)].some(([size, count]) => count > (row.item.quantities[size] || 0));
    return preloaded ? (hasGap ? 'PRECARGADO SIN STOCK' : 'YA PRECARGADO EN SAZ')
      : (hasGap ? 'PENDIENTE EN SAZ' : 'REGISTRADO EN SAZ');
  }

  function sazRowsToRaise(rows, stock) {
    return rows.flatMap(row => {
      const current = sazFichaStock(stock, row);
      const canonical = stock.quantitiesByProduct.get(row.canonical.id);
      return Object.entries(row.item.quantities || {}).flatMap(([talla, quantity]) => {
        const missing = quantity - (current.get(talla) || 0);
        if (missing <= 0) return [];
        return [{
      productId: row.canonical.id, estilo: row.canonical.estilo, color: row.canonical.color,
      talla, cantidad: (canonical?.get(talla) || 0) + missing, added: missing, marca: row.canonical.marca || row.item.marca || '',
      linea: row.canonical.linea || row.item.linea || '', material: row.canonical.acabado || row.item.acabado || '',
        }];
      });
    });
  }

  async function prepareSazReconciliation(parsed, onProgress) {
    if (!client || !user) throw new Error('Inicia sesión antes de conciliar existencias SAZ.');
    if (!window.ClaremmSazReconcile) throw new Error('Actualiza la página para activar el conciliador SAZ.');
    const context = await loadBranchStockContext(true);
    const juarez = context.branches.find(branch => catalogText(branch.code) === 'JUAREZ');
    if (!juarez) throw new Error('No está configurada la sucursal JUÁREZ.');
    await warmSazReconcileCatalog(context, parsed, onProgress);
    const classified = classifySazReconcile(context, parsed);
    const matched = [...classified.scanner, ...classified.preloaded];
    const stock = await stockSnapshotForProducts(juarez.id, matched.flatMap(row => row.candidates.map(product => product.id)));
    const preloadedWithoutStock = classified.preloaded.filter(row => ![...sazFichaStock(stock, row).values()].some(count => count > 0));
    const rowsToRaise = sazRowsToRaise([...classified.scanner, ...preloadedWithoutStock], stock);
    let stockRowsToRaise = rowsToRaise.length, pairsToAdd = rowsToRaise.reduce((sum, row) => sum + row.added, 0);
    stockRowsToRaise += classified.missing.reduce((sum, row) => sum + Object.keys(row.quantities || {}).length, 0);
    pairsToAdd += classified.missing.reduce((sum, row) => sum + Number(row.pairs || 0), 0);
    const preloaded = new Set(classified.preloaded);
    const statusRowsToUpdate = matched.reduce((sum, row) => {
      const state = sazStockStatus(stock, row, preloaded.has(row));
      return sum + row.candidates.filter(product => product.estado !== state).length;
    }, 0);
    return {
      context, juarez, classified, rowsToRaise,
      summary: {
        fileName: parsed.fileName, sourceRows: parsed.sourceRows, validProducts: parsed.products.length,
        variants: parsed.variants, pairs: parsed.pairs, blockedRows: parsed.blockedRows || [],
        matchedProducts: matched.length, missingProducts: classified.missing.length,
        scannerProducts: classified.scanner.length, preloadedProducts: classified.preloaded.length + classified.missing.length,
        statusRowsToUpdate, stockRowsToRaise, pairsToAdd,
        preloadedProductsWithoutStock: preloadedWithoutStock.length + classified.missing.length,
        pricesToChange: 0, imagesToChange: 0,
        missingSample: classified.missing.slice(0, 20).map(row => ({ estilo: row.estilo, color: row.color, pairs: row.pairs })),
      },
    };
  }

  async function previewSazReconciliation(parsed, onProgress) {
    return (await prepareSazReconciliation(parsed, onProgress)).summary;
  }

  async function createSazPreloadedProducts(context, rows, fileName) {
    const payload = rows.map(row => ({
      organization_id: context.organization.id, source_system: 'saz_precargado', source_id: row.key,
      match_key: [row.estilo, row.color, row.marca].map(catalogText).join('|'), estilo: catalogText(row.estilo), color: row.color,
      precio: 0, marca: row.marca || '', proveedor: '', temporada: row.temporada || '', sublinea: row.sublinea || '',
      departamento: row.departamento || '', clasificacion: row.clasificacion || '', linea: row.linea || '', corrida: '',
      acabado: row.acabado || '', forro: row.forro || '', catalogo: row.catalogo || '', status: 1,
      observaciones: `Alta confirmada por ${fileName}; precio e imagen pendientes de revision`, costo: 0, descripcion: '',
      estado: 'YA PRECARGADO EN SAZ', activo: true, imagen: '',
    }));
    for (const group of chunks(payload, 80)) {
      const { error } = await client.from('products').upsert(group, { onConflict: 'organization_id,source_system,source_id' });
      if (error) throw error;
    }
  }

  async function applySazReconciliation(parsed, onProgress) {
    invalidateRelationalInventory();
    let prepared = await prepareSazReconciliation(parsed, onProgress);
    const productsCreated = prepared.classified.missing.length;
    if (prepared.classified.missing.length) {
      onProgress?.(`Creando ${prepared.classified.missing.length} ficha(s) YA PRECARGADO EN SAZ…`);
      await createSazPreloadedProducts(prepared.context, prepared.classified.missing, parsed.fileName);
      branchStockContext = null;
      prepared = await prepareSazReconciliation(parsed, onProgress);
      if (prepared.classified.missing.length) throw new Error(`No se pudieron crear ${prepared.classified.missing.length} ficha(s).`);
    }
    const now = new Date().toISOString(), { context, juarez, classified, rowsToRaise } = prepared;
    onProgress?.('Actualizando registro SAZ…');
    const registryAfter = new Map();
    const registryBodies = classified.scanner.map(row => {
      const body = {
        organization_id: context.organization.id, product_id: row.canonical.id,
        estilo: catalogText(row.canonical.estilo), color: catalogText(row.canonical.color),
        source_files: [...new Set([...(row.registered?.source_files || []), parsed.fileName])], last_registered_at: now,
      };
      const lookupKey = row.registered?.lookup_key || productLookupKey(row.canonical);
      body.lookup_key = lookupKey;
      return body;
    });
    const savedRegistry = [];
    for (const group of chunks(registryBodies, 80)) {
      const { data, error } = await client.from('saz_product_registry').upsert(group, { onConflict: 'organization_id,lookup_key' }).select('id,product_id,lookup_key');
      if (error) throw error;
      savedRegistry.push(...(data || []));
    }
    const registryByProduct = new Map(savedRegistry.map(row => [row.product_id, row]));
    for (const row of classified.scanner) {
      const registered = registryByProduct.get(row.canonical.id);
      if (!registered) throw new Error(`No se pudo registrar ${row.canonical.estilo} · ${row.canonical.color} en SAZ.`);
      registryAfter.set(row.item.key, registered);
    }
    const stockResult = await applyBranchStock({ branchId: juarez.id, rows: rowsToRaise, mode: 'set', sourceName: parsed.fileName });
    const matched = [...classified.scanner, ...classified.preloaded];
    const preloaded = new Set(classified.preloaded);
    const productIds = matched.flatMap(row => row.candidates.map(product => product.id));
    const afterStock = await stockSnapshotForProducts(juarez.id, productIds);
    const projectionRows = [], desiredSizes = new Set();
    for (const row of classified.scanner) {
      const registered = registryAfter.get(row.item.key);
      for (const [size, quantity] of Object.entries(row.item.quantities || {})) {
        const variant = afterStock.variantByKey.get(`${row.canonical.id}|${size}`)
          || row.candidates.map(product => afterStock.variantByKey.get(`${product.id}|${size}`)).find(Boolean);
        if (!variant) continue;
        desiredSizes.add(`${registered.id}|${size}`);
        projectionRows.push({ organization_id: context.organization.id, branch_id: juarez.id, registry_id: registered.id, variant_id: variant.id, size, quantity: Number(quantity), source_files: [parsed.fileName], registered_at: now });
      }
    }
    for (const group of chunks(projectionRows, 100)) {
      const { error } = await client.from('saz_registered_stock').upsert(group, { onConflict: 'branch_id,registry_id,size' });
      if (error) throw error;
    }
    const registryIds = [...registryAfter.values()].map(row => row.id);
    if (registryIds.length) {
      const existing = [];
      for (const group of chunks(registryIds, 100)) existing.push(...await pagedQuery(() => client.from('saz_registered_stock').select('id,registry_id,size,quantity').eq('branch_id', juarez.id).in('registry_id', group)));
      const stale = existing.filter(row => Number(row.quantity) > 0 && !desiredSizes.has(`${row.registry_id}|${window.ClaremmSazReconcile.sizeKey(row.size)}`));
      for (const group of chunks(stale.map(row => row.id), 80)) {
        const { error } = await client.from('saz_registered_stock').update({ quantity: 0, updated_at: now }).in('id', group);
        if (error) throw error;
      }
    }
    const statusGroups = new Map();
    for (const row of matched) {
      const estado = sazStockStatus(afterStock, row, preloaded.has(row));
      if (!statusGroups.has(estado)) statusGroups.set(estado, new Set());
      for (const product of row.candidates) if (product.estado !== estado) statusGroups.get(estado).add(product.id);
    }
    for (const [estado, ids] of statusGroups) {
      for (const group of chunks([...ids], 80)) {
        const { error } = await client.from('products').update({ estado }).eq('organization_id', context.organization.id).in('id', group);
        if (error) throw error;
      }
    }
    const { error: batchError } = await client.from('saz_registration_batches').upsert({
      organization_id: context.organization.id, branch_id: juarez.id, source_file: parsed.fileName, registered_on: now.slice(0, 10),
      product_count: classified.scanner.length, variant_count: projectionRows.length,
      pair_count: projectionRows.reduce((sum, row) => sum + Number(row.quantity || 0), 0),
      validation_notes: { sha256: parsed.sha256, source_rows: parsed.sourceRows, blocked_rows: parsed.blockedRows?.length || 0, preloaded_stock_only_if_zero: true }, imported_by: user.id,
    }, { onConflict: 'organization_id,branch_id,source_file' });
    if (batchError) throw batchError;
    invalidateRelationalInventory();
    const { error: runError } = await client.from('inventory_migration_runs').insert({
      organization_id: context.organization.id, branch_id: juarez.id,
      source_summary: { file: parsed.fileName, sha256: parsed.sha256, mode: 'existencia_saz_reconciliation', domain_event: ['StockIncreased'], juarez_decreases: 0, status: 'REGISTRADO EN SAZ', preloaded_status: 'YA PRECARGADO EN SAZ', blocked_rows: parsed.blockedRows || [] },
      product_count: classified.scanner.length + classified.preloaded.length, variant_count: projectionRows.length,
      pair_count: projectionRows.reduce((sum, row) => sum + Number(row.quantity || 0), 0), created_by: user.id,
    });
    if (runError) throw runError;
    branchStockContext = null;
    try { await store.refreshSazPrepCatalog?.(); } catch {}
    return { completed: true, productsCreated, scannerProducts: classified.scanner.length, preloadedProducts: classified.preloaded.length, stockRowsRaised: stockResult.appliedRows, pairsAdded: stockResult.appliedPairs, protectedRows: stockResult.protectedRows, blockedRows: parsed.blockedRows || [] };
  }

  async function visionScope() {
    const context = branchStockContext || inventoryContext;
    const branch = context?.branches?.find(item => item.code === 'JUAREZ') || context?.branches?.[0];
    if (!client || !context?.organization?.id || !branch?.id) return null;
    const { data } = await client.auth.getSession();
    const token = data?.session?.access_token;
    return token ? { token, organization: context.organization.id, branch: branch.id } : null;
  }

  window.claremmCloud = { visionScope, recordCaptures, syncAll, listRelationalStock, captureBranches: () => branchStockContext?.branches || inventoryContext?.branches || [], loadBranchStockContext, searchBranchCatalog, searchRelationalInventory, peekRelationalInventory, cancelRelationalInventorySearch, hydrateRelationalImages, hydrateRelationalRuns, uploadRelationalProductImage, updateRelationalStylePrice, updateRelationalProductField, duplicateRelationalProduct, getRelationalStylePrice, listAllProductImages, validateBranchStockRows, applyBranchStock, listRecentBranchStock, listCatalogReview, reviewCatalogProduct, listSazPrepGaps, previewSazReconciliation, applySazReconciliation };
  window.addEventListener('online', () => syncAll().then(() => store.refreshSazPrepCatalog?.()).catch(error => setCloudStatus(cloudErrorMessage(error), 'warn')));

  byId('cloudLogin').onclick = async () => {
    if (!client) return alert('Supabase aún no está configurado.');
    const email = byId('cloudEmail').value.trim(), password = byId('cloudPassword').value;
    if (!email || !password) return alert('Escribe correo y contraseña.');
    byId('cloudLogin').disabled = true;
    const { error } = await client.auth.signInWithPassword({ email, password });
    byId('cloudLogin').disabled = false;
    if (error) alert('No se pudo iniciar sesión: ' + error.message);
  };

  byId('cloudRegister').onclick = async () => {
    if (!client) return alert('Supabase aún no está configurado.');
    const email = byId('cloudEmail').value.trim(), password = byId('cloudPassword').value;
    if (!email || password.length < 6) return alert('Usa un correo válido y una contraseña de al menos 6 caracteres.');
    byId('cloudRegister').disabled = true;
    const { data, error } = await client.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: authRedirectUrl() },
    });
    byId('cloudRegister').disabled = false;
    if (error) return alert('No se pudo crear la cuenta: ' + error.message);
    if (!data.session) {
      setCloudStatus('Solicitud recibida. Si la cuenta está pendiente recibirás un correo; si ya fue confirmada, inicia sesión.', 'ok');
      alert('Revisa el correo y la carpeta de spam. Si esta cuenta ya fue confirmada, no se enviará otro mensaje: inicia sesión directamente.');
    }
  };

  byId('cloudResend').onclick = async () => {
    if (!client) return alert('Supabase aún no está configurado.');
    const email = byId('cloudEmail').value.trim();
    if (!email || !email.includes('@')) return alert('Escribe el correo de la cuenta que quieres confirmar.');
    byId('cloudResend').disabled = true;
    setCloudStatus('Solicitando un correo de confirmación nuevo…');
    const { error } = await client.auth.resend({
      type: 'signup',
      email,
      options: { emailRedirectTo: authRedirectUrl() },
    });
    byId('cloudResend').disabled = false;
    if (error) {
      const message = cloudErrorMessage(error);
      setCloudStatus(message, 'warn');
      return alert(message);
    }
    setCloudStatus('Solicitud aceptada. Revisa la bandeja de entrada y spam; abre solamente el mensaje más reciente.', 'ok');
  };

  byId('cloudLogout').onclick = async () => { if (client) await client.auth.signOut(); };
  byId('cloudSync').onclick = () => syncAll().then(() => {
    invalidateRelationalInventory();
    document.dispatchEvent(new CustomEvent('claremm-inventory-refresh'));
    if (byId('inventorySazFilter')?.value === 'prep') return store.refreshSazPrepCatalog?.();
  }).catch(error => setCloudStatus(`No se pudo sincronizar: ${cloudErrorMessage(error)}`, 'warn'));

  (async () => {
    try {
      const response = await fetch('./api/supabase-config', { cache: 'no-store' });
      if (!response.ok) throw new Error('not_configured');
      const config = await response.json();
      if (!window.supabase?.createClient) throw new Error('library_unavailable');
      client = window.supabase.createClient(config.url, config.publishableKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
      client.auth.onAuthStateChange((_event, session) => setTimeout(() => {
        if (session) clearAuthFragment();
        handleSession(session);
      }, 0));
      const { data } = await client.auth.getSession();
      if (data.session) clearAuthFragment();
      await handleSession(data.session);
      if (!data.session && initialAuthError) {
        clearAuthFragment();
        setCloudStatus(initialAuthError, 'warn');
      }
    } catch {
      updateAuthUi();
      setCloudStatus('Supabase no está configurado; los datos siguen guardándose localmente.', 'muted');
    }
  })();
})();
