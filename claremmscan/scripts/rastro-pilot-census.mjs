import assert from 'node:assert/strict';

const origin = new URL(process.env.SUPABASE_URL || '');
assert.ok(origin.protocol === 'https:' && origin.pathname === '/' && !origin.username && !origin.password && !origin.search && !origin.hash,
  'Configura un origen HTTPS de Supabase sin ruta ni credenciales.');
const key = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;
const email = process.env.SUPABASE_MIGRATION_EMAIL;
const password = process.env.SUPABASE_MIGRATION_PASSWORD;
assert.ok(key && email && password, 'Configura credenciales autorizadas de lectura.');
const headers = { apikey: key };
const response = await fetch(new URL('/auth/v1/token?grant_type=password', origin), {
  method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
  body: JSON.stringify({ email, password }), signal: AbortSignal.timeout(12_000),
});
assert.ok(response.ok, 'Auth rechazó la cuenta de lectura (HTTP ' + response.status + ').');
const { access_token: token, user } = await response.json();
assert.ok(token && user?.id, 'Auth no devolvió una sesión de lectura.');
headers.Authorization = 'Bearer ' + token;
const get = (path, init = {}) => fetch(new URL(path, origin), {
  ...init, headers: { ...headers, ...init.headers }, signal: AbortSignal.timeout(18_000),
});
const rest = (resource, args, init) => get('/rest/v1/' + resource + '?' + new URLSearchParams(args), init);
const rows = async (resource, args) => {
  const result = await rest(resource, args);
  assert.ok(result.ok, 'Lectura rechazada de ' + resource + ' (HTTP ' + result.status + ').');
  return result.json();
};
const scoped = organization => ({ organization_id: 'eq.' + organization });
const count = async (resource, args) => {
  const result = await rest(resource, { select: 'id', limit: 1, ...args }, { method: 'HEAD', headers: { Prefer: 'count=exact' } });
  const n = result.headers.get('content-range')?.match(/\/(\d+)$/)?.[1];
  return result.ok && n != null ? Number(n) : { status: result.status };
};
const readBranch = async ({ id, code }) => {
  let pairs = 0, lines = 0;
  for (let offset = 0; ; offset += 1000) {
    const page = await rows('inventory_levels', {
      select: 'variant_id,quantity', branch_id: 'eq.' + id, order: 'variant_id.asc', limit: 1000, offset,
    });
    pairs += page.reduce((total, level) => total + Number(level.quantity), 0);
    lines += page.length;
    if (page.length < 1000) return { code, lines, pairs };
  }
};
try {
  const memberships = await rows('organization_members', { select: 'role,organizations(id,name)', user_id: 'eq.' + user.id });
  const membership = memberships.find(member => member.organizations?.name?.trim().toUpperCase() === 'CLAREMM');
  assert.ok(membership, 'La cuenta no tiene acceso a la organización CLAREMM.');
  const organization = membership.organizations.id;
  const scope = scoped(organization);
  const branches = await rows('branches', { select: 'id,code', ...scope, active: 'eq.true' });
  const [stock, products, variants, movements, saz, evidence, receipt, buckets, temporal] = await Promise.all([
    Promise.all(branches.map(readBranch)), count('products', scope),
    count('product_variants', { select: 'id,products!inner(organization_id)', 'products.organization_id': 'eq.' + organization }),
    count('inventory_movements_relational', scope), count('saz_product_registry', scope),
    count('rastro_scan_photos', scope), count('rastro_scan_receipts', { select: 'event_id', ...scope }),
    Promise.all(['product-images', 'rastro-scan-evidence'].map(async bucket => {
      const probe = await get('/storage/v1/bucket/' + bucket);
      return { bucket, status: probe.status };
    })),
    get('/rest/v1/').then(query => query.ok ? query.json() : null),
  ]);
  const rpcs = Object.keys(temporal?.paths || {}).filter(path => /^\/rpc\/(rastro_|claremm_increase_stock)/.test(path));
  console.log(JSON.stringify({ checkedAt: new Date(), organization, role: membership.role, stock, products, variants,
    movements, saz, evidence, receipt, buckets, rpcs, visibility: 'Cuenta autenticada y RLS. El censo no es un respaldo ni una lectura de pg_catalog.' }, null, 2));
} finally {
  await get('/auth/v1/logout?scope=local', { method: 'POST' }).catch(() => {});
}
