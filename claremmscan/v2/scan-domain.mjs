import { colorKey, sizeKey, styleKey } from './inventory-domain.mjs';

export const captureStates = {
  captured: 'Capturada', queued: 'Pendiente de procesamiento', processing: 'Procesando',
  review: 'Por revisar', ready: 'Lista para confirmar', pending: 'Pendiente de sincronización',
  confirmed: 'Confirmada', rejected: 'Rechazada', error: 'Error recuperable',
};

export const incidents = {
  exact: 'Coincidencia exacta', ambiguous: 'Coincidencia ambigua', style: 'Estilo desconocido',
  color: 'Color desconocido', size: 'Talla fuera de corrida', incomplete: 'Datos incompletos',
  duplicate: 'Posible duplicado', conflict: 'Conflicto con catálogo', offline: 'Catálogo pendiente de consulta',
};

export const timestamp = () => new Date().toISOString();
export const text = (value, limit = 90) => String(value ?? '').trim().slice(0, limit);
export const identity = reading => ({
  style: styleKey(reading.style), color: colorKey(reading.color), size: sizeKey(reading.size),
});
export function readingKey(reading) {
  const key = identity(reading);
  return key.style && key.color && key.size ? JSON.stringify([key.style, key.color, key.size]) : null;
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

export async function classify(reading, lookup, signal) {
  const key = identity(reading);
  if (!key.style || !key.color || !key.size) return { incident: 'incomplete', candidates: [] };
  const result = await lookup(text(reading.style), signal);
  const styleRows = result.products.filter(row => styleKey(row.estilo) === key.style);
  const colors = styleRows.filter(row => colorKey(row.color) === key.color);
  const candidates = (colors.length ? colors : styleRows).map(row => {
    const core = globalThis.ClaremmCorridas;
    const parsed = core.parseCorridaText(row.corrida, row.linea);
    const assigned = (result.runs || []).filter(run => Number(run.talla_inicial) === parsed.inicial
      && Number(run.talla_final) === parsed.final && core.normalizeLine(run.linea) === core.normalizeLine(row.linea));
    const run = assigned.length === 1 ? core.validateCorrida(assigned[0]) : { ...parsed, valid: parsed.valid && !assigned.length };
    return {
      id: row.id, style: row.estilo, color: row.color, brand: row.marca, run: row.corrida,
      matches: colorKey(row.color) === key.color && coversSize(run, key.size), valid: run.valid,
    };
  });
  const eligible = candidates.filter(row => row.matches);
  const incident = !result.complete ? 'conflict'
    : !styleRows.length ? 'style'
      : !colors.length ? 'color'
        : eligible.length > 1 ? 'ambiguous'
          : colors.length && candidates.some(row => !row.valid) ? 'conflict'
            : !eligible.length ? 'size' : 'exact';
  return { incident, candidates, eligible };
}

export function readingFromLabel(label = {}) {
  return {
    style: text(label.style), color: text(label.color), size: text(label.size, 24), brand: text(label.brand),
    line: text(label.line), material: text(label.material), price: text(label.price, 24),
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
