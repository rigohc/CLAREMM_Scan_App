import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { buildSizeMatrix, productPresentation } from '../v2/inventory-domain.mjs';
import { demoProducts, memoryInventorySource } from '../v2/inventory-demo.mjs';
import { createInventoryRepository, supabaseInventorySource } from '../v2/inventory-repository.mjs';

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
const memorySource = memoryInventorySource({ catalog: () => dataset });
let count = 0;
let online = true;
const testRepository = createInventoryRepository({
  source: { ...memorySource, list(...params) { count++; return memorySource.list(...params); } },
  context, isOnline: () => online,
});
assert.equal((await testRepository.list(listOptions('00'))).rows.length, 0);
assert.equal(count, 0);
assert.equal((await testRepository.list(listOptions('000034'))).rows[0].estilo, '034');
assert.equal((await testRepository.list(listOptions('MIRLO ROJO'))).rows[0].estilo, 'MIR808');
assert.equal((await testRepository.list(listOptions('7501000234567'))).rows[0].id, 'cos901-negro');
assert.equal((await testRepository.list(listOptions('COS901', 'demo-nl', { size: '21,5', color: 'NEGRO' }))).rows[0].id, 'cos901-negro-mediana');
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

const calls = [];
const client = { from: table => {
  const args = [];
  const builder = {};
  for (const name of ['select', 'eq', 'in', 'or', 'gt', 'ilike', 'order', 'limit', 'abortSignal']) {
    builder[name] = (...parameters) => { args.push([name, ...parameters]); return builder; };
  }
  // oxlint-disable-next-line unicorn/no-thenable -- Emula la ejecución diferida de PostgREST.
  builder.then = resolve => { calls.push({ table, args }); resolve({ data: [] }); };
  return builder;
} };
const cloud = createInventoryRepository({ source: supabaseInventorySource(client, context), context, isOnline: () => true });
await cloud.list(listOptions('00'));
assert.equal(calls.length, 0);
await cloud.list(listOptions('000034', 'demo-jrz', { size: '21.5' }));
const request = calls.at(-1);
assert.ok(request.args.find(arg => arg[0] === 'or')[1].includes('estilo.in.('));
assert.ok(request.args.find(arg => arg[0] === 'or')[1].includes('"034"'));
assert.ok(!request.args.some(arg => arg[0] === 'ilike' && arg[1] === 'estilo'));
assert.ok(request.args.some(arg => arg[1] === 'matched.present.branch_id' && arg[2] === 'demo-jrz'));
assert.ok(request.args.some(arg => arg[1] === 'matched.size'));
assert.ok(request.args.some(arg => arg[0] === 'limit' && arg[1] === 21));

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
