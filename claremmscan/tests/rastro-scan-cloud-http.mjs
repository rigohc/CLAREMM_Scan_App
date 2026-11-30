import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EVIDENCE_BUCKET, scanCloudSource } from '../app/scan-cloud.mjs';
import { sha256 } from '../app/recognition.mjs';

const id = randomUUID;
// Synthetic JPEG fixture. The upload checks MIME, declared length, signature and digest.
export const jpeg = new Blob([Buffer.from('/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAIKADAAQAAAABAAAAFAAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgAFAAgAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMAAgICAgICAwICAwUDAwMFBgUFBQUGCAYGBgYGCAoICAgICAgKCgoKCgoKCgwMDAwMDA4ODg4ODw8PDw8PDw8PD//bAEMBAgICBAQEBwQEBxALCQsQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEP/dAAQAAv/aAAwDAQACEQMRAD8A/Xyivm79qL9nz/hpLwBp/gb+3/8AhHfsOpxaj9o+y/a93lQTQ+Xs82HGfOzu3HpjHOR8Hf8ADqH/AKql/wCUT/7urx4xi1qyW30R+wVFfj7/AMOof+qpf+UT/wC7q+8f2Xf2fP8Ahm3wBqHgb+3/APhIvt2py6j9o+y/ZNvmwQw+Xs82bOPJzu3DrjHGSSjFLRgm+qP/0P18ooorwwCiiigD/9k=', 'base64')], { type: 'image/jpeg' });
const request = () => AbortSignal.timeout(15_000);
const expected = { style: '000034', color: 'CAFÉ', size: '21,5' };

export async function cloudTests({ service, operator, viewer, outsider, valid, user, org, branch, product, variant }) {
  const teammate = await user('revision-nube');
  const peer = await user('colaborador-nube');
  await valid(service.from('organization_members').insert([teammate, peer].map(account =>
    ({ organization_id: org, user_id: account.user.id, role: 'operator' }))));
  const source = account => scanCloudSource(account.client, { organization: { id: org } });
  const a = source(operator);
  const b = source(teammate);
  const c = source(peer);
  const author = operator.user.id;
  const session = id();
  const captured = new Date(Date.now() - 86_400_000 * 3).toISOString();
  const common = { organization: org, branch, actor: author, location: { room: '02', zone: 'B', shelf: '03' } };
  const offlineSession = { ...common, id: session, sequence: 3, status: 'active', startedAt: captured, updatedAt: captured };
  const storedSession = await a.save('sessions', 0, offlineSession, request());
  assert.notEqual(storedSession.received_at, captured);
  assert.deepEqual(await a.save('sessions', 0, offlineSession, request()), storedSession);
  assert.equal((await b.list('sessions', request()))[0].id, session);
  const makePhoto = (sequence, owner = author, overrides = {}) => ({
    ...common, id: id(), sessionId: session, actor: owner, source: 'file', capturedAt: captured, receivedAt: captured, name: 'evidencia.jpg',
    sequence, state: 'queued', fingerprint: id().replaceAll('-', '').repeat(2), bytes: jpeg.size, perceptual: '0202020202020202',
    clarificationOf: null, ...overrides,
  });
  const evidenceHash = await sha256(jpeg);
  const first = makePhoto(1, author, { evidenceHash });
  const draftPhoto = await a.save('photos', 0, first, request());
  assert.equal(draftPhoto.backed_at, null);
  await assert.rejects(a.backed(first.id, request()), { code: 'P0001' });
  await assert.rejects(b.upload(draftPhoto.object_path, jpeg, request()));
  await assert.rejects(a.upload(draftPhoto.object_path, new Blob(['wrong'], { type: 'text/plain' }), request()));
  await assert.rejects(a.upload(org + '/unreserved.jpg', jpeg, request()));
  await a.upload(draftPhoto.object_path, jpeg, request());
  const backed = await a.backed(first.id, request());
  assert.ok(backed.backed_at);
  assert.deepEqual(await a.backed(first.id, request()), backed);
  assert.equal((await b.download({ cloudPath: backed.object_path, cloudBody: backed.body }, request())).size, jpeg.size);
  await assert.rejects(b.download({ cloudPath: backed.object_path, cloudBody: { ...backed.body, evidenceHash: '0'.repeat(64) } }, request()),
    /huella/);
  assert.ok((await viewer.client.storage.from(EVIDENCE_BUCKET).createSignedUrl(backed.object_path, 2)).error);
  assert.ok((await outsider.client.storage.from(EVIDENCE_BUCKET).createSignedUrl(backed.object_path, 2)).error);
  assert.ok((await operator.client.storage.from(EVIDENCE_BUCKET).update(backed.object_path, jpeg, { contentType: 'image/jpeg' })).error);
  const url = await valid(teammate.client.storage.from(EVIDENCE_BUCKET).createSignedUrl(backed.object_path, 2));
  assert.equal((await fetch(url.signedUrl)).status, 200);
  await assert.rejects(a.save('photos', 0, { ...first, id: id() }, request()), { code: '23505' });

  const makeCapture = (photo, ordinal = 1, overrides = {}) => ({
    ...common, id: id(), eventId: id(), sessionId: session, photoId: photo?.id ?? null, fingerprint: photo?.fingerprint ?? null,
    sequence: photo?.sequence || 3, ordinal, source: photo ? 'file' : 'manual',
    capturedAt: captured, receivedAt: captured, reading: expected, original: expected, clarification: [],
    quantity: photo ? 1 : 2, candidate: product, state: 'review', candidates: [],
    ...overrides,
  });
  const firstBox = makeCapture(first);
  const secured = await a.save('captures', 0, firstBox, request());
  assert.equal(secured.actor, author);
  assert.deepEqual(await a.save('captures', 0, firstBox, request()), secured);
  const box2 = makeCapture(first, 2);
  await a.save('captures', 0, box2, request());
  const competing = await Promise.allSettled([
    b.save('captures', 1, { ...firstBox, state: 'ready', reviewReason: 'Etiqueta cotejada' }, request()),
    c.save('captures', 1, { ...firstBox, state: 'ready', reviewReason: 'Segunda revisión concurrente' }, request()),
  ]);
  const accepted = competing.find(item => item.status === 'fulfilled').value;
  assert.equal(competing.find(item => item.status === 'rejected').reason.code, '40001');
  assert.equal(accepted.version, 2);
  assert.equal(accepted.actor, author);
  const amendment = makePhoto(1, teammate.user.id, { evidenceHash, clarificationOf: firstBox.id, state: 'captured' });
  const reserved = await b.save('photos', 0, amendment, request());
  await b.upload(reserved.object_path, jpeg, request());
  await b.backed(amendment.id, request());
  const reviewed = await b.save('captures', 2, { ...accepted.body, clarification: [amendment.id] }, request());
  await assert.rejects(c.save('captures', 2, { ...accepted.body, state: 'review' }, request()), { code: '40001' });

  const [one, retry] = await Promise.all([b.commit(firstBox.id, reviewed.version, request()), c.commit(firstBox.id, reviewed.version, request())]);
  assert.equal(one.receipt.movement_id, retry.receipt.movement_id);
  assert.deepEqual(await a.commit(firstBox.id, 1, request()), one);
  const secondReviewed = await a.save('captures', 1, { ...box2, state: 'ready' }, request());
  const two = await a.commit(box2.id, secondReviewed.version, request());
  assert.notEqual(two.movement_id, one.movement_id);
  assert.equal(two.receipt.variant_id, variant);
  assert.equal((await b.byMovement(one.movement_id, request())).id, firstBox.id);
  const trace = await b.trace([product], branch, request());
  assert.ok(trace.some(entry => entry.id === firstBox.id && entry.confirmedBy && entry.clarification[0] === amendment.id));
  const evidenceAudit = await a.audit(firstBox.id, request());
  assert.deepEqual(evidenceAudit.map(item => item.action), ['capture', 'review', 'review', 'confirm']);
  assert.notEqual(evidenceAudit[1].actor, author);
  assert.ok(evidenceAudit.every(item => new Date(item.recorded_at) > new Date(captured)));

  const similar = makePhoto(2, author, { evidenceHash, similarTo: [first.id] });
  const reservedSimilar = await a.save('photos', 0, similar, request());
  const box3 = makeCapture(similar, 1, { state: 'ready' });
  const pending = await a.save('captures', 0, box3, request());
  await assert.rejects(b.commit(box3.id, pending.version, request()), { code: 'P0001' });
  await a.upload(reservedSimilar.object_path, jpeg, request());
  await a.backed(similar.id, request());
  await assert.rejects(b.commit(box3.id, pending.version, request()), { code: '22023' });
  const distinct = await b.save('captures', pending.version, { ...pending.body, reviewReason: 'Caja física distinta cotejada.', physicalDistinct: true }, request());
  await b.commit(box3.id, distinct.version, request());
  const manual = await a.save('captures', 0, makeCapture(null, 1, { state: 'ready' }), request());
  await a.commit(manual.id, manual.version, request());

  const orphan = makePhoto(4, author, { evidenceHash });
  const abandoned = await a.save('photos', 0, orphan, request());
  await a.upload(abandoned.object_path, jpeg, request());
  await a.backed(orphan.id, request());
  const closed = await a.save('sessions', 1, { ...offlineSession, status: 'closed' }, request());
  await assert.rejects(a.save('sessions', closed.version, offlineSession, request()), { code: '42501' });
  const labels = await c.labels(session, request());
  assert.deepEqual(labels.map(entry => [entry.sequence, entry.ordinal, entry.stockQuantity]), [[1, 1, 1], [1, 2, 1], [2, 1, 1], [3, 1, 2]]);
  assert.ok(labels.every(entry => entry.requestedLabels === null && entry.units.length === entry.stockQuantity));
  assert.equal(new Set(labels.flatMap(entry => entry.units.map(unit => unit.id))).size, 5);
  assert.deepEqual((await a.labels(session, request())).map(entry => entry.units), labels.map(entry => entry.units));
  assert.equal(labels.at(-1).photo, null);
  assert.deepEqual(await valid(service.rpc('rastro_scan_orphans', { p_org: org })), []);
  await valid(service.from('rastro_scan_photos').update({ changed_at: '2020-01-01T00:00:00Z' })
    .eq('organization_id', org).in('id', [first.id, amendment.id, orphan.id]));
  await valid(service.from('rastro_scan_storage_rules').upsert({ organization_id: org, retained_days: 7, byte_limit: 2000000 }));
  await assert.rejects(a.save('photos', 0, makePhoto(5, author, { evidenceHash }), request()), { code: '54000' });
  const candidates = await valid(service.rpc('rastro_scan_orphans', { p_org: org }));
  assert.deepEqual(candidates.map(item => item.object_path), [abandoned.object_path]);
  assert.ok((await operator.client.storage.from(EVIDENCE_BUCKET).createSignedUrl(abandoned.object_path, 2)).error);
  assert.deepEqual(await valid(service.rpc('rastro_scan_orphans', { p_org: org })), candidates);
  await valid(service.storage.from(EVIDENCE_BUCKET).remove(candidates.map(item => item.object_path)));
  assert.deepEqual(await valid(service.rpc('rastro_scan_orphans', { p_org: org })), []);
  await valid(service.from('rastro_scan_storage_rules').update({ byte_limit: 268435456 }).eq('organization_id', org));

  assert.deepEqual(await source(viewer).list('captures', request()), []);
  assert.deepEqual(await source(outsider).list('sessions', request()), []);
  assert.deepEqual(await source(outsider).labels(session, request()), []);
  await assert.rejects(source(outsider).commit(firstBox.id, reviewed.version, request()), { code: '42501' });
  assert.ok((await operator.client.from('rastro_scan_captures').update({ version: 999 }).eq('id', firstBox.id)).error);
  assert.ok((await operator.client.rpc('rastro_scan_orphans', { p_org: org })).error);
  for (let index = 0; index < 8; index++) {
    assert.equal(await valid(peer.client.rpc('rastro_scan_ocr_admit', { p_org: org, p_branch: branch })), true);
  }
  assert.equal(await valid(peer.client.rpc('rastro_scan_ocr_admit', { p_org: org, p_branch: branch })), false);
  await valid(service.from('organization_members').update({ role: 'viewer' }).eq('organization_id', org).eq('user_id', teammate.user.id));
  assert.deepEqual(await b.list('photos', request()), []);
  await assert.rejects(b.commit(firstBox.id, reviewed.version, request()), { code: '42501' });
  assert.ok((await teammate.client.storage.from(EVIDENCE_BUCKET).createSignedUrl(backed.object_path, 2)).error);
  assert.equal(await valid(teammate.client.rpc('rastro_scan_ocr_admit', { p_org: org, p_branch: branch })), false);
  const expiryDeadline = Date.now() + 5_000;
  let signedStatus;
  do {
    signedStatus = (await fetch(url.signedUrl)).status;
    if (signedStatus < 400) await new Promise(resolve => setTimeout(resolve, 200));
  } while (signedStatus < 400 && Date.now() < expiryDeadline);
  assert.ok(signedStatus >= 400);
  assert.equal((await a.trace([product], branch, request())).filter(item => item.receipt).length, 4);
  const prior = makeCapture(null, 1, { state: 'confirmed', sequence: 6 });
  const oldIntent = {
    organization: org, branch, product, style: '34', color: 'CAFE', size: '21.5', quantity: prior.quantity,
    session, capture: prior.id, photo: null, fingerprint: null, ordinal: 1, sequence: 6,
    event: prior.eventId, capturedAt: captured, receivedAt: captured, source: 'manual', location: common.location, clarification: [],
  };
  const oldReceipt = await valid(operator.client.rpc('rastro_confirm_scan', { p_intent: oldIntent }));
  const imported = await a.save('captures', 0, prior, request());
  assert.deepEqual(imported.receipt, oldReceipt);
  assert.deepEqual(await a.save('captures', 0, prior, request()), imported);
  assert.equal((await a.audit(prior.id, request()))[0].action, 'import_confirmed');
  console.log('Rastro Cloud HTTP · respaldo, hashes, permisos, Storage, concurrencia, recibos, auditoría y lista de etiquetas, cuota y limpieza verificados.');
  return { organization: org, product, capture: firstBox.id, movement: one.movement_id, sessionAuthor: operator.session, sessionPeer: peer.session };
}
