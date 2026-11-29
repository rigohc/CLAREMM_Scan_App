import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../..', import.meta.url));
const xlsx = require(path.join(root, 'CLAREMM Zapateria/backend/node_modules/xlsx'));
const { lookupKey, normalize, parsePrice } = require('../lib/branch-upload-core.js');
const { validateCorrida, corridaContainsSize, normalizeLine, parseCorridaText, canonicalKey } = require('../lib/corridas-core.js');
const [crossFile, comparisonFile, catalogFile, decisionsFile, outputFile] = process.argv.slice(2);
if (!outputFile) throw Error('Uso: node revisar-lote-saz.mjs cruce.xlsx comparativo.xlsx catalogo.xlsx decisiones.tsv salida.xlsx');

const key = row => lookupKey(row.Estilo, row.Color);
const style = row => key(row).split('|')[0];
const sizeKey = row => `${key(row)}|${Number(row.Talla).toFixed(1)}`;
const range = run => `${run.inicial.toFixed(2)}-${run.final.toFixed(2)}`;
const lineRun = run => `${run.linea} ${range(run)}`;
const total = rows => rows.reduce((sum, row) => sum + Number(row['Pares según corte']), 0);
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const presentation = row => `${normalize(row.Marca)}|${normalize(row.Acabado || row['Material/Acabado'])}`;
const isSusuki = row => /\bSU[ZS]UKI\b/.test(normalize(row.Marca) + ' ' + normalize(row.Proveedor));
const run = (linea, inicial, final) => validateCorrida({ linea, inicial, final, incremento: 0.5 });
const joven = run('JOVEN', 21.5, 27.5);
const ninos = run('NIÑOS', 18, 21.5);
const ninas = run('NIÑAS', 18, 21.5);
const cross = xlsx.readFile(crossFile, { dense: true });
const base = xlsx.readFile(comparisonFile, { dense: true });
const catalogWorkbook = xlsx.readFile(catalogFile, { dense: true });
const sheet = (workbook, name) => xlsx.utils.sheet_to_json(workbook.Sheets[name], { defval: '' });
const fichas = new Map(sheet(base, 'Por cargar').map(row => [key(row), row]));
const oldSummary = sheet(cross, 'Resumen');
assert.equal(oldSummary.find(row => row.Indicador === 'SHA-256 catálogo')?.Valor, sha(catalogFile));
assert.equal(oldSummary.find(row => row.Indicador === 'SHA-256 comparativo')?.Valor, sha(comparisonFile));

function groupBy(rows, index) {
  const map = new Map();
  for (const row of rows) {
    const k = index(row);
    const items = map.get(k) || [];
    items.push(row);
    map.set(k, items);
  }
  return map;
}
const catalog = sheet(catalogWorkbook, catalogWorkbook.SheetNames[0]).filter(row => Number(row.Status) === 1)
  .map(row => ({ ...row, fileRow: row.__rowNum__ + 1, run: parseCorridaText(row.Corrida, row.Linea) }));
const catalogByKey = groupBy(catalog, key);
const catalogByStyle = groupBy(catalog, style);
const catalogByBrandLine = groupBy(catalog, item => [normalize(item.Marca), item.run.linea, normalize(item.Sublinea)].join('|'));
const originalReview = sheet(cross, 'Verificar');
const originalReviewBySize = new Map(originalReview.map(row => [sizeKey(row), row]));
const [header, ...lines] = fs.readFileSync(decisionsFile, 'utf8').trim().split(/\r?\n/);
assert.equal(header.split('\t')[8], 'Corridas en catálogo');
const decisions = new Map();
for (const line of lines) {
  const [Estilo, Color, , , Talla, , , pairs, note] = line.split('\t');
  const k = sizeKey({ Estilo, Color, Talla });
  const prior = originalReviewBySize.get(k);
  assert.ok(prior && Number(prior['Pares según corte']) === Number(pairs) && !decisions.has(k), `No coincide la corrección ${k}`);
  const match = normalize(note).match(/(?:(NINAS|NINOS|DAMA|JOVEN) )?(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?) +(CREAR|AGREGAR)(?: +(NINAS|NINOS|DAMA|JOVEN))?$/);
  if (note.trim() && !match) throw Error(`Nota sin interpretar: ${k}: ${note}`);
  if (match) {
    const [, before, inicial, final, action, after] = match;
    const existing = before || after || (Number(inicial) === 21.5 && Number(final) === 27.5 ? 'JOVEN' : '');
    const chosen = run(existing, inicial, final);
    assert.ok(chosen.valid, `Corrida inválida para ${k}`);
    decisions.set(k, { action, chosen, note: note.trim() });
  } else {
    decisions.set(k, null);
  }
}
assert.equal(decisions.size, originalReview.length, 'Las anotaciones deben corresponder a la revisión completa.');

const result = { altas: [], stock: [], review: [], control: sheet(cross, 'Control') };
const work = [];
const selectedRules = new Map();
const proofUpdates = [];
const affected = new Set();
const oldAltas = sheet(cross, 'Altas de tallas');
const oldStock = sheet(cross, 'Solo existencia');
const exactRows = row => (catalogByKey.get(key(row)) || []).filter(item => presentation(item) === presentation(row) && item.run.valid);
const matchingStyleRows = row => (catalogByStyle.get(style(row)) || []).filter(item => presentation(item) === presentation(row) && item.run.valid);
function remember(row, chosen, use, origin) {
  const group = selectedRules.get(key(row)) || new Map();
  group.set(canonicalKey(chosen), { ...chosen, use, origin });
  selectedRules.set(key(row), group);
  affected.add(key(row));
}
function addStock(row, chosen, action, sources = []) {
  result.stock.push({
    ...row, 'Línea según catálogo': chosen?.linea || row['Línea según catálogo'] || '',
    'Corrida según catálogo': chosen ? range(chosen) : row['Corrida según catálogo'] || '',
    'Filas en catálogo': sources.length ? sources.map(x => x.fileRow).join(', ') : row['Filas en catálogo'],
    Acción: action,
  });
}
function stockMatch(row) {
  const eligible = exactRows(row).filter(item => corridaContainsSize(item.run, row.Talla));
  const unique = new Map(eligible.map(item => [canonicalKey(item.run), item.run]));
  if (unique.size === 1) return { run: [...unique.values()][0], eligible };
  return { eligible };
}
const sharedBoundary = (a, b) => Math.max(a.inicial, b.inicial) === Math.min(a.final, b.final)
  && Math.max(a.inicial, b.inicial) % 1 === 0.5;
function safeGap(row, proposed) {
  return !exactRows(row).some(item => {
    const previous = item.run;
    return Math.max(previous.inicial, proposed.inicial) <= Math.min(previous.final, proposed.final)
      && !sharedBoundary(previous, proposed);
  });
}
function addAlta(row, chosen, origin, confidence) {
  assert.ok(corridaContainsSize(chosen, row.Talla), `Talla fuera de corrida: ${sizeKey(row)}`);
  const ficha = fichas.get(key(row));
  const sameOffering = matchingStyleRows(row).filter(item => canonicalKey(item.run) === canonicalKey(chosen) && parsePrice(item.Precio) > 0);
  const siblingPrices = [...new Set(sameOffering.map(item => parsePrice(item.Precio)))];
  const inherited = siblingPrices.length === 1 ? siblingPrices[0] : 0;
  const byBrandLine = [normalize(ficha.Marca), chosen.linea, normalize(ficha.Sublinea)].join('|');
  const corroboratingCatalogs = [...new Set((catalogByBrandLine.get(byBrandLine) || [])
    .map(item => String(item.Catalogo || '').trim()).filter(Boolean))];
  result.altas.push({
    ...row, 'Tipo de alta': row['Tipo de alta'] || ((catalogByKey.get(key(row)) || []).length ? 'Talla adicional' : 'Ficha y tallas'),
    'Línea propuesta': chosen.linea, 'Corrida propuesta': range(chosen), Incremento: chosen.incremento,
    'Origen de la corrida': origin, 'Confirmación': confidence,
    'Precio aplicable': parsePrice(ficha['Precio de venta']) || inherited,
    'Sublínea': ficha.Sublinea, Proveedor: ficha.Proveedor, Temporada: ficha.Temporada,
    'Clasificación': ficha.Clasificacion, Catálogo: ficha.Catalogo || (corroboratingCatalogs.length === 1 ? corroboratingCatalogs[0] : ''),
    Acción: 'Dar de alta la corrida completa en SAZ. Las cantidades corresponden al saldo por talla.',
  });
  if (confidence !== 'Tabla maestra') remember(row, chosen, 'alta', origin);
}

for (const row of oldStock) {
  addStock(row, null, 'Apartado. Confirmar existencia actual y destino con el equipo. ' + row.Acción);
}

const byKeyDecisions = groupBy(originalReview.filter(row => decisions.has(sizeKey(row)) && decisions.get(sizeKey(row))), key);
for (const row of originalReview) {
  const decision = decisions.get(sizeKey(row));
  const ficha = fichas.get(key(row));
  const original = parseCorridaText(ficha['Corrida de tallas'], ficha.Linea);
  if (decision?.action === 'AGREGAR') {
    assert.ok(corridaContainsSize(decision.chosen, row.Talla), `Talla de existencia fuera de corrida ${sizeKey(row)}`);
    const exact = exactRows(row).filter(item => canonicalKey(item.run) === canonicalKey(decision.chosen));
    const action = exact.length ? 'Corrida confirmada para agregar existencia. Apartada para revisión del equipo.'
      : 'Corrida indicada para existencia. Verificar presentación y alta en SAZ antes de cargar.';
    addStock(row, decision.chosen, action, exact);
    if (exact.length) remember(row, decision.chosen, 'existencia', 'Decisión CLAREMM y coincidencia de catálogo');
    work.push({ ...row, 'Decisión CLAREMM': decision.note, Resultado: 'Existencia apartada', 'Corrida aplicada': lineRun(decision.chosen) });
    continue;
  }
  if (decision?.action === 'CREAR') {
    let chosen = decision.chosen;
    let why = 'Corrida indicada por CLAREMM';
    if (!corridaContainsSize(chosen, row.Talla)) {
      const others = (byKeyDecisions.get(key(row)) || []).map(item => decisions.get(sizeKey(item)))
        .filter(item => item.action === 'CREAR' && corridaContainsSize(item.chosen, row.Talla));
      chosen = others[0]?.chosen || (corridaContainsSize(original, row.Talla) && safeGap(row, original) ? original : null);
      why = others.length ? 'Talla asignada a la otra corrida indicada por CLAREMM' : 'Tramo infantil documentado en ficha';
    }
    if (chosen) {
      addAlta(row, chosen, why, 'Decisión CLAREMM');
      work.push({ ...row, 'Decisión CLAREMM': decision.note, Resultado: 'Alta', 'Corrida aplicada': lineRun(chosen) });
    } else {
      result.review.push({ ...row, Acción: 'La talla queda fuera de las corridas confirmadas.' });
      work.push({ ...row, 'Decisión CLAREMM': decision.note, Resultado: 'Por verificar' });
    }
    continue;
  }

  const found = stockMatch(row);
  const sameKey = (catalogByKey.get(key(row)) || []).filter(item => item.run.valid);
  const possible = sameKey.filter(item => corridaContainsSize(item.run, row.Talla));
  if (found.eligible.length || possible.length || Number(row['Pares SAZ en el corte']) > 0) {
    addStock(row, found.run, 'Apartado para confirmar con el equipo. ' + (found.run ? 'Hay coincidencia de presentación y talla.' : 'El catálogo o el corte muestran la talla; verificar presentación y corrida antes de sumar.'),
      found.eligible.length ? found.eligible : possible);
    continue;
  }
  const sameStyle = matchingStyleRows(row).filter(item => corridaContainsSize(item.run, row.Talla) && safeGap(row, item.run));
  const siblings = new Map(sameStyle.map(item => [canonicalKey(item.run), item.run]));
  const pinky = run('NIÑAS', original.inicial, original.final);
  const verifiedPinky = normalize(row.Marca) === 'PINKY LOVE' && original.valid
    && sameKey.find(item => normalize(item.Marca) === 'PINKY' && item.run.linea === 'NIÑAS'
      && normalize(item.Acabado) === normalize(row.Acabado) && parsePrice(item.Precio) === parsePrice(ficha['Precio de venta'])
      && item.run.inicial === 18 && item.run.final === 21.5);
  if (verifiedPinky && corridaContainsSize(pinky, row.Talla)) {
    addAlta(row, pinky, 'Tramo menor de la ficha y línea del catálogo PINKY, con mismo color, acabado y precio', 'Familia contrastada');
    remember(row, verifiedPinky.run, 'existencia', 'Catálogo SAZ PINKY, mismo color, acabado y precio');
  } else if (!sameKey.length && (siblings.size === 1 || (corridaContainsSize(original, row.Talla) && !catalogByStyle.has(style(row))))) {
    addAlta(row, siblings.size === 1 ? [...siblings.values()][0] : original,
      siblings.size === 1 ? 'Corrida del mismo estilo y presentación en catálogo SAZ' : 'Corrida completa de la ficha del aplicativo', 'Ficha verificada');
  } else if (!sameKey.length && corridaContainsSize(original, row.Talla) && original.inicial < original.final
    && /DAMA|JOVEN|CABALLERO/.test(original.linea)) {
    addAlta(row, original, 'Corrida completa de la ficha del aplicativo', 'Ficha verificada');
  } else {
    result.review.push(row);
  }
}

const oldAltasByRun = groupBy(oldAltas, row => [key(row), row['Línea propuesta'], row['Corrida propuesta']].join('|'));
for (const rows of oldAltasByRun.values()) {
  const first = rows[0];
  const ficha = fichas.get(key(first));
  const proposal = parseCorridaText(first['Corrida propuesta'], first['Línea propuesta']);
  if (isSusuki(ficha)) {
    result.altas.push(...rows);
    continue;
  }
  const current = parseCorridaText(ficha['Corrida de tallas'], ficha.Linea);
  const covers = chosen => rows.every(row => corridaContainsSize(chosen, row.Talla) && safeGap(row, chosen));
  if (style(first) === '59601' && covers(joven)) {
    for (const row of rows) addAlta(row, joven, 'Corrida consecutiva indicada por CLAREMM para 059601', 'Decisión CLAREMM');
  } else if (style(first) === '97902' && first.Color === 'LADRILLO' && covers(ninas)) {
    for (const row of rows) addAlta(row, ninas, 'Tramo NIÑAS de la ficha y del color NEGRO del mismo estilo', 'Familia contrastada');
  } else if (first['Origen de la corrida'] === 'Corrida maestra disponible') {
    for (const row of rows) addAlta(row, { ...proposal, incremento: Number(row.Incremento) }, first['Origen de la corrida'], 'Tabla maestra');
  } else if (/NIÑAS|NIÑOS/.test(current.linea) && normalize(first.Marca) === 'COQUETA' && covers(joven)) {
    for (const row of rows) addAlta(row, joven, 'Corrida consecutiva de la familia COQUETA', 'Familia contrastada');
  } else if (style(first) === '435504' && rows.every(row => Number(row.Talla) <= 21.5
    ? corridaContainsSize(ninos, row.Talla) : corridaContainsSize(joven, row.Talla))) {
    for (const row of rows) addAlta(row, Number(row.Talla) <= 21.5 ? ninos : joven, 'Partición infantil y JOVEN de la familia 43550', 'Familia contrastada');
  } else if (style(first) === '59002A' && covers(ninas) && exactRows(first).some(item => item.run.linea === 'DAMA' && item.run.inicial === 21.5)) {
    for (const row of rows) addAlta(row, ninas, 'Tramo inferior NIÑAS consecutivo a la corrida DAMA existente de COQUETA', 'Familia contrastada');
  } else if (style(first) === 'PI5049' && covers(run('JOVEN', 21.5, 24.5))
    && exactRows(first).some(item => item.run.linea === 'CABALLERO' && item.run.inicial === 25)) {
    for (const row of rows) addAlta(row, run('JOVEN', 21.5, 24.5), 'Corrida maestra JOVEN anterior al tramo CABALLERO registrado', 'Familia contrastada');
  } else if (style(first) === 'JH0006' && !exactRows(first).length) {
    for (const row of rows) {
      if (corridaContainsSize(current, row.Talla)) addAlta(row, current, 'Tramo NIÑOS documentado en la ficha', 'Ficha verificada');
      else result.review.push({ ...row, Acción: 'La ficha respalda el tramo NIÑOS. Confirmar la línea y corrida de las tallas superiores.' });
    }
  } else if (current.valid && current.inicial < current.final && covers(current)) {
    for (const row of rows) addAlta(row, current, 'Corrida completa de la ficha del aplicativo', 'Ficha verificada');
  } else {
    for (const row of rows) result.review.push({ ...row, Acción: 'Talla sin corrida completa respaldada. Verificar línea y rango.' });
  }
}

for (const row of [...result.altas, ...result.stock, ...result.review, ...result.control]) {
  const candidates = exactRows(row);
  if (!affected.has(key(row)) || !candidates.length) continue;
  for (const item of candidates) {
    const group = selectedRules.get(key(row));
    if (!group.has(canonicalKey(item.run))) group.set(canonicalKey(item.run), { ...item.run, use: 'existencia', origin: 'Corrida vigente del Excel SAZ' });
  }
}
const sourcePairs = total([...oldAltas, ...oldStock, ...originalReview, ...result.control]);
const all = [...result.altas, ...result.stock, ...result.review, ...result.control];
assert.equal(total(all), sourcePairs);
assert.equal(new Set(all.map(sizeKey)).size, all.length, 'Una talla quedó repetida entre bloques.');
for (const row of result.altas.filter(row => !isSusuki(row))) {
  assert.ok(corridaContainsSize(parseCorridaText(row['Corrida propuesta'], row['Línea propuesta']), row.Talla), sizeKey(row));
}
const evidenceMap = new Map(sheet(cross, 'Evidencia catálogo SAZ').map(row => [`${key(row)}|${row['Fila Excel']}`, row]));
for (const row of result.stock) {
  for (const source of exactRows(row).filter(item => corridaContainsSize(item.run, row.Talla))) {
    evidenceMap.set(`${key(row)}|${source.fileRow}`, {
      Estilo: row.Estilo, Color: row.Color, Marca: source.Marca, Acabado: source.Acabado,
      'Línea SAZ': source.run.linea, 'Corrida SAZ': range(source.run), 'Incrementos posibles': '0.5',
      'Precio de referencia SAZ': source.Precio, Status: source.Status, 'Fila Excel': source.fileRow,
    });
  }
}
for (const [identity, rules] of selectedRules) {
  const ficha = fichas.get(identity);
  for (const rule of rules.values()) {
    proofUpdates.push({ Estilo: ficha.Estilo, Color: ficha.Color, Linea: rule.linea, Inicial: rule.inicial, Final: rule.final,
      Incremento: rule.incremento, Uso: rule.use, Origen: rule.origin });
  }
}
const resultBook = xlsx.utils.book_new();
function add(name, rows) {
  xlsx.utils.book_append_sheet(resultBook, xlsx.utils.json_to_sheet(rows), name);
}
add('Resumen', oldSummary);
add('Altas de tallas', result.altas);
add('Solo existencia', result.stock);
add('Verificar', result.review);
add('Control', result.control);
add('Evidencia catálogo SAZ', [...evidenceMap.values()]);
add('Incidencias del corte', sheet(cross, 'Incidencias del corte'));
add('Decisiones revisadas', work);
add('Relaciones corridas', proofUpdates);
fs.writeFileSync(outputFile, xlsx.write(resultBook, { type: 'buffer', bookType: 'xlsx', compression: true }), { flag: 'wx' });
console.log(JSON.stringify({ tallas: all.length, pares: total(all), altas: total(result.altas), existenciaApartada: total(result.stock),
  revisar: total(result.review), control: total(result.control), decisiones: work.length, relaciones: proofUpdates.length }));
