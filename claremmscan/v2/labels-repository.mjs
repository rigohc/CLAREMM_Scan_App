import { scanCloudSource } from './scan-cloud.mjs';
import { flattenLabels } from './labels-domain.mjs';

function unwrap({ data, error }) {
  if (error) throw Object.assign(Error(error.message || 'No se pudo consultar Etiquetas.'), { code: error.code });
  return data;
}

const shape = row => ({
  id: row.unit_id, code: row.code, batch: row.batch_id, position: row.position,
  state: row.state, attempt: row.attempt, note: row.note, changedAt: row.changed_at, snapshot: row.snapshot,
  location: row.snapshot.location, capturedAt: row.snapshot.capturedAt, session: row.snapshot.session, photo: row.snapshot.photo,
  capture: row.snapshot.capture, sequence: row.snapshot.sequence, boxOrdinal: row.snapshot.boxOrdinal,
});

export function labelSource(client, context, repository, options = {}) {
  const storage = options.storage ?? globalThis.localStorage;
  const cloud = scanCloudSource(client, context);
  const org = context.organization.id;
  const key = 'rastro-label-pending-v1:' + JSON.stringify([org, context.user.id]);
  const table = (kind, columns = '*') => client.from('rastro_label_' + kind).select(columns).eq('organization_id', org);
  const request = (name, args, signal) => client.rpc(name, args).abortSignal(signal).then(unwrap);
  const found = (query, signal) => query.limit(1).abortSignal(signal).then(unwrap).then(rows => rows[0] || null);
  async function gather(load, expected) {
    const size = 800;
    const pageAt = offset => load(offset, size);
    const rows = [];
    if (expected !== undefined) {
      const offsets = Array.from({ length: Math.ceil(expected / size) }, (_, index) => index * size);
      for (let first = 0; first < offsets.length; first += 3) {
        const group = await Promise.all(offsets.slice(first, first + 3).map(pageAt));
        rows.push(...group.flat());
      }
      if (rows.length !== expected) throw Error('No se pudo recuperar el lote completo.');
      return rows;
    }
    for (let offset = 0; ; offset += size) {
      const page = await pageAt(offset);
      rows.push(...page);
      if (page.length < size) return rows;
    }
  }
  const pages = (query, signal) => gather(async (offset, size) =>
    unwrap(await query().range(offset, offset + size - 1).abortSignal(signal)));
  const pending = () => {
    try { return JSON.parse(storage?.getItem(key) || 'null'); } catch { return null; }
  };
  function persist(command) {
    if (command) storage?.setItem(key, JSON.stringify(command));
    else storage?.removeItem(key);
  }
  let inflight = false;
  async function replay(saved, signal) {
    if (inflight) throw Error('La operación anterior sigue en curso.');
    inflight = true;
    try {
      const result = await request('rastro_label_command', { p_org: org, p_branch: saved.branch, p_id: saved.id, p_command: saved.command }, signal);
      if (pending()?.id === saved.id) persist(null);
      return result;
    } catch (error) {
      if (/^(?:22|23|40|42501)/.test(error.code || '') && pending()?.id === saved.id) persist(null);
      throw error;
    } finally { inflight = false; }
  }
  return {
    canWrite: true, pending,
    async command(branch, command, signal) {
      if (pending()) throw Error('Recupera la operación pendiente antes de enviar otra.');
      const saved = { id: crypto.randomUUID(), branch, command };
      persist(saved);
      return replay(saved, signal);
    },
    retry(signal) {
      const saved = pending();
      if (!saved) return null;
      return replay(saved, signal);
    },
    async sessions(branch, signal) {
      const records = await cloud.list('sessions', signal);
      return records.filter(record => record.branch_id === branch).sort((a, b) => b.received_at.localeCompare(a.received_at));
    },
    async route(session, branch, signal) {
      const [lines, tracked] = await Promise.all([
        cloud.labels(session, signal),
        gather((offset, limit) => request('rastro_label_route_page', {
          p_org: org, p_branch: branch, p_session: session, p_skip: offset, p_limit: limit,
        }, signal)),
      ]);
      const visible = lines.filter(line => line.branch === branch);
      const facts = await repository.labelFacts(visible.map(line => line.product), signal);
      return flattenLabels(visible, facts, new Map(tracked.map(unit => [unit.id, unit])),context.organization.currency);
    },
    templates: (branch, signal) => pages(() => table('templates').eq('branch_id', branch).order('id'), signal),
    batches: (branch, session, signal) => pages(() => table('batches').eq('branch_id', branch).eq('session_id', session)
      .order('created_at', { ascending: false }).order('id'), signal),
    async batch(id, branch, signal) {
      const record = await found(table('batches').eq('branch_id', branch).eq('id', id), signal);
      if (!record) throw Error('El lote no está disponible para esta sucursal.');
      const [items, events, drift] = await Promise.all([
        gather((offset, limit) => request('rastro_label_batch_page', {
          p_org: org, p_branch: branch, p_batch: id, p_after: offset, p_limit: limit,
        }, signal), record.item_count),
        pages(() => table('events', 'id,actor,action,note,result,recorded_at').eq('branch_id', branch).eq('batch_id', id)
          .order('recorded_at', { ascending: false }).order('id'), signal),
        pages(() => client.rpc('rastro_label_drift', { p_org: org, p_branch: branch, p_batch: id }).order('unit_id'), signal),
      ]);
      return { ...record, items: items.map(shape), events, drift };
    },
    async lookup(code, branch, signal) {
      return found(table('units', 'id,code,latest_batch,rastro_scan_captures!inner(session_id)')
        .eq('code', code).eq('branch_id', branch), signal);
    },
    evidence: (id, signal) => cloud.photoForTrace(id, signal),
  };
}

const demoSnapshot = [
  ['COS901', 'NEGRO', 'COSHI-COSHI', '17.5', 629, '1', 'A1'],
  ['COS901', 'NEGRO', 'COSHI-COSHI', '17.5', 629, '1', 'A1'],
  ['000034', 'CAFÉ', 'PIRMA', '24.0', 849, '1', 'A2'],
  ['435501', 'NEGRO', 'COQUETA', '20.5', 599, '2', 'B1'],
  ['MIR808', 'ROJO', 'MIRLO', '15.5', 549, '2', 'B1'],
];
export function demoLabelSource() {
  const captures = demoSnapshot.map(([style, color, brand, size, price, room, shelf], index) => ({
    id: 'demo-unit-' + (index + 1), code: 'R00000000' + (index + 1), capture: 'demo-capture-' + (index + 1),
    session: 'demo-walk', sequence: 1 + Math.floor(index / 2), boxOrdinal: 1 + index % 2, unitOrdinal: 1,
    capturedAt: '2026-11-28T16:' + (14 + index) + ':00-06:00', location: { room, zone: 'Calzado', shelf },
    photo: null, valid: true, state: ['generated','generated','printed','available','placed'][index],
    snapshot: { style, color, brand, size, price, branchName: 'Juárez' },
  }));
  return {
    canWrite: false, pending: () => null, evidence: async () => null, templates: async () => [],
    sessions: async branch => [{ id: 'demo-walk', branch_id: branch, received_at: '2026-11-28T16:00:00-06:00', body: { location: { room: '1' } } }],
    route: async () => captures, batches: async () => [], lookup: async () => null,
  };
}
