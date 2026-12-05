import { classify, coversSize, labelQueue, matchingValidationBatch, shoeCandidateFits, validationBatchTotals } from '../app/scan-domain.mjs';
import { localLabels, prepareEvidence, recognitionService, similarFingerprint } from '../app/recognition.mjs';
import { openScanStore } from '../app/scan-store.mjs';
import { scanWorkflow } from '../app/scan-workflow.mjs';

const assert = (condition, message) => { if (!condition) throw Error(message || 'Falló la aserción del escáner.'); };
const reading = { style: 'RI-380', color: 'NEGRO', size: '21,00' };
const product = { id: 'p-1', estilo: 'RI-380', color: 'NEGRO', linea: 'NIÑAS', corrida: '18.0-21.5' };
const location = { room: '4', zone: 'A', shelf: '03' };
const blob = new Blob([new Uint8Array(24 * 1024)], { type: 'image/jpeg' });
const fingerprint = value => Number(value).toString(16).padStart(64, '0');
const photo = value => ({ blob, fingerprint: fingerprint(value) });
const lookup = async () => ({ products: [product], complete: true });
const attempt = async (work, pattern) => {
  try { await work(); } catch (error) { assert(pattern.test(error.message), error.message); return; }
  throw Error('La operación debía rechazarse.');
};

function scope(organization = crypto.randomUUID(), actor = 'test-actor') {
  return { organization: { id: organization }, user: { id: actor }, canOperate: true, branches: [{ id: 'juarez' }, { id: 'nl' }] };
}

async function setup(context, { recognition = { read: async () => ({ labels: [reading], provider: 'fixture', raw: {}, attempts: ['fixture'] }) },
  writer, isOnline = () => true, onReceipt, draftOnly, dynamicCatalog, shoeLookup, catalogLookup = lookup } = {}) {
  const store = await openScanStore(context.organization.id, context.user.id);
  return { store, workflow: scanWorkflow({ context, store, lookup: catalogLookup, recognition, writer, isOnline, onReceipt, draftOnly, dynamicCatalog, shoeLookup }) };
}

export async function scannerScenarios() {
  const cases = [
    [{ ...reading, style: 'RI380' }, 'style'], [{ ...reading, style: 'RIK478' }, 'style'],
    [{ ...reading, style: 'NUE999' }, 'style'], [{ ...reading, color: 'ROJO NEGRO' }, 'color'],
    [{ ...reading, size: '22.0' }, 'size'], [{ ...reading, size: '' }, 'incomplete'], [reading, 'exact'],
  ];
  for (const [value, expected] of cases) assert((await classify(value, lookup)).incident === expected, expected);
  const ambiguous = await classify(reading, async () => ({ products: [product, { ...product, id: 'other', marca: 'OTRA' }], complete: true }));
  assert(ambiguous.incident === 'ambiguous');
  const mixed = await classify({ ...reading, size: '20.5' }, async () => ({ products: [{ ...product, corrida: '18.0-21.0' }],
    runs: [{ linea: 'NIÑAS', talla_inicial: 18, talla_final: 21, incremento: 1 }], complete: true }));
  assert(mixed.incident === 'size');
  assert(!shoeCandidateFits(mixed.candidates[0], { ...reading, size: '20.5' }, reading));
  assert(shoeCandidateFits(mixed.candidates[0], reading, reading));
  const half = await classify({ ...reading, size: '21.5' }, lookup);
  assert(shoeCandidateFits(half.candidates[0], { ...reading, size: '21.5' }, reading));
  const selectedRun = { ...reading, size: '22.5', run: 'shoe:new-run' };
  const masters = async () => [{ id: 'new-run', linea: 'NIÑAS', talla_inicial: 21.5, talla_final: 24.5, incremento: 0.5 }];
  const suggested = await classify(selectedRun, lookup, undefined, { shoeLookup: masters });
  assert(suggested.incident === 'draft' && !suggested.eligible.length && coversSize(suggested.shoeRuns[0], '22.5'));
  assert((await classify({ ...selectedRun, size: '25.0' }, lookup, undefined, { shoeLookup: masters })).incident === 'size');
  assert((await classify(reading, async () => ({ products: [product], complete: false }))).incident === 'conflict');
  const catalogShoe = { id: 'shoe-2k0350', estilo: '2K0350', color: 'NEGRO', marca: 'NOOKIE',
    acabado: 'PIEL', linea: 'DAMA', corrida: '21.5-27.0' };
  const imported = { ...catalogShoe, id: 'import-2k0350', corrida: '', precio: 0 };
  const activeRun = { id: 'run-dama', linea: 'DAMA', talla_inicial: 21.5, talla_final: 27, incremento: .5 };
  const classifyShoe = (size, sibling = imported, runs = [activeRun], complete = true) =>
    classify({ style: '2K0350', color: 'NEGRO', size }, async () => ({ products: [sibling, catalogShoe], runs, complete }));
  for (const size of ['23.5', '24.5']) {
    const result = await classifyShoe(size);
    assert(result.incident === 'exact' && result.eligible[0].id === catalogShoe.id, 'La ficha importada sin corrida bloqueó la corrida confirmada.');
  }
  assert((await classifyShoe('27.5')).incident === 'conflict');
  assert((await classifyShoe('23.5', { ...imported, acabado: 'SINTETICO' })).incident === 'conflict');
  assert((await classifyShoe('23.5', { ...imported, corrida: 'INVALIDA' })).incident === 'conflict');
  assert((await classifyShoe('23.5', { ...imported, corrida: '22-25' })).incident === 'ambiguous');
  assert((await classifyShoe('23.5', imported, [])).incident === 'conflict');
  assert((await classifyShoe('23.5', imported, [activeRun], false)).incident === 'conflict');
  const batchCandidate = { id: product.id, style: product.estilo, color: product.color, run: product.corrida,
    shoeRun: { valid: true, inicial: 18, final: 21.5, incremento: .5 } };
  const batchRow = (id, size, color = reading.color) => ({ id, sequence: Number(id), ordinal: 1, sessionId: 'batch', branch: 'juarez',
    state: 'review', candidate: product.id, candidates: [batchCandidate], reading: { ...reading, size, color } });
  const otherRun = { ...batchRow('5', '22.5'), candidates: [{ ...batchCandidate, run: '21.5-24.5',
    shoeRun: { valid: true, inicial: 21.5, final: 24.5, incremento: .5 } }] };
  const plannedBatch = matchingValidationBatch([batchRow('1', '21'), batchRow('2', '20.5'), batchRow('3', '21.0'),
    batchRow('4', '21', 'BLANCO NEGRO'), otherRun, { ...batchRow('6', '21'), sessionId: 'other' },
    { ...batchRow('7', '21'), branch: 'nl' }, { ...batchRow('8', '21'), incident: 'conflict' }], batchRow('1', '21'));
  assert(plannedBatch.length === 3 && plannedBatch.map(row => row.reading.size).join(',') === '21,20.5,21.0');
  const totals = validationBatchTotals(plannedBatch.map(row => ({ ...row, quantity: 1 })));
  assert(totals.sizes.size === 2 && totals.sizes.get('21.0') === 2 && totals.quantity === 3);
  const operator = await setup({ ...scope(), role: 'operator', scoped: true }, { dynamicCatalog: { define() {}, createShoe() {} } });
  assert(operator.workflow.canDefineShoeRun && !operator.workflow.canDefineRun, 'Operación debe poder capturar corrida de calzado sin editar otras corridas.');
  operator.workflow.close();
  let assignedRuns = [];
  const refreshSetup = await setup(scope(), { catalogLookup: async () => ({ products: [imported, catalogShoe], runs: assignedRuns, complete: true }) });
  const refreshSession = await refreshSetup.workflow.createSession('juarez', location);
  const blockedReading = { style: '2K0350', color: 'NEGRO', size: '23.5' };
  const refreshAnchor = await refreshSetup.workflow.manual(refreshSession.id, blockedReading);
  const refreshPeer = await refreshSetup.workflow.manual(refreshSession.id, { ...blockedReading, size: '24.5' });
  const savedConflict = await refreshSetup.workflow.review(refreshAnchor.id);
  assert(savedConflict.incident === 'conflict' && savedConflict.state === 'review', 'La lectura debe quedar guardada por revisar.');
  assignedRuns = [activeRun];
  const reviewedAnchor = await refreshSetup.workflow.review(refreshAnchor.id);
  assert(reviewedAnchor.state === 'ready' && reviewedAnchor.candidate === catalogShoe.id, 'La misma lectura debe quedar lista al revisar de nuevo.');
  assert(await refreshSetup.workflow.refreshBatchCandidates(reviewedAnchor.id) === 1);
  assert((await refreshSetup.workflow.overview()).captures.find(row => row.id === refreshPeer.id).candidate === catalogShoe.id);
  refreshSetup.workflow.close();
  assert(localLabels('RI-380 NEGRO\n21.0\nRI-380 NEGRO\n21.0').length === 2);
  const recognizer = recognitionService({ remote: true, isOnline: () => true,
    fetcher: async () => Response.json({ labels: [{ ...reading }], provider: 'fixture', rawText: 'RI-380' }) });
  assert((await recognizer.read(blob, AbortSignal.timeout(5_000))).labels[0].style === 'RI-380');
  recognizer.close();

  const context = scope();
  let online = true;
  const receipts = new Map();
  let notices = 0;
  let requests = 0;
  let providerFails = true;
  let dropResponse = true;
  const options = {
    isOnline: () => online,
    recognition: { async read() {
      requests++;
      if (providerFails) throw Object.assign(Error('Sin cuota disponible'), { attempts: ['gemini', 'openai', 'ocr-local'] });
      return { labels: [reading, reading], provider: 'fixture', raw: { text: 'Dos etiquetas' }, attempts: ['fixture'] };
    } },
    async writer(intent) {
      const receipt = receipts.get(intent.event) || { movement_id: crypto.randomUUID(), received_at: new Date().toISOString() };
      receipts.set(intent.event, receipt);
      if (dropResponse) { dropResponse = false; throw Error('Se perdió la respuesta tras confirmar'); }
      return receipt;
    },
    onReceipt() { notices++; },
  };
  let { workflow: flow } = await setup(context, options);
  const first = await flow.createSession('juarez', location);
  const capturePhoto = await flow.addEvidence(first.id, photo(1), { source: 'camera' });
  assert((await flow.addEvidence(first.id, photo(1), { source: 'file' })).duplicate);
  await Promise.all([flow.process(first.id), flow.process(first.id)]);
  assert(requests === 1 && (await flow.overview()).photos[0].state === 'error');
  providerFails = false;
  await flow.process(first.id, true);
  await flow.process(first.id, true);
  assert(requests === 2, 'Una foto procesada volvió a llamar al proveedor.');
  const [one, two] = (await flow.overview()).captures;
  assert(one.photoId === two.photoId && one.ordinal === 1 && two.ordinal === 2 && one.eventId !== two.eventId);
  assert(one.state === 'review' && two.state === 'review' && receipts.size === 0);
  await attempt(() => flow.manual(first.id, reading, capturePhoto.photo.id), /foto está en procesamiento/);
  const moved = { ...location, room: '8' };
  await flow.sessionAction(first.id, 'active', moved);
  await attempt(() => flow.addEvidence(first.id, photo(2), { source: 'file', branch: 'juarez', location }), /ubicación cambió/);
  const thirdPhoto = await flow.addEvidence(first.id, photo(2), { source: 'file', branch: 'juarez', location: moved });
  await flow.addEvidence(first.id, photo(2), { source: 'file', clarification: one.id });
  const afterLink = await flow.overview();
  assert(afterLink.captures.length === 2 && afterLink.captures[0].clarification[0] === thirdPhoto.photo.id);
  assert(afterLink.photos.find(item => item.id === thirdPhoto.photo.id).clarificationOf === one.id);
  const reviewed = await flow.review(one.id);
  assert(reviewed.incident === 'duplicate');
  await attempt(() => flow.validateBatch(one.id, afterLink.captures), /Cambió el grupo/);
  const validatedBatch = await flow.validateBatch(one.id, [reviewed]);
  assert(validatedBatch.count === 1 && validatedBatch.sizes[0].quantity === 1);
  assert((await flow.overview()).captures.find(row => row.id === two.id).state === 'review');
  const secondRow = (await flow.overview()).captures.find(row => row.id === two.id);
  await flow.validateBatch(two.id, [secondRow]);
  const readyRows = (await flow.overview()).captures;
  assert(readyRows.every(row => row.state === 'ready' && row.physicalDistinct));
  online = false;
  assert(await flow.confirmBatch(one.id, readyRows) === 2);
  assert((await flow.overview()).captures.every(row => row.state === 'pending') && receipts.size === 0);
  await attempt(() => flow.removePhoto(first.id, capturePhoto.photo.id), /confirmación/);
  await flow.sessionAction(first.id, 'paused');
  await attempt(() => flow.manual(first.id, reading), /Continúa/);
  const second = await flow.createSession('nl', moved);
  await flow.manual(second.id, { ...reading, color: 'AZUL' });
  await flow.sessionAction(second.id, 'closed');
  await flow.sessionAction(first.id, 'active');
  await flow.sessionAction(first.id, 'closed');
  flow.close();

  const other = await setup(scope(context.organization.id, 'another-actor'));
  assert((await other.workflow.overview()).photos.length === 0);
  other.workflow.close();
  const anotherCompany = await setup(scope());
  assert((await anotherCompany.workflow.overview()).captures.length === 0);
  anotherCompany.workflow.close();

  ({ workflow: flow } = await setup(context, options));
  const recovered = await flow.overview();
  assert(recovered.sessions.every(row => row.status === 'closed') && recovered.captures.length === 3);
  const recoveredPhoto = await flow.evidence(capturePhoto.photo.id);
  assert(recoveredPhoto.size === blob.size);
  online = true;
  await flow.sync();
  assert(receipts.size === 2 && notices === 1 && (await flow.overview()).captures.some(row => row.state === 'error'));
  await attempt(() => flow.review(one.id, { reading: { size: '20.5' } }), /ya no admite cambios/);
  await flow.sync(true);
  await flow.sync(true);
  const settled = (await flow.overview()).captures;
  assert(receipts.size === 2 && notices === 2);
  await attempt(() => flow.removePhoto(first.id, capturePhoto.photo.id), /confirmación/);
  assert(labelQueue(settled).map(item => item.ordinal).join(',') === '1,2');
  assert(settled.find(row => row.id === one.id).location.room === '4');
  assert(settled.find(row => row.sessionId === second.id).location.room === '8');
  const newCapture = settled.find(row => row.sessionId === second.id);
  await flow.resolve(newCapture.id, 'catalog');
  assert((await flow.overview()).captures.find(row => row.id === newCapture.id).escalated);
  await flow.resolve(newCapture.id, 'rejected');
  assert((await flow.overview()).captures.find(row => row.id === newCapture.id).state === 'rejected');
  await attempt(() => flow.confirm(one.id), /ya no admite cambios/);
  flow.close();

  const confirmedBoxes = [];
  const { store: boxStore, workflow: boxes } = await setup(scope(), { async writer(intent) {
    confirmedBoxes.push(intent);
    return { movement_id: crypto.randomUUID(), received_at: new Date().toISOString() };
  } });
  const boxSession = await boxes.createSession('juarez', location);
  const firstBoxPhoto = await boxes.addEvidence(boxSession.id, { ...photo(10), perceptual: '0011223344556677' }, { source: 'camera' });
  const firstBox = await boxes.manual(boxSession.id, reading, firstBoxPhoto.photo.id);
  await boxes.review(firstBox.id);
  const secondBoxPhoto = await boxes.addEvidence(boxSession.id, { ...photo(11), perceptual: '0011223344556678' }, { source: 'camera' });
  assert(secondBoxPhoto.photo.similarTo.includes(firstBoxPhoto.photo.id));
  const secondBox = await boxes.manual(boxSession.id, reading, secondBoxPhoto.photo.id);
  await boxes.validateBatch(secondBox.id, [await boxes.review(secondBox.id)]);
  const halfBox = await boxes.manual(boxSession.id, { ...reading, size: '20.5' });
  await boxes.review(halfBox.id);
  const boxBatch = (await boxes.overview()).captures;
  assert(boxBatch.every(row => row.state === 'ready') && !boxBatch.find(row => row.id === firstBox.id).physicalDistinct);
  await attempt(() => boxes.confirmBatch(firstBox.id, boxBatch), /otra lectura de esta talla/);
  const backedBoxPhoto = await boxStore.read(['photos'], tx => tx.get('photos', secondBoxPhoto.photo.id));
  await boxStore.write(['photos'], tx => tx.put('photos', { ...backedBoxPhoto, cloudDuplicateOf: firstBoxPhoto.photo.id }));
  await attempt(() => boxes.confirmBatch(firstBox.id, boxBatch, { acknowledgeDistinct: true }), /misma foto/);
  assert((await boxes.overview()).captures.every(row => row.state === 'ready') && confirmedBoxes.length === 0);
  await boxStore.write(['photos'], tx => tx.put('photos', backedBoxPhoto));
  assert(await boxes.confirmBatch(firstBox.id, boxBatch, { acknowledgeDistinct: true }) === 3);
  const confirmedBatch = (await boxes.overview()).captures;
  assert(confirmedBatch.every(row => row.state === 'confirmed' && row.physicalDistinct));
  assert(confirmedBatch.find(row => row.id === secondBox.id).reviewReason.includes('unidad física'));
  assert(confirmedBoxes.map(item => item.size).sort().join(',') === '20.5,21.0,21.0');
  assert(new Set(confirmedBoxes.map(item => item.event)).size === 3 && confirmedBoxes.every(item => item.quantity === 1));
  boxes.close();

  const { workflow: defaults } = await setup({ ...scope(), role: 'admin' }, { draftOnly: true });
  const defaultSession = await defaults.createSession('juarez', location);
  const common = { brand: 'OCMI', productType: 'ropa', material: 'TEXTIL' };
  const source = await defaults.manual(defaultSession.id, { ...common, style: 'LIBETY', color: 'GRIS', size: '40.0' });
  const run = await defaults.defineRun(source.id, source.reading, { name: 'EU 38 a 42', system: 'EU', sizes: ['38', '40', '42'] });
  await defaults.review(source.id, { reading: { run: run.id } });
  const empty = await defaults.manual(defaultSession.id, { style: 'LIBETY', color: 'NEGRO', size: '42' });
  const outside = await defaults.manual(defaultSession.id, { style: 'LIBETY', color: 'GRIS', size: '41' });
  const established = await defaults.manual(defaultSession.id, { style: 'LIBETY', color: 'AZUL', brand: 'Marca conservada', size: '42' });
  assert(await defaults.applyDefaults(source.id, { ...common, run: run.id }) === 3);
  const drafts = (await defaults.overview()).captures;
  assert(drafts.find(row => row.id === empty.id).reading.brand === 'OCMI');
  assert(drafts.find(row => row.id === empty.id).reading.material === 'TEXTIL');
  assert(drafts.find(row => row.id === empty.id).reading.run === run.id);
  assert(drafts.find(row => row.id === outside.id).reading.run === '');
  assert(drafts.find(row => row.id === established.id).reading.brand === 'Marca conservada');
  defaults.close();

  const local = await setup(scope());
  const localSession = await local.workflow.createSession('juarez', location);
  const unwanted = await local.workflow.addEvidence(localSession.id, photo(3), { source: 'camera' });
  const unwantedReading = await local.workflow.manual(localSession.id, reading, unwanted.photo.id);
  await local.workflow.resolve(unwantedReading.id, 'rejected');
  assert(await local.workflow.removePhoto(localSession.id, unwanted.photo.id) === 'delete');
  const remaining = await local.workflow.overview();
  assert(!remaining.photos.length && !remaining.captures.length && remaining.bytes === 0);
  assert(!await local.workflow.evidence(unwanted.photo.id));
  const readded = await local.workflow.addEvidence(localSession.id, photo(3), { source: 'file' });
  assert(readded.photo.sequence === 2 && !readded.duplicate, 'Reutilizar la misma foto no debe reciclar el folio.');
  local.workflow.close();

  const sharedScope = { ...scope(), offlineScanCloud: true };
  const shared = await setup(sharedScope, { isOnline: () => false });
  const sharedSession = await shared.workflow.createSession('juarez', location);
  const archived = await shared.workflow.addEvidence(sharedSession.id, photo(4), { source: 'file' });
  const archivedReading = await shared.workflow.manual(sharedSession.id, reading, archived.photo.id);
  assert(await shared.workflow.removePhoto(sharedSession.id, archived.photo.id) === 'archive');
  shared.workflow.close();
  const reloadedShared = await setup(sharedScope, { isOnline: () => false });
  const sharedOverview = await reloadedShared.workflow.overview();
  assert(sharedOverview.hiddenPhotos.has(archived.photo.id));
  assert(sharedOverview.captures.find(row => row.id === archivedReading.id).pendingEdits.at(-1).state === 'rejected');
  assert((await reloadedShared.workflow.evidence(archived.photo.id)).size === blob.size);
  reloadedShared.workflow.close();

  const img = document.createElement('canvas');
  img.width = 100;
  img.height = 60;
  const image = await new Promise(resolve => img.toBlob(resolve, 'image/png'));
  const [a, b] = await Promise.all([prepareEvidence(image), prepareEvidence(image)]);
  assert(a.fingerprint === b.fingerprint && a.blob.type === 'image/jpeg');
  const encoded = await new Promise(resolve => img.toBlob(resolve, 'image/jpeg', .62));
  const recompressed = await prepareEvidence(encoded);
  assert(recompressed.fingerprint !== a.fingerprint);
  assert(similarFingerprint(recompressed.perceptual, a.perceptual));
  assert(!similarFingerprint('aaaaaaaaaaaaaaaa', '5555555555555555'));
  return { classifies: cases.length + 3, responsesLost: 1, receipts: receipts.size, recognitionAttempts: requests,
    recovered: true, isolatedByActorAndOrganization: true };
}

export async function scannerBenchmark() {
  const summaries = [];
  for (const count of [25, 100, 500]) {
    const context = scope();
    const heapBefore = performance.memory?.usedJSHeapSize;
    let heapPeak = heapBefore;
    const sampleHeap = () => { heapPeak = Math.max(heapPeak, performance.memory?.usedJSHeapSize); };
    let recognitionMs = 0;
    let lookupMs = 0;
    let providerRequests = 0;
    let providerErrors = 0;
    let receiptEvents = 0;
    let nextLabel = 0;
    const { workflow } = await setup(context, {
      recognition: { async read() {
        const start = performance.now();
        providerRequests++;
        await Promise.resolve();
        const labels = [{ ...reading, size: nextLabel++ % 2 ? '20.5' : '21.0' }];
        recognitionMs += performance.now() - start;
        return { labels, raw: { text: 'Etiqueta sintética' }, provider: 'fixture', attempts: ['fixture'] };
      } },
      writer: async () => ({ movement_id: crypto.randomUUID(), received_at: new Date().toISOString() }),
      onReceipt: () => { receiptEvents++; },
    });
    const session = await workflow.createSession('juarez', location);
    const sample = document.createElement('canvas');
    sample.width = 480;
    sample.height = 320;
    const painter = sample.getContext('2d');
    painter.fillStyle = '#e9e6db';
    painter.fillRect(0, 0, 480, 320);
    painter.fillStyle = '#141714';
    painter.font = '32px sans-serif';
    painter.fillText('RI-380 NEGRO 21.0', 40, 140);
    const preparedSample = await new Promise(resolve => sample.toBlob(resolve, 'image/png'));
    let start = performance.now();
    for (let i = 0; i < count; i++) await prepareEvidence(preparedSample);
    const prepareMs = performance.now() - start;
    sampleHeap();
    start = performance.now();
    for (let index = 1; index <= count; index++) await workflow.addEvidence(session.id, photo(index), { source: 'file' });
    const captureMs = performance.now() - start;
    start = performance.now();
    await workflow.process(session.id);
    const pipelineMs = performance.now() - start;
    sampleHeap();
    const model = await workflow.overview();
    providerErrors = model.photos.filter(item => item.state === 'error').length;
    start = performance.now();
    const timings = [];
    for (const row of model.captures) {
      const lookupAt = performance.now();
      await classify(row.reading, lookup);
      lookupMs += performance.now() - lookupAt;
      await workflow.review(row.id, { physicalDistinct: true });
      const confirmedAt = performance.now();
      await workflow.confirm(row.id);
      timings.push(performance.now() - confirmedAt);
      if (timings.length % 10 === 0) sampleHeap();
    }
    const verifyAndConfirmMs = performance.now() - start;
    assert(providerRequests === count && receiptEvents === count);
    const ms = value => Math.round(value * 100) / 100;
    summaries.push({ photos: count, prepareMs: ms(prepareMs), captureMs: ms(captureMs), pipelineMs: ms(pipelineMs),
      fixtureRecognitionMs: ms(recognitionMs), lookupMs: ms(lookupMs), verifyAndConfirmMs: ms(verifyAndConfirmMs),
      meanConfirmMs: ms(timings.reduce((sum, time) => sum + time, 0) / count), sampledHeapGrowthBytes: performance.memory ? heapPeak - heapBefore : null, evidenceBytes: model.bytes,
      metadataBytes: new Blob([JSON.stringify(model)]).size, providerRequests, providerErrors, retries: 0 });
    workflow.close();
  }
  return summaries;
}
