import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { buildSizeMatrix, listItem, productPresentation } from '../app/inventory-domain.mjs';
import { demoProducts, memoryInventorySource } from '../app/inventory-demo.mjs';
import { PHOTO_CACHE_MS, createInventoryRepository, supabaseInventorySource } from '../app/inventory-repository.mjs';

const require = createRequire(import.meta.url);
globalThis.ClaremmInventorySearch = require('../inventory-search.js');
globalThis.ClaremmCorridas = require('../lib/corridas-core.js');
globalThis.ClaremmSazPrepExcel = require('../saz-prep-excel.js');
const context = {
  user: { id: 'fixture-user' }, organization: { id: 'fixture-company' }, canOperate: true,
  branches: [{ id: 'demo-jrz', name: 'Juárez' }, { id: 'demo-nl', name: 'Nuevo León' }],
};
const listOptions = (query, branch = 'all', filters = {}) => ({ filters: { query, ...filters }, branch });
const dataset = demoProducts();
const stockStates = [{ ...dataset[0], variants: [] }, { ...dataset[0], variants: undefined },
  { ...dataset[0], variants: [{ size: '17.5', levels: [{ branch_id: 'demo-jrz', quantity: null }] }] }];
assert.deepEqual(stockStates.map(product => {
  const row = listItem(product, context.branches);
  return [row.stockState, row.pairs];
}), [['known', 0], ['pending', null], ['unknown', null]]);
const memorySource = memoryInventorySource({ catalog: () => dataset });
let count = 0;
let online = true;
const testRepository = createInventoryRepository({
  source: { ...memorySource, list(...params) { count++; return memorySource.list(...params); } },
  context, isOnline: () => online,
});
for (const query of ['V','VI','00']) assert.equal((await testRepository.list(listOptions(query))).rows.length, 0);
assert.equal(count, 0);
assert.equal((await testRepository.list(listOptions('000034'))).rows[0].estilo, '034');
assert.equal((await testRepository.list(listOptions('MIRLO ROJO'))).rows[0].estilo, 'MIR808');
assert.equal((await testRepository.list(listOptions('7501000234567'))).rows[0].id, 'cos901-negro');
assert.equal((await testRepository.list(listOptions('COS901', 'demo-nl', { size: '21,5', color: 'NEGRO' }))).rows[0].id, 'cos901-negro-mediana');
assert.equal((await testRepository.list(listOptions('21.50', 'demo-nl'))).rows[0].id, 'cos901-negro-mediana');
const searchFixture = [
  { ...dataset[0], id: 'test-shoe', estilo: '005807', marca: 'FLEXI', color: 'BLANCO',
    corrida: '21.5-27', precio: 399, material: 'PIEL', variants: [
      { size: '23,50', levels: [{ branch_id: 'demo-nl', quantity: 2 }] },
      { size: '40.0', levels: [] },
    ], physicalLocations: [{ room: '02', zone: 'A', shelf: 'A-03', branch_id: 'demo-nl' }] },
  { ...dataset[0], id: 'test-clothes', estilo: '304516', marca: 'LIBETY', color: 'GRIS', acabado: 'TEXTIL',
    product_type: 'ropa', corrida: 'CH-M-G-XL', variants: [
      { size: 'XL', levels: [{ branch_id: 'demo-jrz', quantity: 3 }] },
      { size: 'M', levels: [] },
    ] },
  { ...dataset[0], id: 'test-ocmi', estilo: 'OCMI310', marca: 'OCMI', color: 'GRIS',
    imagen: '', variants: [], physicalLocations: [{ room: '03', shelf: 'A-04', branch_id: 'demo-nl' }] },
  { ...dataset[0], id: 'inactive-search', estilo: 'LIBETY', activo: false },
];
const typed = createInventoryRepository({ source: memoryInventorySource({ catalog: () => searchFixture }), context, isOnline: () => true });
const sizeInBranch = await typed.list(listOptions('FLEXI 23.5', 'demo-nl'));
assert.deepEqual(sizeInBranch.rows.map(row => [row.estilo, row.requestedSize, row.requestedPairs]), [['005807', '23.5', 2]]);
assert.equal((await typed.list(listOptions('23.5', 'demo-jrz'))).rows.length, 0);
assert.equal((await typed.list(listOptions('40'))).rows[0].requestedPairs, 0);
assert.equal((await typed.list(listOptions('40.0', 'demo-nl'))).rows.length, 0);
assert.equal((await typed.list(listOptions('Talla XL'))).rows[0].requestedPairs, 3);
assert.equal((await typed.list(listOptions('M'))).rows[0].requestedPairs, 0);
assert.deepEqual((await typed.list(listOptions('LIBETY TEXTIL'))).rows.map(row => row.id), ['test-clothes']);
const ocmi = await typed.list(listOptions('OCMI GRIS'));
assert.deepEqual(ocmi.rows.map(row => [row.id,row.imagen]), [['test-ocmi','']]);
assert.deepEqual((await typed.list(listOptions('005807 BLANCO'))).rows.map(row => row.id), ['test-shoe']);
assert.deepEqual((await typed.list(listOptions('Estante A-03'))).rows.map(row => row.id), ['test-shoe']);
assert.deepEqual((await typed.list(listOptions('Cuarto 02'))).rows.map(row => row.id), ['test-shoe']);
assert.deepEqual((await typed.list(listOptions('Sin ubicación'))).rows.map(row => row.id), ['test-clothes']);
assert.deepEqual((await typed.list(listOptions('', 'demo-nl', { material: 'PIEL', productType: 'calzado',
  minPrice: '350', maxPrice: '400', availability: 'positive' }))).rows.map(row => row.id), ['test-shoe']);
typed.close();
await assert.rejects(testRepository.list(listOptions('', 'foreign-branch')), { code: 'branch' });
assert.equal((await testRepository.list(listOptions('COS901', 'all', { saz: 'loaded' }))).rows.length, 0);
assert.equal((await testRepository.list(listOptions('034', 'all', { saz: 'loaded' }))).rows.length, 1);
assert.equal((await testRepository.list(listOptions('COS901', 'all', { sublinea: 'BOTA', linea: 'NIÑAS' }))).rows.length, 5);

const options = listOptions('COS901');
await Promise.all([testRepository.list(options), testRepository.list(options)]);
const largeInList = (await testRepository.list(options)).rows.find(row => row.id === 'cos901-negro-grande');
assert.equal(largeInList.pairs, 5);
assert.equal(largeInList.outsidePairs, 1);
const before = count;
online = false;
assert.equal((await testRepository.list(options)).rows.length, 5);
await assert.rejects(testRepository.list(listOptions('FLEXI')), { code: 'offline' });
assert.equal(count, before);
online = true;
testRepository.invalidate();
await testRepository.list(options);
assert.equal(count, before + 1);
assert.equal(testRepository.editable, false);

const detail = await testRepository.detail('cos901-negro');
const small = productPresentation(detail, 'NEGRO', 'cos-niñas');
const middle = productPresentation(detail, 'NEGRO', 'cos-mediana');
const large = productPresentation(detail, 'NEGRO', 'cos-grande');
const smallStock = buildSizeMatrix(small, context.branches);
const midStock = buildSizeMatrix(middle, context.branches);
const lateStock = buildSizeMatrix(large, context.branches);
assert.equal(smallStock.total, 4);
assert.equal(smallStock.rows.some(row => row.size === '18.0'), false);
assert.equal(midStock.rows.find(row => row.size === '21.0').total, 3);
assert.equal(midStock.rows.find(row => row.size === '21.5').total, 2);
assert.equal(lateStock.rows.find(row => row.size === '21.5').total, 0);
assert.equal(lateStock.discrepancy.find(row => row.size === '28.0').total, 1);
assert.equal(productPresentation(detail, 'ROSA', 'cos-niñas').price, 629);
assert.equal(productPresentation(detail, 'ROSA', 'cos-mediana').price, null);
assert.equal(buildSizeMatrix(productPresentation(detail, 'BEIGE', 'cos-mediana'), context.branches).total, 4);
testRepository.close();
assert.throws(() => testRepository.detail('cos901-negro'), { code: 'session' });

const numerous = demoProducts(125).map((row, index) => ({ ...row, id: 'large-' + index, estilo: 'FULL100', marca: 'MIRLO' }));
const pagination = createInventoryRepository({
  source: memoryInventorySource({ catalog: () => numerous }), context, writer: {}, isOnline: () => true,
});
const many = listOptions('MIRLO');
const suggestionStart = await pagination.list({ ...many, mode: 'suggestions' });
const suggestionEnd = await pagination.list({ ...many, mode: 'suggestions', cursor: suggestionStart.next, count: 20 });
assert.equal(suggestionEnd.rows.length, 20);
assert.equal(suggestionEnd.next, null);
assert.equal(suggestionEnd.capped, true);
let pageCursor = null;
const allIds = new Set();
do {
  const nextPage = await pagination.list({ ...many, cursor: pageCursor, mode: 'catalog' });
  for (const row of nextPage.rows) allIds.add(row.id);
  pageCursor = nextPage.next;
} while (pageCursor);
assert.equal(allIds.size, 125);
let detailCursor = null;
const detailIds = new Set();
do {
  const next = await pagination.detail('large-0', null, detailCursor);
  assert.equal(next.complete, false);
  for (const row of next.products) detailIds.add(row.id);
  detailCursor = next.next;
} while (detailCursor);
assert.equal(detailIds.size, 125);
await assert.rejects(pagination.editScope(await pagination.detail('large-0')), { code: 'scope' });
pagination.close();
const sliced = numerous.slice(0, 90);
const editPages = createInventoryRepository({
  source: memoryInventorySource({ catalog: () => sliced }), context, writer: {}, isOnline: () => true,
});
const completeScope = await editPages.editScope(await editPages.detail('large-0'));
assert.equal(completeScope.products.length, 90);
assert.equal(completeScope.complete, true);
editPages.close();

let clock = 10_000;
let signed = 0;
let connected = true;
const images = createInventoryRepository({
  context, isOnline: () => connected, now: () => clock, source: { photo: async () => 'signed-' + ++signed },
});
assert.equal((await images.photo('p')).url, 'signed-1');
connected = false;
clock += PHOTO_CACHE_MS - 1;
assert.equal((await images.photo('p')).url, 'signed-1');
clock++;
await assert.rejects(images.photo('p'), { code: 'offline' });
connected = true;
assert.equal((await images.photo('p')).url, 'signed-2');
images.close();

let completeFlight;
let sourceCalls = 0;
const oldContext = createInventoryRepository({
  source: { detail: () => { sourceCalls++; return new Promise(resolve => { completeFlight = resolve; }); } },
  context, isOnline: () => true,
});
const controller = new AbortController();
const departing = oldContext.detail('cos901-negro', controller.signal);
const observer = oldContext.detail('cos901-negro');
await Promise.resolve();
assert.equal(sourceCalls, 1);
const cancelled = assert.rejects(departing, { name: 'AbortError' });
const discarded = assert.rejects(observer, { name: 'AbortError' });
controller.abort();
oldContext.close();
completeFlight(detail);
await Promise.all([cancelled, discarded]);
const otherContext = createInventoryRepository({
  source: { detail: async () => ({ id: 'other-record' }) },
  context: { ...context, organization: { id: 'different-company' } }, isOnline: () => true,
});
assert.equal((await otherContext.detail('cos901-negro')).id, 'other-record');
otherContext.close();

const calls = [];
let exactRows = [];
const client = { rpc(name, args) {
  assert.equal(name, 'rastro_scan_style_hints');
  assert.equal(args.p_branch, 'demo-jrz');
  const styles = { VI32: ['VI3217'], VIT: ['VIT811'], XY99XYZ: [] };
  assert.ok(Object.hasOwn(styles, args.p_style));
  return { abortSignal: async () => ({ data: styles[args.p_style] }) };
}, from: table => {
  const args = [];
  const builder = {};
  for (const name of ['select', 'eq', 'in', 'or', 'gt', 'ilike', 'order', 'limit', 'abortSignal']) {
    builder[name] = (...parameters) => { args.push([name, ...parameters]); return builder; };
  }
  // oxlint-disable-next-line unicorn/no-thenable -- Emula la ejecución diferida de PostgREST.
  builder.then = resolve => {
    calls.push({ table, args });
    const style = args.find(arg => arg[0] === 'in' && arg[1] === 'estilo');
    resolve({ data: style?.[2].some(value => ['VI32', 'XY99XYZ'].includes(value)) ? [] : exactRows });
  };
  return builder;
} };
const cloud = createInventoryRepository({ source: supabaseInventorySource(client, context), context, isOnline: () => true });
await cloud.list(listOptions('00'));
assert.equal(calls.length, 0);
await cloud.list(listOptions('000034', 'demo-jrz', { size: '21.5' }));
const request = calls[0];
assert.ok(request.args.some(arg => arg[0] === 'in' && arg[1] === 'estilo' && arg[2].includes('034')));
assert.ok(!request.args.some(arg => arg[0] === 'ilike' && arg[1] === 'estilo'));
assert.ok(request.args.some(arg => arg[1] === 'matched.present.branch_id' && arg[2] === 'demo-jrz'));
assert.ok(request.args.some(arg => arg[1] === 'matched.size'));
assert.ok(request.args.some(arg => arg[0] === 'limit' && arg[1] === 21));
exactRows = [{ id: 'saz-vi3217', estilo: 'VI3217', color: 'CAMEL', registry: [{ reported: [{ quantity: 2 }] }], variants: [] }];
const previousCalls = calls.length;
const found = await cloud.list(listOptions('vi3217', 'demo-jrz'));
assert.equal(calls.length, previousCalls + 1);
assert.equal(found.rows[0].pairs, 0);
assert.equal(found.rows[0].sazPairs, 2);
assert.ok(!calls.at(-1).args.some(arg => arg[0] === 'or' || arg[1] === 'matched.present.branch_id'));
assert.ok(calls[previousCalls].args.some(arg => arg[0] === 'select' && arg[1].includes('inventory_levels')));
const byPrefix = await cloud.list(listOptions('VI32', 'demo-jrz'));
assert.equal(byPrefix.rows[0].id, 'saz-vi3217');
assert.ok(calls.at(-2).args.some(arg => arg[0] === 'in' && arg[1] === 'estilo' && arg[2].includes('VI3217')));
assert.ok(!calls.at(-2).args.some(arg => arg[0] === 'select' && arg[1].includes('inventory_levels')));
assert.ok(calls.at(-1).args.some(arg => arg[0] === 'in' && arg[1] === 'id'));
const beforeVit = calls.length;
exactRows = [{ id: 'vit811', estilo: 'VIT811', color: 'NEGRO', variants: [] }];
const vit = await cloud.list({ ...listOptions('VIT', 'demo-jrz'), mode: 'suggestions' });
assert.equal(vit.rows[0].id, 'vit811');
assert.equal(calls.length - beforeVit, 1);
assert.ok(calls.at(-1).args.some(arg => arg[0] === 'in' && arg[1] === 'estilo' && arg[2].includes('VIT811')));
exactRows = [{ id: 'combo', estilo: '005807', marca: 'FLEXI', color: 'NEGRO', variants: [] }];
const comboStart = calls.length;
assert.equal((await cloud.list(listOptions('FLEXI NEGRO'))).rows[0].id, 'combo');
assert.equal(calls.length - comboStart, 1);
assert.ok(calls.at(-1).args.some(arg => arg[0] === 'in' && arg[1] === 'marca'));
assert.ok(calls.at(-1).args.some(arg => arg[0] === 'or' && arg[1] === 'color.ilike."NEGRO"'));
assert.equal((await cloud.list(listOptions('LIBETY TEXTIL'))).rows[0].id, 'combo');
assert.ok(calls.at(-1).args.some(arg => arg[0] === 'in' && arg[1] === 'marca' && arg[2].includes('LIBETY')));
assert.ok(calls.at(-1).args.some(arg => arg[0] === 'or' && arg[1].includes('material.ilike.')));
const beforeNoMatch = calls.length;
exactRows = [];
assert.deepEqual((await cloud.list(listOptions('XY99XYZ', 'demo-jrz'))).rows, []);
assert.equal(calls.length - beforeNoMatch, 2);
assert.ok(!calls.at(-1).args.some(arg => arg[0] === 'ilike' && arg[1] === 'estilo'));

const metrics = [];
for (const records of [2500, 10_000, 50_000]) {
  globalThis.gc?.();
  const initialMemory = process.memoryUsage().heapUsed;
  const fixture = demoProducts(records);
  const source = memoryInventorySource({ catalog: () => fixture });
  let requests = 0;
  let bytes = 0;
  const track = promise => promise.then(data => {
    requests++;
    bytes += Buffer.byteLength(JSON.stringify(data));
    return data;
  });
  const repo = createInventoryRepository({ source: {
    list: (...args) => track(source.list(...args)), detail: (...args) => track(source.detail(...args)),
  }, context, isOnline: () => true });
  async function measure(run) {
    const begin = performance.now();
    await run();
    return Number((performance.now() - begin).toFixed(2));
  }
  const initial = await measure(() => repo.list(listOptions('')));
  const exact = await measure(() => repo.list(listOptions('000034')));
  const text = await measure(() => repo.list(listOptions('MIRLO ROJO')));
  const branch = await measure(() => repo.list(listOptions('', 'demo-nl')));
  const view = await measure(() => repo.detail('cos901-negro'));
  assert.equal(requests, 5);
  const heapMB = Math.round((process.memoryUsage().heapUsed - initialMemory) / 1024 / 1024 * 10) / 10;
  metrics.push({ records, initialMs: initial, exactMs: exact, textMs: text, branchMs: branch, detailMs: view, requests, bytes, heapMB });
  repo.close();
}
console.table(metrics);
console.log('Búsqueda, paginación, matriz, filtros, contrato PostgREST y reconexión verificados');
