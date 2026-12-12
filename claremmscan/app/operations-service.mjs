import { PAGE_SIZE } from './operations-domain.mjs';
import { dynamicSizeKey } from './size-runs.mjs';
import { awaitJob, jobService } from './tenant-service.mjs';

const costsById = (rows,costs) => {
  const keys=new Map((costs || []).map(row => [row.id,row.costo]));
  for (const row of rows) if (keys.has(row.id)) row.costo=keys.get(row.id);
};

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
      throw Object.assign(Error(message), { code: error.code, status, remote: true });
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
  async function readPages(build, signal) {
    const records = [];
    for (let offset = 0; ; offset += 400) {
      const { data, error } = await build().range(offset, offset + 399).abortSignal(signal);
      if (error) throw Object.assign(Error(error.message), { code: error.code, remote: true });
      records.push(...data);
      if (data.length < 400) return records;
    }
  }
  function dayFilter(date) {
    const start = date + 'T00:00:00-06:00';
    const end = new Date(Math.min(Date.now(), Date.parse(start) + 86_400_000)).toISOString();
    return query => query.eq('organization_id', org).gte('created_at', start).lt('created_at', end);
  }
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
      async dailyStock(branch, date, signal) {
        const selected = scope(branch, false);
        const filter = dayFilter(date);
        const movements = await readPages(() => filter(client.from('inventory_movements_relational')
          .select('quantity,product_variants!inner(product_id,size,products!inner(product_type))'))
          .eq('branch_id', selected).eq('reason', 'Captura scanner · Rastro').gt('quantity', 0).order('created_at').order('id'), signal);
        return movements.map(({ quantity, product_variants: variant }) => ({
          product: variant.product_id, size: dynamicSizeKey(variant.size), pairs: quantity,
          unit: variant.products.product_type === 'calzado' ? 'par' : 'pieza',
        }));
      },
      async physicalReport(branch, cursor, signal, limit) {
        const { data, error } = await client.rpc('rastro_physical_report',
          { p_org: org, p_branch: scope(branch, false), p_after: cursor ?? null, p_limit: limit }).abortSignal(signal);
        if (error) throw Object.assign(Error(error.message), { code: error.code, remote: true });
        return data;
      },
      async dailyPhotos(date, signal) {
        const filter = dayFilter(date);
        const events = await readPages(() => filter(client.from('rastro_catalog_events').select('request'))
          .eq('event_type','ImageAttached').order('created_at', { ascending:false }).order('event_id'), signal);
        const files = Object.create(null);
        const presentations = new Set();
        for (const { request } of events) {
          if (request.imageScope === 'presentation') {
            if (presentations.has(request.productId)) continue;
            presentations.add(request.productId);
          }
          const path = request.value;
          const name = typeof path === 'string' && path.startsWith(org + '/products/') && path.split('/').at(-1);
          if (!name || !/^[A-Z0-9-]+\.png$/.test(name) || files[name]) continue;
          signal.throwIfAborted();
          const { data, error } = await client.storage.from('product-images').download(path);
          if (error || !data) throw Error('No se pudo descargar ' + name + '.');
          files[name] = new Uint8Array(await data.arrayBuffer());
        }
        return files;
      },
      async stockRecords(ids, signal, { includeInactive = false } = {}) {
        const keys = [...new Set(ids)];
        const pages = [];
        for (let offset = 0; offset < keys.length; offset += 80) {
          signal.throwIfAborted();
          const query = client.from('products')
            .select('id,estilo,color,precio,marca,proveedor,temporada,sublinea,departamento,clasificacion,linea,corrida,acabado,suela,plantilla,tacon,forro,catalogo,status,observaciones')
            .eq('organization_id', org).in('id', keys.slice(offset, offset + 80));
          const { data, error } = await (includeInactive ? query : query.eq('activo', true)).abortSignal(signal);
          if (error) throw Object.assign(Error(error.message), { code: error.code, remote: true });
          if (context.role === 'admin' && data.length) {
            const { data: costs, error: costError } = await client.rpc('rastro_catalog_costs', {
              p_org:org,p_ids:data.map(row => row.id),
            }).abortSignal(signal);
            if (costError && !['PGRST202','42883'].includes(costError.code)) throw Object.assign(Error(costError.message),{ code:costError.code,remote:true });
            if (costError) {
              const legacy = await client.from('products').select('id,costo').eq('organization_id',org).in('id',data.map(row => row.id)).abortSignal(signal);
              if (legacy.error) throw Object.assign(Error(legacy.error.message),{ code:legacy.error.code,remote:true });
              costsById(data,legacy.data);
            } else costsById(data,costs);
          }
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
