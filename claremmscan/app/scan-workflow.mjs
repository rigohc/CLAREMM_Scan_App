import { classify, createCapture, evidenceFields, identity, matchingValidationBatch, orderedCaptures, readingFromLabel, readingKey, stockIntent, text, timestamp, validationBatchTotals } from './scan-domain.mjs';
import { colorKey, styleKey } from './inventory-domain.mjs';
import { PHOTO_LIMIT } from './scan-store.mjs';
import { similarFingerprint } from './recognition.mjs';
import { barcodeStatus, dynamicSizeKey, isDynamicType, labelPrice, referenceKey } from './size-runs.mjs';

const pendingStates = new Set(['pending', 'confirmed', 'rejected']);
const leaseTime = 150_000;
const sameLocation = (a, b) => a.room === b.room && a.zone === b.zone && a.shelf === b.shelf;
const matchIdentity = (a, b) => Object.keys(a).length === Object.keys(b).length &&
  Object.keys(a).every(key => a[key] && a[key] === b[key]);
const maxPhotos = 1000;

function selectedBatch(batch, anchor, selection) {
  if (!selection) return batch;
  const expected = new Map(selection.map(item => [item.id, item]));
  const selected = batch.filter(item => expected.has(item.id));
  if (!expected.has(anchor.id) || selected.length !== expected.size || selected.some(item => {
    const before = expected.get(item.id);
    return item.revision !== before.revision || item.cloudVersion !== before.cloudVersion || item.state !== before.state;
  })) throw Error('Cambió el grupo de lecturas. Abre el lote de nuevo para revisar el total.');
  return selected;
}

async function evidenceUsage(tx) {
  const saved = await tx.get('usage', 'evidence');
  if (saved) return saved;
  const photos = await tx.all('photos');
  return { id: 'evidence', count: photos.filter(photo => photo.bytes > 0).length,
    bytes: photos.reduce((sum, photo) => sum + photo.bytes, 0) };
}

function peers(tx, reading) {
  const key = readingKey(reading);
  return key ? tx.all('captures', key, 'readingKey', 2) : [];
}
function reviewedReading(previous, patch = {}) {
  const reading = { ...previous, ...patch, provenance: { ...previous.provenance } };
  for (const field of evidenceFields) {
    if (patch[field] !== undefined && patch[field] !== previous[field]) {
      const source = patch.provenance?.[field]?.source === 'catalog' ? 'catalog' : 'manual';
      reading.provenance[field] = { source, confidence: null };
    }
  }
  if (patch.productType !== undefined && previous.productType !== patch.productType && patch.run === previous.run) reading.run = '';
  if (patch.price !== undefined) reading.price = labelPrice(patch.price) || patch.price;
  if (patch.barcode !== undefined && patch.barcode !== previous.barcode) {
    reading.barcodeWarning = barcodeStatus(patch.barcode);
    reading.barcodeFormat = '';
    reading.decodedBarcode = '';
  }
  return readingFromLabel(reading);
}

const recordLease = () => ({ token: crypto.randomUUID(), until: Date.now() + leaseTime });

export function scanWorkflow({ store, context, lookup, shoeLookup, dynamicCatalog, draftOnly = false, recognition, writer, cloud, allowConfirmation = Boolean(writer), isOnline, onReceipt = () => {} }) {
  const actor = context.user.id;
  const organization = context.organization.id;
  const cancel = new AbortController();
  const signal = cancel.signal;
  const sharedAudit = Boolean(cloud || context.offlineScanCloud);
  const canCapture = context.canOperate;
  let processing;
  let syncing;
  let retryTimer;

  const cloudOnly = record => !sharedAudit && Boolean(record.cloudVersion || record.cloudManaged);

  function allowed() {
    signal.throwIfAborted();
    if (!canCapture) throw Error('Tu cuenta tiene permisos de consulta.');
  }
  function branchAllowed(branch) {
    if (!context.branches.some(item => item.id === branch)) throw Error('La sucursal ya no está disponible.');
  }
  async function active(tx, id) {
    const session = await tx.get('sessions', id);
    if (session?.status !== 'active' || session.actor !== actor || session.cloudConflict) throw Error('Continúa una sesión antes de capturar.');
    branchAllowed(session.branch);
    return session;
  }
  async function editable(tx, id) {
    const capture = await tx.get('captures', id);
    if (!capture || cloudOnly(capture) || capture.cloudConflict || capture.intent || pendingStates.has(capture.state)) throw Error('La lectura ya no admite cambios.');
    return capture;
  }
  async function localRuns(reading) {
    const brand = referenceKey(reading.brand || reading.brandCandidate);
    const runs = await store.read(['runs'], tx => tx.all('runs'));
    return runs.filter(run => run.product_type === reading.productType && (!run.size_brand || run.size_brand === brand));
  }
  async function historicalLookup(reading, lookupSignal) {
    const catalog = isOnline() ? await lookup(reading.style, lookupSignal).catch(() => null) : null;
    const exact = styleKey(reading.style);
    return { products: (catalog?.products || []).filter(row => styleKey(row.estilo) === exact)
      .map(row => ({ ...row, legacy: true })), complete: catalog?.complete !== false };
  }
  async function draftLookup(reading, branch, lookupSignal) {
    const [runs, catalog, registered] = await Promise.all([localRuns(reading), historicalLookup(reading, lookupSignal),
      isOnline() && dynamicCatalog?.lookup(reading, branch, lookupSignal).catch(error => {
        if (['PGRST202', '42501'].includes(error.code) || !isOnline()) return null;
        throw error;
      })]);
    return { products: registered?.products?.length ? registered.products : catalog.products,
      complete: catalog.complete && registered?.complete !== false, historical: catalog.products,
      runs: [...(registered?.runs || []), ...runs] };
  }
  async function catalogLookup(reading, branch, lookupSignal) {
    const [catalog, drafts] = await Promise.all([dynamicCatalog.lookup(reading, branch, lookupSignal), localRuns(reading)]);
    const hasPresentation = catalog.products?.some(row => !row.legacy && colorKey(row.color) === colorKey(reading.color));
    const historical = hasPresentation ? [] : (await historicalLookup(reading, lookupSignal)).products;
    return { ...catalog, historical, runs: [...(catalog.runs || []), ...drafts] };
  }
  async function evaluate(reading, branch, lookupSignal = signal) {
    const dynamicLookup = draftOnly || !isOnline() ? draftLookup : dynamicCatalog && catalogLookup;
    try { return await classify(reading, lookup, lookupSignal, { branch, dynamicLookup, shoeLookup }); }
    catch (error) {
      signal.throwIfAborted();
      if (error.code !== 'offline' && isOnline()) throw error;
      return { incident: 'offline', candidates: [] };
    }
  }

  function applyReview(row, patch, result, otherRows) {
    const reading = reviewedReading(row.reading, patch.reading);
    const key = identity(reading);
    const duplicate = otherRows.some(other => other.id !== row.id && other.state !== 'rejected' &&
      (other.photoId || other.intent || other.source === 'manual') && matchIdentity(key, identity(other.reading)));
    const prior = identity(row.reading);
    const physicalDistinct = patch.physicalDistinct ?? (matchIdentity(key, prior) && row.physicalDistinct);
    const selected = patch.candidate ?? (matchIdentity(key, prior) ? row.candidate : '');
    const candidate = result.eligible?.find(item => item.id === selected)?.id
      || (result.incident === 'exact' ? result.eligible[0]?.id : '') || '';
    const conflict = result.incident === 'conflict';
    const incident = duplicate && candidate && !physicalDistinct && !conflict ? 'duplicate' : result.incident;
    const ready = !draftOnly && candidate && !conflict && incident !== 'duplicate' && !(patch.escalated ?? row.escalated);
    return { ...row, reading, readingKey: readingKey(reading), incident, candidates: result.candidates, candidate,
      runChoices: result.runs || row.runChoices || [], shoeRuns: result.shoeRuns || row.shoeRuns || [],
      references: (result.references || row.references || []).map(({ estilo, color, marca, acabado, corrida, linea, departamento, product_type, legacy }) =>
        ({ estilo, color, marca, acabado, corrida, linea, departamento, product_type, legacy })),
      physicalDistinct, duplicate, state: ready ? 'ready' : 'review', error: '',
      escalated: patch.escalated ?? row.escalated ?? false,
      reviewReason: text(patch.reviewReason ?? row.reviewReason, 240), quantity: patch.quantity ?? row.quantity, revision: (row.revision || 0) + 1 };
  }

  function withPendingEdit(row) {
    if (!sharedAudit) return row;
    const previous = row.pendingEdits || [];
    if (previous.length >= 40) throw Error('Sincroniza las correcciones pendientes antes de continuar.');
    const id = crypto.randomUUID();
    const entry = { id, deviceAt: timestamp(), state: row.state, reading: row.reading,
      candidate: row.candidate, quantity: row.quantity, reason: row.reviewReason };
    return { ...row, lastEdit: id, pendingEdits: [...previous, entry] };
  }

  function rejectReading(row, resolution, reason) {
    return withPendingEdit({ ...row, state: 'rejected', readingKey: null, resolution, resolvedAt: timestamp(),
      reviewReason: reason, revision: (row.revision || 0) + 1 });
  }

  function photoRemoval(photo, readings) {
    if (!canCapture || !photo || photo.actor !== actor || cloudOnly(photo) || photo.clarificationOf || photo.discardedFromSession
      || photo.cloudConflict || photo.lease?.until > Date.now() || readings.some(row => row.receipt || row.movementId
        || row.cloudConflict || row.state === 'confirmed' || row.state === 'pending' || row.intent && row.state !== 'rejected')) return null;
    return sharedAudit || photo.cloudVersion || readings.some(row => row.intent || row.cloudVersion || row.clarification?.length)
      ? 'archive' : 'delete';
  }

  const workflow = {
    changes: store.changes,
    canCapture,
    canConfirm: Boolean(!draftOnly && allowConfirmation && canCapture),
    draftOnly,
    async overview() {
      signal.throwIfAborted();
      return store.read(['sessions', 'photos', 'captures'], async tx => {
        const localScope = rows => rows.filter(row => !cloudOnly(row) && (canCapture || row.actor === actor && !row.cloudVersion));
        const [sessions, photos, captures] = (await Promise.all([tx.all('sessions'), tx.all('photos'), tx.all('captures')])).map(localScope);
        const unresolvedPhotos = new Set(captures.filter(row => row.state !== 'rejected' || row.cloudConflict).map(row => row.photoId));
        const hiddenPhotos = new Set(photos.filter(photo => photo.discardedFromSession && !unresolvedPhotos.has(photo.id)).map(photo => photo.id));
        return { sessions: sessions.sort((a, b) => b.startedAt.localeCompare(a.startedAt)), photos,
          captures: orderedCaptures(captures), hiddenPhotos, bytes: photos.reduce((sum, photo) => sum + photo.bytes, 0) };
      });
    },
    async evidence(id) {
      const blob = await store.read(['evidence', 'photos'], async tx => {
        const row = await tx.get('photos', id);
        if (!row || cloudOnly(row) || (!canCapture && (row.actor !== actor || row.cloudVersion))) return null;
        return (await tx.get('evidence', id))?.blob;
      });
      return blob || cloud?.evidence(id);
    },
    cloud,
    async synchronize() {
      const error = await cloud?.sync();
      await workflow.sync(true);
      return error;
    },
    async createSession(branch, location) {
      allowed();
      branchAllowed(branch);
      return store.write(['sessions'], async tx => {
        if ((await tx.all('sessions')).some(session => session.status === 'active' && session.actor === actor)) throw Error('Pausa o cierra la sesión activa.');
        const session = { id: crypto.randomUUID(), organization, actor, branch, location, sequence: 0,
          startedAt: timestamp(), updatedAt: timestamp(), status: 'active' };
        await tx.put('sessions', session);
        return session;
      });
    },
    async sessionAction(id, status, location) {
      allowed();
      return store.write(['sessions'], async tx => {
        const sessions = await tx.all('sessions');
        const session = sessions.find(item => item.id === id);
        if (!session || session.actor !== actor || session.status === 'closed' || session.cloudConflict) throw Error('La sesión está cerrada.');
        if (status === 'active') {
          branchAllowed(session.branch);
          if (sessions.some(item => item.id !== id && item.status === 'active' && item.actor === actor)) throw Error('Pausa o cierra la otra sesión activa.');
        }
        if (location && session.status !== 'active') throw Error('Continúa la sesión antes de cambiar de ubicación.');
        const updated = { ...session, status, location: location || session.location, updatedAt: timestamp() };
        if (status === 'closed') updated.closedAt = updated.updatedAt;
        await tx.put('sessions', updated);
        return updated;
      });
    },
    async addEvidence(sessionId, evidence, options) {
      allowed();
      const { source, capturedAt = timestamp(), name = 'Etiqueta', clarification, branch, location } = options;
      return store.write(['sessions', 'photos', 'evidence', 'captures', 'usage'], async tx => {
        const session = clarification ? await tx.get('sessions', sessionId) : await active(tx, sessionId);
        if (!session) throw Error('La sesión ya no está disponible.');
        branchAllowed(session.branch);
        if (branch && (session.branch !== branch || !sameLocation(session.location, location))) {
          throw Error('La ubicación cambió durante la captura. Vuelve a tomar la foto.');
        }
        const capture = clarification ? await editable(tx, clarification) : null;
        if (capture && capture.sessionId !== sessionId) throw Error('La evidencia pertenece a otra sesión.');
        const known = await tx.fingerprint(evidence.fingerprint);
        if (known) {
          if (!capture) return { duplicate: true, photo: known };
          if (known.id === capture.photoId || capture.clarification.includes(known.id)) return { duplicate: true, photo: known };
          if (known.discardedFromSession) throw Error('Esta foto se retiró de la sesión. Elige otra para aclarar.');
          if (known.sessionId !== sessionId || known.branch !== capture.branch) throw Error('La foto ya existe en otra sesión o sucursal.');
          if (!known.clarificationOf) {
            if (known.lease?.until > Date.now() || (await tx.all('captures', sessionId)).some(row => row.photoId === known.id))
              throw Error('La foto ya tiene lecturas propias. Elige una foto nueva para aclarar.');
            await tx.put('photos', { ...known, lease: null, state: 'captured', clarificationOf: capture.id, error: '' });
          }
          await tx.put('captures', { ...capture, clarification: [...capture.clarification, known.id], revision: (capture.revision || 0) + 1 });
          return { linked: true, photo: known };
        }
        const usage = await evidenceUsage(tx);
        if (usage.count >= maxPhotos || usage.bytes + evidence.blob.size > PHOTO_LIMIT) {
          throw Error('Alcanzaste el límite de evidencia local. Libera fotos resueltas antes de continuar.');
        }
        const related = capture ? [] : (await tx.all('photos', sessionId)).filter(item => !item.clarificationOf)
          .sort((a, b) => b.sequence - a.sequence).slice(0, 64)
          .filter(item => similarFingerprint(item.perceptual, evidence.perceptual)).slice(0, 3).map(item => item.id);
        const photo = { id: crypto.randomUUID(), sessionId, actor, organization, branch: session.branch, location: capture?.location || location || session.location,
          fingerprint: evidence.fingerprint, evidenceHash: evidence.evidenceHash, perceptual: evidence.perceptual, similarTo: related, name: text(name), bytes: evidence.blob.size, sequence: session.actor === actor ? session.sequence + 1 : (capture?.sequence || session.sequence),
          capturedAt, receivedAt: timestamp(), source, state: capture ? 'captured' : 'queued', clarificationOf: capture?.id || null,
          attempts: 0 };
        await tx.put('photos', photo);
        await tx.put('evidence', { id: photo.id, blob: evidence.blob });
        await tx.put('usage', { ...usage, count: usage.count + 1, bytes: usage.bytes + photo.bytes });
        if (session.actor === actor) await tx.put('sessions', { ...session, sequence: photo.sequence, updatedAt: timestamp() });
        if (capture) await tx.put('captures', { ...capture, clarification: [...capture.clarification, photo.id], revision: (capture.revision || 0) + 1 });
        return { photo };
      });
    },
    photoRemoval,
    async removePhoto(sessionId, photoId) {
      allowed();
      return store.write(['sessions', 'photos', 'captures', 'evidence', 'usage'], async tx => {
        const [session, photo, captures] = await Promise.all([
          tx.get('sessions', sessionId), tx.get('photos', photoId), tx.all('captures', sessionId),
        ]);
        if (!session || !photo || session.actor !== actor || session.cloudConflict || photo.sessionId !== sessionId || photo.branch !== session.branch) {
          throw Error('La foto ya no está disponible en tu sesión.');
        }
        branchAllowed(session.branch);
        const readings = captures.filter(row => row.photoId === photoId);
        const removal = photoRemoval(photo, readings);
        if (!removal) throw Error('Esta foto tiene una confirmación, una aclaración o un proceso que debe conservarse.');
        if (removal === 'archive') {
          for (const row of readings.filter(item => item.state !== 'rejected')) {
            await tx.put('captures', rejectReading(row, 'rejected', 'Foto retirada de la sesión'));
          }
          await tx.put('photos', { ...photo, discardedFromSession: true, lease: null });
        } else {
          const usage = await evidenceUsage(tx);
          const photos = await tx.all('photos', sessionId);
          for (const item of photos.filter(row => row.similarTo?.includes(photoId))) {
            await tx.put('photos', { ...item, similarTo: item.similarTo.filter(id => id !== photoId) });
          }
          for (const row of readings) await tx.remove('captures', row.id);
          await tx.remove('evidence', photoId);
          await tx.remove('photos', photoId);
          if (photo.bytes) await tx.put('usage', { ...usage, count: usage.count - 1, bytes: usage.bytes - photo.bytes });
        }
        return removal;
      });
    },
    async manual(sessionId, reading, photoId) {
      allowed();
      return store.write(['sessions', 'photos', 'captures'], async tx => {
        const session = photoId ? await tx.get('sessions', sessionId) : await active(tx, sessionId);
        if (!session || session.actor !== actor) throw Error('La sesión ya no está disponible.');
        branchAllowed(session.branch);
        const photo = photoId ? await tx.get('photos', photoId) : null;
        if (photoId && (!photo || photo.sessionId !== sessionId || photo.discardedFromSession || photo.clarificationOf
          || !['queued', 'error'].includes(photo.state) || photo.lease?.until > Date.now())) {
          throw Error('La foto está en procesamiento o pertenece a otra sesión.');
        }
        const rows = photo ? (await tx.all('captures', sessionId)).filter(row => row.photoId === photo.id) : [];
        // A manual conversion consumes this photo and cancels further automatic recognition.
        const ordinal = rows.reduce((max, row) => Math.max(max, row.ordinal), 0) + 1;
        if (ordinal > 40) throw Error('La foto tiene el máximo de cajas.');
        const capture = createCapture({ ...session, sequence: session.sequence + 1 }, { photo, ordinal, reading: reviewedReading({}, reading) });
        await tx.put('captures', capture);
        if (photo) await tx.put('photos', { ...photo, lease: null, state: 'review', error: '' });
        else await tx.put('sessions', { ...session, sequence: capture.sequence, updatedAt: timestamp() });
        return capture;
      });
    },
    async process(sessionId, includeFailures = false) {
      allowed();
      if (processing) return processing;
      processing = (async () => {
        const ids = await store.read(['photos'], async tx => (await tx.all('photos', sessionId))
          .filter(photo => !photo.discardedFromSession && !photo.clarificationOf && (photo.state === 'queued' || photo.state === 'processing' ||
            (includeFailures && photo.state === 'error'))).sort((a, b) => a.sequence - b.sequence).map(photo => photo.id));
        for (const id of ids) {
          if (signal.aborted) break;
          const restored = cloud ? await workflow.evidence(id).catch(() => null) : null;
          const item = await store.write(['photos', 'evidence', 'sessions'], async tx => {
            const photo = await tx.get('photos', id);
            if (!photo || photo.discardedFromSession || photo.lease?.until > Date.now() || photo.state === 'review' || photo.clarificationOf) return null;
            const session = await tx.get('sessions', photo.sessionId);
            if (!session || session.actor !== actor) return null;
            const blob = restored || (await tx.get('evidence', id))?.blob;
            if (!blob) return null;
            const started = { ...photo, state: 'processing', attempts: photo.attempts + 1, error: '', lease: recordLease() };
            await tx.put('photos', started);
            return { photo: started, blob, session };
          });
          if (!item) continue;
          let read;
          let results;
          let error;
          try {
            read = item.photo.recognition;
            if (!read) {
              read = await recognition.read(item.blob, signal, { organization, branch: item.photo.branch });
              signal.throwIfAborted();
              const saved = await store.write(['photos'], async tx => {
                const current = await tx.get('photos', id);
                if (current?.lease?.token !== item.photo.lease.token) return false;
                await tx.put('photos', { ...current, recognition: read });
                return true;
              });
              if (!saved) continue;
            }
            const labels = read.labels.length ? read.labels : [{}];
            const lookupSignal = AbortSignal.any([signal, AbortSignal.timeout(18_000)]);
            results = [];
            for (const label of labels) {
              const result = await evaluate(label, item.photo.branch, lookupSignal).catch(() => ({ incident: 'offline', candidates: [] }));
              results.push({ label, result });
            }
            signal.throwIfAborted();
          } catch (failure) { error = failure; }
          if (signal.aborted) break;
          await store.write(['photos', 'captures'], async tx => {
            const photo = await tx.get('photos', id);
            if (photo?.lease?.token !== item.photo.lease.token) return;
            if (!results || error) {
              await tx.put('photos', { ...photo, state: 'error', lease: null, error: text(error?.message, 180), providers: error?.attempts || [], requests: error?.requests || {} });
              return;
            }
            for (const [index, { label, result }] of results.entries()) {
              const row = createCapture(item.session, { photo, ordinal: index + 1, reading: label });
              // Proposals enter review even when every field is exact.
              const reviewed = { ...applyReview(row, {}, result, await peers(tx, row.reading)), state: 'review' };
              await tx.put('captures', reviewed);
            }
            await tx.put('photos', { ...photo, state: 'review', lease: null, recognition: null, provider: read.provider, raw: read.raw, providers: read.attempts, requests: read.requests || {} });
          });
        }
      })().finally(() => { processing = null; });
      return processing;
    },
    async review(id, patch = {}) {
      allowed();
      const capture = await store.read(['captures'], tx => editable(tx, id));
      if (patch.expected && (patch.expected.revision !== capture.revision || patch.expected.cloudVersion !== capture.cloudVersion)) {
        throw Error('La lectura cambió en otro dispositivo. Carga la versión actual antes de guardar.');
      }
      const quantity = Number(patch.quantity ?? capture.quantity);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100 || (capture.photoId && quantity !== 1)) {
        throw Error('Confirma una caja por lectura de foto. La captura manual admite de 1 a 100 unidades.');
      }
      const result = await evaluate(reviewedReading(capture.reading, patch.reading), capture.branch);
      return store.write(['captures'], async tx => {
        const current = await editable(tx, id);
        if (capture.revision !== current.revision || capture.cloudVersion !== current.cloudVersion) throw Error('La lectura cambió. Abre su versión actual.');
        const updated = withPendingEdit(applyReview(current, { ...patch, quantity }, result,
          await peers(tx, { ...current.reading, ...patch.reading })));
        await tx.put('captures', updated);
        return updated;
      });
    },
    styleHints: dynamicCatalog?.styleHints,
    reviewOptions: (reading, branch, request) => evaluate(reading, branch, AbortSignal.any([signal, request])),
    canDefineRun: Boolean((draftOnly || dynamicCatalog?.define) && !context.scoped && ['admin', 'editor'].includes(context.role)),
    canDefineShoeRun: Boolean(!draftOnly && dynamicCatalog?.createShoe && ['admin', 'editor', 'operator'].includes(context.role)),
    canProposeRun: Boolean(canCapture && !context.scoped && (draftOnly || dynamicCatalog)),
    async defineRun(id, reading, run) {
      allowed();
      const row = await store.read(['captures'], tx => editable(tx, id));
      branchAllowed(row.branch);
      const type = reading.productType;
      const name = text(run.name);
      const system = referenceKey(run.system).slice(0, 32);
      const brand = referenceKey(reading.brand);
      const sizes = run.sizes.map(dynamicSizeKey);
      if (!isDynamicType(type) || !name || !system || !sizes.length || sizes.length > 100 ||
        sizes.some(size => !size) || sizes.length !== new Set(sizes).size) throw Error('Completa nombre, sistema y tallas válidas.');
      if (!sizes.includes(dynamicSizeKey(reading.size))) throw Error('Incluye la talla de la lectura en la corrida.');
      if (!workflow.canProposeRun) throw Error('Tu cuenta no puede proponer una corrida para esta sucursal.');
      if (!draftOnly && workflow.canDefineRun && isOnline()) {
        return dynamicCatalog.define(reading, row.branch, { name, system, sizes }, signal);
      }
      return store.write(['runs'], async tx => {
        const key = JSON.stringify([type, brand, system, sizes.toSorted()]);
        const existing = (await tx.all('runs')).find(item => item.key === key);
        if (existing) return { ...existing, created: false };
        const value = { id: 'draft:' + crypto.randomUUID(), key, nombre: name, size_system: system, size_brand: brand,
          product_type: type, size_values: sizes };
        await tx.put('runs', value);
        return { ...value, created: true };
      });
    },
    async promoteRun(id, patch) {
      allowed();
      if (draftOnly || !dynamicCatalog?.define || !workflow.canDefineRun) {
        throw Error('La cuenta no puede publicar corridas maestras en este entorno.');
      }
      const row = await store.read(['captures'], tx => editable(tx, id));
      if (patch.expected && (patch.expected.revision !== row.revision || patch.expected.cloudVersion !== row.cloudVersion)) {
        throw Error('La lectura cambió. Abre su versión actual.');
      }
      branchAllowed(row.branch);
      const reading = reviewedReading(row.reading, patch.reading);
      const proposal = (await localRuns(reading)).find(run => run.id === reading.run);
      if (!proposal || !proposal.size_values.includes(dynamicSizeKey(reading.size))) {
        throw Error('Selecciona una propuesta local que incluya la talla de esta lectura.');
      }
      const master = await dynamicCatalog.define({ ...reading, brand: proposal.size_brand }, row.branch,
        { name: proposal.nombre, system: proposal.size_system, sizes: proposal.size_values }, signal);
      return workflow.review(id, { ...patch, candidate: '', reading: { ...reading, run: master.id,
        provenance: { ...reading.provenance, run: { source: 'catalog' } } } });
    },
    async createPresentation(id, values, expected, shoe) {
      allowed();
      if (draftOnly || (shoe ? !workflow.canDefineShoeRun : !workflow.canDefineRun)) {
        throw Error('La cuenta no puede dar de alta presentaciones en este entorno.');
      }
      const row = await store.read(['captures'], tx => editable(tx, id));
      if (expected && (expected.revision !== row.revision || expected.cloudVersion !== row.cloudVersion)) {
        throw Error('La lectura cambió. Abre su versión actual.');
      }
      branchAllowed(row.branch);
      const reading = reviewedReading(row.reading, values);
      const candidate = shoe ? await dynamicCatalog.createShoe(reading, row.branch, shoe, signal)
        : await dynamicCatalog.create(reading, row.branch, signal);
      const updated = await workflow.review(id, { reading: shoe ? { ...values, run: '' } : values, candidate, expected, escalated: false });
      await workflow.refreshBatchCandidates(updated.id);
      return updated;
    },
    async refreshBatchCandidates(id) {
      allowed();
      const { anchor, selected } = await store.read(['captures'], async tx => {
        const anchor = await editable(tx, id);
        const selected = (await tx.all('captures', anchor.sessionId)).filter(item => item.id !== anchor.id && item.state === 'review' &&
          !item.intent && !cloudOnly(item) && !item.cloudConflict && !item.escalated && styleKey(item.reading.style) === styleKey(anchor.reading.style) &&
          colorKey(item.reading.color) === colorKey(anchor.reading.color));
        return { anchor, selected };
      });
      const evaluated = [];
      for (const row of selected) evaluated.push({ row, result: await evaluate(row.reading, row.branch) });
      return store.write(['captures'], async tx => {
        let count = 0;
        for (const { row, result } of evaluated) {
          const current = await tx.get('captures', row.id);
          if (!current || current.revision !== row.revision || current.cloudVersion !== row.cloudVersion || current.intent || current.state !== 'review') continue;
          const next = applyReview(current, {}, result, await peers(tx, current.reading));
          if (next.candidate !== anchor.candidate) continue;
          await tx.put('captures', withPendingEdit({ ...next, state: 'review' }));
          count++;
        }
        return count;
      });
    },
    async applyDefaults(id, defaults) {
      allowed();
      const { selected, run } = await store.read(['captures'], async tx => {
        const row = await editable(tx, id);
        const selected = (await tx.all('captures', row.sessionId)).filter(item => item.id !== id && item.state === 'review' && !item.intent
          && !cloudOnly(item) && !item.cloudConflict);
        const run = row.runChoices?.find(item => item.id === defaults.run && item.product_type === defaults.productType);
        return { selected, run };
      });
      const edits = [];
      for (const row of selected) {
        const sameType = row.reading.productType === defaults.productType;
        const sameBrand = !row.reading.brand || row.reading.brand === defaults.brand;
        const compatibleRun = sameBrand && (sameType || !row.reading.productType) && run?.size_values.includes(dynamicSizeKey(row.reading.size));
        const reading = Object.fromEntries(['brand', 'productType', 'material', 'run']
          .filter(key => defaults[key] && !row.reading[key] && (key !== 'run' || compatibleRun))
          .map(key => [key, defaults[key]]));
        if (Object.keys(reading).length) edits.push({ row, reading, result: await evaluate(reviewedReading(row.reading, reading), row.branch) });
      }
      return store.write(['captures'], async tx => {
        let count = 0;
        for (const { row, reading, result } of edits) {
          const current = await tx.get('captures', row.id);
          if (!current || current.revision !== row.revision || current.cloudVersion !== row.cloudVersion || current.intent || current.state !== 'review') continue;
          const next = applyReview(current, { reading }, result, await peers(tx, { ...current.reading, ...reading }));
          await tx.put('captures', withPendingEdit({ ...next, state: 'review' }));
          count++;
        }
        return count;
      });
    },
    async validateBatch(id, selection) {
      allowed();
      return store.write(['captures'], async tx => {
        const anchor = await editable(tx, id);
        if (!anchor.candidate) throw Error('Primero selecciona la ficha y la corrida que corresponden a la caja.');
        const rows = await tx.all('captures', anchor.sessionId);
        branchAllowed(anchor.branch);
        const batch = selectedBatch(matchingValidationBatch(rows, anchor), anchor, selection);
        if (!batch.length) throw Error('No hay cajas de la misma ficha y corrida para validar.');
        const updated = [];
        for (const current of batch) {
          await editable(tx, current.id);
          const candidate = current.candidates.find(choice => choice.id === anchor.candidate);
          const result = { incident: 'exact', candidates: current.candidates, eligible: [candidate],
            runs: current.runChoices, shoeRuns: current.shoeRuns, references: current.references };
          const next = applyReview(current, { candidate: anchor.candidate, physicalDistinct: true }, result, rows);
          if (next.state !== 'ready' || next.candidate !== anchor.candidate) throw Error('No se pudo validar el lote. Revisa la ficha y la corrida.');
          await tx.put('captures', withPendingEdit(next));
          updated.push(next);
        }
        const { sizes, quantity } = validationBatchTotals(updated);
        return { count: updated.length, ids: updated.map(item => item.id), quantity,
          sizes: [...sizes].map(([size, quantity]) => ({ size, quantity })) };
      });
    },
    async resolve(id, resolution, reviewReason) {
      allowed();
      return store.write(['captures'], async tx => {
        const row = await editable(tx, id);
        const reason = text(reviewReason, 240) || (resolution === 'duplicate' ? 'Duplicado identificado por revisión física'
          : resolution === 'rejected' ? 'Lectura descartada por revisión' : 'Se requiere revisión de catálogo');
        const updated = resolution === 'catalog' ? withPendingEdit({ ...row, state: 'review', escalated: true,
          reviewReason: reason, revision: (row.revision || 0) + 1 }) : rejectReading(row, resolution, reason);
        await tx.put('captures', updated);
      });
    },
    async confirm(id) {
      allowed();
      if (!workflow.canConfirm) throw Error('La confirmación de existencias permanece deshabilitada en este modo.');
      await store.write(['captures', 'photos'], async tx => {
        const row = await editable(tx, id);
        branchAllowed(row.branch);
        const photo = row.photoId && await tx.get('photos', row.photoId);
        if (photo?.cloudDuplicateOf) throw Error('La misma foto ya está registrada en otro respaldo.');
        if (photo?.similarTo?.length && !row.reviewReason) throw Error('Registra por qué la foto similar corresponde a otra caja física.');
        if (row.state !== 'ready' || !row.candidate) throw Error('Valida la lectura y confirma que corresponde a una caja física.');
        if (!row.physicalDistinct && (await peers(tx, row.reading)).some(peer => peer.id !== id && peer.state !== 'rejected'
          && matchIdentity(identity(peer.reading), identity(row.reading)))) {
          throw Error('Hay otra lectura de esta talla. Verifica si es otra caja y valida la lectura.');
        }
        await tx.put('captures', { ...row, state: 'pending', intent: stockIntent(row), cloudManaged: sharedAudit, queuedAt: timestamp() });
      });
      return workflow.sync();
    },
    async confirmBatch(id, selection) {
      allowed();
      if (!workflow.canConfirm) throw Error('La confirmación de existencias permanece deshabilitada en este modo.');
      const queued = await store.write(['captures', 'photos'], async tx => {
        const anchor = await editable(tx, id);
        if (anchor.state !== 'ready' || !anchor.candidate) throw Error('Valida la ficha y la corrida antes de confirmar el lote.');
        branchAllowed(anchor.branch);
        const rows = await tx.all('captures', anchor.sessionId);
        const batch = selectedBatch(matchingValidationBatch(rows, anchor).filter(row => row.state === 'ready'), anchor, selection);
        if (!batch.length) throw Error('El lote ya no tiene cajas listas para confirmar.');
        for (const item of batch) {
          const photo = item.photoId && await tx.get('photos', item.photoId);
          if (photo?.cloudDuplicateOf) throw Error('Una fotografía del lote ya está registrada en otro respaldo.');
          if (photo?.similarTo?.length && !item.reviewReason) {
            throw Error('Una foto parecida requiere registrar por qué corresponde a otra caja física.');
          }
          if (!item.physicalDistinct && rows.some(peer => peer.id !== item.id && peer.state !== 'rejected' &&
            matchIdentity(identity(peer.reading), identity(item.reading)))) {
            throw Error('Hay tallas repetidas sin confirmar como cajas físicas distintas. Valida el lote nuevamente.');
          }
        }
        for (const item of batch) {
          const current = await editable(tx, item.id);
          await tx.put('captures', { ...current, state: 'pending', intent: stockIntent(current), cloudManaged: sharedAudit, queuedAt: timestamp() });
        }
        return batch.length;
      });
      await workflow.sync();
      return queued;
    },
    async sync(retry = false) {
      if (draftOnly || !writer || !isOnline() || signal.aborted) return;
      if (syncing) {
        await syncing;
        if (!signal.aborted) return workflow.sync(retry);
        return;
      }
      clearTimeout(retryTimer);
      syncing = (async () => {
        let nextLease = Infinity;
        const ids = await store.read(['captures'], async tx => {
          const [pending, errors] = await Promise.all([tx.all('captures', 'pending', 'state'),
            retry ? tx.all('captures', 'error', 'state') : []]);
          return orderedCaptures([...pending, ...errors.filter(row => row.intent && row.retryable)]).map(row => row.id);
        });
        for (const id of ids) {
          if (signal.aborted || !isOnline()) break;
          const current = await store.write(['captures'], async tx => {
            const row = await tx.get('captures', id);
            if (!row || cloudOnly(row) || !['pending', 'error'].includes(row.state) || !row.intent) return null;
            if (row.lease?.until > Date.now()) {
              nextLease = Math.min(nextLease, row.lease.until);
              return null;
            }
            const leased = { ...row, state: 'pending', attempts: row.attempts + 1, lease: recordLease() };
            await tx.put('captures', leased);
            return leased;
          });
          if (!current) continue;
          let receipt;
          let failure;
          try {
            branchAllowed(current.branch);
            receipt = await writer(current.intent, signal);
          } catch (error) { failure = error; }
          if (signal.aborted) break;
          const applied = await store.write(['captures'], async tx => {
            const row = await tx.get('captures', id);
            if (row?.lease?.token !== current.lease.token) return false;
            const base = { ...row, lease: null };
            let updated;
            if (receipt) updated = { ...base, state: 'confirmed', receipt, error: '', resolvedAt: receipt.received_at || timestamp() };
            else if (failure?.code === '23505') updated = { ...base, state: 'rejected', readingKey: null, resolution: 'duplicate', error: failure.message };
            else if (failure?.code === '22023' && /^(La ficha cambió|La ficha requiere|La talla queda fuera)/.test(failure.message)) {
              updated = { ...base, state: 'review', intent: null, eventId: crypto.randomUUID(), incident: 'conflict',
                error: text(failure.message, 180), revision: (row.revision || 0) + 1 };
            } else updated = { ...base, state: 'error', retryable: failure?.code !== '22023', error: text(failure?.message, 180) };
            await tx.put('captures', updated);
            return true;
          });
          if (receipt && applied) onReceipt(receipt);
        }
        if (Number.isFinite(nextLease) && !signal.aborted) {
          retryTimer = setTimeout(() => void workflow.sync(retry).catch(() => {}), Math.max(100, nextLease - Date.now() + 50));
        }
      })().finally(() => { syncing = null; });
      return syncing;
    },
    async discardEvidence() {
      allowed();
      const cutoff = Date.now() - 30 * 86_400_000;
      return store.write(['photos', 'captures', 'evidence', 'sessions', 'usage'], async tx => {
        const [photos, captures, sessions] = await Promise.all([tx.all('photos'), tx.all('captures'), tx.all('sessions')]);
        const closed = new Set(sessions.filter(session => session.status === 'closed').map(session => session.id));
        const unresolved = new Set(captures.filter(row => !['confirmed', 'rejected'].includes(row.state))
          .flatMap(row => [row.photoId, ...row.clarification]));
        const usage = await evidenceUsage(tx);
        let removed = 0;
        let removedBytes = 0;
        for (const photo of photos) {
          if (!photo.bytes || (sharedAudit && !photo.cloudBackedAt) || !closed.has(photo.sessionId) || !['review', 'captured'].includes(photo.state)
            || unresolved.has(photo.id) || new Date(photo.receivedAt).getTime() >= cutoff) continue;
          await tx.remove('evidence', photo.id);
          await tx.put('photos', { ...photo, bytes: 0, evidencePurged: true });
          removed++;
          removedBytes += photo.bytes;
        }
        if (removed) await tx.put('usage', { ...usage, count: usage.count - removed, bytes: usage.bytes - removedBytes });
        return removed;
      });
    },
    close() { cancel.abort(); clearTimeout(retryTimer); cloud?.close(); recognition.close?.(); store.close(); },
  };
  return workflow;
}

export function rpcScanWriter(client) {
  return async (intent, signal) => {
    const { data, error } = await client.rpc('rastro_confirm_scan', { p_intent: intent })
      .abortSignal(AbortSignal.any([signal, AbortSignal.timeout(20_000)]));
    if (error) throw Object.assign(Error(error.message), { code: error.code });
    if (!data?.movement_id) throw Error('Supabase aún no devolvió el recibo del movimiento.');
    return data;
  };
}
