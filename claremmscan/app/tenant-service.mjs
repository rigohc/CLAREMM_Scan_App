export const roleNames = { admin: 'Administración', editor: 'Edición', operator: 'Operación', viewer: 'Consulta' };
export const currencies = ['MXN', 'USD', 'EUR', 'CAD', 'COP', 'ARS', 'CLP', 'PEN', 'BRL', 'GBP'];
export const businessTypes = { calzado: 'Calzado', comercio: 'Comercio', almacen: 'Almacén' };

export async function tenantRpc(client, name, args, signal) {
  signal?.throwIfAborted();
  const query = client.rpc(name,args);
  const { data,error } = await (signal ? query.abortSignal(signal) : query);
  if (error) throw Object.assign(Error(error.message || 'No se pudo consultar la empresa.'),{ code:error.code });
  return data;
}

export function selectTenant(organizations, explicit, legacy) {
  if (explicit) return organizations.find(item => item.id === explicit) || null;
  const active = organizations.filter(item => item.active);
  const defaults = active.filter(item => item.default);
  return defaults.length === 1 ? defaults[0] : active.find(item => item.id === legacy) || (active.length === 1 ? active[0] : null);
}

export function jobService(client, organization) {
  const request = (name,args,signal) => tenantRpc(client,'rastro_job_'+name,{p_org:organization,...args},signal);
  return {
    enqueue: (id,branch,kind,payload,signal) => request('enqueue',{p_id:id,p_branch:branch,p_kind:kind,p_payload:payload},signal),
    list: signal => request('state',{p_id:null},signal),
    one: (id,signal) => request('state',{p_id:id},signal).then(rows=>rows[0] || null),
    cancel: (id,signal) => request('cancel',{p_id:id},signal),
    report: (id,after,signal) => request('report',{p_id:id,p_after:after},signal),
  };
}

export async function awaitJob(service, initial, signal) {
  let job = initial;
  for (;;) {
    signal?.throwIfAborted();
    if (job?.state === 'completed') return job.result;
    if (!job || ['failed','review','canceled'].includes(job.state)) {
      const code = job?.error || (job?.state === 'canceled' ? '22023' : '42501');
      throw Object.assign(Error(code === '40001' ? 'Cambió el saldo. Prepara una vista previa nueva.' :
        'El trabajo requiere atención. Consulta su estado en Trabajos.'),{code,terminalJob:true});
    }
    await new Promise(resolve=>setTimeout(resolve,1400));
    job = await service.one(job.id,signal);
  }
}
