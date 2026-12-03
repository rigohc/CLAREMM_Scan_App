import { selectTenant, tenantRpc } from './tenant-service.mjs';

const TZ = 'America/Mexico_City';
const PAGE = 1000;
const MAX_PAGES = 50;
const CONTEXT_KEY = 'rastro-v2-branch:';
export const ALL_BRANCHES = 'all';
const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const labelFormat = new Intl.DateTimeFormat('es-MX', { timeZone: 'UTC', weekday: 'short' });

export function dayKey(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf())) return '';
  const parts = Object.fromEntries(dayFormat.formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function daySeries(days, now = new Date()) {
  const end = new Date(dayKey(now) + 'T12:00:00Z');
  return Array.from({ length: days }, (_, index) => {
    const date = new Date(end);
    date.setUTCDate(end.getUTCDate() - days + 1 + index);
    return { key: date.toISOString().slice(0, 10), label: labelFormat.format(date).replace('.', ''), count: 0 };
  });
}

export function captureSeries(movements, days, now = new Date()) {
  const series = daySeries(days, now);
  const byDay = new Map(series.map(item => [item.key, item]));
  for (const movement of movements) {
    const day = byDay.get(dayKey(movement.created_at));
    if (day) day.count++;
  }
  return series;
}

export function aggregateStock(levels, branches) {
  const styles = new Set();
  const variants = new Set();
  const brandTotals = new Map();
  const branchTotals = new Map(branches.map(branch => [branch.id, { label: branch.name, value: 0 }]));
  let pairs = 0;
  for (const level of levels) {
    const variant = level.product_variants;
    const product = variant?.products;
    const branch = branchTotals.get(level.branch_id);
    const quantity = Number(level.quantity);
    if (!product || !branch || !Number.isSafeInteger(quantity) || quantity <= 0) continue;
    const style = window.ClaremmInventorySearch.compactEstilo(product.estilo);
    const color = window.ClaremmSazPrepExcel.colorKey(product.color);
    const size = window.ClaremmSazPrepExcel.sizeKey(variant.size);
    if (style) styles.add(style);
    if (style && color && size) variants.add(JSON.stringify([style, color, size]));
    else variants.add(JSON.stringify([variant.id]));
    pairs += quantity;
    branch.value += quantity;
    const brand = String(product.marca || '').trim() || 'Sin marca';
    const key = window.ClaremmInventorySearch.normalize(brand);
    const previous = brandTotals.get(key);
    if (previous) previous.value += quantity;
    else brandTotals.set(key, { label: brand, value: quantity });
  }
  const brands = [...brandTotals.values()].sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, 'es'));
  const leadingBrands = brands.slice(0, 5);
  const other = brands.slice(5).reduce((sum, brand) => sum + brand.value, 0);
  if (other) leadingBrands.push({ label: 'Otras marcas', value: other });
  return { pairs, styles: styles.size, variants: variants.size, brands: leadingBrands, branches: [...branchTotals.values()] };
}

function reviewMeta(description) {
  const source = String(description || '');
  const prefix = 'CLAREMM_REVIEW:';
  const index = source.indexOf(prefix);
  if (index < 0) return null;
  try { return JSON.parse(source.slice(index + prefix.length).trim()); } catch { return null; }
}

export function countPendingReviews(rows, branchCode) {
  const normalize = window.ClaremmInventorySearch.normalize;
  const branchKey = value => normalize(value).replace(/[ _]+/g, '_');
  const selected = branchKey(branchCode);
  return rows.reduce((count, row) => {
    const meta = reviewMeta(row.descripcion);
    return normalize(meta?.status) === 'PENDIENTE' && (!selected || branchKey(meta.branch_code) === selected) ? count + 1 : count;
  }, 0);
}

export function pendingCaptures(userId, storage = localStorage) {
  if (!userId) return null;
  const prefix = `claremmscan-relational-captures-v1:${userId}:`;
  try {
    return Object.keys(storage).filter(key => key.startsWith(prefix)).reduce((acc, key) => {
      const value = JSON.parse(storage.getItem(key));
      if (!Array.isArray(value)) throw Error('Cola inválida');
      return acc + value.length;
    }, 0);
  } catch { return null; }
}

export function rememberedBranch(context) {
  const fallback = context.scoped ? context.branches[0]?.id || ALL_BRANCHES : ALL_BRANCHES;
  try {
    const value = localStorage.getItem(CONTEXT_KEY + context.user.id + ':' + context.organization.id);
    if (value == null && context.organization.name?.trim().toUpperCase() === 'CLAREMM' &&
        localStorage.getItem('claremmscan-cloud-owner-v1') === context.user.id) {
      const previous = window.ClaremmInventorySearch.normalize(localStorage.getItem('claremmscan-active-branch-v1'));
      const tail = previous.match(/(?:^|[ _])(JUAREZ|NUEVO[ _]LEON)$/)?.[1]?.replace(' ', '_');
      return context.branches.find(branch => branch.code === tail)?.id || fallback;
    }
    return context.branches.some(branch => branch.id === value) ? value : fallback;
  } catch { return fallback; }
}

export function rememberBranch(context, branch) {
  if (!context?.user || !context.organization || context.demo) return;
  try { localStorage.setItem(CONTEXT_KEY + context.user.id + ':' + context.organization.id, branch); } catch {}
}

export function createStore(initial) {
  let state = initial;
  const listeners = new Set();
  return {
    get: () => state,
    set(patch) {
      state = { ...state, ...patch };
      for (const listener of listeners) listener(state);
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
}

function withSignal(query, signal) {
  return signal ? query.abortSignal(signal) : query;
}

async function rows(query) {
  const { data, error } = await query;
  if (error) throw Object.assign(new Error(error.message || 'La consulta fue rechazada.'), { code: error.code });
  if (!Array.isArray(data)) throw new Error('La consulta no devolvió filas válidas.');
  return data;
}

async function paged(build, signal) {
  const all = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    if (signal?.aborted) throw new DOMException('Consulta cancelada', 'AbortError');
    const data = await rows(withSignal(build().range(page * PAGE, (page + 1) * PAGE - 1), signal));
    all.push(...data);
    if (data.length < PAGE) return all;
  }
  const boundary = MAX_PAGES * PAGE;
  const overflow = await rows(withSignal(build().range(boundary, boundary), signal));
  if (!overflow.length) return all;
  throw new Error('La lectura excede el límite de esta vista. Selecciona una sucursal.');
}

async function catalogReviewRows(client, organization, signal) {
  try {
    return await paged(() => client.rpc('rastro_catalog_review_rows', { p_org: organization }, { get: true }).order('id'), signal);
  } catch (error) {
    if (error.code !== 'PGRST202') throw error;
    const boundary = digit => digit + '0000000-0000-0000-0000-000000000000';
    const bounds = ['0', '2', '4', '6', '8', 'a', 'c', 'e'];
    const reviews = [];
    for (const offset of [0, 2, 4, 6]) {
      const pages = await Promise.all(bounds.slice(offset, offset + 2).map((digit, index) => paged(() => {
        const query = client.from('products').select('id,descripcion').eq('organization_id', organization)
          .eq('activo', true).gte('id', boundary(digit)).like('descripcion', '%CLAREMM_REVIEW:%').order('id');
        const end = bounds[offset + index + 1];
        return end ? query.lt('id', boundary(end)) : query;
      }, signal)));
      reviews.push(...pages.flat());
    }
    return reviews;
  }
}

async function sazDashboardStock(client, organization, branch, signal) {
  const [batch] = await rows(withSignal(client.from('saz_registration_batches').select('source_file,registered_on')
    .eq('organization_id', organization).eq('branch_id', branch.id).order('registered_on', { ascending: false, nullsFirst: false })
    .order('updated_at', { ascending: false }).limit(1), signal));
  if (!batch?.registered_on) return null;
  const balances = await paged(() => client.from('saz_registered_stock')
    .select('quantity,branch_id,registry_id,size,saz_product_registry!inner(estilo,color,products!inner(marca))')
    .eq('organization_id', organization).eq('branch_id', branch.id).contains('source_files', [batch.source_file]).gt('quantity', 0)
    .order('registry_id').order('size'), signal);
  const levels = balances.map(balance => ({ quantity: balance.quantity, branch_id: balance.branch_id, product_variants: {
    id: JSON.stringify([balance.registry_id, balance.size]), size: balance.size, products: {
      ...balance.saz_product_registry, marca: balance.saz_product_registry.products.marca,
    },
  } }));
  return { ...aggregateStock(levels, [branch]), source: 'saz', reportDate: batch.registered_on };
}

function sdkScript() {
  if (window.supabase?.createClient) return Promise.resolve(window.supabase);
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timeout = setTimeout(() => { script.remove(); reject(new Error('La biblioteca de sesión no respondió.')); }, 8000);
    script.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/dist/umd/supabase.js';
    script.integrity = 'sha384-A97u3Qnt9GZHURO9YJZRe7VQgGUeFzcv6I1oIGnUTxQrCxnpQMwR0/G8F2zt9abZ';
    script.crossOrigin = 'anonymous';
    script.onload = () => {
      clearTimeout(timeout);
      if (window.supabase?.createClient) resolve(window.supabase);
      else reject(new Error('La biblioteca de sesión no está disponible.'));
    };
    script.onerror = () => {
      clearTimeout(timeout);
      script.remove();
      reject(new Error('La biblioteca de sesión no está disponible.'));
    };
    document.head.append(script);
  });
}

export async function connect() {
  const response = await fetch('/api/supabase-config', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error('Esta instalación no tiene una conexión de inventario disponible.');
  const settings = await response.json();
  if (!settings.url || !settings.publishableKey) throw new Error('La conexión de inventario está incompleta.');
  const sdk = await sdkScript();
  const client = sdk.createClient(settings.url, settings.publishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: location.pathname === '/login' },
  });
  const loopback = host => ['localhost', '127.0.0.1', '[::1]'].includes(host);
  const isolated = loopback(location.hostname) && loopback(new URL(settings.url).hostname);
  const remote = !isolated && location.protocol === 'https:' && new URL(settings.url).protocol === 'https:';
  const staging = remote && settings.staging;
  const pilot = remote && settings.pilot;
  const onlyOrganization = pilot?.organization || null;
  const permittedTenants = staging && Array.isArray(staging.organizations) ? staging.organizations : pilot?.managed ? [onlyOrganization] : null;
  const allows = capability => Boolean(permittedTenants?.length && staging?.capabilities?.includes(capability) ||
    onlyOrganization && pilot.capabilities?.includes(capability));
  const catalogWrites = isolated && settings.rastroCatalogWrites === true || allows('catalog');
  const normalizedKeys = isolated && (catalogWrites || settings.rastroInventoryKeys === true) || allows('normalized');
  const scanDrafts = (isolated && settings.rastroScanDrafts === true) || allows('scan-drafts');
  const scanCloud = isolated && settings.rastroScanWrites === true && settings.rastroScanCloud === true || allows('scan');
  return { client, catalogWrites, normalizedKeys, permittedTenants, onlyOrganization, workerReady:pilot ? pilot.workerReady : undefined,
    scanWrites: isolated && settings.rastroScanWrites === true || scanCloud,
    tenantPilot: isolated && settings.rastroTenantPilot === true || Boolean(permittedTenants?.length), legacyOrganization: settings.rastroLegacyOrganization,
    authStorageKey: 'sb-' + new URL(settings.url).hostname.split('.')[0] + '-auth-token',
    operationsPilot: isolated && settings.rastroOperationsPilot === true || allows('operations'),
    reportsPilot: isolated && settings.rastroReportsPilot === true || allows('reports'), scanCloud, scanDrafts,
    labelPilot: scanCloud && (isolated && settings.rastroLabelPilot === true || allows('labels')) };
}

export async function loadContext(client, session, signal, organizationId, { tenantPilot = false, legacyOrganization, permittedTenants, onlyOrganization } = {}) {
  const user = session?.user;
  if (!user) return null;
  if (tenantPilot) {
    const account = await tenantRpc(client,'rastro_tenant_context',{},signal);
    const organizations = (account.organizations || []).filter(item=>!permittedTenants || item.managed && permittedTenants.includes(item.id));
    const selected = selectTenant(organizations,organizationId,legacyOrganization);
    const organization = selected?.active ? {id:selected.id,name:selected.name,currency:selected.currency,timezone:selected.timezone} : null;
    return { user, organization, organizations, tenantPilot, platform:onlyOrganization ? null : account.platform, mayCreate:!permittedTenants && account.mayCreate,
      managed:!!selected?.managed, scoped:!!selected?.scoped, suspended:!!selected && !selected.active,
      features:{bulk:selected?.bulk,saz:selected?.saz,legacySet:selected?.legacySet},
      selection:selected?.id || null, role:selected?.role, branches:organization ? selected.branches : [],
      canOperate:!!organization && selected.branches.length>0 && ['admin','editor','operator'].includes(selected.role) };
  }
  const memberships = await rows(withSignal(client.from('organization_members')
    .select('role,is_default,organizations(id,name)').eq('user_id', user.id), signal));
  const known = memberships.filter(item => item.organizations?.id && (!onlyOrganization || item.organizations.id === onlyOrganization));
  const membership = known.find(item => item.organizations.id === organizationId) || known.find(item => item.organizations.id === legacyOrganization)
    || known.find(item => item.is_default) || known[0];
  if (!membership) throw new Error('La cuenta no tiene una empresa asignada.');
  const organization = membership.organizations;
  const branches = await rows(withSignal(client.from('branches').select('id,code,name')
    .eq('organization_id', organization.id).eq('active', true).order('name'), signal));
  const role = membership.role;
  return { user, organization, organizations: known.map(item => item.organizations), branches, role, canOperate: ['admin', 'editor', 'operator'].includes(role) };
}

export async function loadDashboard(client, context, branchId, days, signal, onStock) {
  const organization = context.organization.id;
  const branches = branchId === ALL_BRANCHES ? context.branches : context.branches.filter(branch => branch.id === branchId);
  const branchIds = branches.map(branch => branch.id);
  const branchCodes = new Map(branches.map(branch => [branch.id, branch.name]));
  const now = new Date();
  const firstDay = daySeries(days, now)[0].key;
  const selected = branches.find(branch => branch.id === branchId);
  const movementQuery = columns => client.from('inventory_movements_relational').select(columns)
    .eq('organization_id', organization).in('branch_id', branchIds);
  const inventoryStock = () => context.managed ? tenantRpc(client,'rastro_tenant_summary',{p_org:organization,p_branch:branchId === ALL_BRANCHES ? null : branchId},signal)
      : branchIds.length ? paged(() => client.from('inventory_levels')
      .select('quantity,branch_id,product_variants!inner(id,size,products!inner(estilo,color,marca,organization_id,activo))')
      .in('branch_id', branchIds).gt('quantity', 0)
      .eq('product_variants.products.organization_id', organization).eq('product_variants.products.activo', true)
      .order('branch_id').order('variant_id'), signal).then(levels => aggregateStock(levels, branches)) : aggregateStock([], branches);
  const stock = !context.managed && !context.scoped && selected?.code === 'JUAREZ'
    ? sazDashboardStock(client, organization, selected, signal).then(report => report ?? inventoryStock())
    : inventoryStock();
  const reads = {
    stock: Promise.resolve(stock).then(value => { onStock?.(value); return value; }),
    reviews: context.scoped ? null : catalogReviewRows(client, organization, signal)
      .then(result => countPendingReviews(result, selected?.code)),
    saz: context.managed || selected && selected.code !== 'JUAREZ' ? null : (async () => {
      const { count, error } = await withSignal(client.from('products').select('id', { count: 'exact', head: true })
        .eq('organization_id', organization).eq('activo', true).in('estado', ['PENDIENTE EN SAZ', 'PRECARGADO SIN STOCK']), signal);
      if (error || count == null) throw new Error('No se pudo contar la revisión SAZ.');
      return count;
    })(),
    activity: branchIds.length && !context.scoped ? paged(() => movementQuery('id,created_at').like('reason', 'Captura scanner%')
      .gte('created_at', firstDay + 'T00:00:00-06:00').order('id'), signal)
      .then(result => captureSeries(result, days, now)) : captureSeries([], days, now),
    recent: branchIds.length && !context.scoped ? rows(withSignal(movementQuery('id,branch_id,operation,created_at,quantity,previous_quantity,new_quantity,reason,product_variants(size,products(id,estilo,color))')
      .order('created_at', { ascending: false }).order('id').limit(12), signal))
      .then(result => result.map(row => ({ ...row, branch: branchCodes.get(row.branch_id) }))) : [],
  };
  const keys = Object.keys(reads);
  const outcomes = await Promise.allSettled(Object.values(reads));
  if (signal?.aborted) throw new DOMException('Consulta cancelada', 'AbortError');
  const errors = keys.filter((_, index) => outcomes[index].status === 'rejected');
  return {
    ...Object.fromEntries(keys.map((key, index) => [key, outcomes[index].value ?? null])),
    errors, readAt: new Date().toISOString(),
  };
}
