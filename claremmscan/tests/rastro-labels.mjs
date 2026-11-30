import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { flattenLabels, internalCode, orderLabels, selectLabels, snapshotDifferences, templates } from '../app/labels-domain.mjs';
import { code128, qrCode } from '../app/labels-symbols.mjs';
import { labelScene, labelsPdf } from '../app/labels-render.mjs';
import { labelControlRows, labelsCsv, labelsXlsx } from '../app/labels-export.mjs';

const require = createRequire(import.meta.url);
globalThis.ClaremmInventorySearch = require('../inventory-search.js');
globalThis.ClaremmSazPrepExcel = require('../saz-prep-excel.js');
globalThis.ClaremmCorridas = require('../lib/corridas-core.js');

const origin = { product: 'p', branch: 'j', session: 'session-example', location: { room: '1', zone: 'A', shelf: 'A3' }, size: '21.5',
  stockQuantity: 1, style: '000034', color: 'CAFÉ', capturedAt: '2026-11-28T16:00:00-06:00', receipt: { movement_id: 'test', size: '21.5' } };
const line = (id, sequence, ordinal, room, photo = 'photo-' + sequence) => ({ ...origin, capture: id, sequence, ordinal, photo,
  units: [{ id: id + '/1', ordinal: 1 }], location: { ...origin.location, room } });
const product = { estilo: '000034', color: 'CAFÉ', marca: 'MARCA DE PRUEBA', precio: 499,
  codigo_barras: '0123456789012', corrida: '18-21.5', linea: 'NIÑAS' };
const data = flattenLabels([line('a', 1, 1, '2'), line('b', 1, 2, '2'), line('c', 1, 1, '1', 'otro-dispositivo'),
  { ...line('d', 2, 1, '', null), capturedAt: '' }], new Map([['p', product]]));
assert.deepEqual(data.map(row => row.id), ['a/1','b/1','c/1','d/1']);
assert.equal(new Set(data.map(row => row.id)).size, 4);
assert.deepEqual(data.map(row => row.ambiguous), [true,true,true,false]);
assert.deepEqual(orderLabels(data, 'room').map(row => row.id), ['c/1','a/1','b/1','d/1']);
assert.equal(selectLabels(data, { search: '000034' }).rows.length, 4);
assert.equal(selectLabels(data, { search: '00' }).rows.length, 0);
assert.equal(selectLabels(data, { search: '21.5', room: '1' }).rows.length, 1);
assert.equal(data[3].photo, null);
assert.equal(labelControlRows(data).at(-1).at(-1), 'Origen sin fecha verificable');
assert.deepEqual(snapshotDifferences(data[0].snapshot, { ...data[0].snapshot, price: 500, style: '001144' }), ['Estilo','Precio']);
assert.equal(internalCode('R000000001'), 'R000000001');
assert.equal(internalCode(product.codigo_barras), '');
assert.equal(code128('123456').bars.length, 19);
assert.equal(qrCode('R000000001').length, 21);
assert.throws(() => code128('NO ASCII ñ'));

const items = data.map((row, index) => ({ ...row, code: 'R' + String(index + 1).padStart(9, '0'),
  state: 'generated', requested: 1, snapshot: { ...row.snapshot, branchName: 'Juárez' } }));
for (const template of templates) assert.ok(labelScene(template, items[0]).rects.length > 10);
assert.throws(() => labelScene({ ...templates[0], qr: true }, items[0]), /altura|ancho/);
assert.throws(() => labelScene({ ...templates[2], barcode: 'commercial' }, { ...items[0], snapshot: {} }), /código comercial/);
assert.ok((await labelsCsv([{ ...items[0], note: '=1+1' }]).text()).includes("'=1+1"));
assert.ok((await labelsXlsx([{ ...items[0], note: '=1+1' }]).text()).includes('<t xml:space="preserve">=1+1</t>'));
assert.equal(labelControlRows(items)[1][8], '000034');

const proofTemplate = { ...templates[2], qr: true, fontSize: 8 };
const dir = process.argv[2] && resolve(process.argv[2]);
if (dir) {
  await mkdir(dir, { recursive: true });
  const samplePages = labelsPdf(proofTemplate, items);
  await writeFile(resolve(dir, 'rastro-etiquetas-prueba.pdf'), new Uint8Array(await samplePages.arrayBuffer()));
  await writeFile(resolve(dir, 'rastro-recorrido-prueba.xlsx'), new Uint8Array(await labelsXlsx(items).arrayBuffer()));
  await writeFile(resolve(dir, 'rastro-recorrido-prueba.csv'), await labelsCsv(items).text());
  for (const [index, template] of templates.entries()) {
    const pdf = labelsPdf(template, [items[0]]);
    await writeFile(resolve(dir, 'formato-' + (index + 1) + '.pdf'), new Uint8Array(await pdf.arrayBuffer()));
  }
}
const results = [];
for (const count of [100, 1000, 5000]) {
  const started = performance.now();
  const heap = process.memoryUsage().heapUsed;
  const lot = Array.from({ length: count }, (_, index) => ({ ...items[index % items.length],
    id: 'benchmark-' + index + '/1', code: 'R' + String(index + 1).padStart(9, '0') }));
  const pdf = labelsPdf(proofTemplate, lot);
  const pdfTime = performance.now() - started;
  const xlsxStart = performance.now();
  const xlsx = labelsXlsx(lot);
  const xlsxTime = performance.now() - xlsxStart;
  const csvStart = performance.now();
  const csv = labelsCsv(lot);
  const csvTime = performance.now() - csvStart;
  const source = await pdf.text();
  assert.ok(source.includes('/Count ' + count + ' /Kids'));
  assert.ok(source.includes('/MediaBox [0 0 170.0787 113.3858]'));
  assert.equal(labelControlRows(lot).length, count + 1);
  results.push({ count, pdfMs: Math.round(pdfTime), xlsxMs: Math.round(xlsxTime), csvMs: Math.round(csvTime),
    pdfBytes: pdf.size, xlsxBytes: xlsx.size, csvBytes: csv.size, heapDeltaBytes: process.memoryUsage().heapUsed - heap });
}
console.log(JSON.stringify({ barcode: 'Code 128 y QR', templateDimensions: [[40,25],[50,30],[60,40]], results }));
