import { Button, ConfirmDialog, Drawer, Input, Select, Toast, h, replaceContents } from './components.mjs';
import { managementIntent } from './catalog-management.mjs';
import { commercialFields } from './bulk-catalog.mjs';
import { scanReferenceHints, loadScanReferences } from './scan-references.mjs';
import { workflowError } from './errors.mjs';

const masterFields = { ...commercialFields, color:'Color' };
delete masterFields.descripcion;

export function openInactiveCatalog({ repository, context, branch, onSaved }) {
  const controller = new AbortController();
  const status = h('p', { role:'status' });
  const list = h('div', { class:'scan-list' });
  let style = '';
  let after = '';
  let version = 0;
  const next = Button({ label:'Siguiente página', onClick: () => load(false) });
  const dialog = Drawer({ title:'Productos inactivos', content:h('div', { class:'product-tab-content' },
    Input({ id:'catalog-inactive-style',label:'Estilo exacto',onInput:value => { style = value; } }),
    Button({ label:'Buscar',onClick:() => load(true) }),status,list,next) });
  dialog.addEventListener('close',() => controller.abort(), { once:true });
  async function load(reset) {
    const ticket = ++version;
    next.hidden = true;
    if (reset) after = '';
    try {
      const rows = await repository.catalogInactive(style,after,controller.signal);
      if (ticket !== version || controller.signal.aborted) return;
      status.textContent = rows.length ? '' : 'Sin fichas inactivas en esta consulta.';
      replaceContents(list,rows.slice(0,30).map(row => h('div',{ class:'inventory-pending-item' },
        h('strong',{},[row.estilo,row.color,row.marca].join(' · ')),
        Button({ label:'Reactivar',onClick: () => changeCatalogStatus({ row, action:'reactivate', repository,context,branch,
          onSaved: async () => { await load(true); await onSaved?.(); } }) }))));
      next.hidden = rows.length < 31;
      after = rows[29]?.id || '';
    } catch (error) { if (!controller.signal.aborted) status.textContent = workflowError(error,'consultar productos inactivos'); }
  }
  void load(true);
  return dialog;
}

export function changeCatalogStatus({ row, action, repository, context, branch, onSaved }) {
  const origin = branch === 'all' ? context.branches[0]?.id : branch;
  const label = action === 'deactivate' ? 'Desactivar presentación' : 'Reactivar presentación';
  let reason = '';
  const issue = h('p',{ role:'alert' });
  const save = Button({ label,kind:'primary',onClick: () => submit() });
  const dialog = Drawer({ title:label,content:h('div',{ class:'product-tab-content' },
    h('strong',{},[row.estilo,row.color,row.corrida].join(' · ')),
    Input({ id:'catalog-status-reason',label:'Motivo',maxlength:180,onInput:value => { reason=value.trim(); } }),issue),actions:[save] });
  async function submit() {
    if (reason.length<3) { issue.textContent='Escribe el motivo.'; return; }
    save.disabled=true;
    try {
      if (action === 'deactivate' && (await repository.pendingChanges()).some(item =>
        item.intent.action !== 'deactivate' && item.intent.records?.some(record => record.id === row.id))) {
        issue.textContent = 'Resuelve los cambios pendientes de esta ficha antes de desactivarla.';
        return;
      }
      const intent = managementIntent(action,{ productId:row.id,reason,revision:row.updated_at });
      await repository.commit(intent,true,origin);
      dialog.close();
      Toast({ message: action==='deactivate'?'Presentación desactivada.':'Presentación reactivada.' });
      await onSaved?.();
    } catch(error) {
      if (error.code==='catalog_pending') {
        dialog.close();
        Toast({ tone:'warning',message:error.message });
      } else issue.textContent=workflowError(error,'cambiar el estado');
    } finally { save.disabled=false; }
  }
}

export function openCatalogReferences({ repository, context, branch }) {
  const controller = new AbortController();
  const issuer = branch === 'all' ? context.branches[0]?.id : branch;
  let field='marca';
  let prefix='';
  let newLabel='';
  let after='';
  let version=0;
  const status=h('p',{ role:'status' });
  const list=h('div',{ class:'scan-list' });
  const global=h('div',{ class:'product-tab-content' });
  const next=Button({ label:'Ver más',onClick:() => read(false) });
  const add=Button({ label:'Agregar referencia',kind:'primary',onClick:() => {
    if (!newLabel) { status.textContent='Escribe el valor de la referencia.'; return; }
    const normalized = scanReferenceHints(field,newLabel).some(value =>
      value.normalize('NFD').replace(/\p{Diacritic}/gu,'').trim().replace(/\s+/g,' ').toUpperCase() ===
      newLabel.normalize('NFD').replace(/\p{Diacritic}/gu,'').trim().replace(/\s+/g,' ').toUpperCase());
    if (normalized) { status.textContent='El valor ya existe en el catálogo global.'; return; }
    void command({ label:newLabel,active:true,revision:0 });
  } });
  const dialog=Drawer({ title:'Referencias de catálogo',content:h('div',{ class:'product-tab-content' },
    Select({ id:'catalog-master-field',label:'Referencia',current:field,
      values:[...Object.entries(masterFields).map(([id,name]) => ({ id,name })),{ id:'runs',name:'Corridas' },{ id:'locations',name:'Ubicaciones' }],
      onChange:value => { field=value; void read(true); } }),
    Input({ id:'catalog-master-search',label:'Filtrar referencias',onInput:value => { prefix=value.trim(); } }),
    Button({ label:'Buscar',onClick:() => read(true) }),
    Input({ id:'catalog-master-value',label:'Valor de empresa',maxlength:120,onInput:value => { newLabel=value.trim(); } }),
    add,status,global,list,next) });
  dialog.addEventListener('close',() => controller.abort(), { once:true });
  async function read(reset) {
    const ticket=++version;
    if (reset) after='';
    const fieldAtRequest=field;
    const master=!['runs','locations'].includes(field);
    add.hidden=!master;
    dialog.querySelector('#catalog-master-value').closest('.field').hidden=!master;
    next.hidden=true;
    try {
      const rows = master ? await repository.catalogReferences(field,prefix,after,true,controller.signal)
        : await repository.catalogNative(field,issuer,prefix,after,controller.signal);
      if (ticket!==version || controller.signal.aborted) return;
      const globals = master ? scanReferenceHints(field,prefix) : [];
      replaceContents(global,globals.length > 0 && h('p',{},h('strong',{},'Catálogo global'), ' · ' + globals.join(' · ')));
      const shown=rows.slice(0,30);
      status.textContent=shown.length ? (master?'Referencias de la empresa':'Referencias vigentes') : 'Sin referencias para esta consulta.';
      replaceContents(list,shown.map(row => h('div',{ class:'inventory-pending-item' },
        h('strong',{},row.label || [row.nombre,row.linea,row.room,row.zone,row.shelf].filter(Boolean).join(' · ')),
        Button({ label:row.active?'Desactivar':'Reactivar',onClick:() => ConfirmDialog({
          title:row.active?'Desactivar referencia':'Reactivar referencia',description:row.label,
          confirmLabel:'Confirmar',onConfirm:() => command({ ...row, active:!row.active },fieldAtRequest),
        }) }))));
      next.hidden=rows.length <31;
      after=rows[29]?.key || rows[29]?.id || '';
    } catch(error) { if (!controller.signal.aborted) status.textContent=workflowError(error,'consultar las referencias'); }
  }
  async function command(row, selected=field) {
    add.disabled=true;
    try {
      const eventId=crypto.randomUUID();
      await repository.commit({ kind:'reference', event:'CatalogReferenceChanged',eventId,
        productId:row.id || eventId,records:[{ id:row.id || eventId }],field:selected,label:row.label,active:row.active,
        ...(row.id ? { nativeRevision:row.revision } : { referenceRevision:row.revision }) },true,issuer);
      await read(true);
    } catch(error) { status.textContent=workflowError(error,'guardar la referencia'); }
    finally { add.disabled=false; }
  }
  void loadScanReferences().catch(() => {}).then(() => read(true));
  return dialog;
}
