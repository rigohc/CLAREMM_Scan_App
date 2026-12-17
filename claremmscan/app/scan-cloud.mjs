import { readingKey, stockIntent, labelQueue } from './scan-domain.mjs';
import { sha256, jpegEvidence } from './recognition.mjs';
import { protectReleaseWork } from './release-work.mjs';

export const EVIDENCE_BUCKET = 'rastro-scan-evidence';
export const SIGNED_SECONDS = 90;
const names = ['sessions', 'photos', 'captures'];
const shared = ['id', 'organization', 'branch', 'actor', 'location', 'sequence'];
const provenance = ['sessionId', 'capturedAt', 'receivedAt', 'source', 'fingerprint', 'state'];
const fields = {
  sessions: [...shared, 'startedAt', 'updatedAt', 'closedAt', 'status'],
  photos: [...shared, ...provenance, 'evidenceHash', 'perceptual', 'similarTo', 'bytes', 'name', 'clarificationOf', 'provider', 'raw', 'requests'],
  captures: [...shared, ...provenance, 'eventId', 'original', 'reading', 'photoId', 'ordinal', 'clarification',
    'candidate', 'candidates', 'quantity', 'incident', 'physicalDistinct', 'duplicate', 'escalated', 'resolution', 'reviewReason', 'lastEdit'],
};

const stableJSON = value => JSON.stringify(value, (_, nested) => nested && typeof nested === 'object' && !Array.isArray(nested)
  ? Object.fromEntries(Object.keys(nested).sort().map(key => [key, nested[key]])) : nested);

function documentFor(kind, row, context) {
  const document = Object.fromEntries(fields[kind].filter(key => row[key] !== undefined).map(key => [key, row[key]]));
  document.organization = context.organization.id;
  document.actor ||= context.user.id;
  if (kind === 'photos') {
    document.bytes = row.cloudBody?.bytes ?? row.bytes;
    if (row.state === 'processing') document.state = 'queued';
  }
  if (kind === 'captures' && row.intent && row.state !== 'confirmed') document.state = 'ready';
  return document;
}

const same = (left, right) => stableJSON(left) === stableJSON(right);
const changed = (kind, row, context) => !row.cloudVersion || !same(documentFor(kind, row, context), row.cloudBody);
const serverShape = (kind, row) => ({
  ...row.body, cloudBody: row.body, cloudVersion: row.version, cloudReceivedAt: row.received_at, cloudChangedAt: row.changed_at,
  ...(kind === 'photos' ? { cloudBackedAt: row.backed_at, cloudRetiredAt: row.retired_at, cloudPath: row.object_path } : {}),
  ...(kind === 'captures' ? { receipt: row.receipt, movementId: row.movement_id, confirmedBy: row.confirmed_by,
    candidates: Array.isArray(row.body.candidates) ? row.body.candidates : [] } : {}),
});

function unpack({ data, error }) {
  if (error) throw Object.assign(Error(error.message || 'No se pudo sincronizar la captura.'), { code: error.code, status: error.statusCode || error.status, remote: true });
  return data;
}

export function scanCloudSource(client, context) {
  const organization = context.organization.id;
  const bucket = client.storage.from(EVIDENCE_BUCKET);
  const rpc = (name, fields, signal) => client.rpc(name, fields).abortSignal(signal).then(unpack);
  const table = (kind, columns = '*') => client.from('rastro_scan_' + kind).select(columns).eq('organization_id', organization);
  async function paged(query, signal) {
    const rows = [];
    const size = 100;
    for (let offset = 0; ; offset += size) {
      const batch = unpack(await query().range(offset, offset + size - 1).abortSignal(signal));
      rows.push(...batch);
      if (batch.length < size) return rows;
    }
  }
  return {
    list: (kind, signal) => paged(() => table(kind).order('id'), signal),
    save: (kind, base, body, signal) => rpc('rastro_scan_save', { p_kind: kind, p_base: base, p_body: body }, signal),
    backed: (id, signal) => rpc('rastro_scan_backed', { p_org: organization, p_photo: id }, signal),
    commit: (id, base, signal) => rpc('rastro_scan_commit', { p_org: organization, p_capture: id, p_base: base }, signal),
    async upload(path, blob, signal) {
      signal.throwIfAborted();
      const result = await bucket.upload(path, blob, { contentType: 'image/jpeg', cacheControl: '0', upsert: false });
      signal.throwIfAborted();
      return unpack(result);
    },
    async download(row, signal) {
      signal.throwIfAborted();
      const { signedUrl } = unpack(await bucket.createSignedUrl(row.cloudPath, SIGNED_SECONDS));
      signal.throwIfAborted();
      const response = await fetch(signedUrl, { cache: 'no-store', signal });
      if (!response.ok) throw Error('El respaldo de esta fotografía no está disponible.');
      const blob = await response.blob();
      if (blob.size !== row.cloudBody.bytes || !await jpegEvidence(blob) || await sha256(blob) !== row.cloudBody.evidenceHash) {
        throw Error('El archivo de evidencia no coincide con la huella registrada.');
      }
      return blob;
    },
    async trace(ids, branch, signal) {
      if (!ids.length) return [];
      let request = table('captures').in('product_id', ids).order('received_at', { ascending: false }).order('id').limit(40);
      if (branch && branch !== 'all') request = request.eq('branch_id', branch);
      return unpack(await request.abortSignal(signal)).map(row => serverShape('captures', row));
    },
    async photoForTrace(id, signal) {
      const rows = unpack(await table('photos').eq('id', id).limit(1).abortSignal(signal));
      const record = rows[0];
      return record?.backed_at && !record.retired_at ? this.download(serverShape('photos', record), signal) : null;
    },
    async byMovement(id, signal) {
      const rows = unpack(await table('captures').eq('movement_id', id).limit(1).abortSignal(signal));
      return rows[0] || null;
    },
    audit(id, signal) {
      return paged(() => table('audit').eq('capture_id', id).order('version'), signal);
    },
    async labels(sessionId, signal) {
      const rows = await paged(() => table('captures').eq('session_id', sessionId).not('movement_id', 'is', null).order('id'), signal);
      return labelQueue(rows.map(record => {
        const capture = serverShape('captures', record);
        return { ...capture, intent: stockIntent(capture) };
      }));
    },
  };
}

export function createScanCloud({ store, source, context, isOnline, diagnostics, onReceipt = () => {} }) {
  const cancel = new AbortController();
  const signal = cancel.signal;
  let inFlight;
  let timer;
  const online = () => isOnline() && !signal.aborted;

  async function merged(tx, kind, record, { posted, sentEdits = [], adopt = false } = {}) {
    const row = await tx.get(kind, record.id);
    const copy = serverShape(kind, record);
    if (row?.cloudVersion > record.version) return false;
    if (!adopt && !posted && row?.cloudVersion === record.version && !row.cloudConflict) return false;
    if (kind === 'photos' && !row) {
      const duplicate = await tx.fingerprint(copy.fingerprint);
      if (duplicate && duplicate.id !== record.id) {
        await tx.put('photos', { ...duplicate, fingerprint: null, duplicateOriginalHash: duplicate.fingerprint,
          cloudDuplicateOf: record.id, cloudError: 'La misma fotografía ya está registrada en otro respaldo.' });
      }
    }
    const remainingEdits = (row?.pendingEdits || []).filter(edit => !sentEdits.includes(edit.id));
    const approved = kind === 'captures' && row?.intent && !row.receipt && !posted;
    if (!adopt && row && (approved || changed(kind, row, context)) && !same(documentFor(kind, row, context), record.body)) {
      if (!posted) {
        if (row.cloudConflict?.version !== record.version && (!row.cloudVersion || record.version > row.cloudVersion)) {
          await tx.put(kind, { ...row, cloudConflict: record, cloudError: 'Otro dispositivo guardó una versión distinta.' });
        }
        return false;
      }
      if (!same(documentFor(kind, row, context), posted)) {
        // A newer local edit arrived while the optimistic write was in flight.
        await tx.put(kind, { ...row, cloudVersion: record.version, cloudBody: record.body,
          cloudReceivedAt: record.received_at, cloudBackedAt: record.backed_at, cloudPath: record.object_path,
          ...(kind === 'captures' ? { pendingEdits: remainingEdits } : {}) });
        return false;
      }
    }
    const next = { ...row, ...copy, cloudConflict: null, cloudError: '' };
    if (kind === 'captures') {
      const knownEdit = next.lastEdit && remainingEdits.findIndex(edit => edit.id === next.lastEdit);
      next.pendingEdits = adopt ? [] : Number.isInteger(knownEdit) && knownEdit >= 0 ? remainingEdits.slice(knownEdit + 1) : remainingEdits;
      if (adopt && row?.pendingEdits?.length) next.supersededEdits = row.pendingEdits;
      if (record.receipt) {
        next.intent = stockIntent(next);
        next.lease = null;
      }
      else if (adopt) { next.intent = null; next.lease = null; }
      else if (row?.intent && copy.state === 'ready') next.state = row.state;
      next.readingKey = next.state === 'rejected' ? null : readingKey(next.reading);
      next.revision = Math.max(row?.revision || 0, record.version);
      next.attempts ||= 0;
    }
    if (kind === 'photos') {
      next.bytes = row?.bytes || 0;
      next.attempts ||= 0;
      // The processing lease and newly saved provider response stay local.
      if (row?.state === 'processing' && row.lease && !adopt && copy.state === 'queued') next.state = row.state;
    }
    await tx.put(kind, next);
    return kind === 'captures' && Boolean(record.receipt && !row?.receipt);
  }

  async function putRemote(kind, record, options) {
    const confirmed = await store.write([kind], tx => merged(tx, kind, record, options));
    if (confirmed) onReceipt();
  }

  async function markError(kind, id, error) {
    if (signal.aborted) return;
    await store.write([kind], async tx => {
      const row = await tx.get(kind, id);
      const message = error.code === '23505' ? 'El servidor ya tiene esa fotografía o caja.' : error.message;
      if (row && row.cloudError !== message) await tx.put(kind, { ...row, cloudError: message });
    });
  }

  async function push(kind, initial, requestSignal) {
    if (initial.cloudConflict || initial.cloudDuplicateOf || (initial.actor && initial.actor !== context.user.id && kind !== 'captures')) return;
    if (kind === 'captures' && initial.photoId) {
      const photo = await store.read(['photos'], tx => tx.get('photos', initial.photoId));
      if (photo?.cloudDuplicateOf) return;
    }
    let row = initial;
    let blob;
    if (kind === 'photos' && row.bytes && !row.cloudBackedAt) {
      blob = await store.read(['evidence'], async tx => (await tx.get('evidence', row.id))?.blob);
      if (!row.evidenceHash && blob) {
        const evidenceHash = await sha256(blob);
        row = await store.write(['photos'], async tx => {
          const photo = await tx.get('photos', row.id);
          const next = { ...photo, evidenceHash };
          await tx.put('photos', next);
          return next;
        });
      }
    }
    let record;
    if (changed(kind, row, context)) {
      const posted = documentFor(kind, row, context);
      const edits = kind === 'captures' ? row.pendingEdits || [] : [];
      const payload = edits.length ? { ...posted, reviewEdits: edits } : posted;
      record = await source.save(kind, row.cloudVersion || 0, payload, requestSignal);
      await putRemote(kind, record, { posted, sentEdits: edits.map(edit => edit.id) });
    }
    if (!blob || record?.backed_at || row.cloudRetiredAt) return;
    const path = record?.object_path || row.cloudPath;
    if (!path) return;
    try {
      const backed = await source.backed(row.id, requestSignal);
      await putRemote(kind, backed, { posted: backed.body });
      return;
    } catch (error) {
      if (error.code !== 'P0001') throw error;
    }
    try { await source.upload(path, blob, requestSignal); }
    catch (error) {
      if (!['409', 'Duplicate'].includes(String(error.status || error.code))) throw error;
    }
    const backed = await source.backed(row.id, requestSignal);
    await putRemote(kind, backed, { posted: backed.body });
  }

  async function flush() {
    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
    let failure;
    for (const kind of names) {
      const rows = await store.read([kind], tx => tx.all(kind));
      rows.sort((a, b) => a.sequence - b.sequence);
      for (const row of rows) {
        requestSignal.throwIfAborted();
        try { await push(kind, row, requestSignal); }
        catch (error) {
          await markError(kind, row.id, error);
          if (error.code === '42501' || error.name === 'AbortError') throw error;
          failure ||= error;
        }
      }
    }
    let confirmed = false;
    for (const kind of names) {
      const rows = await source.list(kind, requestSignal);
      for (let start = 0; start < rows.length; start += 100) {
        const found = await store.write([kind], async tx => {
          let receipt = false;
          for (const row of rows.slice(start, start + 100)) receipt = (await merged(tx, kind, row)) || receipt;
          return receipt;
        });
        confirmed ||= found;
      }
    }
    if (confirmed) onReceipt();
    return failure;
  }

  const sync = () => {
    if (!online()) return Promise.resolve();
    if (!inFlight) {
      const run = () => diagnostics ? diagnostics.observe('sync', flush, Boolean) : flush();
      inFlight = protectReleaseWork(run).finally(() => { inFlight = null; });
    }
    return inFlight;
  };
  return {
    sync,
    captureStatus(row) {
      if (row.cloudConflict) return 'Conflicto de sincronización';
      if (row.cloudError || row.state === 'error') return 'Error recuperable';
      if (row.receipt) return 'Movimiento confirmado';
      if (row.intent) return 'Movimiento pendiente';
      return changed('captures', row, context) ? 'Guardada localmente · pendiente de sincronización' : 'Sincronizada con Supabase';
    },
    evidence: async id => {
      if (!online()) return null;
      const row = await store.read(['photos'], tx => tx.get('photos', id));
      return row?.cloudBackedAt && !row.cloudRetiredAt ? source.download(row, AbortSignal.any([signal, AbortSignal.timeout(12_000)])) : null;
    },
    async commit(intent, clientSignal) {
      if (!online()) throw Error('El respaldo se reanudará al recuperar la conexión.');
      const failure = await sync();
      const current = await store.read(['captures'], tx => tx.get('captures', intent.capture));
      if (current?.cloudConflict) {
        throw Object.assign(Error('La lectura cambió después de confirmar localmente. Revisa la versión del servidor.'), { code: '40001' });
      }
      if (current?.receipt) return current.receipt;
      if (current?.photoId && (await store.read(['photos'], tx => tx.get('photos', current.photoId)))?.cloudDuplicateOf) {
        throw Object.assign(Error('La misma foto ya está registrada. Revisa el respaldo de la sesión.'), { code: '23505' });
      }
      if (!current?.cloudVersion || changed('captures', current, context) || !same(stockIntent(current), intent)) {
        throw failure || Object.assign(Error('Resuelve el conflicto de sincronización antes de confirmar.'), { code: '40001' });
      }
      const record = await source.commit(intent.capture, current.cloudVersion, AbortSignal.any([signal, clientSignal, AbortSignal.timeout(20_000)]));
      await putRemote('captures', record, { posted: current.cloudBody, adopt: true });
      return record.receipt;
    },
    async adopt(kind, id) {
      const row = await store.read([kind], tx => tx.get(kind, id));
      if (row?.cloudConflict) await putRemote(kind, row.cloudConflict, { adopt: true });
    },
    async findMovement(id) {
      if (!online()) return null;
      const record = await source.byMovement(id, AbortSignal.any([signal, AbortSignal.timeout(10_000)]));
      if (!record) return null;
      await sync();
      return record.id;
    },
    audit: id => online() ? source.audit(id, AbortSignal.any([signal, AbortSignal.timeout(10_000)])) : Promise.resolve([]),
    start() { timer = setInterval(() => { void sync().catch(() => {}); }, 20_000); },
    close() { clearInterval(timer); cancel.abort(); },
  };
}
