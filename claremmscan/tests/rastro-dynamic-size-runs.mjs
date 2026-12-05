import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import './rastro-identities.mjs';
import { buildSizeMatrix, productPresentation } from '../app/inventory-domain.mjs';
import { catalogIntent, rpcCatalogWriter, scanPresentationCatalog, supabaseInventorySource } from '../app/inventory-repository.mjs';
import { operationsService } from '../app/operations-service.mjs';
import { dayKey } from '../app/data.mjs';
import { flattenLabels, templates } from '../app/labels-domain.mjs';
import { stockRows } from '../app/operations-domain.mjs';
import { interpretedLabel, localLabels } from '../app/recognition.mjs';
import { scanCloudSource } from '../app/scan-cloud.mjs';
import { classify, readingKey, stockIntent } from '../app/scan-domain.mjs';
import { barcodeStatus, dynamicSizeKey, orderedSizes } from '../app/size-runs.mjs';

const transcript = 'LIBETY GRIS TEXTILOCMI\n40.0\n$1999.0\nCódigo de barras: 0000569764009';
const [raw] = localLabels(transcript);
const label = interpretedLabel(raw, transcript, []);
assert.deepEqual([label.style,label.color,label.material,label.brand,label.brandCandidate,label.unresolved,
  label.size,label.price,label.currency,label.productType,label.barcode,label.run],
['LIBETY','GRIS','TEXTIL','','CMI','OCMI','40.0','1999.00','MXN','ropa','0000569764009','']);
assert.equal(label.provenance.productType.source, 'inferred');
assert.equal(interpretedLabel({ ...raw, productType: 'calzado' }, transcript, []).productType, 'ropa');
assert.equal(interpretedLabel({ ...raw, productType: 'calzado', labelText: '' }, transcript + '\nCALZADO', []).productType, 'calzado');
assert.equal(label.barcodeWarning, 'valid');
assert.equal(barcodeStatus('0000569764008', 'ean_13'), 'invalid');
const decodedLabel = interpretedLabel(raw, transcript, [{ rawValue: '0000569764008', format: 'ean_13' }]);
assert.equal(decodedLabel.barcode, label.barcode);
assert.equal(decodedLabel.barcodeWarning, 'mismatch');
assert.equal(decodedLabel.decodedBarcode, '0000569764008');
assert.equal(interpretedLabel({}, '', [{ rawValue: label.barcode, format: 'ean_13' }]).barcode, label.barcode);
assert.deepEqual(orderedSizes({ mode: 'range', start: '36', end: '46', step: '2' }), ['36.0','38.0','40.0','42.0','44.0','46.0']);
assert.deepEqual(orderedSizes({ mode: 'list', list: 'XXS; S; M; 32x30; UNITALLA' }), ['XXS','S','M','32X30','UNITALLA']);
assert.deepEqual(orderedSizes({ mode: 'range', start: '21', end: '22', step: '.5' }), ['21.0','21.5','22.0']);
assert.throws(() => orderedSizes({ mode: 'range', start: '36', end: '45', step: '2' }));
assert.throws(() => orderedSizes({ mode: 'list', list: '36;36.00' }));
assert.equal(dynamicSizeKey('38,25'), '38.25');
assert.notEqual(readingKey({ ...label, brand: 'CMI', run: 'a' }), readingKey({ ...label, brand: 'CMI', run: 'b' }));
assert.notEqual(readingKey({ ...label, brand: 'CMI', run: 'a' }), readingKey({ ...label, brand: 'CMI', run: 'a', material: 'MEZCLILLA' }));
const reviewed = { ...label, brand: 'CMI', run: 'run' };
const runs = [{ id: 'run', size_values: ['38.0','40.0'], product_type: 'ropa' }];
const products = [{ id: 'presentation', estilo: 'LIBETY', color: 'GRIS', marca: 'CMI', acabado: 'TEXTIL', size_run_id: 'run', product_type: 'ropa' }];
const lookup = { dynamicLookup: async () => ({ runs, products, complete: true }) };
assert.equal((await classify(label, null, null, lookup)).incident, 'incomplete');
assert.equal((await classify(reviewed, null, null, lookup)).incident, 'exact');
assert.equal((await classify({ ...reviewed, size: '40.5' }, null, null, lookup)).incident, 'size');
assert.equal((await classify({ ...reviewed, material: 'PIEL' }, null, null, lookup)).incident, 'style');
const faseReading = { productType: 'ropa', style: '304516', color: 'GRIS', brand: 'FASE 2', material: 'TEXTIL', size: 'M' };
const faseRun = { id: 'fase-run', size_brand: 'FASE 2', size_values: ['CH', 'MD', 'GD', 'XG'], product_type: 'ropa' };
const chatreRun = { id: 'chatre-run', size_brand: 'CHATRE', size_values: ['CH', 'M', 'G', 'XG'], product_type: 'ropa', assigned: true };
const faseHistorical = { id: 'fase-import', estilo: '304516', color: 'GRIS', marca: 'FASE 2', acabado: 'TEXTIL',
  linea: 'ROPA CABALLERO', corrida: '1.00-7.00', legacy: true };
const chatrePresentation = { id: 'chatre-black', estilo: '304516', color: 'NEGRO', marca: 'CHATRE', acabado: 'TEXTIL',
  size_run_id: chatreRun.id, product_type: 'ropa' };
const classifyFase = (changes, presented = []) => classify({ ...faseReading, ...changes }, null, null, {
  dynamicLookup: async () => ({ products: [chatrePresentation, ...presented], runs: [chatreRun, faseRun], historical: [faseHistorical], complete: true }),
});
assert.equal((await classifyFase({ run: chatreRun.id })).incident, 'run-brand');
assert.equal((await classifyFase({})).incident, 'run-missing');
assert.equal((await classifyFase({ run: faseRun.id })).incident, 'size');
assert.equal((await classifyFase({ run: faseRun.id, size: 'MD' })).incident, 'presentation');
const fasePresentation = { ...faseHistorical, id: 'fase-gray', legacy: false, size_run_id: faseRun.id, product_type: 'ropa' };
assert.equal((await classifyFase({ run: faseRun.id, size: 'MD' }, [fasePresentation])).eligible[0]?.id, fasePresentation.id);
assert.equal(stockIntent({ reading: reviewed, candidate: 'presentation' }).size, '40.0');
const [, exported] = stockRows([{ type: 'ropa', unit:'pieza', size: 'XS', price: 1999, barcode: label.barcode }], 'Juárez', false);
assert.deepEqual([exported[12],exported[15],exported[16]], ['pieza',label.barcode,1999]);
assert.equal(stockRows([{ type: 'calzado' }], 'Juárez', false)[0].length, 11);
const compound = localLabels('LIBETY GRIS AZUL TEXTILZXY\nTALLA XS\n$1999\nCódigo de barras: 0000569764009\nROD410 NEGRO BLANCO PIEL\n21.5\n$450.50');
assert.equal(compound.length, 2);
assert.deepEqual([compound[0].color,compound[0].size,compound[0].brand,compound[0].price],
  ['GRIS AZUL','XS',undefined,'1999.00']);
assert.deepEqual([compound[1].color,compound[1].material,compound[1].price], ['NEGRO BLANCO','PIEL','450.50']);
const partial = interpretedLabel({ size:'XS', productType:'ropa' }, 'TALLA XS', []);
assert.equal(partial.style, '');
assert.equal(partial.size, 'XS');
console.log('Hotfix · transcripción LIBETY, códigos, tallas, corridas e identidad de presentación.');

if (process.env.RASTRO_SUPABASE_STATUS_FILE) {
  const require = createRequire(join(resolve(process.env.RASTRO_TEST_DEPS || '.'), 'package.json'));
  const { createClient } = require('@supabase/supabase-js');
  const status = await readFile(process.env.RASTRO_SUPABASE_STATUS_FILE, 'utf8');
  const env = Object.fromEntries([...status.matchAll(/^([A-Z_]+)="([^"\n]+)"$/gm)].map(([,key,value]) => [key,value]));
  const url = new URL(env.API_URL);
  assert.ok(['127.0.0.1','localhost','[::1]'].includes(url.hostname));
  const connect = key => createClient(url.href, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const admin = connect(env.SERVICE_ROLE_KEY);
  const valid = async query => {
    const { data,error } = await query;
    assert.ok(!error, error?.code + ' ' + error?.message);
    return data;
  };
  async function account() {
    const email = randomUUID() + '@rastro.test';
    const password = randomUUID() + 'Az0';
    const { user } = await valid(admin.auth.admin.createUser({ email, password, email_confirm: true }));
    const client = connect(env.ANON_KEY);
    await valid(client.auth.signInWithPassword({ email, password }));
    return { id: user.id, client };
  }
  const [editor, operator, outsider] = await Promise.all([account(),account(),account()]);
  const [org, branch, otherBranch] = [randomUUID(),randomUUID(),randomUUID()];
  await valid(admin.from('organizations').insert({ id: org, name: 'Hotfix sintético', created_by: editor.id }));
  await valid(admin.from('organization_members').insert([
    { organization_id: org, user_id: editor.id, role: 'admin' },
    { organization_id: org, user_id: operator.id, role: 'operator' },
  ]));
  await valid(admin.from('branches').insert([
    { id: branch, organization_id: org, code: 'JUAREZ', name: 'Juárez local' },
    { id: otherBranch, organization_id: org, code: 'NUEVO_LEON', name: 'Nuevo León local' },
  ]));
  const definition = { p_org: org, p_branch: branch, p_type: 'ropa', p_brand: 'CMI', p_system: 'EU',
    p_name: '36–46 inc. 2', p_sizes: ['36','38','40','42','44','46'] };
  const numeric = await valid(editor.client.rpc('rastro_scan_define_run', definition));
  assert.equal(numeric.created, true);
  const duplicate = await valid(editor.client.rpc('rastro_scan_define_run', { ...definition, p_sizes: definition.p_sizes.toReversed(), p_name: 'Equivalente' }));
  assert.equal(duplicate.created, false);
  assert.equal(duplicate.id, numeric.id);
  assert.deepEqual(duplicate.size_values, ['36.0','38.0','40.0','42.0','44.0','46.0']);
  assert.equal((await operator.client.rpc('rastro_scan_define_run', definition)).error?.code, '42501');
  const alpha = await valid(editor.client.rpc('rastro_scan_define_run', {
    ...definition, p_system: 'LETRAS', p_name: 'Mezcla ordenada', p_sizes: ['XS','32X30','UNITALLA'],
  }));
  const maxRun = await valid(editor.client.rpc('rastro_scan_define_run', {
    ...definition, p_name: 'Límite de tallas', p_sizes: Array.from({ length: 100 }, () => 'SZ' + randomUUID().replaceAll('-', '').slice(0, 22)),
  }));
  assert.equal(maxRun.size_values.length, 100);
  const catalog = scanPresentationCatalog(editor.client, org, () => {});
  const clothes = { ...reviewed, run: numeric.id };
  const product = await catalog.create(clothes, branch);
  assert.equal(await catalog.create(clothes, branch), product);
  const differentFinish = await catalog.create({ ...clothes, material: 'MEZCLILLA' }, branch);
  assert.notEqual(differentFinish, product);
  const alphabetic = { ...clothes, run: alpha.id, size: 'XS' };
  const alphabeticProduct = await catalog.create(alphabetic, branch);
  assert.notEqual(alphabeticProduct, product);
  assert.deepEqual(await catalog.styleHints('LIB', branch), ['LIBETY']);
  assert.deepEqual(await catalog.styleHints('00', branch), []);
  assert.equal((await catalog.lookup({ ...clothes, brand: '', brandCandidate: 'CMI' }, branch)).products.length, 3);
  assert.equal((await outsider.client.rpc('rastro_scan_presentations', { p_org: org, p_branch: branch,
    p_style: 'LIBETY', p_type: 'ropa', p_brand: 'CMI' })).error?.code, '42501');

  const now = new Date().toISOString();
  const session = randomUUID();
  const scope = { organization: { id: org }, user: operator, branches: [{ id: branch }, { id: otherBranch }] };
  const cloud = scanCloudSource(operator.client, scope);
  const location = { room: '1', zone: 'A', shelf: 'A1' };
  const request = () => AbortSignal.timeout(8000);
  await cloud.save('sessions', 0, { id: session, organization: org, branch, actor: operator.id, location, sequence: 0,
    startedAt: now, updatedAt: now, status: 'active' }, request());
  let sequence = 0;
  async function capture(reading, selected) {
    const id = randomUUID();
    const draft = await cloud.save('captures', 0, { id, organization: org, branch, actor: operator.id, location,
      sessionId: session, source: 'manual', sequence: ++sequence, ordinal: 1, capturedAt: now, receivedAt: now,
      eventId: randomUUID(), photoId: null, fingerprint: null, state: 'ready', original: reading, reading,
      clarification: [], candidate: selected, candidates: [], quantity: 1 }, request());
    return { id, version: draft.version };
  }
  const first = await capture(clothes, product);
  const committed = await cloud.commit(first.id, first.version, request());
  assert.equal(committed.receipt.size, '40.0');
  assert.equal(committed.receipt.quantity, 1);
  assert.deepEqual((await cloud.commit(first.id, first.version, request())).receipt, committed.receipt);
  const second = await capture(clothes, product);
  assert.equal((await cloud.commit(second.id, second.version, request())).receipt.new_quantity, 2);
  const wrong = await capture({ ...clothes, size: '41' }, product);
  await assert.rejects(cloud.commit(wrong.id, wrong.version, request()), { code: '22023' });
  const mismatch = await capture({ ...clothes, material: 'MEZCLILLA' }, product);
  await assert.rejects(cloud.commit(mismatch.id, mismatch.version, request()), { code: '22023' });
  const letter = await capture(alphabetic, alphabeticProduct);
  assert.equal((await cloud.commit(letter.id, letter.version, request())).receipt.size, 'XS');
  assert.deepEqual((await valid(admin.from('product_variants').select('size').eq('product_id', product))).map(row => row.size), ['40.0']);
  assert.deepEqual(await valid(admin.from('product_variants').select('size').eq('product_id', differentFinish)), []);
  assert.equal((await operator.client.rpc('claremm_increase_stock', { p_branch: branch, p_product: product, p_size: '40.0',
    p_quantity: 1, p_reason: 'Intenta saltar corrida', p_event_key: randomUUID() })).error?.code, '42501');
  const stock = pending => valid(operator.client.rpc('rastro_ops_stock', { p_org: org, p_branch: branch, p_after: null, p_size: null,
    p_limit: 50, p_pending: pending }));
  assert.equal((await stock(false)).find(row => row.size === 'XS')?.unit, 'pieza');
  assert.deepEqual(await stock(true), []);
  const source = supabaseInventorySource(operator.client, scope, { normalizedKeys: true });
  const detail = await source.detail(product, request());
  const presentation = productPresentation(detail, 'GRIS');
  const matrix = buildSizeMatrix(presentation, scope.branches);
  assert.deepEqual(matrix.totals, [2, 0]);
  assert.deepEqual(matrix.rows.map(row => row.total), [0, 0, 2, 0, 0, 0]);
  const facts = await source.labelFacts([alphabeticProduct], request());
  const labels = flattenLabels([{ product: alphabeticProduct, size: 'XS', receipt: { movement_id: 'receipt', size: 'XS' },
    units: [{ id: 'unique', ordinal: 1 }] }], facts);
  assert.equal(labels[0].valid, true);
  assert.equal(labels[0].snapshot.unit, 'pieza');
  const batch = randomUUID();
  const printed = await valid(operator.client.rpc('rastro_label_command', {
    p_org: org, p_branch: branch, p_id: randomUUID(), p_command: {
      action: 'create', batch, session, kind: 'initial', template: templates[0],
      units: [letter.id + '/1'], order: 'physical',
    },
  }));
  assert.equal(printed.count, 1);
  const historical = await valid(admin.from('products').insert({
    organization_id: org, source_system: 'historico_prueba', source_id: 'LIBETY-GRIS', match_key: 'LIBETY|GRIS|OCMI',
    estilo: 'LIBETY', color: 'GRIS', marca: 'OCMI', acabado: 'TEXTIL', linea: 'ROPA CABALLERO DE LA 44 A LA 60',
    corrida: '44.00-60.00', precio: 1999,
  }).select('id').single());
  const numericBase = {
    ...definition, p_brand: 'OCMI', p_name: '24.0–48.0',
    p_sizes: orderedSizes({ mode: 'range', start: '24.0', end: '48.0', step: '0.5' }),
  };
  assert.equal((await editor.client.rpc('rastro_scan_define_run', { ...numericBase, p_system: '' })).error?.code, '22023');
  const fixedRun = await valid(editor.client.rpc('rastro_scan_define_run', { ...numericBase, p_system: 'Sin especificar' }));
  assert.equal(fixedRun.size_system, 'SIN ESPECIFICAR');
  assert.equal(fixedRun.size_values.length, 49);
  const libety = { ...label, brand: 'OCMI', run: fixedRun.id };
  const libetyId = await catalog.create(libety, branch);
  assert.notEqual(libetyId, historical.id);
  assert.equal(await catalog.create(libety, branch), libetyId);
  assert.equal((await classify(libety, null, request(), {
    dynamicLookup: (reading, _, signal) => catalog.lookup(reading, branch, signal),
  })).incident, 'exact');
  assert.deepEqual(await valid(admin.from('product_variants').select('size').eq('product_id', libetyId)), []);
  const libetyDraft = await capture(libety, libetyId);
  const libetyReceipt = (await cloud.commit(libetyDraft.id, libetyDraft.version, request())).receipt;
  assert.equal(libetyReceipt.quantity, 1);
  assert.equal(libetyReceipt.size, '40.0');
  assert.deepEqual(await valid(admin.from('product_variants').select('size').eq('product_id', libetyId)), [{ size: '40.0' }]);
  assert.deepEqual(await valid(admin.from('products').select('corrida,precio').eq('id', historical.id).single()),
    { corrida: '44.00-60.00', precio: 1999 });
  const shoe = { style:'HR1732', color:'NEGRO', brand:'DURAMIL', material:'PLASTICO', productType:'calzado', size:'19.0', price:'450.00' };
  const range = { line:'NIÑAS', start:'17.5', end:'21.5', step:'0.5' };
  const operatorCatalog = scanPresentationCatalog(operator.client, org, () => {});
  const outsiderCatalog = scanPresentationCatalog(outsider.client, org, () => {});
  await assert.rejects(outsiderCatalog.createShoe(shoe, branch, range), { code:'42501' });
  await assert.rejects(catalog.createShoe({ ...shoe, size:'22.0' }, branch, range), { code:'22023' });
  const shoeId = await operatorCatalog.createShoe(shoe, branch, range);
  assert.equal(await catalog.createShoe(shoe, branch, range), shoeId);
  assert.deepEqual(await valid(admin.from('product_variants').select('size').eq('product_id', shoeId)), []);
  assert.equal(await catalog.createShoe({ ...shoe, size:'19.5' }, branch, range), shoeId);
  for (const [size, accumulated] of [['19.0',1],['19.5',1],['19.0',2]]) {
    const reading = await capture({ ...shoe, size }, shoeId);
    const result = await cloud.commit(reading.id, reading.version, request());
    assert.equal(result.receipt.new_quantity, accumulated);
  }
  const png = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQI12P4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==','base64')], {type:'image/png'});
  const fullScope = { ...scope, user:editor };
  const clothing = await supabaseInventorySource(editor.client, fullScope).detail(libetyId, request());
  const image = { ...catalogIntent({ kind:'image', productId:libetyId, value:png, reason:'Fotografía de prueba' }, clothing), eventId:randomUUID() };
  assert.equal((await rpcCatalogWriter(editor.client, { photoOnly:true }).commit(image, fullScope)).event,'ImageAttached');
  const otherColor = await catalog.create({ ...libety, color: 'NEGRO' }, branch);
  const photoRows = await supabaseInventorySource(editor.client, fullScope).reviewPhotoScope(libetyId, request());
  assert.deepEqual(new Set(photoRows.map(row => row.id)), new Set([product, differentFinish, alphabeticProduct, libetyId, historical.id]));
  for (const account of [operator, outsider]) {
    const { error } = await account.client.rpc('rastro_review_photo_scope', { p_org: org, p_product: libetyId });
    assert.equal(error?.code, '42501');
  }
  const sharedPhoto = catalogIntent({ kind: 'image', imageScope: 'style-color', productId: libetyId,
    value: png, reason: 'Fotografía desde revisión' }, { ...clothing, products: photoRows });
  assert.equal(sharedPhoto.overwrite, true);
  const sharedReceipt = await rpcCatalogWriter(editor.client, { photoOnly: true })
    .commit({ ...sharedPhoto, eventId: randomUUID() }, fullScope);
  assert.equal(sharedReceipt.updated, photoRows.length);
  const paths = await valid(admin.from('products').select('id,imagen').in('id', [otherColor, ...photoRows.map(row => row.id)]));
  const savedPaths = new Set(paths.filter(row => row.id !== otherColor).map(row => row.imagen));
  assert.equal(savedPaths.size, 1);
  assert.ok([...savedPaths][0]?.endsWith('/LIBETY-GRIS.png'));
  assert.ok(!paths.find(row => row.id === otherColor).imagen);
  const daily = operationsService(editor.client, fullScope, { readOnly:true });
  const dailyRows = await daily.dailyStock(branch, dayKey(new Date()), request());
  assert.equal(dailyRows.filter(row => row.product === shoeId && row.size === '19.0').reduce((sum, row) => sum + row.pairs,0),2);
  assert.ok((await daily.dailyPhotos(dayKey(new Date()), request()))['LIBETY-GRIS.png'] instanceof Uint8Array);
  console.log('Hotfix · Supabase local: permisos, deduplicación, recibos cloud, tallas exactas, stock por sucursal, exportación y exclusión SAZ.');
}
