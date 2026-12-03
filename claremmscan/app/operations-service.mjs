import { PAGE_SIZE } from './operations-domain.mjs';
import { awaitJob, jobService } from './tenant-service.mjs';

export function operationsService(client, context, { storage = globalThis.localStorage, onChange = () => {}, isOnline = () => true,
  readOnly = false } = {}) {
  const org = context.organization.id;
  const queue = context.managed ? jobService(client,org) : null;
  const key = 'rastro-operations-v1:' + JSON.stringify([org, context.user.id]);
  const activeBranch = branch => context.branches.some(item => item.id === branch);
  const scope = (branch, any = true) => {
    if (any && (!branch || branch === 'all')) return context.scoped ? context.branches[0]?.id || null : null;
    if (!activeBranch(branch)) throw Error('Selecciona una sucursal autorizada.');
    return branch;
  };
  const writeBranch = branch => {
    if (readOnly || !context.canOperate || !isOnline()) throw Error('Esta operación requiere conexión y permisos vigentes.');
    return scope(branch, false);
  };
  const requireWorker = () => {
    if (queue && context.workerReady === false) throw Error('El procesador de trabajos aún no está habilitado para el piloto.');
  };
  const read = suffix => {
    try { return JSON.parse(storage?.getItem(key + suffix) || 'null'); } catch { return null; }
  };
  const save = (suffix, value) => value ? storage?.setItem(key + suffix, JSON.stringify(value)) : storage?.removeItem(key + suffix);
  const call = async (name, branch, args, signal) => {
    signal?.throwIfAborted();
    let request = client.rpc('rastro_ops_' + name, { p_org: org, p_branch: branch, ...args });
    if (signal) request = request.abortSignal(signal);
    const { data, error, status } = await request;
    if (error) {
      const timedOut = status === 504 || ['57014', '55P03'].includes(error.code);
      const message = timedOut ? 'El servidor tardó en responder. Si quedó una confirmación pendiente, recupérala con el mismo lote.'
        : error.message || 'No se pudo consultar Operaciones.';
      throw Object.assign(Error(message), { code: error.code });
    }
    return data;
  };

  const pending = () => read(':confirmation');
  let confirming;
  async function recover(signal) {
    if (confirming) return confirming;
    const job = pending();
    if (!job) return null;
    writeBranch(job.branch);
    if (job.action === 'commit') requireWorker();
    const transport = queue && job.action === 'commit'
      ? queue.enqueue(job.jobId,job.branch,'commit',{batch:job.id,reason:job.note},signal).then(state=>awaitJob(queue,state,signal))
      : call(job.action, job.branch, { p_id: job.id, [job.action === 'review' ? 'p_note' : 'p_reason']: job.note }, signal);
    confirming = transport.then(receipt => {
      if (job.action === 'commit' && (receipt?.batch !== job.id || receipt?.branch !== job.branch)) {
        throw Error('El servidor no devolvió un recibo válido. Vuelve a recuperar la operación.');
      }
      if (pending()?.id === job.id) save(':confirmation', null);
      if (job.action === 'commit') onChange(receipt);
      return receipt;
    }).catch(error => {
      if ((error.terminalJob || /^(22|23|40|42501)/.test(error.code || '')) && pending()?.id === job.id) save(':confirmation', null);
      throw error;
    }).finally(() => { confirming = null; });
    return confirming;
  }

  function confirmation(action, branch, id, note, signal) {
    writeBranch(branch);
    if (action === 'commit') requireWorker();
    const job = pending();
    if (job && (job.id !== id || job.branch !== branch || job.note !== note || job.action !== action)) {
      throw Error('Recupera la confirmación pendiente antes de registrar otra.');
    }
    if (!job) save(':confirmation', { action, branch, id, note, jobId: queue && action === 'commit' ? crypto.randomUUID() : null });
    return recover(signal);
  }

  const pageArgs = (cursor, limit) => ({ p_before: cursor?.at ?? null, p_id: cursor?.id ?? null, p_limit: limit });
  return {
    pending, recover,
    async prepare(branch, meta, rows, signal) {
      writeBranch(branch);
      requireWorker();
      const fingerprint = JSON.stringify([branch, meta]);
      const old = read(':preview');
      const id = old?.fingerprint === fingerprint ? old.id : crypto.randomUUID();
      save(':preview', { fingerprint, id, branch });
      let batch;
      try {
        batch = queue ? await awaitJob(queue,await queue.enqueue(id,branch,'prepare',{meta,rows},signal),signal)
          : await call('prepare', branch, { p_id: id, p_meta: meta, p_rows: rows }, signal);
      } catch (error) {
        if (error.terminalJob && read(':preview')?.id===id) save(':preview',null);
        throw error;
      }
      if (batch?.id !== id || batch?.branch_id !== branch) throw Error('No se recibió una vista previa válida.');
      if (read(':preview')?.id === id) save(':preview', null);
      return batch;
    },
    commit: (branch, id, note, signal) => confirmation('commit', branch, id, note, signal),
    review: (branch, id, note, signal) => confirmation('review', branch, id, note, signal),
    movements: (branch, filters, cursor, signal, limit = PAGE_SIZE) => call('movements', scope(branch),
      { p_filters: filters, ...pageArgs(cursor, limit) }, signal),
    batches: (kind, branch, cursor, signal, limit = PAGE_SIZE) => call('batches', scope(branch),
      { p_kind: kind, ...pageArgs(cursor, limit) }, signal),
    batch: (branch, id, signal) => call('batch', scope(branch), { p_id: id }, signal),
    lines: (branch, id, cursor, signal, limit = PAGE_SIZE) => call('lines', scope(branch),
      { p_id: id, p_after: cursor?.position || 0, p_limit: limit }, signal),
    stock: (branch, cursor, signal, limit = PAGE_SIZE, pendingOnly = false) => call('stock', scope(branch, false),
      { p_after: cursor?.product ?? null, p_size: cursor?.size ?? null, p_limit: limit, p_pending: pendingOnly }, signal),
    ...(!context.scoped && !context.managed && {
      async stockRecords(ids, signal) {
        const keys = [...new Set(ids)];
        const pages = [];
        for (let offset = 0; offset < keys.length; offset += 80) {
          signal.throwIfAborted();
          const { data, error } = await client.from('products')
            .select('id,estilo,color,precio,marca,proveedor,temporada,sublinea,departamento,clasificacion,linea,corrida,acabado,suela,plantilla,tacon,forro,catalogo,status,observaciones,costo')
            .eq('organization_id', org).eq('activo', true).in('id', keys.slice(offset, offset + 80)).abortSignal(signal);
          if (error) throw Error(error.message);
          pages.push(...data);
        }
        if (pages.length !== keys.length) throw Error('El catálogo cambió mientras se consultaba el reporte. Vuelve a descargarlo.');
        return pages;
      },
    }),
    registry: (branch, cursor, signal, limit = PAGE_SIZE) => call('registry', scope(branch, false),
      { p_after: cursor?.product ?? null, p_size: cursor?.size ?? null, p_limit: limit }, signal),
  };
}

export async function collectPages(query, cursor, signal, limit = 400) {
  const result = [];
  let after;
  while (true) {
    signal?.throwIfAborted();
    const page = await query(after, limit);
    result.push(...page);
    if (page.length < limit) return result;
    after = cursor(page.at(-1));
  }
}
