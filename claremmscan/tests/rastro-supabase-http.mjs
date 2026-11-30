import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import './rastro-identities.mjs';
import { loadContext, loadDashboard } from '../app/data.mjs';
import { rpcScanWriter } from '../app/scan-workflow.mjs';
import { createInventoryRepository, rpcCatalogWriter, supabaseInventorySource } from '../app/inventory-repository.mjs';

globalThis.window = globalThis;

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
  return { user, session, client: publicClient, password };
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

if (process.env.RASTRO_TEST_SCAN === '1') {
  const first = rpcScanWriter(operator.client);
  const partner = await user('segundo-escaner');
  await valid(service.from('organization_members').insert({ organization_id: org, user_id: partner.user.id, role: 'operator' }));
  const second = rpcScanWriter(partner.client);
  const now = new Date().toISOString();
  const common = {
    organization: org, branch, product, style: '34', color: 'CAFE', size: '21.5', quantity: 1,
    session: id(), photo: id(), fingerprint: suffix.repeat(8), sequence: 1, ordinal: 1, capturedAt: now,
    receivedAt: now, source: 'file', location: { room: '01', zone: 'A', shelf: '03' }, clarification: [id()],
  };
  const firstBox = { ...common, event: id(), capture: id() };
  const secondBox = { ...common, fingerprint: (suffix.slice(1) + suffix[0]).repeat(8), event: id(), capture: id(), photo: id() };
  const thirdBox = { ...firstBox, ordinal: 2, event: id(), capture: id() };
  const signal = AbortSignal.timeout(20_000);
  assert.equal((await repo.captureLookup('000034')).products.length, 2);
  assert.equal((await repo.captureLookup('00')).products.length, 0);
  assert.equal((await repo.captureLookup('RI380')).products.length, 0);
  assert.equal((await repo.captureLookup('RI-380')).products[0].id, duplicateCommercialCode);
  assert.equal((await repo.list({ filters: { query: '000034', color: 'CAFÉ' }, branch })).rows[0].pairs, 2);

  const [one, other, replay] = await Promise.all([first(firstBox, signal), second(secondBox, signal), first(firstBox, signal)]);
  assert.deepEqual(one, replay);
  assert.notEqual(other.movement_id, one.movement_id);
  assert.equal(one.variant_id, variant);
  assert.equal(other.variant_id, variant);
  await assert.rejects(second({ ...firstBox, event: id(), capture: id(), ordinal: 3 }, signal), { code: '23505' });
  await assert.rejects(first({ ...firstBox, event: id(), photo: id(), ordinal: 3 }, signal), { code: '23505' });
  assert.equal((await first(thirdBox, signal)).variant_id, variant);
  await assert.rejects(first({ ...firstBox, location: { room: '02' } }, signal), { code: '22023' });
  await assert.rejects(first({ ...secondBox, event: id(), fingerprint: 'c'.repeat(64), size: '22.0' }, signal), { code: '22023' });
  await assert.rejects(first({ ...secondBox, event: id(), fingerprint: 'd'.repeat(64), style: 'RI380' }, signal), { code: '22023' });
  await assert.rejects(rpcScanWriter(viewer.client)({ ...firstBox, event: id() }, signal), { code: '42501' });
  await assert.rejects(rpcScanWriter(outsider.client)({ ...firstBox, event: id() }, signal), { code: '42501' });
  await valid(service.from('organization_members').update({ role: 'viewer' }).eq('organization_id', org).eq('user_id', partner.user.id));
  await assert.rejects(second(secondBox, signal), { code: '42501' });
  assert.ok((await operator.client.from('rastro_scan_receipts').select('intent')).error);

  repo.invalidate();
  const refreshed = await repo.list({ filters: { query: '000034', color: 'CAFÉ' }, branch });
  assert.equal(refreshed.rows[0].pairs, 5);
  const updatedDetail = await repo.detail(product);
  assert.equal(updatedDetail.products.find(row => row.id === product).variants[0].levels[0].quantity, 5);
  assert.equal((await repo.history([product], branch)).length, 3);
  const dashboard = await loadDashboard(operator.client, context, branch, 7, signal);
  assert.equal(dashboard.recent.length, 3);
  assert.equal(dashboard.stock.pairs, 5);
  console.log('Escáner HTTP local · dos cajas, reintento, foto repetida, aislamiento, revocación e invalidación de vistas verificados.');
}

if (process.env.RASTRO_TEST_SCAN_CLOUD === '1') {
  const { cloudTests } = await import('./rastro-scan-cloud-http.mjs');
  const fixture = await cloudTests({ service, operator, viewer, outsider, valid, user, org, branch, product, variant });
  if (process.env.RASTRO_TEST_LABELS === '1') {
    const { labelsTests } = await import('./rastro-labels-http.mjs');
    Object.assign(fixture, await labelsTests({ service, operator, viewer, outsider, valid, user, org, branch, product, fixture }));
  }
  if (process.env.RASTRO_TEST_OPERATIONS === '1') {
    const { operationsTests } = await import('./rastro-operations-http.mjs');
    Object.assign(fixture, await operationsTests({ service, operator, viewer, outsider, valid, user, org, branch, product }));
  }
  if (process.env.RASTRO_CLOUD_BROWSER_FIXTURE) {
    const login = process.env.RASTRO_CUTOVER_LOGIN === '1' ? { email:operator.user.email,password:operator.password,id:operator.user.id } : undefined;
    await writeFile(process.env.RASTRO_CLOUD_BROWSER_FIXTURE, JSON.stringify({ ...fixture, url: api.href, publishableKey: publicKey, login }),
      { mode: 0o600, flag: 'wx' });
  }
}

repo.close();
standard.close();
console.log('Supabase local HTTP · Auth, RLS, filtros PostgREST, clave SAZ, precio, Storage PNG, reintento y expiración verificados.');
