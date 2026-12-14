import { demoPhysical } from './physical-demo.mjs';
import { demoMedia } from './media-demo.mjs';
import { aggregateStock, captureSeries, ALL_BRANCHES } from './data.mjs';
import { demoProducts, demoRuns, memoryInventorySource } from './inventory-demo.mjs';
import { classify, createCapture, labelQueue, timestamp } from './scan-domain.mjs';
import { flattenLabels, templates } from './labels-domain.mjs';
import { colorKey, runStyleKey, sizeKey, styleKey } from './inventory-domain.mjs';
import { dynamicSizeKey, inventoryUnit, isDynamicType, productCategory } from './size-runs.mjs';
import { protectReleaseWork } from './release-work.mjs';

const branches = [
  { id: 'demo-jrz', code: 'JUAREZ', name: 'Juárez de muestra' },
  { id: 'demo-nl', code: 'NUEVO_LEON', name: 'Nuevo León de muestra' },
];
export const demoRoles = [
  {id:'admin',name:'Administración de empresa'}, {id:'branch',name:'Encargado de sucursal'},
  {id:'operator',name:'Operación de inventario'}, {id:'viewer',name:'Consulta'}, {id:'platform',name:'Administración de plataforma'},
];
export const demoContext = {
  demo:true, user:{id:'demo',email:'Usuario de muestra'}, organization:{id:'demo',name:'Calzado Sendero · Demo',currency:'MXN'},
  branches, role:'admin', canOperate:true, managed:true, operationsPilot:true, tenantPilot:true, features:{bulk:true,saz:true},
};
const demoOrg = {...demoContext.organization,active:true};
export const sampleReading = {style:'COS901',color:'NEGRO',size:'17.5'};
const apparelRun = { id: 'demo-apparel-run', nombre: 'CH–XG', linea: 'ROPA', product_type: 'ropa', size_system: 'MX', size_values: ['CH', 'M', 'G', 'XG'] };
const sampleApparel = { style: 'RS310', color: 'MARINO', size: 'M', brand: 'SENDERO', material: 'TEXTIL', productType: 'ropa', run: apparelRun.id, price: '799.00' };

export function createDemo(role, workspace, restored) {
  const context = {...demoContext, role:role==='branch'?'operator':role, organizations:[demoOrg], selection:'demo',
    canOperate:!['viewer','platform'].includes(role), scoped:role==='branch', platform:role==='platform'?'observer':null};
  if (context.scoped) context.branches = branches.slice(1);
  if (role==='platform') {context.organization=null;context.branches=[];context.selection=null;}
  let catalog = demoProducts();
  // The fixture uses illustrative identities and invented quantities. It never imports a customer catalog.
  for (const item of catalog) {
    item.marca = item.id === 'mir808-rojo' ? 'MIRLO MUESTRA' : 'SENDERO';
    item.proveedor = 'Proveedor de muestra';
    item.temporada = 'Catálogo de demostración';
    if (item.estilo === sampleReading.style && item.color === sampleReading.color) {
      item.imagen = new URL('../rastro/media/demo-bota-small.webp', import.meta.url).pathname;
      item.image_detail = new URL('../rastro/media/demo-bota-detail.webp', import.meta.url).pathname;
    }
  }
  const template = catalog.find(item => item.id === 'cos901-negro');
  catalog.push({ ...template, id: 'demo-ropa-marino', estilo: sampleApparel.style, color: sampleApparel.color, imagen: '', image_detail: '',
    marca: sampleApparel.brand, acabado: sampleApparel.material, linea: 'ROPA', sublinea: 'CHAQUETA', descripcion: 'Chaqueta de muestra.',
    corrida: apparelRun.nombre, precio: 799, codigo_barras: '', product_type: 'ropa', source_system: 'rastro_dynamic_catalog',
    size_run_id: apparelRun.id, size_run: apparelRun,
    variants: apparelRun.size_values.map((size, index) => ({
      id: 'demo-ropa-' + size, size, levels: branches.map(branch => ({ branch_id: branch.id, quantity: 1 + index })),
    })),
  });
  const history = [], moves = [], batches = new Map(), batchLines = new Map(), jobs = new Map(), reports = new Map();
  const labelBatches = new Map(), labelTemplates = new Map(), tracked = new Map();
  const stores = Object.fromEntries(['sessions','photos','captures','evidence','usage','runs'].map(name=>[name,new Map()]));
  const changes=new EventTarget();
  let pendingWrite=Promise.resolve();
  let initialized = Boolean(restored);
  const allowedBranch = branch => context.branches.some(item=>item.id===branch);
  const scope = branch => branches.find(item=>item.id===branch);
  const mayWrite = branch => {
    if(!context.canOperate || !allowedBranch(branch)) throw Error('La simulación requiere permisos en la sucursal activa.');
  };
  const shoeRuns = new Map([...demoRuns].map(([key, runs]) => [key, [...runs]]));
  const physicalRuns = [apparelRun, ...[...demoRuns.values()].flat().map(run => ({ ...run, product_type: 'calzado',
    nombre: run.talla_inicial + '–' + run.talla_final }))];
  const physicalState = { receipts: new Map(), captured: new Map() };
  const galleryState = { galleries: new Map(), receipts: new Map(), blobs: new Map() };
  const physical = demoPhysical({ context, getCatalog: () => catalog, getRuns: () => physicalRuns, state: physicalState,
    addRun: (run, product) => {
      if (!physicalRuns.some(row => row.id === run.id)) physicalRuns.push(run);
      if (run.product_type === 'calzado') {
        const key = runStyleKey(product.estilo);
        const runs = shoeRuns.get(key) || [];
        if (!runs.some(row => row.id === run.id)) shoeRuns.set(key, [...runs, run]);
      }
    }, increment });
  const gallery = demoMedia(context, id => catalog.find(row => row.id === id), galleryState);
  const lookup={...memoryInventorySource({catalog:()=>catalog,runs:shoeRuns,movements:history}),...gallery.source,...physical.source};
  const managementReceipts = new Map();
  const masterReferences = new Map();
  const nativeInactive = new Set();
  const scanReceipt = new Map();
  const arrays = { history, moves, physicalRuns };
  const maps = { batches, batchLines, jobs, reports, labelBatches, labelTemplates, tracked, shoeRuns,
    managementReceipts, masterReferences, scanReceipt, ...physicalState,
    galleries: galleryState.galleries, galleryReceipts: galleryState.receipts, galleryBlobs: galleryState.blobs };
  const snapshot = () => ({ catalog, arrays, maps, nativeInactive, stores });
  function restore(saved) {
    catalog = saved.catalog;
    for (const [name, values] of Object.entries(arrays)) values.splice(0, values.length, ...saved.arrays[name]);
    for (const [name, values] of Object.entries(maps)) {
      values.clear();
      for (const [id, value] of saved.maps[name]) values.set(id, value);
    }
    nativeInactive.clear();
    for (const id of saved.nativeInactive) nativeInactive.add(id);
    Object.assign(stores, saved.stores);
  }
  if (restored) {
    restore(restored);
    for (const table of [stores.captures, stores.photos]) {
      for (const row of table.values()) if (row.lease) row.lease = null;
    }
  }

  function mutate(action) {
    const task = pendingWrite.then(() => protectReleaseWork(async () => {
      const before = structuredClone(snapshot());
      try {
        const result = await action();
        if (initialized) await workspace.save(snapshot());
        return result;
      } catch (error) {
        restore(before);
        throw error;
      }
    }));
    pendingWrite = task.catch(() => {});
    return task;
  }
  lookup.catalogNative = async (kind,branch,prefix,after) => {
    const original = kind === 'runs' ? physicalRuns.map(run => ({ id:run.id,label:[run.linea,run.nombre].join(' · ') })) :
      (await lookup.physicalChoices(branch)).map(place => {
        const label=[place.room,place.zone,place.shelf].filter(Boolean).join(' · ');
        const row={ id:'demo-location-' + label,label };
        return row;
      });
    return original.filter(row => row.id>after && row.label.toUpperCase().includes(prefix.toUpperCase()))
      .map(row => ({ ...row,active:!nativeInactive.has(row.id),revision:nativeInactive.has(row.id)?'off':'on' }))
      .sort((a,b) => a.id.localeCompare(b.id)).slice(0,31);
  };
  const catalogError = (code, message) => Object.assign(Error(message), { code });
  lookup.managementReady = lookup.bulkCatalogReady = async () => true;
  lookup.catalogRows = async ({ ids, styles }) => catalog.filter(row => row.activo !== false &&
    (ids ? ids.includes(row.id) : styles.includes(styleKey(row.estilo)))).slice(0, 120);
  lookup.catalogInactive = async (query, after) => catalog.filter(row => row.activo === false &&
    (!query || styleKey(row.estilo) === styleKey(query)) && (!after || row.id > after)).sort((a,b) => a.id.localeCompare(b.id)).slice(0,31);
  lookup.catalogReferences = async (field, prefix, after, all) => [...masterReferences.values()]
    .filter(row => row.field === field && row.key.startsWith(prefix.toUpperCase()) && row.key > after && (all || row.active))
    .sort((a,b) => a.key.localeCompare(b.key)).slice(0,31);
  lookup.catalogRuns = async () => physicalRuns.filter(run => !nativeInactive.has(run.id));
  lookup.barcodeMatch = async code => catalog.filter(row => row.activo !== false && row.codigo_barras === code).slice(0, 40);
  lookup.catalogSeed = async id => {
    const row = catalog.find(item => item.id === id && item.activo !== false);
    if (!row) return null;
    const parsed = globalThis.ClaremmCorridas.parseCorridaText(row.corrida, row.linea);
    const run = row.size_run_id || physicalRuns.find(item => item.linea === row.linea &&
      item.talla_inicial === parsed.inicial && item.talla_final === parsed.final)?.id;
    return { ...row, run };
  };
  function manage(intent, branch) {
    mayWrite(branch);
    if (context.scoped || !['admin','editor'].includes(context.role)) throw catalogError('permission', 'Se requiere edición de catálogo.');
    const saved = managementReceipts.get(intent.eventId);
    if (saved) {
      if (JSON.stringify(saved.intent) !== JSON.stringify(intent)) throw catalogError('duplicate', 'El evento ya existe.');
      return saved.receipt;
    }
    const { values, action, productId } = intent;
    let receiptRun;
    if (intent.kind === 'reference' && intent.nativeRevision) {
      const current = nativeInactive.has(productId) ? 'off' : 'on';
      if (current !== intent.nativeRevision) throw catalogError('conflict','La referencia cambió.');
      if (intent.active) nativeInactive.delete(productId);
      else nativeInactive.add(productId);
    } else if (intent.kind === 'reference') {
      const key = intent.label.normalize('NFD').replace(/\p{Diacritic}/gu, '').trim().replace(/\s+/g, ' ').toUpperCase();
      const index = JSON.stringify([intent.field, key]);
      const previous = masterReferences.get(index);
      if ((previous?.revision || 0) !== intent.referenceRevision) throw catalogError('conflict', 'La referencia cambió.');
      masterReferences.set(index, { field: intent.field, key, label: previous?.label || intent.label,
        active: intent.active, revision: (previous?.revision || 0) + 1 });
    } else if (action === 'patch' || action === 'price') {
      const records = new Map(intent.records.map(row => [row.id, row.revision]));
      if (intent.records.some(item => !catalog.some(row => row.id === item.id && row.activo !== false && row.updated_at === item.revision))) {
        throw catalogError('conflict', 'Cambió una ficha. Revisa la vista previa.');
      }
      catalog = catalog.map(row => records.has(row.id) ? { ...row, ...(action === 'price' ? { precio: Number(intent.price) } : intent.patch),
        updated_at: timestamp() } : row);
    } else if (action === 'create' || action === 'duplicate') {
      const duplicate = catalog.some(row => styleKey(row.estilo) === styleKey(values.estilo) && colorKey(row.color) === colorKey(values.color));
      if (duplicate || values.codigo_barras && catalog.some(row => row.codigo_barras === values.codigo_barras)) {
        throw catalogError('duplicate', 'La identidad o el código de barras ya existe.');
      }
      const source = catalog.find(row => row.id === intent.sourceId && row.activo !== false);
      if (action === 'duplicate' && source?.updated_at !== intent.sourceRevision) throw catalogError('conflict', 'El origen cambió.');
      const dynamic = isDynamicType(values.product_type);
      let run = physicalRuns.find(row => row.id === values.run && row.product_type === values.product_type && !nativeInactive.has(row.id));
      if (!run && dynamic && intent.runDefinition) {
        const { name,system,sizes } = intent.runDefinition;
        run={ id:crypto.randomUUID(),nombre:name,linea:values.product_type.toUpperCase(),product_type:values.product_type,
          size_values:sizes,size_system:system };
        physicalRuns.push(run);
      }
      if (!run) throw catalogError('validation', 'Selecciona una corrida.');
      receiptRun=run.id;
      const product = { ...values, id: productId, activo: true, precio: Number(values.precio) || 0, linea: values.linea || run?.linea || '',
        corrida: dynamic ? run?.nombre || '' : run.talla_inicial + '–' + run.talla_final,
        size_run_id: dynamic ? run?.id : undefined, size_run: dynamic ? run : undefined, registry: [],
        imagen: intent.reusePhoto && colorKey(source?.color) === colorKey(values.color) ? source.imagen : '',
        updated_at: timestamp(), source_system: 'rastro_catalog_management', estado: 'PENDIENTE EN SAZ',
        variants: intent.sizes.map(size => ({ id: crypto.randomUUID(), size, levels: [] })) };
      catalog = [...catalog, product];
    } else {
      const product = catalog.find(row => row.id === productId);
      if (!product || product.updated_at !== intent.revision) throw catalogError('conflict', 'La ficha cambió.');
      if (action === 'deactivate' && product.variants.some(row => row.levels.some(level => level.quantity > 0))) {
        throw catalogError('validation', 'La ficha tiene existencias positivas.');
      }
      catalog = catalog.map(row => row.id === productId ? { ...row, activo: action === 'reactivate', updated_at: timestamp() } : row);
    }
    const receipt = { event: intent.event, eventId: intent.eventId, product: productId, run:receiptRun,updated: intent.records.length };
    managementReceipts.set(intent.eventId, { intent, receipt });
    return receipt;
  }
  const at=timestamp();
  const location={room:'01',zone:'Calzado',shelf:'A1'};
  const storeTransaction=(names,action,write=false)=>{
    const run = async () => {
      const tables=Object.fromEntries(names.map(name=>[name,write?new Map(stores[name]):stores[name]]));
      const tx={
        get:async (name,id)=>structuredClone(tables[name].get(id)),
        all:async(name,value,index='sessionId',limit)=>structuredClone([...tables[name].values()].filter(row=>value===undefined || row[index]===value).slice(0,limit??Infinity)),
        fingerprint:async fingerprint=>structuredClone([...tables.photos.values()].find(row=>row.fingerprint===fingerprint)),
        put:async(name,row)=>tables[name].set(row.id,structuredClone(row)),
        remove:async(name,id)=>tables[name].delete(id),
      };
      const result=await action(tx);
      if (write) Object.assign(stores,tables);
      return result;
    };
    if (!write) return pendingWrite.then(run);
    return mutate(run).then(result => { changes.dispatchEvent(new Event('change')); return result; });
  };
  const store={changes,read:storeTransaction,write:(names,action)=>storeTransaction(names,action,true),close(){}};
  const productFor = id => catalog.find(item=>item.id===id);
  const normalizeSize = (item, size) => isDynamicType(productCategory(item)) ? dynamicSizeKey(size) : sizeKey(size);
  const dynamicCatalog = { async lookup(reading, branch, signal) {
    signal?.throwIfAborted();
    if (!allowedBranch(branch) || !isDynamicType(reading.productType)) return { products: [], runs: [], complete: true };
    const products = catalog.filter(item => item.activo !== false && item.product_type === reading.productType &&
      styleKey(item.estilo) === styleKey(reading.style));
    const runs = physicalRuns.filter(run => run.product_type === reading.productType && !nativeInactive.has(run.id));
    return { products, historical: products, runs, complete: true };
  } };
  function stock(branch) {
    if (!allowedBranch(branch)) return [];
    return catalog.flatMap(item=>{
      const sizes=new Map();
      const type = productCategory(item);
      for(const variant of item.variants) {
        const size=normalizeSize(item,variant.size);
        const level=variant.levels.find(row=>row.branch_id===branch);
        if(!level?.quantity) continue;
        const previous=sizes.get(size);
        sizes.set(size,{product:item.id,variant:variant.id,style:item.estilo,color:item.color,brand:item.marca,
          run:item.corrida,size,pairs:(previous?.pairs||0)+level.quantity,external:item.registry.length?1:0,
          registered:!!item.registry.length,state:item.estado,record:item,type,unit:inventoryUnit(type),
          sizeSystem:item.size_run?.size_system || 'MX',material:item.acabado || item.material,
          barcode:item.codigo_barras,price:item.precio});
      }
      return [...sizes.values()];
    }).sort((a,b)=>a.product.localeCompare(b.product)||a.size.localeCompare(b.size));
  }
  function movement(item,branch,size,previous,next,origin,detail={},when=timestamp()){
    const row={id:crypto.randomUUID(),branch,branchName:scope(branch).name,at:when,actor:'Usuario de muestra',
      operation:'add',origin,previous,delta:next-previous,next,quantity:next-previous,
      product:item.id,style:item.estilo,color:item.color,size,...detail,reason:'Simulación · '+(detail.reason||'Captura de muestra')};
    moves.unshift(row);
    history.unshift({id:row.id,branch_id:branch,operation:row.operation,reason:row.reason,created_at:when,previous_quantity:previous,
      new_quantity:next,product_variants:{product_id:item.id,size,products:{estilo:item.estilo,color:item.color}}});
    return row;
  }
  function increment(product,branch,size,units,origin,details){
    const item=productFor(product);
    const variant=item?.variants.find(row=>normalizeSize(item,row.size)===size);
    if(!variant) throw Error('La talla de muestra no está disponible para esta corrida.');
    let level=variant.levels.find(row=>row.branch_id===branch);
    if (!level) { level={branch_id:branch,quantity:0}; variant.levels.push(level); }
    const previous=stock(branch).find(row=>row.product===product&&row.size===size)?.pairs||0;
    level.quantity+=units;
    catalog=[...catalog];
    return movement(item,branch,size,previous,previous+units,origin,details);
  }
  function writeScan(intent){
    mayWrite(intent.branch);
    if(scanReceipt.has(intent.event)) return scanReceipt.get(intent.event);
    const row=increment(intent.product,intent.branch,intent.size,intent.quantity,'scanner',{capture:intent.capture,session:intent.session});
    const receipt={movement_id:row.id,event:intent.event,size:intent.size,quantity:intent.quantity,new_quantity:row.next,received_at:row.at};
    row.receipt=receipt;
    physical.captureLocation(intent);
    scanReceipt.set(intent.event,receipt);
    return receipt;
  }
  const lookupCapture=(value,signal)=>lookup.captureLookup(styleKey(value),[],signal);
  let evidence = restored ? Promise.resolve() : null;
  function makeEvidence(reading,ordinal){
    const canvas=document.createElement('canvas');
    canvas.width=660;canvas.height=390;
    const ctx=canvas.getContext('2d'),colors=getComputedStyle(document.documentElement);
    ctx.fillStyle=colors.getPropertyValue('--color-surface').trim()||'#fff';ctx.fillRect(0,0,660,390);
    ctx.fillStyle=colors.getPropertyValue('--color-ink').trim()||'#141714';
    for(const [i,line] of ['ETIQUETA DE DEMOSTRACIÓN',reading.style,reading.color+'   /   '+reading.size,'CALZADO SENDERO · '+ordinal].entries()){
      ctx.font=(i===1?'bold 54px':'28px')+' monospace';ctx.fillText(line,44,72+i*77);
    }
    return new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg'));
  }
  const demoEvidence=async(type)=>{
    const reading=type==='ropa'?sampleApparel:sampleReading;
    return new File([await makeEvidence(reading, crypto.randomUUID().slice(0, 8))],
      type==='ropa'?'etiqueta-demo-ropa.jpg':'etiqueta-demo.jpg',{type:'image/jpeg'});
  };
  async function seedScanner(){
    if(evidence) return evidence;
    evidence=(async()=>{
      await store.write(['sessions','captures','photos','evidence'],async tx=>{
        for(const [i,branch] of context.branches.entries()){
          const north=branch.code==='NUEVO_LEON';
          const session={id:crypto.randomUUID(),actor:'demo',organization:'demo',branch:branch.id,sequence:2,location,status:i?'paused':'active',startedAt:at,updatedAt:at};
          await tx.put('sessions',session);
          const item=productFor(north?'000034-negro':'cos901-negro');
          const variant=item.variants[north?0:2], size=sizeKey(variant.size);
          const reading={style:item.estilo,color:item.color,size};
          const blob=await makeEvidence(reading,i+1);
          const photo={id:crypto.randomUUID(),sessionId:session.id,actor:'demo',organization:'demo',branch:branch.id,location,sequence:1,
            name:'etiqueta-sintetica.jpg',source:'file',bytes:blob.size,capturedAt:at,receivedAt:at,state:'review',provider:'Simulado',raw:reading.style+' · '+reading.color+' · '+size,similarTo:[]};
          await tx.put('photos',photo);await tx.put('evidence',{id:photo.id,blob});
          const confirmed=createCapture(session,{photo,reading});
          const count=variant.levels.find(level=>level.branch_id===branch.id).quantity;
          const existing=movement(item,branch.id,size,count-1,count,'scanner',{capture:confirmed.id,session:session.id},at);
          confirmed.candidate=item.id;confirmed.state='confirmed';confirmed.incident='exact';
          confirmed.receipt={movement_id:existing.id,event:confirmed.eventId,size,received_at:at,quantity:1};
          existing.receipt=confirmed.receipt;
          await tx.put('captures',confirmed);
          const review=createCapture(session,{reading:north?{style:'000034',color:'NEGRO',size:'26.5'}:sampleReading});
          const evaluated=await classify(review.reading,lookupCapture);
          review.incident=evaluated.incident;review.candidates=evaluated.candidates;
          await tx.put('captures',review);
        }
      });
    })();
    return evidence;
  }

  function preview(branch,cut,rows=null,meta={}){
    mayWrite(branch);
    const batch={id:crypto.randomUUID(),branch_id:branch,actor:context.user.id,kind:cut?'cut':'import',mode:cut?null:'sum',
      status:cut?'review':'preview',compared_at:timestamp(),cutoff_at:cut?timestamp():null,
      source_file:meta.file||(cut?'corte-de-muestra.csv':'carga-de-muestra.csv'),source_hash:meta.hash||null};
    const suggested=stock(branch).filter(row=>row.pairs>=2).slice(0,4).map((row,i)=>({style:row.style,color:row.color,size:row.size,quantity:cut?row.pairs-i%2:2}));
    const entries=(rows||suggested).map((row,i)=>{
      const matches=stock(branch).filter(item=>styleKey(item.style)===styleKey(row.style)&&colorKey(item.color)===colorKey(row.color)&&item.size===sizeKey(row.size));
      const item=matches.length===1?matches[0]:null;
      const verdict=!item?'Sin ficha exacta':cut?(row.quantity===item.pairs?'Coincide':row.quantity<item.pairs?'Rastro mayor':'SAZ mayor'):'Lista';
      return {position:i+1,source_rows:[i+2],product_id:item?.product,style:row.style,color:row.color,size:row.size,
        previous:item?.pairs,proposed:item&&!cut?item.pairs+row.quantity:null,quantity:row.quantity,verdict};
    });
    const ready=entries.filter(row=>row.verdict==='Lista').length;
    batch.summary={sourceRows:entries.length,ready,changes:ready,issues:entries.filter(row=>!row.product_id).length,
      matches:entries.filter(row=>row.verdict==='Coincide').length,differences:entries.filter(row=>['SAZ mayor','Rastro mayor'].includes(row.verdict)).length,
      toLoad:entries.filter(row=>row.verdict==='Rastro mayor').length,withoutExternal:0};
    batches.set(batch.id,batch);batchLines.set(batch.id,entries);
    return batch;
  }
  if(!restored && context.canOperate && context.organization){
    const branch=context.branches.at(-1).id;
    const cut=preview(branch,true), entry=preview(branch,false);
    for(const batch of [cut,entry]){
      const id=crypto.randomUUID();
      jobs.set(id,{id,kind:'prepare',branch_id:branch,state:'completed',attempts:1,input_rows:batch.summary.sourceRows,created_at:at,result:batch});
    }
  }
  const page=(rows,cursor,limit,key='id')=>{
    const start=cursor?rows.findIndex(item=>item[key]===cursor[key])+1:0;
    return rows.slice(start,start+limit);
  };
  const operations={
    pending:()=>null,
    example:(branch,cut)=>mutate(() => preview(branch,cut)),
    // Demo buttons feed a curated file; production parsing remains in the existing worker.
    prepare:(branch,meta,rows)=>mutate(() => preview(branch,meta.kind==='cut',rows,meta)),
    commit:(branch,id,reason)=>mutate(() => {
      mayWrite(branch);
      const batch=batches.get(id), rows=batchLines.get(id)?.filter(row=>row.verdict==='Lista');
      if(!batch || batch.branch_id!==branch || batch.kind!=='import' || scope(branch).code==='JUAREZ' || !rows?.length) throw Error('La carga de muestra no es válida.');
      if(batch.receipt) return batch.receipt;
      const current=stock(branch);
      if(rows.some(row=>current.find(item=>item.product===row.product_id&&item.size===row.size)?.pairs!==row.previous)) throw Error('Cambió el saldo de muestra. Crea otra vista previa.');
      for(const row of rows) row.movement_id=increment(row.product_id,branch,row.size,row.quantity,'import',{batch:id,reason}).id;
      const receipt={batch:id,branch,reason,at:timestamp(),run:crypto.randomUUID(),actor:'Usuario de muestra',
        netPairs:rows.reduce((sum,row)=>sum+row.quantity,0)};
      Object.assign(batch,{status:'committed',receipt});
      return receipt;
    }),
    review:(branch,id,note)=>mutate(() => {
      mayWrite(branch);
      const batch=batches.get(id);
      if(batch?.kind!=='cut' || batch.branch_id!==branch) throw Error('Corte de muestra fuera de alcance.');
      Object.assign(batch,{status:'reviewed',resolution:{note,at:timestamp(),actor:'Usuario de muestra'}});
    }),
    async movements(branch,filters,cursor,signal,limit){
      await seedScanner();
      return page(moves.filter(row=>allowedBranch(row.branch)&&(branch==='all'||row.branch===branch)&&
        (!filters.styles?.length||filters.styles.some(key=>styleKey(key)===styleKey(row.style)))&&
        (!filters.operation||row.operation===filters.operation)&&(!filters.origin||row.origin===filters.origin)),cursor,limit);
    },
    async batches(kind,branch,cursor,signal,limit){
      return page([...batches.values()].reverse().filter(row=>row.kind===kind&&allowedBranch(row.branch_id)&&(branch==='all'||branch===row.branch_id)),cursor,limit);
    },
    async batch(branch,id){const batch=batches.get(id);return batch&&allowedBranch(batch.branch_id)&&(branch==='all'||branch===batch.branch_id)?batch:null;},
    async lines(branch,id,cursor,signal,limit){return await this.batch(branch,id)?page(batchLines.get(id),cursor,limit,'position'):[];},
    async stock(branch,cursor,signal,limit,pending){return stock(branch).filter(row=>(!pending||row.pairs>row.external)&&afterStock(row,cursor)).slice(0,limit);},
    async registry(branch,cursor,signal,limit){return stock(branch).filter(row=>row.registered&&afterStock(row,cursor)).slice(0,limit);},
  };
  const afterStock=(row,cursor)=>!cursor||row.product.localeCompare(cursor.product)>0||row.product===cursor.product&&row.size.localeCompare(cursor.size)>0;

  async function labelRows(session,branch){
    await seedScanner();
    return flattenLabels(labelQueue([...stores.captures.values()].filter(row=>row.sessionId===session&&row.branch===branch)),
      new Map(catalog.map(row=>[row.id,{...row,runs:demoRuns.get(styleKey(row.estilo))||[]}])),tracked,'MXN');
  }
  const labels={
    canWrite:context.canOperate,pending:()=>null,
    evidence:async id=>stores.evidence.get(id)?.blob,
    async sessions(branch){await seedScanner();return [...stores.sessions.values()].filter(row=>row.branch===branch)
      .map(row=>({id:row.id,branch_id:branch,received_at:row.startedAt,body:row}));},
    route:labelRows,
    async batches(branch,session){return [...labelBatches.values()].filter(row=>row.branch_id===branch&&row.session_id===session);},
    async batch(id,branch){const row=labelBatches.get(id);if(row?.branch_id!==branch) throw Error('Lote de muestra fuera de alcance.');return structuredClone(row);},
    async templates(branch){return [...labelTemplates.values()].filter(row=>row.branch_id===branch);},
    async lookup(code,branch){for(const session of await labels.sessions(branch)){const row=(await labelRows(session.id,branch)).find(item=>item.code===code);if(row) return {id:row.id,latest_batch:row.batch,rastro_scan_captures:{session_id:session.id}};}return null;},
    command:(branch,command)=>mutate(async () => {
      mayWrite(branch);
      if(command.action==='template'){
        labelTemplates.set(command.templateId,{id:command.templateId,branch_id:branch,version:command.version+1,template:command.template});
        return {version:command.version+1};
      }
      let batch=labelBatches.get(command.batch);
      if(command.action==='create'){
        const units=await labelRows(command.session,branch);
        const items=command.units.map((id,i)=>{
          const unit=units.find(row=>row.id===id&&row.valid);
          if(!unit) throw Error('Unidad de muestra fuera del recorrido.');
          return {...unit,state:'generated',code:unit.code||'R'+String(tracked.size+i+1).padStart(9,'0'),position:i+1};
        });
        batch={id:command.batch,branch_id:branch,session_id:command.session,kind:command.kind,route_order:command.order,
          template:command.template,created_at:timestamp(),item_count:items.length,version:1,state:'generated',items,events:[],drift:[]};
        labelBatches.set(batch.id,batch);
      }else{
        if(batch?.branch_id!==branch||batch.version!==command.version) throw Error('El lote de muestra cambió.');
        const state={send:'sent',print:'printed',place:'placed',fail:'failed',cancel:'cancelled'}[command.action];
        for(const item of batch.items.filter(row=>command.units.includes(row.id))){
          if(state) item.state=state;
          if(command.action==='place') item.placedAt=timestamp();
        }
        if(state) batch.state=state;
        batch.version++;
      }
      for(const item of batch.items) tracked.set(item.id,{state:item.state,code:item.code,latest_batch:batch.id,placed_at:item.placedAt});
      batch.events.push({id:crypto.randomUUID(),action:command.action,actor:'Usuario de muestra',recorded_at:timestamp(),note:command.note,result:{count:command.units.length}});
      return {batch:batch.id};
    }),
  };
  const details=()=>({profile:{...demoOrg,timezone:'America/Mexico_City',business:'calzado',attributes:['marca','color','talla'],bulk:true,saz:true,policy_version:1,subscription:'trial'},
    plan:{name:'Demostración',branches:2,seats:3,captures:100,ocr:0,jobs:20,storage_bytes:102400},
    usage:{capture:stores.captures.size,ocr:0,job:jobs.size},evidenceBytes:[...stores.photos.values()].reduce((sum,row)=>sum+row.bytes,0),
    locations:context.branches.map(branch=>({branch_id:branch.id,...location})),
    members:role==='admin'?[{actor:'demo',email:'Administrador de muestra',role:'admin',branches:[]},
      {actor:'sample-operator',email:'Operador de muestra',role:'operator',branches:[branches[1].id]}]:[],
    invites:[],audit:[{action:'Configuración de muestra',recorded_at:at}]});
  const demoTenant={
    request:async(name,args)=>{
      if(name==='tenant_details') return details();
      if(name==='platform_overview') return [{...demoOrg,state:'active',plan:'Demo',subscription:'trial',users:2,branches:2,
        memberRoles:{admin:1,operator:1},jobs:Object.fromEntries(['queued','completed','canceled'].map(state=>[state,[...jobs.values()].filter(job=>job.state===state).length])),
        usage:{ocr:0,job:jobs.size},errors:{},audit:[{action:'Empresa de muestra',recorded_at:at}]}];
      if(name==='tenant_branch_stock') return stock(args.p_branch).filter(row=>!args.p_style||styleKey(row.style)===args.p_style).slice(0,40);
      throw Error('Esta configuración se consulta en la demostración.');
    },
    queue:{list:async()=>[...jobs.values()].reverse(),
      enqueue:(id,branch,kind)=>mutate(() => {
        if(!allowedBranch(branch)||kind!=='stock_report') throw Error('Reporte fuera del alcance de muestra.');
        const rows=stock(branch).map((row,i)=>({...row,position:i+1}));
        reports.set(id,rows);
        jobs.set(id,{id,kind,branch_id:branch,state:'completed',attempts:1,input_rows:rows.length,created_at:timestamp(),result:{rows:rows.length,snapshotAt:timestamp()}});
      }),cancel:id=>mutate(() => {const job=jobs.get(id);if(job?.state==='queued')job.state='canceled';}),
      report:async(id,after)=>(reports.get(id)||[]).slice(after,after+400)},
  };
  const recognition={async read(_blob,_signal,{name}={}){
    const reading=name==='etiqueta-demo-ropa.jpg'?sampleApparel:sampleReading;
    return {labels:[reading],provider:'Simulado',raw:[reading.style,reading.color,reading.size].join(' · '),attempts:[],requests:{}};
  }};
  function dashboard(branch,days) {
    const allowed=context.branches.filter(row=>branch===ALL_BRANCHES||row.id===branch);
    const levels=catalog.flatMap(item=>item.variants.flatMap(variant=>variant.levels
      .filter(level=>allowed.some(branch=>branch.id===level.branch_id)).map(level=>({...level,
        product_variants:{id:variant.id,size:variant.size,products:{estilo:item.estilo,color:item.color,marca:item.marca}}}))));
    const visible=[...stores.captures.values()].filter(row=>allowed.some(item=>item.id===row.branch));
    return {stock:aggregateStock(levels,allowed),activity:captureSeries(visible.filter(row=>row.state==='confirmed')
      .map(row=>({created_at:row.receipt.received_at,branchId:row.branch})),days,new Date()),
      recent:history.filter(row=>allowed.some(item=>item.id===row.branch_id)).slice(0,6),
      reviews:visible.filter(row=>['review','ready'].includes(row.state)).length,
      saz:catalog.filter(row=>!row.registry.length&&allowed.some(branch=>row.variants.some(v=>v.levels.some(level=>level.branch_id===branch.id&&level.quantity)))).length,errors:[],readAt:timestamp()};
  }
  async function seed() {
    if (initialized) return;
    await seedScanner();
    if (context.organization) {
      const branch=context.branches[0].id;
      const id=crypto.randomUUID();
      jobs.set(id,{id,kind:'stock_report',branch_id:branch,state:'queued',attempts:0,created_at:at});
      if(context.canOperate) {
        const sessions=await labels.sessions(branch);
        const routes=await labelRows(sessions[0].id,branch);
        await labels.command(branch,{action:'create',batch:crypto.randomUUID(),session:sessions[0].id,
          kind:'initial',order:'physical',template:templates[0],units:routes.map(row=>row.id)});
      }
    }
    await workspace.save(snapshot());
    initialized = true;
  }
  operations.physicalReport = async (branch, cursor, _signal, limit) => physical.report(branch, cursor, limit);
  const allowedToEdit = !context.scoped && ['admin','editor'].includes(context.role);
  const mediaWriter = context.canOperate ? {
    galleryOnly: true, galleryAllowed: Boolean(gallery.writer), physicalAllowed: true,
    managementAllowed: allowedToEdit, priceAllowed: allowedToEdit,
    receipt: intent => ['management','reference','price'].includes(intent.kind) ? managementReceipts.get(intent.eventId)?.receipt
      : (intent.kind === 'physical' ? physical.writer : gallery.writer).receipt(intent),
    commit: (intent, ...args) => mutate(() => {
      const branch = args[3];
      if (intent.kind === 'price') return manage({ ...intent, action: 'price', price: intent.value },
        branch === ALL_BRANCHES ? context.branches[0].id : branch);
      if (['management','reference'].includes(intent.kind)) return manage(intent, branch);
      return (intent.kind === 'physical' ? physical.writer : gallery.writer).commit(intent, ...args);
    }),
  } : null;
  return {context,source:lookup,mediaWriter,store,seed,seedScanner,writeScan: intent => mutate(() => writeScan(intent)),
    operations,labels,demoEvidence,demoTenant,recognition,dynamicCatalog,dashboard};
}
