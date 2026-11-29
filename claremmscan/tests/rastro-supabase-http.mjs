import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import './rastro-identities.mjs';
import { loadContext } from '../v2/data.mjs';
import { createInventoryRepository, rpcCatalogWriter, supabaseInventorySource } from '../v2/inventory-repository.mjs';

const dependencies = createRequire(join(resolve(process.env.RASTRO_TEST_DEPS || '.'), 'package.json'));
const { createClient } = dependencies('@supabase/supabase-js');
const env = Object.fromEntries((await readFile(process.env.RASTRO_SUPABASE_STATUS_FILE, 'utf8')).split('\n')
  .filter(line => /^[A-Z0-9_]+=/.test(line)).map(line => {
    const split = line.indexOf('=');
    return [line.slice(0, split), line.slice(split + 1).replace(/^"|"$/g, '')];
  }));
const api = new URL(env.API_URL || env.SUPABASE_URL);
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(api.hostname), 'La prueba requiere un Supabase local descartable.');
const publicKey = env.ANON_KEY || env.PUBLISHABLE_KEY;
const adminKey = env.SERVICE_ROLE_KEY || env.SECRET_KEY;
assert.ok(publicKey && adminKey, 'Faltan las claves locales en la salida de Supabase status.');
const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const client = key => createClient(api.href, key, options);
const service = client(adminKey);
const id = randomUUID;
const suffix = id().slice(0, 8);
const org = id();
const neighbor = id();
const branch = id();
const product = id();
const duplicateCommercialCode = id();
const extraPresentation = id();
const png = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==', 'base64')], { type: 'image/png' });

async function valid(promise) {
  const { data, error } = await promise;
  if (error) throw Error(String(error.code || error.statusCode || '') + ' ' + error.message);
  return data;
}
async function user(name) {
  const email = name + '-' + suffix + '@rastro.test';
  const password = id() + 'Az0';
  const { user } = await valid(service.auth.admin.createUser({ email, password, email_confirm: true }));
  const publicClient = client(publicKey);
  const { session } = await valid(publicClient.auth.signInWithPassword({ email, password }));
  return { user, session, client: publicClient };
}
const operator = await user('operador');
const viewer = await user('consulta');
const outsider = await user('otra');
await valid(service.from('organizations').insert([
  { id: org, name: 'Rastro local ' + suffix, created_by: operator.user.id },
  { id: neighbor, name: 'Otra empresa local ' + suffix, created_by: outsider.user.id },
]));
await valid(service.from('organization_members').insert([
  { organization_id: org, user_id: operator.user.id, role: 'operator', is_default: true },
  { organization_id: org, user_id: viewer.user.id, role: 'viewer', is_default: true },
  { organization_id: neighbor, user_id: outsider.user.id, role: 'operator', is_default: true },
]));
await valid(service.from('branches').insert({ id: branch, organization_id: org, code: 'JUAREZ', name: 'Juárez de prueba' }));
await valid(service.from('products').insert([
  { id: product, organization_id: org, source_system: 'scanner', source_id: product, match_key: '000034|CAFE|MIRLO',
    estilo: '000034', color: 'CAFÉ', marca: 'MIRLO', precio: 500, linea: 'NIÑAS', corrida: '18-21.5' },
  { id: duplicateCommercialCode, organization_id: org, source_system: 'scanner', source_id: duplicateCommercialCode,
    match_key: 'RI-380|ROJO|MIRLO KIDS', estilo: 'RI-380', color: 'ROJO', marca: 'MIRLO KIDS', precio: 510, linea: 'NIÑAS', corrida: '18-21.5' },
  { id: extraPresentation, organization_id: org, source_system: 'scanner', source_id: extraPresentation,
    match_key: '034|BLANCO|MIRLO', estilo: ' 034 ', color: 'BLANCO', marca: 'MIRLO', precio: 500, linea: 'NIÑAS', corrida: '18.00–21.50' },
]));
const variant = id();
await valid(service.from('product_variants').insert({ id: variant, product_id: product, size: '21.50' }));
await valid(service.from('inventory_levels').insert({ branch_id: branch, variant_id: variant, quantity: 2 }));
await valid(service.from('saz_product_registry').insert({ organization_id: org, product_id: duplicateCommercialCode,
  lookup_key: 'RI-380|ROJO', estilo: 'RI-380', color: 'ROJO' }));
const context = await loadContext(operator.client, operator.session);
const source = supabaseInventorySource(operator.client, context, { normalizedKeys: true });
const repo = createInventoryRepository({ source, context, writer: rpcCatalogWriter(operator.client), isOnline: () => true });
const standard = createInventoryRepository({
  source: supabaseInventorySource(operator.client, context), context, isOnline: () => true,
});
const result = await repo.list({ filters: { query: '000034', color: 'CAFE', size: '021,500' }, branch, mode: 'catalog' });
assert.deepEqual(result.rows.map(row => row.id), [product]);
assert.equal(result.rows[0].pairs, 2);
assert.deepEqual((await repo.list({ filters: { marca: 'MIRLO', brandExact: true, color: 'CAFE' }, branch })).rows.map(row => row.id), [product]);
assert.equal((await repo.list({ filters: { marca: 'MIRLO' }, branch: 'all' })).rows.length, 3);
assert.equal((await repo.list({ filters: { query: '21.50' }, branch })).rows[0].id, product);
assert.equal((await standard.list({ filters: { query: '000034 MIRLO', color: 'CAFÉ' }, branch })).rows[0].id, product);
assert.equal((await repo.list({ filters: { query: 'RI380' }, branch: 'all' })).rows.length, 0);
assert.equal((await repo.list({ filters: { query: '', saz: 'loaded' }, branch: 'all' })).rows[0].id, duplicateCommercialCode);
assert.deepEqual(await valid(outsider.client.from('products').select('id').eq('organization_id', org)), []);
const detail = await repo.detail(product);
assert.deepEqual(new Set(detail.products.map(row => row.id)), new Set([product, extraPresentation]));

const command = { productId: product, reason: 'Validación HTTP aislada' };
const price = repo.preview({ ...command, kind: 'price', value: '575.50' }, detail);
assert.equal((await repo.commit(price, true)).updated, 2);
const directViewerAttempt = await viewer.client.rpc('rastro_apply_catalog_command', {
  p_organization: org, p_intent: { ...price, confirmed: true, eventId: id() },
});
assert.equal(directViewerAttempt.error?.code, '42501');

const foreignPath = org + '/products/test-' + suffix + '.png';
const deniedUpload = await outsider.client.storage.from('product-images').upload(foreignPath, png, { contentType: 'image/png' });
assert.ok(deniedUpload.error);
const tooLarge = new Blob([new Uint8Array(102401)], { type: 'image/png' });
assert.ok((await operator.client.storage.from('product-images').upload(foreignPath, tooLarge, { contentType: 'image/png' })).error);
const image = repo.preview({ ...command, kind: 'image', value: png }, await repo.detail(product));
const receipt = await repo.commit(image, true);
assert.deepEqual(await repo.commit(image, true), receipt);
const { imagen: path } = (await repo.detail(product)).products.find(row => row.id === product);
assert.ok(path.endsWith('/000034-CAFE.png'));
const signed = await repo.photo(path);
assert.equal((await fetch(signed.url)).status, 200);
assert.ok((await outsider.client.storage.from('product-images').createSignedUrl(path, 1)).error);
const { signedUrl } = await valid(operator.client.storage.from('product-images').createSignedUrl(path, 1));
await wait(2400);
assert.ok((await fetch(signedUrl)).status >= 400);

repo.close();
standard.close();
console.log('Supabase local HTTP · Auth, RLS, filtros PostgREST, clave SAZ, precio, Storage PNG, reintento y expiración verificados.');
