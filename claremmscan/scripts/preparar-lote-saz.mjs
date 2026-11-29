import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../..', import.meta.url));
const backend = createRequire(path.join(root, 'CLAREMM Zapateria/backend/package.json'));
const xlsx = backend('xlsx');
const ExcelJS = backend('exceljs');
const { normalize, lookupKey, parsePrice } = require('../lib/branch-upload-core.js');
const prep = require('../saz-prep-excel.js');
const { parseCorridaText, corridaContainsSize } = require('../lib/corridas-core.js');
const [cruce, comparativo, catalogo, prefix] = process.argv.slice(2);
if (!prefix) throw Error('Uso: node preparar-lote-saz.mjs cruce.xlsx comparativo.xlsx catalogo.xlsx prefijo_salida');

const AIO = ['Estilo', 'Color', 'Acabado', 'Descripcion', 'Corrida', 'Estado', 'Fecha Alta', 'Linea', 'Sublinea', 'Plantilla',
  'Suela', 'Departamento', 'Tacon', 'Forro', 'Temporada', 'Clasificacion', 'Marca', 'Proveedor', 'Costo', 'Precio', 'Status',
  'Observaciones', 'Catalogo', 'Comprador', 'Pagina', 'imagen'];
const FILLS = { alta: 'FFFFF2CC', existencia: 'FFE2F0D9', susuki: 'FFFCE4D6' };
const keyFor = row => lookupKey(row.Estilo, row.Color);
const isSusuki = row => /\bSU[ZS]UKI\b/.test(normalize(row.Marca) + ' ' + normalize(row.Proveedor));
const amount = row => Number(row['Pares según corte']);
const sum = rows => rows.reduce((total, row) => total + amount(row), 0);
const sha = path => createHash('sha256').update(fs.readFileSync(path)).digest('hex');
const book = xlsx.readFile(cruce, { dense: true });
const reviewed = Boolean(book.Sheets['Decisiones revisadas']);
const base = xlsx.readFile(comparativo, { dense: true });
const official = xlsx.readFile(catalogo, { dense: true });
const sheet = (book, name) => xlsx.utils.sheet_to_json(book.Sheets[name], { defval: '' });
const catalogRows = new Map(sheet(official, official.SheetNames[0]).map(row => [row.__rowNum__ + 1, row]));
const source = sheet(book, 'Resumen').find(row => row.Indicador === 'SHA-256 catálogo');
assert.equal(source?.Valor, sha(catalogo), 'El catálogo no coincide con el cruce.');
assert.equal(sheet(book, 'Resumen').find(row => row.Indicador === 'SHA-256 comparativo')?.Valor, sha(comparativo));
const fichas = new Map(sheet(base, 'Por cargar').map(row => [keyFor(row), row]));
const groups = new Map();
const holdKeys = new Set();
function groupRow(row, kind) {
  const ficha = fichas.get(keyFor(row));
  assert.ok(ficha, `Falta ficha ${keyFor(row)}`);
  const hold = isSusuki(ficha);
  if (hold) holdKeys.add(keyFor(row));
  const src = row['Filas en catálogo'] ? catalogRows.get(Number(String(row['Filas en catálogo']).split(',')[0])) : null;
  const line = (kind === 'alta' ? row['Línea propuesta'] : row['Línea según catálogo']) || ficha.Linea;
  const run = (kind === 'alta' ? row['Corrida propuesta'] : row['Corrida según catálogo']) || ficha['Corrida de tallas'];
  const key = [keyFor(row), kind, line, run].join('|');
  const current = groups.get(key) || {
    kind: hold ? 'susuki' : kind, originalKind: kind, key: keyFor(row), ficha, src, line, run, sizes: {}, notes: new Set(),
    origin: row['Origen de la corrida'] || '', step: Number(row.Incremento || 0.5),
    altaType: row['Tipo de alta'] || '', verification: row['Confirmación'] || '', applicablePrice: Number(row['Precio aplicable']) || 0,
    applicableCatalog: row.Catálogo || '',
  };
  assert.ok(!(row.Talla in current.sizes), `Talla repetida ${key} ${row.Talla}`);
  current.sizes[row.Talla] = amount(row);
  if (row.Acción) current.notes.add(row.Acción);
  groups.set(key, current);
}
const altas = sheet(book, 'Altas de tallas');
const stock = sheet(book, 'Solo existencia');
const review = sheet(book, 'Verificar');
const control = sheet(book, 'Control');
for (const row of altas) groupRow(row, 'alta');
for (const row of stock) groupRow(row, 'existencia');
for (const row of [...review, ...control]) {
  const ficha = fichas.get(keyFor(row));
  if (ficha && isSusuki(ficha)) groupRow(row, 'revisar');
}
const pendingReview = review.filter(row => !holdKeys.has(keyFor(row)));
const pendingControl = control.filter(row => !holdKeys.has(keyFor(row)));

const groupPairs = group => Object.values(group.sizes).reduce((total, n) => total + n, 0);
const grouped = [...groups.values()];
const byKind = kind => grouped.filter(group => group.kind === kind)
  .sort((a, b) => a.ficha.Estilo.localeCompare(b.ficha.Estilo, 'es', { numeric: true })
    || a.ficha.Color.localeCompare(b.ficha.Color, 'es') || a.run.localeCompare(b.run, 'es', { numeric: true }));
const allYellow = byKind('alta');
const green = byKind('existencia');
const susuki = byKind('susuki');
const sumGroups = rows => rows.reduce((total, row) => total + groupPairs(row), 0);
const total = sum(altas) + sum(stock) + sum(review) + sum(control);
assert.equal(sumGroups(grouped) + sum(pendingReview) + sum(pendingControl), total);

const missing = group => {
  const ficha = group.ficha;
  const why = [];
  if (group.origin !== 'Corrida maestra disponible' && !group.verification) why.push('Confirmar o crear la corrida en SAZ');
  if (group.step !== 0.5) why.push('Validar incremento de 1.0 antes del alta');
  if (!parsePrice(ficha['Precio de venta']) && !group.applicablePrice) why.push('Confirmar precio');
  if (!group.line || !(ficha.Catalogo || group.applicableCatalog) || !ficha['Material/Acabado']) why.push('Completar línea, catálogo y acabado');
  const run = { ...parseCorridaText(group.run, group.line), incremento: group.step };
  if (!Object.keys(group.sizes).every(size => corridaContainsSize(run, size))) why.push('Confirmar tallas e incremento');
  return why;
};
const aios = allYellow.filter(group => !missing(group).length);
const missingAltas = allYellow.filter(group => missing(group).length);
const yellow = reviewed ? aios : allYellow;
const incompleteDetail = reviewed ? missingAltas.flatMap(group => Object.entries(group.sizes).map(([size, quantity]) => ({
  Estilo: group.ficha.Estilo, Color: group.ficha.Color, Marca: group.ficha.Marca, Acabado: group.ficha['Material/Acabado'],
  Talla: size, 'Pares según corte': quantity, 'Corrida propuesta': group.run, 'Línea propuesta': group.line,
  Acción: missing(group).join('. '),
}))) : [];
pendingReview.push(...incompleteDetail);
function values(group, forAgent) {
  const { ficha, src, line, run } = group;
  const name = group.kind === 'alta' ? 'Alta en SAZ' : group.kind === 'existencia' ? (reviewed ? 'Existencia · apartada' : 'Solo existencia JUÁREZ') : 'SUSUKI · estilo por confirmar';
  const action = group.kind === 'susuki' ? 'Esperar confirmación del estilo. Excluir de importación.'
    : group.kind === 'alta' ? [group.altaType, ...missing(group)].filter(Boolean).join('. ')
      : [...group.notes].join(' ');
  const preferCatalog = group.kind === 'existencia';
  const price = parsePrice(ficha['Precio de venta']) || group.applicablePrice;
  const cost = parsePrice(ficha.Costo) || (price > 0 ? Number((price * 0.70).toFixed(2)) : 0);
  return [
    String(ficha.Estilo), String(src?.Color || ficha.Color), src?.Acabado || ficha['Material/Acabado'],
    preferCatalog ? src?.Descripcion || '' : '', run, forAgent ? '' : name, '', line,
    preferCatalog ? src?.Sublinea || ficha.Sublinea : ficha.Sublinea,
    ficha.Plantillas, ficha.Suela, ficha.Departamento, ficha.Tacon, ficha.Forro, ficha.Temporada, ficha.Clasificacion,
    preferCatalog ? src?.Marca || ficha.Marca : ficha.Marca, ficha.Proveedor,
    preferCatalog ? null : cost || null, preferCatalog ? null : price || null, Number(ficha.Status) || 1,
    forAgent ? ficha.Observaciones : action, preferCatalog ? src?.Catalogo || ficha.Catalogo : ficha.Catalogo || group.applicableCatalog,
    '', '', '',
  ];
}
const headerFill = color => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: color } });
const standards = [...new Set([...prep.SIZE_HEADERS, ...grouped.flatMap(group => Object.keys(group.sizes))])]
  .sort((a, b) => Number(a) - Number(b));
function add(workbook, name, headers, data) {
  const ws = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = headers.map(header => ({
    header, width: ['Observaciones', 'Acción', 'Valor'].includes(header) ? 54 : Math.max(12, header.length + 2),
  }));
  ws.getRow(1).eachCell(cell => {
    cell.fill = headerFill('FF1E293B');
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  });
  if (data.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1 + data.length, column: headers.length } };
  return ws;
}
function writeRow(ws, data, kind) {
  const row = ws.addRow(data);
  row.getCell(1).numFmt = '@';
  if (kind) for (let col = 1; col <= ws.columnCount; col++) row.getCell(col).fill = headerFill(FILLS[kind]);
  return row;
}
const guide = new ExcelJS.Workbook();
const guideHeaders = [...AIO, ...standards, 'Total Existencia'];
const guideRows = reviewed ? [...yellow, ...susuki, ...green] : [...yellow, ...green, ...susuki];
assert.equal(sumGroups(guideRows) + sum(pendingReview) + sum(pendingControl), total);
const ws = add(guide, 'Plan AIO', guideHeaders, guideRows);
for (const row of guideRows) writeRow(ws, [...values(row, false), ...standards.map(size => row.sizes[size] || null), groupPairs(row)], row.kind);
const summary = [
  ['Amarillo', 'Altas de catálogo o tallas adicionales', sumGroups(yellow)],
  ['Verde', reviewed ? 'Existencias apartadas debajo de Susuki. Confirmar en equipo antes de cargar.' : 'Tallas existentes. Verificar cantidades actuales antes de cargar.', sumGroups(green)],
  ['Susuki', 'Esperar los estilos correctos. Fuera de las altas y cargas.', sumGroups(susuki)],
  ['Verificar', 'Corrida o presentación pendiente de confirmación', sum(pendingReview)],
  ['Control', 'Diferencias del corte apartadas del lote', sum(pendingControl)],
  ['Altas AIO', 'El archivo separado contiene corridas maestras con precio, línea, acabado y catálogo.', sumGroups(aios)],
  ['Altas por completar', reviewed ? 'Separadas en Verificar por datos obligatorios de alta.' : 'Registros amarillos que requieren confirmar corrida o completar datos.', sumGroups(missingAltas)],
  ['Costos de altas', 'El formato AIO calcula al 70% del precio los costos que venían vacíos, como el exportador de CLAREMM.', ''],
];
const summarySheet = add(guide, 'Resumen', ['Bloque', 'Valor', 'Pares según corte'], summary);
for (const row of summary) summarySheet.addRow(row);
for (const [name, data] of [['Verificar', pendingReview], ['Control', pendingControl]]) {
  const headers = [...new Set(data.flatMap(Object.keys))];
  const ws = add(guide, name, headers, data);
  for (const row of data) ws.addRow(headers.map(header => row[header] ?? null));
}
if (reviewed) {
  for (const name of ['Decisiones revisadas', 'Relaciones corridas']) {
    const data = sheet(book, name);
    const headers = [...new Set(data.flatMap(Object.keys))];
    const output = add(guide, name, headers, data);
    for (const row of data) output.addRow(headers.map(header => row[header] ?? null));
  }
}

const agente = new ExcelJS.Workbook();
const importSheet = add(agente, 'Importacion_AIO', AIO, aios);
for (const row of aios) writeRow(importSheet, values(row, true), 'alta');
const outputs = [`${prefix}_Plan_colores.xlsx`, `${prefix}_Altas_Importacion_AIO.xlsx`, `${prefix}_lote.json`];
for (const file of outputs) assert.ok(!fs.existsSync(file), `Ya existe ${file}`);
await guide.xlsx.writeFile(outputs[0]);
await agente.xlsx.writeFile(outputs[1]);

const manifest = {
  kind: 'saz_worklist_planned', catalog: path.basename(catalogo), catalogHash: sha(catalogo),
  comparison: path.basename(comparativo), comparisonHash: sha(comparativo), crossHash: sha(cruce),
  ...(reviewed ? { revision: 'CLAREMM 27/11/2026 · anotaciones y corridas consecutivas', previous_batch: 'saz-plan-juarez:d5c45ac3e5fd7b18c1b6847c',
    relaciones: sheet(book, 'Relaciones corridas'), decisions: sheet(book, 'Decisiones revisadas') } : {}),
  totals: { pares: total, altas: sumGroups(yellow), altasAio: sumGroups(aios), existencia: sumGroups(green),
    revisar: sum(pendingReview), control: sum(pendingControl), susuki: sumGroups(susuki) },
  rows: guideRows.map(group => ({
    estilo: group.ficha.Estilo, color: group.src?.Color || group.ficha.Color, marca: group.ficha.Marca,
    acabado: group.ficha['Material/Acabado'], accion: group.kind, linea: group.line, corrida: group.run,
    tallas: group.sizes, ...(group.kind === 'alta' ? { incremento: group.step, motivo: missing(group) } : {}),
  })),
  review: pendingReview, control: pendingControl,
  proofs: sheet(book, 'Evidencia catálogo SAZ').filter(row => !holdKeys.has(keyFor(row))),
};
fs.writeFileSync(outputs[2], JSON.stringify(manifest, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ ...manifest.totals, filasAltas: yellow.length, filasAltasAio: aios.length, filasExistencia: green.length, filasSusuki: susuki.length }));
