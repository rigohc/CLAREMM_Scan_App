import { h, replaceContents, Button, Select, Input, PageHeader, EmptyState, StatusBadge, ConfirmDialog } from './components.mjs';
import { businessTypes, currencies, jobService, roleNames, tenantRpc } from './tenant-service.mjs';
import { downloadReport, operationsFiles } from './operations-files.mjs';
import { collectPages } from './operations-service.mjs';

const values = record => Object.entries(record).map(([id,name])=>({id,name}));
const states = {queued:'Pendiente',running:'En ejecución',completed:'Completado',failed:'Fallido',canceled:'Cancelado',review:'Requiere revisión'};
const kinds = {prepare:'Validación de archivo',commit:'Confirmación de existencias',stock_report:'Reporte de existencias'};
const number = new Intl.NumberFormat('es-MX');
const field = (name,label,value='',options) => ({name,label,value,options});
const branchesFor = context => [{id:'',name:'Selecciona una sucursal'},...context.branches];

export function tenantChooser(context, onSelect, id = 'tenant-picker') {
  return Select({id,label:'Empresa',current:context.selection || context.organization?.id || '',
    values:[{id:'',name:'Selecciona una empresa'},...(context.organizations || []).map(item=>({
      id:item.id,name:item.name+(item.active === false ? ' · Suspendida' : ''),
    }))],onChange:value=>{if(value) onSelect(value);}});
}

export function createTenantView({client,demoSource,context,onSelect,refresh}) {
  const element=h('div',{class:'module-page tenant-page'});
  const life=new AbortController();
  const files=operationsFiles();
  const ref=context.organization?.id;
  const queue=demoSource?.queue || (ref ? jobService(client,ref) : null);
  const request=demoSource?.request || ((name,args={},signal)=>tenantRpc(client,'rastro_'+name,args,signal));
  let view, current, details, list=[], platform=[], platformCursor, stock=[], cursor, query='', queryStyle=null;
  let busy=false, message='', error='', invitation='', loadedScope, activeRequest;
  const formatDate=new Intl.DateTimeFormat('es-MX',{dateStyle:'medium',timeStyle:'short',
    timeZone:context.organization?.timezone || 'America/Mexico_City'});
  const date=value=>value ? formatDate.format(new Date(value)) : '—';
  const isAdmin=context.managed && context.role==='admin' && !context.scoped;
  const editAdmin=isAdmin && !context.demo;
  const ownBranch=()=>view.branch==='all' ? context.branches[0]?.id : view.branch;
  const signal=()=>AbortSignal.any([life.signal,AbortSignal.timeout(90_000)]);

  async function run(task, success='') {
    if (busy || !view?.online || life.signal.aborted) return;
    const controller=new AbortController();
    activeRequest=controller;
    busy=true; error=''; message=''; render();
    const guard=AbortSignal.any([signal(),controller.signal]);
    try { await task(guard); guard.throwIfAborted(); message=success; }
    catch (failure) { if (!life.signal.aborted&&!controller.signal.aborted) error=failure.message; }
    finally { if(activeRequest===controller) { activeRequest=null;busy=false;render(); } }
  }
  function form(prefix,fields,onSubmit,label='Guardar') {
    const draft=Object.fromEntries(fields.map(item=>[item.name,item.value]));
    return h('form',{class:'tenant-form','data-release-form':true,onsubmit:event=>{
      event.preventDefault();
      if (!busy) void onSubmit(draft);
    }},h('div',{class:'tenant-fields'},fields.map(item=>item.options ? Select({id:prefix+'-'+item.name,label:item.label,
      current:item.value,values:item.options,disabled:busy||!view.online,onChange:value=>{draft[item.name]=value;}})
      : Input({id:prefix+'-'+item.name,label:item.label,value:item.value,disabled:busy||!view.online,onInput:value=>{draft[item.name]=value;}}))),
    h('button',{type:'submit',class:'button button--primary',disabled:busy||!view.online},label));
  }
  const panel=(title,...content)=>h('section',{class:'panel tenant-panel'},h('h2',{},title),content);
  const items=(records,each,empty)=>records?.length ? h('ul',{class:'tenant-list'},records.map(each)) : h('p',{class:'tenant-muted'},empty);
  function identity() {
    return panel('Empresa activa',tenantChooser(context,onSelect), context.suspended && h('p',{role:'status'},'La empresa está suspendida. Selecciona otra para continuar.'),
      ref && !context.demo && Button({label:'Guardar como predeterminada',disabled:busy||!view.online,onClick:()=>run(sig=>
        request('tenant_default',{p_org:ref},sig),'Preferencia actualizada.')}));
  }
  function onboarding() {
    return [
      context.mayCreate && panel('Alta autorizada',form('tenant-create',[
        field('name','Nombre comercial'),field('currency','Moneda','MXN',currencies.map(id=>({id,name:id}))),
        field('timezone','Zona horaria','America/Mexico_City'),field('business','Tipo de negocio','calzado',values(businessTypes)),
        field('branch','Sucursal inicial'),
      ],draft=>run(async sig=>{
        const key='rastro-onboarding:'+context.user.id;
        const saved=JSON.parse(sessionStorage.getItem(key)||'null');
        const fingerprint=JSON.stringify(draft);
        const id=saved?.fingerprint===fingerprint ? saved.id : crypto.randomUUID();
        sessionStorage.setItem(key,JSON.stringify({id,fingerprint}));
        const org=await request('tenant_create',{p_id:id,p_profile:draft},sig);
        sessionStorage.removeItem(key);
        onSelect(org);
      }),'Crear empresa')),
      panel('Invitación',form('tenant-accept',[field('code','Código de invitación')],draft=>run(async sig=>{
        const org=await request('tenant_accept',{p_code:draft.code.trim()},sig);
        onSelect(org);
      }),'Aceptar invitación')),
    ];
  }
  const reloadDetails=sig=>request('tenant_details',{p_org:ref},sig).then(value=>{details=value;});
  const mutate=(action,draft,sig)=>request('tenant_change',{p_org:ref,p_action:action,p_value:draft},sig);
  const submit=(action,transform=value=>value)=>draft=>run(async sig=>{
    const result=await mutate(action,transform(draft),sig);
    if (result?.code) invitation=result.code;
    await reloadDetails(sig);
    if (['branch','branch_name','profile','policy'].includes(action)) refresh();
  },'Configuración guardada.');
  function memberEdit(member) {
    const assigned=member.branches || (member.branch ? [member.branch] : []);
    const fields=[field('role','Rol',member.role,values(roleNames)),
      field('scope','Alcance',assigned.length ? 'branches' : 'whole',values({branches:'Sucursales seleccionadas',whole:'Toda la empresa'})),
      ...context.branches.map(branch=>field(branch.id,branch.name,assigned.includes(branch.id)?'yes':'no',values({yes:'Asignada',no:'Sin acceso'})))];
    return h('details',{},h('summary',{},'Cambiar acceso'),form('member-'+member.actor,fields,draft=>run(async sig=>{
      const whole=draft.scope==='whole';
      await request('tenant_member_branches',{p_org:ref,p_actor:member.actor,p_role:draft.role,p_whole:whole,
        p_branches:whole ? [] : context.branches.filter(branch=>draft[branch.id]==='yes').map(branch=>branch.id)},sig);
      await reloadDetails(sig);
    },'Acceso actualizado.')),
    Button({label:'Revocar acceso',onClick:()=>ConfirmDialog({title:'Revocar membresía',description:member.email,confirmLabel:'Revocar',
      destructive:true,onConfirm:()=>submit('remove_member')({actor:member.actor})})}));
  }
  function company() {
    if (!details) return null;
    const { profile,plan,usage,members,locations,invites,audit,evidenceBytes }=details;
    const info=panel('Perfil empresarial',h('p',{},profile.name,' · ',profile.currency,' · ',profile.timezone),
      editAdmin && form('tenant-profile',[field('name','Nombre comercial',profile.name),
        field('currency','Moneda',profile.currency,currencies.map(id=>({id,name:id}))),
        field('timezone','Zona horaria',profile.timezone),field('business','Tipo de negocio',profile.business,values(businessTypes)),
        field('attributes','Atributos disponibles',profile.attributes.join(', '))],
      submit('profile',draft=>({...draft,attributes:draft.attributes.split(',').map(item=>item.trim()).filter(Boolean)}))));
    const branches=panel('Sucursales',items(context.branches,branch=>h('li',{},h('strong',{},branch.name),
      h('small',{},branch.code),editAdmin && h('details',{},h('summary',{},'Editar nombre'),form('branch-'+branch.id,[
        field('name','Nombre',branch.name)],submit('branch_name',draft=>({...draft,branch:branch.id}))))),'Sin sucursales activas.'),
      editAdmin && form('branch',[field('name','Nombre'),field('code','Código')],submit('branch'),'Agregar sucursal'));
    const storage=panel('Ubicaciones',items(locations,item=>h('li',{},[item.room,item.zone,item.shelf].filter(Boolean).join(' · '),
      h('small',{},context.branches.find(branch=>branch.id===item.branch_id)?.name)),'Sin ubicaciones registradas.'),
      editAdmin && form('location',[field('branch','Sucursal','',branchesFor(context)),field('room','Cuarto'),field('zone','Zona'),field('shelf','Estante')],
      submit('location',draft=>({...draft,branch:draft.branch||null})),'Agregar ubicación'));
    const usagePanel=plan && panel('Plan y consumo',h('p',{},plan.name,' · ',profile.subscription),
      h('dl',{class:'tenant-stats'},[
        ['Sucursales',context.branches.length,plan.branches],['Usuarios',members?.length,plan.seats],
        ['Trabajos',usage?.job||0,plan.jobs],['OCR remoto',usage?.ocr||0,plan.ocr],['Capturas',usage?.capture||0,plan.captures],
        ['Evidencia (bytes)',evidenceBytes,plan.storage_bytes],
      ].map(([name,count,limit])=>h('div',{},h('dt',{},name),h('dd',{},count==null ? 'Hasta '+number.format(limit) : number.format(count)+' / '+number.format(limit))))));
    const policies=panel('Políticas de inventario',h('p',{},'Versión ',profile.policy_version,' · Carga ',profile.bulk?'habilitada':'deshabilitada',
      ' · SAZ ',profile.saz?'habilitado':'deshabilitado'),
      h('p',{class:'tenant-muted'},'La carga administrada suma cantidades. Los cambios conservan las protecciones de stock.'),
      editAdmin && form('tenant-policy',[field('bulk','Carga masiva',String(profile.bulk),values({true:'Habilitada',false:'Deshabilitada'})),
        field('saz','Conciliación SAZ',String(profile.saz),values({true:'Habilitada',false:'Deshabilitada'})),field('reason','Motivo')],
      submit('policy',draft=>({version:profile.policy_version,bulk:draft.bulk==='true',saz:draft.saz==='true',reason:draft.reason}))));
    const users=isAdmin && panel('Usuarios e invitaciones',
      items(members,member=>h('li',{},h('strong',{},member.email),h('small',{},roleNames[member.role]+(member.branches?.length?` · ${member.branches.length} sucursal(es)`:' · Toda la empresa')),
        editAdmin && member.actor!==context.user.id && memberEdit(member)),'Sin miembros.'),
      editAdmin && form('tenant-invite',[field('email','Correo'),field('role','Rol','viewer',values(roleNames)),
        field('branch','Alcance','',[{id:'',name:'Toda la empresa'},...context.branches])],
      submit('invite',draft=>({...draft,branch:draft.branch||null})),'Generar invitación'),
      invitation && h('div',{class:'tenant-invitation'},h('p',{},'Comparte este código con la cuenta destinataria. Expira en 48 horas.'),
        h('output',{},invitation),Button({label:'Ocultar código',onClick:()=>{invitation='';render();}})),
      items(invites?.filter(item=>!item.accepted_by&&!item.revoked_at&&new Date(item.expires_at)>Date.now()),item=>h('li',{},item.email,
        h('small',{},'Expira '+date(item.expires_at)),Button({label:'Revocar invitación',onClick:()=>submit('revoke_invite')({id:item.id})})),
      'Sin invitaciones pendientes.'));
    return [info,branches,storage,usagePanel,
      !context.scoped && policies,users,
      !context.scoped && panel('Preparación',
        h('div',{class:'tenant-actions'},Button({label:'Abrir inventario',href:'#/inventario'}),
          Button({label:'Plantillas de etiquetas',href:'#/etiquetas'}),
          profile.saz && Button({label:'Integraciones SAZ',href:'#/integraciones'})),
        !context.demo && ['admin','editor'].includes(context.role) && form('tenant-product',[
          field('style','Estilo'),field('color','Color'),field('run','Corrida'),field('brand','Marca'),field('line','Línea'),field('barcode','Código de barras')],
        draft=>run(sig=>request('tenant_create_product',{p_org:ref,p_id:crypto.randomUUID(),p_value:draft},sig),'Ficha creada.'),
        'Crear ficha')),
      isAdmin && panel('Auditoría',items(audit,item=>h('li',{},item.action,h('small',{},date(item.recorded_at))),'Sin cambios registrados.'))];
  }
  async function loadJobs(sig) { list=await queue.list(sig); }
  async function report(job,sig) {
    const rows=await collectPages((cursor)=>queue.report(job.id,cursor?.position || 0,sig),row=>({position:row.position}),sig);
    if (rows.length!==job.result.rows) throw Error('El reporte no pudo recuperarse completo.');
    const columns=['Estilo','Color','Marca','Talla','Pares','Ficha','Variante','Corte'];
    const blob=await files.run('csv',{rows:[columns,...rows.map(row=>[row.style,row.color,row.brand,row.size,row.pairs,row.product,row.variant,job.result.snapshotAt])]});
    sig.throwIfAborted();
    downloadReport(blob,'rastro-existencias-'+job.id.slice(0,8)+'.csv');
  }
  function jobs() {
    return panel('Trabajos de la empresa',
      context.workerReady === false && h('p', { class:'tenant-muted' }, 'El procesador de trabajos está pendiente de habilitar. Puedes consultar reportes ya preparados.'),
      ownBranch() && h('p',{class:'tenant-muted'},'Sucursal del reporte · ',context.branches.find(branch=>branch.id===ownBranch())?.name),
      h('div',{class:'tenant-actions'},Button({label:'Actualizar',disabled:busy,onClick:()=>run(loadJobs)}),
        Button({label:'Preparar reporte de sucursal',disabled:!ownBranch()||busy||context.workerReady===false,onClick:()=>run(async sig=>{
          await queue.enqueue(crypto.randomUUID(),ownBranch(),'stock_report',{},sig);await loadJobs(sig);
        },context.demo?'Reporte de muestra listo.':'Reporte en cola.')})),
      items(list,job=>h('li',{},h('strong',{},kinds[job.kind]),h('small',{},date(job.created_at),' · ',job.input_rows==null?'':number.format(job.input_rows)+' filas · ',
        String(job.attempts),' intento(s)'),
      StatusBadge({label:states[job.state],tone:job.state==='completed'?'success':job.error?'warning':'info'}),
      job.error && h('small',{},'Código de revisión ',job.error),
      h('div',{class:'tenant-actions'},
        job.kind==='prepare' && job.state==='completed' && Button({label:'Abrir vista previa',
          href:(job.result.kind==='cut'?'#/integraciones/corte/':'#/movimientos/recibo/')+job.result.id}),
        job.kind==='commit' && job.state==='completed' && Button({label:'Abrir recibo',href:'#/movimientos/recibo/'+job.result.batch}),
        job.kind==='stock_report' && job.state==='completed' && Button({label:'Descargar CSV',onClick:()=>run(sig=>report(job,sig))}),
        job.state==='queued' && Button({label:'Cancelar',onClick:()=>run(async sig=>{ await queue.cancel(job.id,sig);await loadJobs(sig); })}))),
      'Sin trabajos registrados.'));
  }
  async function loadPlatform(sig,next=false) {
    platform=await request('platform_overview',{p_after:next?platformCursor:null},sig);
    platformCursor=platform.length===40?platform.at(-1).id:null;
  }
  function platformPanel() {
    return panel('Empresas administradas',items(platform,row=>h('li',{},
      h('strong',{},row.name),h('small',{},row.plan,' · ',row.subscription,' · ',row.users,' usuarios · ',row.branches,' sucursales'),
      StatusBadge({label:row.state==='active'?'Activa':'Suspendida',tone:row.state==='active'?'success':'warning'}),
      h('p',{},Object.entries(row.jobs||{}).map(([state,total])=>states[state]+' '+total).join(' · ')||'Sin trabajos'),
      row.lastWork && h('small',{},'Último procesamiento '+date(row.lastWork)),
      row.oldestQueued && h('small',{},'En espera desde '+date(row.oldestQueued)),
      h('small',{},Object.entries(row.memberRoles||{}).map(([role,total])=>`${roleNames[role]||role} ${total}`).join(' · ')),
      row.quotas && h('small',{},'Trabajos ',row.usage?.job||0,' / ',row.quotas.jobs,' · Capturas ',row.usage?.capture||0,' / ',row.quotas.captures,
        ' · OCR ',row.usage?.ocr||0,' / ',row.quotas.ocr,' · Evidencia ',number.format(row.evidenceBytes),' / ',number.format(row.quotas.evidenceBytes),' bytes'),
      Object.keys(row.errors||{}).length>0 && h('small',{},'Errores en 24 h · ',Object.entries(row.errors).map(([code,total])=>`${code} × ${total}`).join(' · ')),
      items(row.audit,event=>h('li',{},event.action,h('small',{},date(event.recorded_at))),'Sin cambios de estado registrados.'),
      context.platform==='admin' && form('platform-'+row.id,[
        field('state','Estado',row.state,values({active:'Activa',suspended:'Suspendida'})),
        field('subscription','Suscripción',row.subscription,values({trial:'Piloto',active:'Activa',paused:'Pausada'})),field('reason','Motivo'),
      ],draft=>run(async sig=>{
        await request('platform_set',{p_org:row.id,p_state:draft.state,p_subscription:draft.subscription,p_reason:draft.reason},sig);
        await loadPlatform(sig);
      },'Estado actualizado.'))),'Sin empresas administradas.'),
      platformCursor && Button({label:'Siguiente página',onClick:()=>run(sig=>loadPlatform(sig,true))}));
  }
  async function loadStock(sig,next=false) {
    const data=await request('tenant_branch_stock',{p_org:ref,p_branch:ownBranch(),p_style:queryStyle,
      p_after_product:next?cursor?.product:null,p_after_variant:next?cursor?.variant:null},sig);
    sig.throwIfAborted();
    stock=data;
    cursor=stock.length===40?stock.at(-1):null;
  }
  function branchStock() {
    return panel('Existencias de la sucursal',
      h('form',{class:'tenant-form',onsubmit:event=>{
        event.preventDefault();
        const plan=ClaremmInventorySearch.plan(query);
        if (plan.wait) { stock=[];cursor=null;message=plan.message;render();return; }
        queryStyle=query.trim()?ClaremmInventorySearch.compactEstilo(query):null;
        void run(loadStock);
      }},Input({id:'tenant-stock-style',label:'Estilo exacto',value:query,onInput:value=>{query=value;}}),
      h('button',{class:'button button--primary',type:'submit',disabled:busy},'Consultar')),
      items(stock,row=>h('li',{},h('strong',{},row.style,' · ',row.color),h('small',{},row.brand,' · ',row.size,' · ',row.pairs,' pares'),
        Button({label:'Ubicaciones y tallas',href:'#/inventario/'+encodeURIComponent(row.product)+'/ubicaciones',kind:'quiet'})),
      'Sin coincidencias en la sucursal.'),cursor && Button({label:'Siguiente página',onClick:()=>run(sig=>loadStock(sig,true))}));
  }
  function render() {
    if (!view || life.signal.aborted) return;
    const title=current==='plataforma'?'Administración de plataforma':current==='trabajos'?'Trabajos':current==='scoped'?'Inventario de sucursal':'Administración de empresa';
    replaceContents(element,PageHeader({title,actions:current==='configuracion'&&ref?[
      context.managed&&Button({label:'Trabajos',href:'#/trabajos'}),
      context.platform&&Button({label:'Plataforma',href:'#/plataforma'}),
    ].filter(Boolean):[]}),
    busy&&h('p',{class:'tenant-message',role:'status'},'Consultando…'),
    error&&h('p',{class:'tenant-message tenant-error',role:'alert'},error),
    message&&h('p',{class:'tenant-message',role:'status'},message),
    !view.online&&h('p',{class:'tenant-message',role:'status'},'La administración requiere conexión.'),
    current==='plataforma' ? context.platform ? platformPanel() : EmptyState({title:'Acceso de plataforma requerido'})
      : current==='trabajos' ? queue&&context.managed ? jobs() : EmptyState({title:'Selecciona una empresa administrada'})
        : current==='scoped' ? branchStock()
          : [identity(),!ref&&context.platform&&Button({label:'Plataforma',href:'#/plataforma'}),!context.demo&&onboarding(),ref&&company()]);
  }
  return {
    releaseBlocked: () => busy,
    mount(next,mode) {
      view=next;current=mode;
      const key=mode+':'+next.branch+':'+next.online;
      if (key!==loadedScope) {
        loadedScope=key;
        activeRequest?.abort();activeRequest=null;busy=false;error='';message='';
        if (mode==='scoped') { stock=[];cursor=null; }
        if (mode==='plataforma'&&context.platform) void run(loadPlatform);
        else if (mode==='trabajos'&&queue&&context.managed) void run(loadJobs);
        else if (mode==='scoped'&&ownBranch()) void run(loadStock);
        else if (mode==='configuracion'&&context.managed&&ref) void run(reloadDetails);
        else render();
      } else render();
      return element;
    },
    close(){life.abort();files.close();invitation='';},
  };
}
