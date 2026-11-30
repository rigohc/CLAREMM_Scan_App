import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { loadContext } from '../app/data.mjs';
import { createInventoryRepository, supabaseInventorySource } from '../app/inventory-repository.mjs';
import { scanCloudSource } from '../app/scan-cloud.mjs';
import { labelSource } from '../app/labels-repository.mjs';
import { templates } from '../app/labels-domain.mjs';

const signal = () => AbortSignal.timeout(25_000);
const rpc = (account, org, branch, command, event = randomUUID()) => account.client.rpc('rastro_label_command',
  { p_org: org, p_branch: branch, p_id: event, p_command: command });
const unitsOf = data => data.map(row => row.id);

export async function labelsTests({ service, operator, viewer, outsider, valid, user, org, branch, product, fixture }) {
  const context = await loadContext(operator.client, operator.session);
  const repo = createInventoryRepository({ source: supabaseInventorySource(operator.client, context), context, isOnline: () => true });
  const storage = new Map();
  const outbox = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) };
  const labels = labelSource(operator.client, context, repo, { storage: outbox });
  const [session] = await labels.sessions(branch, signal());
  const route = await labels.route(session.id, branch, signal());
  assert.ok(route.length >= 5);
  assert.deepEqual(route.slice(0, 3).map(row => [row.sequence, row.boxOrdinal, row.unitOrdinal]), [[1,1,1],[1,2,1],[2,1,1]]);
  assert.equal(route[0].snapshot.style, '000034');
  assert.equal(route[0].snapshot.sku, '');
  assert.notEqual(route[0].id, route[1].id);
  assert.equal(route[0].snapshot.color, route[1].snapshot.color);

  const levels = async () => valid(service.from('inventory_levels').select('quantity,variant_id').eq('branch_id', branch).order('variant_id'));
  const movements = async () => valid(service.from('inventory_movements_relational').select('id,quantity').eq('branch_id', branch).order('id'));
  const original = await Promise.all([levels(), movements()]);
  const template = { ...templates[1], name: 'Recorrido de prueba' };
  const templateId = randomUUID();
  assert.equal((await labels.command(branch, { action: 'template', templateId, version: 0, template }, signal())).version, 1);
  assert.equal((await labels.templates(branch, signal()))[0].template.name, 'Recorrido de prueba');
  assert.equal((await rpc(operator, org, branch, { action: 'template', templateId, version: 0, template })).error.code, '40001');

  const selected = unitsOf(route.slice(0, 2));
  const batchID = randomUUID();
  const event = randomUUID();
  const initial = { action: 'create', batch: batchID, session: session.id, kind: 'initial', template, units: selected, order: 'physical' };
  assert.equal((await rpc(operator, org, branch, { ...initial, units: [selected[0], selected[0]] })).error.code, '22023');
  assert.equal((await rpc(operator, org, branch, { ...initial, units: [randomUUID() + '/1'] })).error.code, '22023');
  const receipt = await valid(rpc(operator, org, branch, initial, event));
  assert.equal(receipt.count, 2);
  const key = 'rastro-label-pending-v1:' + JSON.stringify([org, operator.user.id]);
  storage.set(key, JSON.stringify({ id: event, branch, command: initial }));
  assert.deepEqual(await labels.retry(signal()), receipt);
  assert.equal(labels.pending(), null);
  assert.equal((await rpc(operator, org, branch, { ...initial, order: 'room' }, event)).error.code, '22023');

  let batch = await labels.batch(batchID, branch, signal());
  assert.deepEqual(batch.items.map(item => [item.id, item.state, item.position]), selected.map((id, i) => [id,'generated',i+1]));
  assert.notEqual(batch.items[0].code, batch.items[1].code);
  assert.equal((await labels.lookup(batch.items[0].code, branch, signal())).id, selected[0]);
  assert.equal((await rpc(operator, org, branch, { ...initial, batch: randomUUID() })).error.code, '23505');
  async function apply(action, opts = {}) {
    const result = await labels.command(branch, { action, batch: batch.id, version: batch.version, ...opts }, signal());
    batch = await labels.batch(batch.id, branch, signal());
    return result;
  }
  assert.equal((await rpc(operator, org, branch, { action:'place', batch:batchID,version:1,units:selected })).error.code, '40001');
  await apply('send');
  assert.ok(batch.items.every(item => item.state === 'sent' && item.attempt === 1));
  await apply('fail', { units: [selected[0]], note: 'Fallo simulado' });
  await apply('cancel', { units: [selected[1]], note: 'Diálogo cancelado por operador' });
  await apply('send', { units: [selected[0]] });
  assert.equal(batch.items[0].attempt, 2);
  await apply('print');
  await apply('place');
  await apply('incident', { units: [selected[0]], note: 'Verificación del recorrido' });
  assert.equal(batch.items[0].state, 'placed');
  assert.equal(batch.items[1].state, 'cancelled');
  assert.deepEqual(batch.events.filter(event => event.action === 'send').map(item => item.result.state), ['sent','sent']);

  const reprintId = randomUUID();
  const reprint = { ...initial, batch: reprintId, kind: 'reprint', reason: 'damaged', units: [selected[0]] };
  assert.equal((await rpc(operator, org, branch, { ...reprint, reason: 'other' })).error.code, '22023');
  await valid(rpc(operator, org, branch, reprint));
  const replaced = await labels.batch(reprintId, branch, signal());
  assert.equal(replaced.items[0].code, batch.items[0].code);
  assert.equal((await labels.batch(batchID, branch, signal())).items[0].state, 'placed');

  const fake = await user('etiquetas-concurrencia');
  await valid(service.from('organization_members').insert({ organization_id: org, user_id: fake.user.id, role: 'operator' }));
  const rival = { ...initial, units: [route[3].id] };
  const concurrent = await Promise.all([
    rpc(operator, org, branch, { ...rival, batch: randomUUID() }), rpc(fake, org, branch, { ...rival, batch: randomUUID() }),
  ]);
  assert.equal(concurrent.filter(response => !response.error).length, 1);
  assert.equal(concurrent.find(response => response.error).error.code, '23505');
  await valid(service.from('organization_members').update({ role: 'viewer' }).eq('organization_id', org).eq('user_id', fake.user.id));
  for (const account of [viewer, outsider, fake]) {
    assert.deepEqual(await valid(account.client.from('rastro_label_items').select('unit_id').eq('organization_id', org)), []);
    assert.equal((await rpc(account, org, branch, { action:'send',batch:reprintId,version:1 })).error.code, '42501');
    assert.equal((await account.client.rpc('rastro_label_batch_page', { p_org: org, p_branch: branch,
      p_batch: reprintId, p_after: 0, p_limit: 800 })).error.code, '42501');
  }
  assert.ok((await operator.client.from('rastro_label_items').update({ state: 'placed' }).eq('unit_id', selected[0])).error);

  const [originalProduct] = await valid(service.from('products').select('estilo,precio').eq('id', product));
  await valid(service.from('products').update({ precio: 799 }).eq('id', product));
  let changed = await labels.batch(reprintId, branch, signal());
  assert.equal(changed.drift[0].previous.price, originalProduct.precio);
  assert.equal(changed.drift[0].current_data.price, 799);
  assert.equal((await rpc(operator, org, branch, { action:'send',batch:reprintId,version:1 })).error.code, '40001');
  await valid(service.from('products').update({ estilo: '005040' }).eq('id', product));
  changed = await labels.batch(reprintId, branch, signal());
  assert.equal(changed.drift[0].current_data.style, '005040');
  const updated = randomUUID();
  await valid(rpc(operator, org, branch, { ...reprint, batch: updated, reason: 'product' }));
  const refreshed = await labels.batch(updated, branch, signal());
  assert.equal(refreshed.items[0].snapshot.style, '005040');
  assert.equal(refreshed.items[0].snapshot.price, 799);
  assert.equal((await labels.batch(batchID, branch, signal())).items[0].snapshot.style, '000034');
  await valid(service.from('products').update(originalProduct).eq('id', product));
  assert.deepEqual(await Promise.all([levels(), movements()]), original);

  if (process.env.RASTRO_TEST_LABEL_SCALE === '1') {
    const cloud = scanCloudSource(operator.client, context);
    const samples = [];
    const capturedAt = '2026-11-28T23:00:00Z';
    for (const count of [100, 1000, 5000]) {
      const sessionId = randomUUID();
      const location = { room: 'Medición sintética', zone: 'A', shelf: '01' };
      const common = { organization: org, branch, actor: operator.user.id, location };
      await cloud.save('sessions', 0, { ...common, id: sessionId, status: 'closed',
        sequence: count / 100, startedAt: capturedAt, updatedAt: capturedAt }, signal());
      const ids = [];
      for (let offset = 0; offset < count / 100; offset += 5) {
        for (const capture of await Promise.all(Array.from({ length: Math.min(5, count / 100 - offset) }, async (_, i) => {
          const id = randomUUID();
          const reading = { style: originalProduct.estilo, color: 'CAFÉ', size: '21.5' };
          const saved = await cloud.save('captures', 0, { ...common, id,
            eventId: randomUUID(), sessionId, photoId: null, fingerprint: null, sequence: offset + i + 1, ordinal: 1,
            source: 'manual', capturedAt, receivedAt: capturedAt, reading, original: reading, clarification: [], quantity: 100,
            candidate: product, state: 'ready', candidates: [] }, signal());
          await cloud.commit(id, saved.version, signal());
          return id;
        }))) ids.push(capture);
      }
      const seed = await Promise.all([levels(), movements()]);
      const start = performance.now();
      const created = await labels.command(branch, { ...initial, batch: randomUUID(), session: sessionId,
        units: ids.flatMap(id => Array.from({ length: 100 }, (_, index) => id + '/' + (index + 1))) }, signal());
      const createMs = Math.round(performance.now() - start);
      const load = performance.now();
      const detail = await labels.batch(created.batch, branch, signal());
      const readMs = Math.round(performance.now() - load);
      assert.equal(detail.items.length, count);
      assert.equal(detail.items[0].position, 1);
      assert.equal(detail.items.at(-1).position, count);
      assert.equal(new Set(detail.items.map(item => item.code)).size, count);
      assert.deepEqual(await Promise.all([levels(), movements()]), seed);
      samples.push({ count, createMs, readMs });
      console.log(JSON.stringify(samples.at(-1)));
    }
    console.log(JSON.stringify({ labelDatabase: samples, stockUnchanged: true }));
  }

  console.log(JSON.stringify({ labelsHttp: 'Storage de lotes, recibo, orden, reimpresión, concurrencia, RLS, corrección y precio verificados',
    stockUnchanged: true, initialUnits: route.length, capture: fixture.capture }));
  repo.close();
  return { labelSession: session.id, labelBranch: branch, initialAvailable: route.length - 3 };
}
