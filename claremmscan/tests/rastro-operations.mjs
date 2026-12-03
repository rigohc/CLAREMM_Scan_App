import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import './rastro-identities.mjs';
import { batchRows, detectColumns, movementFilters, normalizeStockRows, stockRows, validateMapping } from '../app/operations-domain.mjs';
import { sazAdapter } from '../app/integration-service.mjs';
import { rowsCsv, structuredStockWorkbook } from '../app/sheet-export.mjs';

const require = createRequire(import.meta.url);
globalThis.ClaremmSazReconcile = require('../saz-reconcile.js');
const reader = require('../lib/workbook-reader.js');
const deps = createRequire(join(resolve(process.env.RASTRO_TEST_DEPS || '.'), 'package.json'));
const xlsx = deps('xlsx');
const structured = xlsx.read(structuredStockWorkbook([
  { product:'fixture', size:'21,50', pairs:2, unit:'par' },
  { product:'fixture', size:'21.5', pairs:1, unit:'par' },
  { product:'fixture', size:'44', pairs:3, unit:'par' },
  { product:'shirt', size:'XL', pairs:2, unit:'pieza' },
], [
  { id:'fixture', estilo:'000034', color:'NEGRO', marca:'CLAREMM', sublinea:'BOTA', precio:200 },
  { id:'shirt', estilo:'ARTICULO', color:'ROJO', marca:'claremm', sublinea:'CAMISA', precio:100 },
], xlsx));
assert.deepEqual(structured.SheetNames, ['Inventario Calzado','Resumen Inventario']);
const detail = structured.Sheets['Inventario Calzado'];
const [header, boots, shirt] = xlsx.utils.sheet_to_json(detail,{ header:1 });
assert.equal(boots[0],'000034');
assert.equal(header[20],'1.0');
assert.equal(boots[header.indexOf('21.5')],3);
assert.equal(boots[header.indexOf('44.0')],3);
assert.equal(shirt[header.indexOf('XL')],2);
assert.equal(boots.at(-1),6);
assert.match(detail[xlsx.utils.encode_cell({ r:1,c:header.length - 1 })].f,/^SUM\(U2:/);
const summary = xlsx.utils.sheet_to_json(structured.Sheets['Resumen Inventario'], { header:1 });
assert.ok(summary.some(row => row[2] === 'Total Unidades'));
assert.ok(summary.some(row => row[0] === 'CLAREMM' && row[1] === 2 && row[2] === 8 && row[3] === 1400));
const dest = process.argv[2] || 'entregables/rastro-phase6';
await mkdir(dest, { recursive: true });

const headers = ['Estilo','Color','Talla','Cantidad','Código de barras','SKU','Referencia'];
const mapping = detectColumns(headers);
assert.ok(validateMapping(headers,mapping));
assert.ok(!validateMapping(headers,{ ...mapping, size: mapping.quantity }));
const upload = [headers,['000034','CAFÉ','21.50',4,'','','pedido-1'],['034','CAFE','21,5',2],['DESCONOCIDO','AZUL',18,3],
  ['000034','CAFÉ','21.7',3],['000034','CAFÉ','21.0',0],['000034','CAFÉ','20.0',-1],['','','21.5',1,'','SKU-1843']];
const normalized = normalizeStockRows(upload,mapping,'set');
assert.equal(normalized[0].style,'000034');
assert.equal(normalized[0].size,normalized[1].size);
assert.equal(normalized[3].issue,'Talla inválida');
assert.equal(normalized[4].quantity,0);
assert.equal(normalized[5].issue,'Cantidad inválida');
assert.equal(normalized[6].issue,'SKU sin vínculo confirmado');
assert.equal(normalizeStockRows(upload,mapping,'sum')[4].issue,'Cantidad inválida');
assert.deepEqual(movementFilters({ query:'00' }),{ wait:true });
assert.ok(movementFilters({ query:'000034' }).styles.includes('34'));
assert.throws(() => movementFilters({ actor:'identificador parcial' }), /UUID/);
assert.throws(() => movementFilters({ from:'2026-11-29', to:'2026-11-28' }), /posterior/);
assert.equal(reader.jsonRows('{"rows":[{"Estilo":"000034"}]}')[0].Estilo,'000034');

const makeWorkbook = (matrix, sheet = 'Existencias') => {
  const book = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(book,xlsx.utils.aoa_to_sheet(matrix),sheet);
  return xlsx.write(book,{ type:'buffer', bookType:'xlsx', compression:true });
};

const cut = [['Tienda','Estilo','Color','Forro','21.0','21.5','Total'],
  ['CLAREMM ZAPATERIA NUEVO LEON','000034','CAFÉ','',6,1,7],
  ['CLAREMM ZAPATERIA NUEVO LEON','000034','BLANCO','',0,2,2],
  ['CLAREMM ZAPATERIA NUEVO LEON','ERR10','ROJO','',-1,1,0],
  ['CLAREMM ZAPATERIA NUEVO LEON','ERR20','ROJO','',1,1,5]];
const branch = { code:'NUEVO_LEON', name:'Nuevo León de prueba' };
const comparison = sazAdapter.prepareImport(cut,branch,'corte.xlsx');
assert.equal(comparison[0].style,'000034');
assert.equal(comparison.find(row=>row.color==='BLANCO' && row.size==='21.0').quantity,0);
assert.equal(comparison.filter(row=>row.issue).length,2);
assert.throws(() => sazAdapter.prepareImport(cut,{code:'JUAREZ',name:'Juárez'},'corte.xlsx'),/tienda distinta/);
assert.equal(sazAdapter.prepareImport([cut[0],['NUEVO LEON','A12','NEGRO','',1.2,1,2]],branch,'decimal.xlsx')[0].issue,'Cantidad negativa o inválida en SAZ');

const templateStock = { product:'p1', style:'000034', color:'CAFÉ', size:'21.5', pairs:5, external:0, registered:false,
  record:{id:'p1',estilo:'000034',color:'CAFÉ',marca:'Rastro',precio:250,corrida:'21-22',estado:'PENDIENTE DE SAZ'} };
const ready = sazAdapter.prepareExport([templateStock,{ ...templateStock, product:'p2', style:'ERR90', registered:true,
  record:{...templateStock.record, id:'p2', estilo:'ERR90', estado:'REGISTRADO EN SAZ'} }],xlsx,{date:new Date('2026-11-29T12:00Z')});
assert.equal(ready.excluded,1);
const prep = globalThis.ClaremmSazPrepExcel;
const file = xlsx.read(ready.bytes,{type:'array'});
assert.deepEqual(file.SheetNames,[prep.INVENTORY_SHEET,prep.RESUMEN_SHEET]);
const actual = xlsx.utils.sheet_to_json(file.Sheets[prep.INVENTORY_SHEET]);
assert.equal(actual[0].Estilo,'000034');
assert.equal(actual[0]['21.5'],5);
assert.equal(actual[0]['Total Existencia'],5);
assert.match(await rowsCsv([['=1+1','000034',-2]]).text(),/'=1\+1/);
const cutFile = 'rastro-corte-saz-sintetico.xlsx';
const cutWorkbook = makeWorkbook(cut);
const cutMetadata = { kind:'cut', id:'corte-sintético', status:'review', source_file:cutFile,
  source_hash:createHash('sha256').update(cutWorkbook).digest('hex'), cutoff_at:'2026-11-28T14:00:00Z', branch_id:'SUCURSAL-SINTÉTICA' };
await Promise.all([
  writeFile(join(dest,'rastro-carga-sintetica.xlsx'),makeWorkbook(upload)),
  writeFile(join(dest,cutFile),cutWorkbook),
  writeFile(join(dest,'rastro-preparacion-saz-sintetica.xlsx'),Buffer.from(ready.bytes)),
  writeFile(join(dest,'rastro-incidencias-sinteticas.csv'),await rowsCsv(batchRows(cutMetadata,comparison.filter(row => row.issue).map(row => ({
    source_rows:[row.row],style:row.style,color:row.color,size:row.size,quantity:row.quantity,verdict:row.issue,
  })))).text()),
]);

const output = [];
for (const count of [1_000,5_000,10_000,50_000]) {
  global.gc?.();
  const baseline = process.memoryUsage();
  const record = { rows:count };
  const measure = (key, start) => { record[key] = +(performance.now()-start).toFixed(1); };
  const ids = Array.from({length:count},(_,i)=>'RA'+String(i).padStart(6,'0'));
  const bytes = makeWorkbook([headers,...ids.map((style,i)=>[style,'CAFÉ','21.5',i%6+1])]);
  let start = performance.now();
  const workbook = reader.readExcel(bytes,xlsx);
  const matrix = reader.sheetRows(workbook,xlsx,undefined,{header:1,raw:false});
  measure('readMs',start);
  start = performance.now();
  const map = detectColumns(matrix[0]);
  assert.ok(validateMapping(matrix[0],map));
  measure('mappingMs',start);
  start = performance.now();
  const validated = normalizeStockRows(matrix,map,'set');
  assert.equal(validated.length,count);
  measure('normalizeValidateMs',start);
  start = performance.now();
  const reference = new Map(ids.map((id,i)=>[id,i%9+1]));
  const matches = validated.map(row=>({ ...row, before:reference.get(row.style) }));
  measure('matchMs',start);
  start = performance.now();
  const compared = matches.map(row=>({ product:row.style,style:row.style,color:row.color,size:row.size,pairs:row.before,
    external:row.quantity,registered:true }));
  assert.ok(compared.some(row=>row.pairs>row.external) && compared.some(row=>row.pairs<row.external));
  measure('compareMs',start);
  start = performance.now();
  const report = rowsCsv(stockRows(compared,'Sucursal sintética',true));
  measure('reportMs',start);
  record.reportBytes = report.size;
  record.heapDeltaMB = +((process.memoryUsage().heapUsed-baseline.heapUsed)/1048576).toFixed(1);
  record.rssDeltaMB = +((process.memoryUsage().rss-baseline.rss)/1048576).toFixed(1);
  output.push(record);
}
console.log(JSON.stringify({ browserAlgorithmsNode:output },null,2));
await writeFile(join(dest,'mediciones-archivos.json'),JSON.stringify(output,null,2));
