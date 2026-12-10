import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import handler from '../api/product-media.js';
import { assignMediaRole, galleryIntent, mediaPayload, retireMediaPhoto } from '../app/media-commands.mjs';
import { operationsService } from '../app/operations-service.mjs';
import { rasterMime, rasterSize } from '../lib/raster-format.mjs';

const deps = createRequire(resolve(process.env.RASTRO_TEST_DEPS || '.', 'package.json'));
const { createClient } = deps('@supabase/supabase-js');
const { Client } = deps('pg');
const env = Object.fromEntries((await readFile(process.env.RASTRO_SUPABASE_STATUS_FILE, 'utf8')).split('\n')
  .filter(line => /^[A-Z0-9_]+=/.test(line)).map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).replace(/^"|"$/g, '')]));
const api = new URL(env.API_URL);
const database = new URL(env.DB_URL);
assert.ok([api, database].every(url => ['127.0.0.1','localhost','[::1]'].includes(url.hostname)));
process.env.SUPABASE_URL = api.href;
process.env.SUPABASE_ANON_KEY = env.ANON_KEY;
process.env.RASTRO_MEDIA_SUPABASE_KEY = process.env.RASTRO_TEST_MODERN_MEDIA_KEY === '1' ? env.SECRET_KEY : env.SERVICE_ROLE_KEY;
const id = randomUUID;
const org = id(), other = id(), branch = id(), otherBranch = id(), shoe = id(), clothing = id(), sizeRun = id(), sibling = id(), variant = id();
const client = key => createClient(api.href, key, { auth: { persistSession: false, autoRefreshToken: false } });
const service = client(env.SERVICE_ROLE_KEY);
const pg = new Client(database.href);
const start = Date.now();

async function valid(promise) {
  const { data, error } = await promise;
  if (error) throw Error([error.code, error.message, error.details].filter(Boolean).join(' '));
  return data;
}

async function user(role) {
  const email = role + '-' + id() + '@rastro.test';
  const password = id() + 'vB!';
  const { user } = await valid(service.auth.admin.createUser({ email, password, email_confirm: true }));
  const connection = client(env.ANON_KEY);
  const { session } = await valid(connection.auth.signInWithPassword({ email, password }));
  return { id: user.id, connection, token: session.access_token, role };
}

const [admin, editor, viewer, operator, scoped, stranger] = await Promise.all(['admin','editor','viewer','operator','scoped','stranger'].map(user));
await valid(service.from('organizations').insert([
  { id: org, name: 'Empresa medios', created_by: admin.id }, { id: other, name: 'Empresa vecina', created_by: stranger.id },
]));
await valid(service.from('organization_members').insert([admin, editor, viewer, operator, scoped, stranger].map(member => ({
  organization_id: member === stranger ? other : org, user_id: member.id,
  role: [scoped, stranger].includes(member) ? 'editor' : member.role,
}))));
await valid(service.from('branches').insert([
  { id: branch, organization_id: org, name: 'Medios uno', code: 'JUAREZ' },
  { id: otherBranch, organization_id: other, name: 'Medios dos', code: 'JUAREZ' },
]));
await pg.connect();
try {
  await pg.query('insert into rastro_private.scopes values($1,$2,$3)', [org, scoped.id, branch]);
  await pg.query("insert into public.corridas(id,organization_id,linea,nombre,product_type,incremento,size_values,size_system,size_brand) values ($1,$2,'ROPA','CH–G','ropa',null,array['CH','M','G'],'MX','OTRA')", [sizeRun, org]);
} finally { await pg.end(); }

const png = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNQMXP9DwACwAGfFpASjgAAAABJRU5ErkJggg==', 'base64')], { type: 'image/png' });
const original = new Blob([await readFile(new URL('../rastro/media/demo-bota-detail.webp', import.meta.url))], { type: 'image/webp' });
const thumb = new Blob([await readFile(new URL('../rastro/media/demo-bota-small.webp', import.meta.url))], { type: 'image/webp' });
const small = new Blob([await readFile(new URL('../rastro/media/demo-bota-ficha.webp', import.meta.url))], { type: 'image/webp' });
const raster = async blob => ({ blob, ...rasterSize(new Uint8Array(await blob.arrayBuffer()), blob.type) });
const prepared = { original, originalWidth: 1600, originalHeight: 1067, detail: await raster(original), small: await raster(small),
  thumbnail: await raster(thumb), export: await raster(png) };
const historical = org + '/products/000034-NEGRO.png';
await valid(admin.connection.storage.from('product-images').upload(historical, png));
await valid(service.from('products').insert([
  { id: shoe, organization_id: org, source_system: 'scanner', source_id: shoe, match_key: '34-NEGRO', estilo: '000034',
    color: 'NEGRO', marca: 'MUESTRA', acabado: 'PIEL', corrida: '21.5-27', imagen: historical, precio: 399 },
  { id: sibling, organization_id: org, source_system: 'scanner', source_id: sibling, match_key: '34-NEGRO', estilo: '000034',
    color: 'NEGRO', marca: 'MUESTRA', acabado: 'PIEL', corrida: '25-30', imagen: historical, precio: 699 },
  { id: clothing, organization_id: org, source_system: 'rastro_dynamic_catalog', source_id: clothing, match_key: '34-NEGRO-ROPA', estilo: '000034',
    color: 'NEGRO', marca: 'OTRA', acabado: 'TEXTIL', product_type: 'ropa', corrida: 'CH–G', size_run_id: sizeRun },
], { defaultToNull: false }));
await valid(service.from('product_variants').insert({ id: variant, product_id: shoe, size: '23.5' }));
await valid(service.from('inventory_levels').insert({ branch_id: branch, variant_id: variant, quantity: 12 }));

const galleryOf = (member, product = shoe) => member.connection.rpc('rastro_product_media_gallery', { p_org: org, p_product: product });
const project = (member, products) => member.connection.rpc('rastro_product_media_cards', { p_org: org, p_products: products });
const receiptOf = (member, event) => member.connection.rpc('rastro_product_media_receipt', { p_org: org, p_event: event });
const asCommand = (gallery, photos, confirmExport) => ({ ...galleryIntent(gallery, photos, id(), confirmExport), branch, confirmed: true });
async function send(member, command) {
  let status, data;
  await handler({ method: 'POST', headers: { authorization: 'Bearer ' + member.token }, body: { organization: org, command } }, {
    setHeader() {}, status(code) { status = code; return this; }, json(result) { data = result; },
  });
  return { status, data };
}

async function fresh(gallery, roles, name = 'Perfil') {
  const photoId = id();
  return { id: photoId, added: true, name, alt: 'Bota de prueba', roles, variants: await mediaPayload(org, gallery, photoId, prepared) };
}
async function upload(member, photo, excluded = [], override = {}) {
  for (const [kind, metadata] of Object.entries(photo.variants)) {
    if (excluded.includes(kind)) continue;
    const bucket = kind === 'export' ? 'product-images' : 'product-media';
    await valid(member.connection.storage.from(bucket).upload(metadata.path, override[kind] ||
      (kind === 'original' ? prepared.original : prepared[kind].blob), { contentType: metadata.mime, upsert: false }));
  }
}

const historicalGallery = await valid(galleryOf(editor));
assert.deepEqual(historicalGallery.photos, []);
assert.equal(historicalGallery.legacy, historical);
assert.equal((await valid(galleryOf(admin, clothing))).identity.type, 'ropa');
assert.equal((await valid(galleryOf(viewer))).editable, false);
assert.equal((await galleryOf(scoped)).error?.code, '42501');
assert.equal((await galleryOf(stranger)).error?.code, '42501');

const first = await fresh(historicalGallery, ['base','thumbnail']);
const originalPath = first.variants.original.path;
assert.ok((await stranger.connection.storage.from('product-media').upload(originalPath, original)).error);
assert.ok((await operator.connection.storage.from('product-media').upload(originalPath, original)).error);
assert.ok((await editor.connection.storage.from('product-media').upload(originalPath.replace('/photos/', '/../'), original)).error);
const blockedDirect = await editor.connection.rpc('rastro_apply_media_command', { p_org: org, p_actor: editor.id, p_command: {} });
assert.ok(blockedDirect.error);

const pending = asCommand(historicalGallery, [first], true);
await upload(editor, first, ['thumbnail']);
assert.deepEqual((await send(editor, pending)).data.code, 'upload');
assert.equal((await valid(galleryOf(editor))).image, historical);
assert.equal(await valid(receiptOf(editor, pending.eventId)), null);
assert.ok((await editor.connection.storage.from('product-media').createSignedUrl(originalPath, 60)).error);
await upload(editor, first, ['original','detail','small','export']);
const noConfirm = await send(editor, { ...pending, eventId: id(), confirmExport: false });
assert.equal(noConfirm.data.code, 'validation');
const saved = await send(editor, pending);
assert.equal(saved.status, 200, JSON.stringify(saved));
assert.equal(saved.data.updated, 1);
assert.deepEqual(await valid(receiptOf(editor, pending.eventId)), saved.data);
assert.deepEqual((await send(editor, pending)).data, saved.data);
assert.equal(await valid(receiptOf(admin, pending.eventId)), null);
assert.equal((await send(editor, { ...pending, branch: otherBranch })).data.code, 'permission');

let gallery = await valid(galleryOf(editor));
const oldPhoto = gallery.photos[0];
assert.deepEqual(gallery.photos[0].variants.original.bytes, original.size);
assert.equal(gallery.image, first.variants.export.path);
assert.equal((await valid(galleryOf(viewer))).photos[0].variants.original, undefined);
assert.equal((await valid(galleryOf(editor, sibling))).image, historical);
assert.equal((await valid(galleryOf(editor, clothing))).image, '');
assert.equal((await send(viewer, asCommand(gallery, [], true))).data.code, 'permission');
assert.equal((await send(operator, asCommand(gallery, [], true))).data.code, 'permission');
const signed = await valid(viewer.connection.storage.from('product-media').createSignedUrl(first.variants.thumbnail.path, 60));
assert.equal((await fetch(signed.signedUrl)).status, 200);
assert.ok((await viewer.connection.storage.from('product-media').createSignedUrl(originalPath, 60)).error);
assert.ok((await scoped.connection.storage.from('product-media').createSignedUrl(first.variants.thumbnail.path, 60)).error);
assert.ok((await stranger.connection.storage.from('product-media').createSignedUrl(first.variants.thumbnail.path, 60)).error);
assert.ok(await valid(admin.connection.storage.from('product-media').download(originalPath)));
assert.ok((await editor.connection.storage.from('product-media').update(originalPath, original)).error);
assert.equal((await editor.connection.storage.from('product-images').remove([gallery.image])).data?.length || 0, 0);

const second = await fresh(gallery, ['export','small'], 'Costuras');
await upload(editor, second);
const reorder = assignMediaRole([second, oldPhoto], second.id, 'base');
const invalid = asCommand(gallery, [{ ...second, roles: ['base'] }, oldPhoto], true);
assert.equal((await send(editor, invalid)).data.code, 'validation');
const change = await send(editor, asCommand(gallery, reorder, true));
assert.equal(change.status, 200, JSON.stringify(change));
assert.equal((await send(editor, asCommand(gallery, [], true))).data.code, 'conflict');
gallery = await valid(galleryOf(editor));
assert.deepEqual(gallery.photos.map(row => row.id), [second.id, first.id]);
assert.equal(gallery.photos.filter(row => row.roles.includes('base')).length, 1);
assert.equal(gallery.image, second.variants.export.path);
assert.deepEqual(await valid(project(viewer, [shoe, sibling, clothing])), [{ id: shoe,
  thumbnail: first.variants.thumbnail.path, small: second.variants.small.path, detail: second.variants.detail.path }]);

const stock = await valid(service.from('inventory_levels').select('quantity').eq('variant_id', variant).single());
assert.equal(stock.quantity, 12);
const exported = await valid(viewer.connection.storage.from('product-images').download(gallery.image));
assert.equal(rasterMime(new Uint8Array(await exported.arrayBuffer())), 'image/png');
assert.ok(exported.size <= 102400);
const ops = operationsService(admin.connection, { user: { id: admin.id }, organization: { id: org },
  branches: [{ id: branch, code: 'JUAREZ' }] }, { storage: null });
const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const daily = await ops.dailyPhotos(date, new AbortController().signal);
assert.deepEqual(Object.keys(daily), ['000034-NEGRO.png']);
assert.equal(rasterMime(daily['000034-NEGRO.png']), 'image/png');

const tampered = await fresh(gallery, []);
const wrong = new Blob([new Uint8Array(original.size)], { type: original.type });
await upload(editor, tampered, [], { original: wrong });
assert.equal((await send(editor, asCommand(gallery, [...gallery.photos, tampered], false))).data.code, 'validation');
const changedPath = structuredClone(tampered);
changedPath.variants.original.path = originalPath;
assert.equal((await send(editor, asCommand(gallery, [...gallery.photos, changedPath], false))).data.code, 'validation');
const invalidPng = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==', 'base64')], { type: 'image/png' });
const badExport = { ...await fresh(gallery, []), id: id() };
badExport.variants = await mediaPayload(org, gallery, badExport.id, { ...prepared, export: await raster(invalidPng) });
await upload(editor, badExport, [], { export: invalidPng });
assert.equal((await send(editor, asCommand(gallery, [...gallery.photos, badExport], false))).data.code, 'validation');
await valid(service.from('organization_members').update({ role: 'viewer' }).eq('organization_id', org).eq('user_id', editor.id));
assert.equal((await send(editor, asCommand(gallery, [], true))).data.code, 'permission');
assert.ok((await editor.connection.storage.from('product-media').createSignedUrl(originalPath, 60)).error);

const remaining = retireMediaPhoto(gallery.photos, second.id);
assert.equal((await send(admin, asCommand(gallery, remaining, true))).status, 200);
gallery = await valid(galleryOf(admin));
assert.equal(gallery.image, first.variants.export.path);
assert.equal((await send(admin, asCommand(gallery, [], true))).status, 200);
assert.equal((await valid(galleryOf(viewer))).image, historical);
assert.equal((await valid(galleryOf(viewer))).photos.length, 0);
assert.ok(await valid(service.storage.from('product-media').download(originalPath))); // El retiro conserva los objetos.
console.log(JSON.stringify({ isolated: true, storage: true, missingUpload: true, receiptReplay: true, concurrency: true,
  roleRevocation: true, twoOrganizations: true, branchRestricted: true, pathsVerified: true, stock: stock.quantity,
  sazBytes: exported.size, historicalRestored: true, elapsedMs: Date.now() - start }));
