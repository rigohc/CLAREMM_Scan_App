import { colorKey, sizeKey, styleKey } from './inventory-domain.mjs';
import { dynamicSizeKey, isDynamicType, matchesSizeRunBrand, productCategory, productTypes, referenceKey } from './size-runs.mjs';

export const captureStates = {
  captured: 'Capturada', queued: 'Pendiente de procesamiento', processing: 'Procesando',
  review: 'Por revisar', ready: 'Lista para confirmar', pending: 'Pendiente de sincronización',
  confirmed: 'Confirmada', rejected: 'Rechazada', error: 'Error recuperable',
};

export const incidents = {
  exact: 'Coincidencia exacta', ambiguous: 'Coincidencia ambigua', style: 'Estilo desconocido',
  color: 'Color desconocido', draft: 'Corrida propuesta', size: 'Talla fuera de corrida', incomplete: 'Datos incompletos',
  duplicate: 'Posible duplicado', conflict: 'Conflicto con catálogo', offline: 'Catálogo pendiente de consulta',
  'run-brand': 'La corrida pertenece a otra marca', 'run-missing': 'Sin corrida compatible para esta talla y marca',
  presentation: 'Falta la ficha para esta corrida',
};

export const timestamp = () => new Date().toISOString();
export const text = (value, limit = 90) => String(value ?? '').trim().slice(0, limit);
export function identity(reading) {
  const dynamic = isDynamicType(reading.productType);
  const key = { style: styleKey(reading.style), color: colorKey(reading.color),
    size: dynamic ? dynamicSizeKey(reading.size) : sizeKey(reading.size) };
  return dynamic ? { ...key, productType: reading.productType, material: referenceKey(reading.material),
    brand: referenceKey(reading.brand), run: reading.run || '' } : key;
}
export function readingKey(reading) {
  const key = identity(reading);
  return key.style && key.color && key.size ? JSON.stringify(Object.values(key)) : null;
}
export const orderedCaptures = captures => [...captures].sort((a, b) => a.sequence - b.sequence ||
  (a.photoId && a.photoId === b.photoId ? a.ordinal - b.ordinal :
    String(a.cloudReceivedAt || a.receivedAt || '').localeCompare(String(b.cloudReceivedAt || b.receivedAt || ''))) ||
  a.ordinal - b.ordinal || a.id.localeCompare(b.id));

export function coversSize(run, size) {
  if (!run.valid || !size) return false;
  const step = Math.round(run.incremento * 2);
  const offset = Math.round((Number(size) - run.inicial) * 2);
  return Number(size) >= run.inicial && Number(size) <= run.final && step > 0 && offset % step === 0;
}

export function shoeCandidateFits(candidate, reading, original) {
  const size = sizeKey(reading.size);
  if (!size || candidate.valid === false || candidate.legacy || candidate.catalogType || isDynamicType(candidate.type) ||
    styleKey(candidate.style) !== styleKey(reading.style)) return false;
  if (candidate.shoeRun) return coversSize(candidate.shoeRun, size);
  return candidate.matches && size === sizeKey(original.size) && colorKey(reading.color) === colorKey(original.color);
}

function selectedCandidate(capture) {
  return (capture?.candidates || []).find(candidate => candidate.id === capture.candidate);
}

function candidateCoversReading(candidate, capture) {
  if (!candidate || styleKey(candidate.style) !== styleKey(capture.reading.style) ||
    colorKey(candidate.color) !== colorKey(capture.reading.color)) return false;
  if (!isDynamicType(capture.reading.productType)) return Boolean(candidate.shoeRun && coversSize(candidate.shoeRun, sizeKey(capture.reading.size)));
  if (candidate.type !== capture.reading.productType || candidate.runId !== capture.reading.run) return false;
  const run = (capture.runChoices || []).find(item => item.id === candidate.runId && item.product_type === candidate.type);
  // Las lecturas sincronizadas conservan el resultado exacto aunque no incluyan las opciones locales.
  return run ? run.size_values.includes(dynamicSizeKey(capture.reading.size)) : candidate.matches === true;
}

function candidateRunKey(candidate, capture) {
  if (!candidate) return '';
  if (isDynamicType(capture.reading.productType)) return ['dynamic', candidate.type, candidate.runId].join(':');
  const run = candidate.shoeRun;
  return run?.valid ? ['shoe', run.inicial, run.final, run.incremento].join(':') : '';
}

// A batch is deliberately narrower than product identity: the catalog candidate also pins the
// selected size run. This lets different sizes share one review without crossing corridas.
export function validationBatchKey(capture) {
  if (capture.intent || capture.cloudConflict || capture.escalated || !['review', 'ready'].includes(capture.state) ||
    (capture.incident && !['exact', 'ambiguous', 'duplicate'].includes(capture.incident))) return '';
  const candidate = selectedCandidate(capture);
  const run = candidateRunKey(candidate, capture);
  if (!run || !candidateCoversReading(candidate, capture)) return '';
  const { style, color } = identity(capture.reading);
  return JSON.stringify([capture.sessionId, capture.branch, style, color, candidate.id, run]);
}

export function matchingValidationBatch(captures, anchor) {
  const key = validationBatchKey(anchor);
  return key ? orderedCaptures(captures.filter(capture => validationBatchKey(capture) === key)) : [];
}

export function validationBatchTotals(captures) {
  const sizes = new Map();
  let quantity = 0;
  for (const capture of captures) {
    const { size } = identity(capture.reading);
    sizes.set(size, (sizes.get(size) || 0) + capture.quantity);
    quantity += capture.quantity;
  }
  return { sizes, quantity };
}

export function catalogProductType(product) {
  if (isDynamicType(product.product_type)) return product.product_type;
  for (const value of [product.departamento, product.linea]) {
    const category = referenceKey(value).split(' ')[0].toLowerCase();
    if (['ropa', 'accesorios'].includes(category)) return category;
  }
  return '';
}

async function classifyDynamic(reading, lookup, signal, branch) {
  const key = identity(reading);
  if (!key.style || !key.color || !lookup) return { incident: 'incomplete', candidates: [] };
  const result = await lookup(reading, branch, signal);
  const references = result.products || [];
  const historical = result.historical || [];
  const colors = references.filter(row => colorKey(row.color) === key.color);
  const historicalColor = historical.some(row => colorKey(row.color) === key.color && catalogProductType(row) === reading.productType);
  const runs = result.runs || [];
  const eligibleRuns = runs.filter(run => matchesSizeRunBrand(run, key.brand) && run.size_values.includes(key.size));
  const run = runs.find(item => item.id === key.run);
  const candidates = colors.map(row => ({
    id: row.id, style: row.estilo, color: row.color, brand: row.marca, material: row.acabado,
    run: row.corrida, runId: row.size_run_id, type: row.product_type, legacy: row.legacy, price: row.precio, barcode: row.codigo_barras,
    matches: Boolean(key.brand && key.material && key.run && row.size_run_id === key.run
      && referenceKey(row.marca) === key.brand && referenceKey(row.acabado) === key.material && eligibleRuns.includes(run)),
  }));
  const eligible = candidates.filter(item => item.matches);
  const incident = result.complete === false ? 'conflict' : !key.size || !key.brand || !key.material ? 'incomplete'
    : run && !matchesSizeRunBrand(run, key.brand) ? 'run-brand'
      : !key.run ? (historicalColor && !eligibleRuns.length ? 'run-missing' : 'incomplete')
        : !run || !eligibleRuns.includes(run) ? 'size' : key.run.startsWith('draft:') ? 'draft' : eligible.length > 1 ? 'ambiguous'
          : eligible.length ? 'exact' : historicalColor ? 'presentation' : references.length && !colors.length ? 'color' : 'style';
  const known = new Set(references.map(row => row.id));
  return { incident, candidates, eligible, runs,
    references: [...references, ...historical.filter(row => !known.has(row.id))] };
}

export async function classify(reading, lookup, signal, { dynamicLookup, shoeLookup, branch } = {}) {
  if (isDynamicType(reading.productType)) return classifyDynamic(reading, dynamicLookup, signal, branch);
  const key = identity(reading);
  if (!key.style || !key.color || !key.size) return { incident: 'incomplete', candidates: [] };
  const result = await lookup(text(reading.style), signal);
  const styleRows = result.products.filter(row => productCategory(row) === 'calzado' && styleKey(row.estilo) === key.style);
  const colors = styleRows.filter(row => colorKey(row.color) === key.color);
  const core = globalThis.ClaremmCorridas;
  const candidates = (colors.length ? colors : styleRows).map(row => {
    const parsed = core.parseCorridaText(row.corrida, row.linea);
    const assigned = (result.runs || []).filter(run => Number(run.talla_inicial) === parsed.inicial
      && Number(run.talla_final) === parsed.final && core.normalizeLine(run.linea) === core.normalizeLine(row.linea));
    const run = assigned.length === 1 ? core.validateCorrida(assigned[0]) : { ...parsed, valid: parsed.valid && !assigned.length };
    const catalogType = catalogProductType(row);
    return {
      id: row.id, style: row.estilo, color: row.color, brand: row.marca, run: row.corrida,
      catalogType, matches: !catalogType && colorKey(row.color) === key.color && coversSize(run, key.size), valid: run.valid,
      catalogRunConfirmed: run.valid && assigned.length === 1,
      shoeRun: run.valid ? { valid: true, inicial: run.inicial, final: run.final, incremento: run.incremento } : null,
    };
  });
  const eligible = candidates.filter(row => row.matches);
  const verified = eligible.length === 1 && eligible[0].catalogRunConfirmed
    ? colors.find(row => row.id === eligible[0].id) : null;
  const attributes = row => [core.normalizeLine(row.linea), referenceKey(row.marca), referenceKey(row.acabado)];
  const verifiedAttributes = verified ? attributes(verified) : [];
  const conflictsWithRun = colors.some((row, index) => {
    if (candidates[index].valid) return false;
    // Una ficha sin corrida con los mismos datos no compite con una única corrida confirmada.
    const facts = attributes(row);
    return !(verified && !text(row.corrida) && verifiedAttributes.every((value, field) => value && facts[field] === value));
  });
  const catalogLines = colors.filter(row => !catalogProductType(row)).map(row => row.linea).filter(Boolean);
  const lines = [...new Set((catalogLines.length ? catalogLines : [reading.line]).map(core.normalizeLine).filter(Boolean))];
  const proposing = reading.run?.startsWith('shoe:');
  const masters = shoeLookup && (!eligible.length || proposing) ? await shoeLookup(lines, signal, key.size) : [];
  const proposals = [...new Map([...(result.runs || []), ...masters].filter(run => run.id && (!lines.length || lines.includes(core.normalizeLine(run.linea))))
    .map(run => [run.id, { ...core.validateCorrida(run), id: 'shoe:' + run.id }])).values()];
  if (proposing) {
    const proposal = proposals.find(run => run.id === reading.run);
    return { incident: proposal && coversSize(proposal, key.size) ? 'draft' : 'size', candidates, eligible: [],
      shoeRuns: proposals, references: result.products };
  }
  const incident = !result.complete ? 'conflict'
    : !styleRows.length ? 'style'
      : !colors.length ? 'color'
        : eligible.length > 1 ? 'ambiguous'
          : conflictsWithRun ? 'conflict'
            : !eligible.length ? 'size' : 'exact';
  return { incident, candidates, eligible, shoeRuns: proposals, references: result.products };
}

export const evidenceFields = ['style', 'color', 'size', 'brand', 'material', 'price', 'barcode', 'productType', 'run'];
export function readingFromLabel(label = {}) {
  const provenance = {};
  for (const field of evidenceFields) {
    const proof = label.provenance?.[field];
    if (proof && ['ocr', 'inferred', 'decoded', 'catalog', 'manual'].includes(proof.source)) {
      provenance[field] = { source: proof.source, confidence: Number.isFinite(proof.confidence) ?
        Math.max(0, Math.min(1, proof.confidence)) : null };
    }
  }
  return {
    style: text(label.style), color: text(label.color), size: text(label.size, 24), brand: text(label.brand),
    line: text(label.line), material: text(label.material), price: text(label.price, 24),
    productType: Object.hasOwn(productTypes, label.productType) ? label.productType : '',
    barcode: text(label.barcode, 100), barcodeFormat: text(label.barcodeFormat, 24),
    decodedBarcode: text(label.decodedBarcode, 100), barcodeWarning: text(label.barcodeWarning, 24),
    unresolved: text(label.unresolved), brandCandidate: text(label.brandCandidate),
    currency: label.currency === 'MXN' ? label.currency : '', runHint: text(label.runHint), run: text(label.run, 42),
    provenance,
    confidence: Number.isFinite(label.confidence) ? Math.max(0, Math.min(1, label.confidence)) : null,
  };
}

export function createCapture(session, { photo, ordinal = 1, reading = {}, source = 'manual', timing } = {}) {
  return {
    id: crypto.randomUUID(), eventId: crypto.randomUUID(), sessionId: session.id,
    branch: photo?.branch || session.branch, location: photo?.location || session.location, actor: session.actor, organization: session.organization,
    capturedAt: photo?.capturedAt || timing?.capturedAt || timestamp(), receivedAt: photo?.receivedAt || timestamp(),
    sequence: photo?.sequence ?? session.sequence, ordinal, source: photo?.source || source,
    photoId: photo?.id ?? null, fingerprint: photo?.fingerprint ?? null, clarification: [],
    original: readingFromLabel(reading), reading: readingFromLabel(reading), readingKey: readingKey(reading), state: 'review', incident: 'incomplete',
    candidates: [], candidate: '', quantity: 1, physicalDistinct: false, attempts: 0,
  };
}

export function stockIntent(capture) {
  const key = identity(capture.reading);
  return {
    organization: capture.organization, branch: capture.branch, product: capture.candidate, ...key,
    quantity: capture.quantity, session: capture.sessionId, capture: capture.id, event: capture.eventId,
    photo: capture.photoId, fingerprint: capture.fingerprint, sequence: capture.sequence, ordinal: capture.ordinal,
    capturedAt: capture.capturedAt, receivedAt: capture.receivedAt, source: capture.source, location: capture.location,
    clarification: capture.clarification,
  };
}

export function labelQueue(captures) {
  return orderedCaptures(captures.filter(capture => capture.state === 'confirmed' && capture.receipt?.movement_id))
    .map(capture => {
      const intent = capture.intent || stockIntent(capture);
      return { ...intent, serverReceivedAt: capture.cloudReceivedAt, receipt: capture.receipt, stockQuantity: intent.quantity, requestedLabels: null,
        units: Array.from({ length: intent.quantity }, (_, index) => ({ id: capture.id + '/' + (index + 1), ordinal: index + 1 })) };
    });
}
