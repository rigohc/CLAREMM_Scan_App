import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile,writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join,resolve } from 'node:path';
import { jpeg } from './rastro-scan-cloud-http.mjs';
import { sha256 } from '../app/recognition.mjs';
import { scanCloudSource } from '../app/scan-cloud.mjs';
import { loadContext } from '../app/data.mjs';
import { createInventoryRepository,supabaseInventorySource } from '../app/inventory-repository.mjs';
import { labelSource } from '../app/labels-repository.mjs';
import { templates } from '../app/labels-domain.mjs';
import { labelsPdf } from '../app/labels-render.mjs';
globalThis.ClaremmInventorySearch=createRequire(import.meta.url)('../inventory-search.js');
globalThis.ClaremmSazPrepExcel=createRequire(import.meta.url)('../saz-prep-excel.js');
globalThis.ClaremmCorridas=createRequire(import.meta.url)('../lib/corridas-core.js');

const id=randomUUID;
const signal=()=>AbortSignal.timeout(20_000);
const raw=await readFile(process.env.RASTRO_SUPABASE_STATUS_FILE,'utf8');
const env=Object.fromEntries(raw.split('\n').filter(line=>/^[A-Z0-9_]+=/.test(line))
  .map(line=>[line.slice(0,line.indexOf('=')),line.slice(line.indexOf('=')+1).replace(/^"|"$/g,'')]));
const api=new URL(env.API_URL||env.SUPABASE_URL);
const db=new URL(env.DB_URL);
const queueUrl=new URL((await readFile(process.env.RASTRO_TEST_QUEUE_URL_FILE,'utf8')).trim());
for(const url of [api,db,queueUrl]) assert.ok(['127.0.0.1','localhost','[::1]'].includes(url.hostname));
const requireFrom=path=>createRequire(join(resolve(path),'package.json'));
const {createClient}=requireFrom(process.env.RASTRO_TEST_DEPS)('@supabase/supabase-js');
const {Client}=requireFrom(process.env.RASTRO_TEST_PG_DEPS)('pg');
const browserKey=env.ANON_KEY||env.PUBLISHABLE_KEY;
const sdk=token=>createClient(api.href,token,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
const service=sdk(env.SERVICE_ROLE_KEY||env.SECRET_KEY);
const admin=new Client({connectionString:db.href});
const workers=[new Client({connectionString:queueUrl.href}),new Client({connectionString:queueUrl.href})];
const valid=async pending=>{
  const {data,error}=await pending;
  if(error) throw Object.assign(Error(error.message),{code:error.code});
  return data;
};
const rpc=(member,name,args)=>valid(member.client.rpc('rastro_'+name,args));
async function account(prefix){
  const email=prefix+'-'+id().slice(0,8)+'@rastro.test', password=id()+'Aa0';
  const {user}=await valid(service.auth.admin.createUser({email,password,email_confirm:true}));
  const client=sdk(browserKey);
  const {session}=await valid(client.auth.signInWithPassword({email,password}));
  return {user,session,client};
}
async function createCompany(name){
  const [owner,operator,viewer]=await Promise.all([account('rc-admin'),account('rc-operador'),account('rc-consulta')]);
  await admin.query('insert into rastro_private.provisioning values($1,1)',[owner.user.id]);
  const org=await rpc(owner,'tenant_create',{p_id:id(),p_profile:{name,currency:'MXN',timezone:'America/Mexico_City',business:'calzado',branch:'Mostrador A'}});
  const change=(actor,p_action,p_value)=>rpc(actor,'tenant_change',{p_org:org,p_action,p_value});
  const main=(await loadContext(owner.client,owner.session,undefined,org,{tenantPilot:true})).branches[0].id;
  const other=(await change(owner,'branch',{code:'OTRA',name:'Mostrador B'})).id;
  const hidden=(await change(owner,'branch',{code:'RESTRINGIDA',name:'Restringida'})).id;
  await change(owner,'policy',{version:1,bulk:true,saz:true,reason:'Ensayo aislado SAZ'});
  for(const [member,role] of [[operator,'operator'],[viewer,'viewer']]){
    const invite=await change(owner,'invite',{email:member.user.email,role,branch:main});
    assert.equal(await rpc(member,'tenant_accept',{p_code:invite.code}),org);
  }
  const grant=(actor,member,role,branches,whole=false)=>rpc(actor,'tenant_member_branches',{
    p_org:org,p_actor:member.user.id,p_role:role,p_branches:branches,p_whole:whole,
  });
  await grant(owner,operator,'operator',[main,other]);
  await assert.rejects(grant(operator,operator,'admin',[],true),{code:'42501'});
  const product=await rpc(owner,'tenant_create_product',{p_org:org,p_id:id(),p_value:{style:'000034',color:'CAFE',run:'18-21.5',brand:'Sintética'}});
  return {owner,operator,viewer,org,main,other,hidden,product,change,grant};
}

const enqueue=(member,p_org,p_branch,p_kind,p_payload,p_id=id())=>rpc(member,'job_enqueue',{p_org,p_branch,p_kind,p_id,p_payload});
const status=(member,p_org,p_id)=>rpc(member,'job_state',{p_org,p_id}).then(rows=>rows[0]);
const claim=worker=>worker.query('select public.rastro_job_claim() job').then(result=>result.rows[0].job);
const execute=(worker,lease)=>worker.query('select public.rastro_job_execute($1,$2) result',[lease.id,lease.lease])
  .then(result=>result.rows[0].result);

async function measureScanner(){
  const {rows:[load]}=await admin.query(`
    select j.organization_id org, b.id branch, p.id product, p.color
    from rastro_private.jobs j join public.branches b on b.organization_id=j.organization_id and b.code='PRINCIPAL'
    join public.products p on p.organization_id=j.organization_id and p.estilo='000034'
    where j.kind='prepare' and j.input_rows=50000 order by j.created_at desc limit 1
  `);
  assert.ok(load);
  const independent=await createCompany('RC sonda independiente');
  const same=await account('rc-sonda');
  await admin.query("insert into public.organization_members(organization_id,user_id,role) values($1,$2,'operator')",[load.org,same.user.id]);
  async function manual(actor,org,branch,product,color){
    const source=scanCloudSource(actor.client,{organization:{id:org}});
    const session=id(),capture=id(),at=new Date().toISOString();
    const reading={style:'000034',color,size:'21.5'};
    const entry={organization:org,branch,actor:actor.user.id,location:{room:'01',zone:'A',shelf:'1'},sequence:1};
    const start=performance.now();
    await source.save('sessions',0,{...entry,id:session,status:'active',startedAt:at,updatedAt:at},signal());
    const draft=await source.save('captures',0,{...entry,id:capture,eventId:id(),sessionId:session,photoId:null,fingerprint:null,
      ordinal:1,source:'manual',capturedAt:at,receivedAt:at,reading,original:reading,clarification:[],quantity:1,
      candidate:product,state:'review',candidates:[]},signal());
    const ready=await source.save('captures',draft.version,{...draft.body,state:'ready',reviewReason:'Sonda de capacidad'},signal());
    assert.ok((await source.commit(capture,ready.version,signal())).movement_id);
    return +(performance.now()-start).toFixed(1);
  }
  const busy=()=>admin.query(`select exists(select 1 from pg_stat_activity where pid<>pg_backend_pid()
    and state='active' and query like 'select public.rastro_job_execute%') active`).then(r=>r.rows[0].active);
  const before=await busy();
  const [sameMs,otherMs]=await Promise.all([manual(same,load.org,load.branch,load.product,load.color),
    manual(independent.operator,independent.org,independent.main,independent.product,'CAFE')]);
  console.log(JSON.stringify({sameMs,otherMs,activeAtStart:before,activeAtEnd:await busy(),
    scope:'captura manual, confirmación y recibo en sucursales sin líneas del lote'}));
}

async function flow(company,foreign){
  const {owner,operator,viewer,org,main,other,hidden,product,grant}=company;
  const scoped=await loadContext(operator.client,operator.session,undefined,org,{tenantPilot:true});
  assert.equal(scoped.canOperate,true);
  assert.deepEqual(new Set(scoped.branches.map(branch=>branch.id)),new Set([main,other]));
  const source=supabaseInventorySource(operator.client,scoped);
  const repo=createInventoryRepository({source,context:scoped,isOnline:()=>true});
  assert.equal((await repo.captureLookup('000034')).products[0].id,product);
  assert.equal((await repo.captureLookup('00')).products.length,0);
  assert.deepEqual(await valid(operator.client.from('products').select('id').eq('organization_id',org)),[]);
  await assert.rejects(rpc(operator,'branch_catalog',{p_org:foreign.org,p_style:'34'}),{code:'42501'});
  assert.deepEqual(await valid(owner.client.from('products').select('id').eq('id',foreign.product)),[]);
  await assert.rejects(rpc(owner,'tenant_create_product',{p_org:foreign.org,p_id:id(),
    p_value:{style:'LIMIT-TEST',color:'CAFE',run:'18-21.5'}}),{code:'42501'});
  for (const attempt of [
    owner.client.from('products').update({precio:0}).eq('id',foreign.product).select('id'),
    owner.client.from('products').delete().eq('id',foreign.product).select('id'),
  ]) {
    const {data,error}=await attempt;
    if(error) assert.equal(error.code,'42501');
    else assert.deepEqual(data,[]);
  }
  assert.deepEqual(await valid(foreign.owner.client.from('products').select('id').eq('id',foreign.product)),[{id:foreign.product}]);
  await assert.rejects(rpc(owner,'tenant_details',{p_org:foreign.org}),{code:'42501'});
  await assert.rejects(rpc(owner,'platform_set',{p_org:org,p_state:'suspended',p_subscription:'trial',p_reason:'Permiso de prueba'}),{code:'42501'});
  await assert.rejects(rpc(owner,'product_media_gallery',{p_org:foreign.org,p_product:foreign.product}),{code:'42501'});
  const shoe = { p_org: org,
    p_value: { style:'CAJA99', color:'NEGRO', brand:'Prueba', material:'SINTETICO', size:'19.5' },
    p_definition: { line:'NIÑAS', start:'17.5', end:'21.5', step:'0.5' } };
  await assert.rejects(rpc(operator,'scan_create_shoe',{ ...shoe, p_branch:hidden }),{code:'42501'});
  await assert.rejects(rpc(viewer,'scan_create_shoe',{ ...shoe, p_branch:main }),{code:'42501'});
  const shoeId = await rpc(operator,'scan_create_shoe',{ ...shoe, p_branch:main });
  assert.equal((await repo.captureLookup('CAJA99')).products[0].id, shoeId);
  assert.deepEqual(await valid(service.from('product_variants').select('id').eq('product_id',shoeId)), []);
  const a=scanCloudSource(operator.client,scoped);
  const b=scanCloudSource(viewer.client,scoped);
  const timestamp=new Date().toISOString();
  const session=id(), photo=id(), capture=id();
  const base={organization:org,branch:main,actor:operator.user.id,location:{room:'02',zone:'A',shelf:'03'},sequence:1};
  const walk={...base,id:session,status:'active',startedAt:timestamp,updatedAt:timestamp};
  for(const deniedBranch of [hidden,foreign.main]) await assert.rejects(a.save('sessions',0,{...walk,branch:deniedBranch},signal()),{code:'42501'});
  await assert.rejects(b.save('sessions',0,{...walk,actor:viewer.user.id},signal()),{code:'42501'});
  const probeStart=performance.now();
  await a.save('sessions',0,walk,signal());
  const reservation=await a.save('photos',0,{...base,id:photo,sessionId:session,source:'file',capturedAt:timestamp,receivedAt:timestamp,
    name:'etiqueta-sintetica.jpg',state:'queued',fingerprint:id().replaceAll('-','').repeat(2),bytes:jpeg.size,
    perceptual:'0202020202020202',evidenceHash:await sha256(jpeg),clarificationOf:null},signal());
  await a.upload(reservation.object_path,jpeg,signal());
  const backed=await a.backed(photo,signal());
  const reading={style:'000034',color:'CAFE',size:'21.5'};
  const draft={...base,id:capture,eventId:id(),sessionId:session,photoId:photo,fingerprint:backed.body.fingerprint,ordinal:1,source:'file',
    capturedAt:timestamp,receivedAt:timestamp,reading,original:reading,clarification:[],quantity:1,candidate:product,state:'review',candidates:[]};
  const saved=await a.save('captures',0,draft,signal());
  const reviewed=await a.save('captures',saved.version,{...draft,state:'ready',reviewReason:'Reconocimiento simulado'},signal());
  await assert.rejects(b.commit(capture,reviewed.version,signal()),{code:'42501'});
  const receipt=await a.commit(capture,reviewed.version,signal());
  assert.equal((await a.commit(capture,reviewed.version,signal())).movement_id,receipt.movement_id);
  const scanMs=+(performance.now()-probeStart).toFixed(1);
  assert.equal((await a.audit(capture,signal())).at(-1).action,'confirm');
  assert.equal((await a.download({cloudPath:backed.object_path,cloudBody:backed.body},signal())).size,jpeg.size);
  for(const denied of [viewer,foreign.operator]) {
    const {error}=await denied.client.storage.from('rastro-scan-evidence').createSignedUrl(backed.object_path,60);
    assert.ok(error);
  }

  const memory=new Map();
  const labels=labelSource(operator.client,scoped,repo,{storage:{
    getItem:key=>memory.get(key),setItem:(key,value)=>memory.set(key,value),removeItem:key=>memory.delete(key),
  }});
  const [unit]=await labels.route(session,main,signal());
  assert.equal(unit.snapshot.style,'000034');
  assert.equal((await labels.sessions(hidden,signal())).length,0);
  await assert.rejects(labels.route(session,hidden,signal()),{code:'42501'});
  const template=templates[0];
  const batch=id(), units=[unit.id];
  const command={action:'create',batch,session,kind:'initial',template,units,order:'physical'};
  await labels.command(main,command,signal());
  for(const action of ['send','print','place']){
    const current=await labels.batch(batch,main,signal());
    if(action==='print') {
      const pdf=await labelsPdf(template,current.items);
      assert.match(await pdf.slice(0,10).text(),/^%PDF-/);
    }
    await labels.command(main,{action,batch,version:current.version},signal());
  }
  const placed=await labels.batch(batch,main,signal());
  assert.equal(placed.items[0].state,'placed');
  const reprint=id();
  await labels.command(main,{...command,batch:reprint,kind:'reprint',reason:'damaged'},signal());
  assert.equal((await labels.batch(reprint,main,signal())).items[0].code,placed.items[0].code);

  const moves=(member,branch)=>rpc(member,'ops_movements',{p_org:org,p_branch:branch,p_filters:{},p_before:null,p_id:null,p_limit:40});
  assert.equal((await moves(operator,main))[0].capture,capture);
  assert.equal((await moves(viewer,main))[0].capture,null);
  for(const branch of [hidden,foreign.main,null]) await assert.rejects(moves(operator,branch),{code:'42501'});
  await assert.rejects(rpc(operator,'tenant_create_product',{p_org:org,p_id:id(),p_value:{style:'X',color:'CAFE',run:'21-22'}}),{code:'42501'});
  await assert.rejects(valid(operator.client.rpc('claremm_increase_stock',{p_product:product,p_branch:main,p_size:'21.5',p_quantity:1,p_reason:'Prueba',p_event_key:id()})),{code:'42501'});

  const meta={kind:'import',mode:'sum',file:'existencia-rc.xlsx',hash:'a'.repeat(64)};
  const rows=[{style:'000034',color:'CAFE',size:'21.5',quantity:2,row:2}];
  for(const [member,branch] of [[operator,hidden],[operator,foreign.main],[viewer,main]]) {
    await assert.rejects(enqueue(member,org,branch,'prepare',{meta,rows}),{code:'42501'});
  }
  const pre=await enqueue(operator,org,main,'prepare',{meta,rows});
  const rival=await enqueue(operator,org,other,'stock_report',{});
  const leases=await Promise.all(workers.map(claim));
  assert.deepEqual(new Set(leases.map(job=>job.id)),new Set([pre.id,rival.id]));
  await Promise.all(leases.map(async (job,index)=>assert.equal((await execute(workers[index],job)).state,'completed')));
  const commit=await enqueue(operator,org,main,'commit',{batch:pre.id,reason:'Conteo de liberación'});
  assert.equal((await execute(workers[0],await claim(workers[0]))).state,'completed');
  assert.equal((await status(operator,org,commit.id)).result.movements,1);
  const cut=await enqueue(operator,org,main,'prepare',{meta:{...meta,mode:null,kind:'cut',provider:'saz',cutoff:new Date(Date.now()-3000).toISOString()},rows});
  assert.equal((await execute(workers[0],await claim(workers[0]))).state,'completed');
  await rpc(operator,'ops_review',{p_org:org,p_branch:main,p_id:cut.id,p_note:'Diferencia verificada'});
  assert.equal((await moves(operator,main)).length,2);

  const report=await enqueue(viewer,org,main,'stock_report',{});
  assert.equal((await execute(workers[1],await claim(workers[1]))).state,'completed');
  assert.equal((await rpc(viewer,'job_report',{p_org:org,p_id:report.id,p_after:0}))[0].pairs,3);
  assert.deepEqual(await rpc(foreign.operator,'job_report',{p_org:org,p_id:report.id,p_after:0}),[]);
  assert.ok((await rpc(owner,'tenant_details',{p_org:org})).audit.some(row=>row.action==='job.completed'));

  const revoked=await enqueue(operator,org,other,'stock_report',{});
  await grant(owner,operator,'operator',[main]);
  const revokedLease=await claim(workers[1]);
  assert.equal(revokedLease.id,revoked.id);
  assert.equal((await execute(workers[1],revokedLease)).state,'failed');
  await assert.rejects(moves(operator,other),{code:'42501'});
  return {company,objectPath:backed.object_path,capture,report:report.id,scanMs};
}

await Promise.all([admin.connect(),...workers.map(worker=>worker.connect())]);
try {
  if(process.env.RASTRO_RC_SCANNER_PROBE==='1') await measureScanner();
  else {
  const [first,second]=await Promise.all([createCompany('RC empresa A'),createCompany('RC empresa B')]);
  const a=await flow(first,second);
  const b=await flow(second,first);
  const platform=await account('rc-plataforma');
  await admin.query("insert into rastro_private.platform_members values($1,'admin')",[platform.user.id]);
  await assert.rejects(rpc(platform,'tenant_details',{p_org:first.org}),{code:'42501'});
  assert.deepEqual(await valid(platform.client.from('products').select('id').eq('id',first.product)),[]);
  await rpc(platform,'platform_set',{p_org:first.org,p_state:'suspended',p_subscription:'trial',p_reason:'Interrupción sintética'});
  const paused=scanCloudSource(first.operator.client,{organization:{id:first.org}});
  assert.deepEqual(await paused.list('captures',signal()),[]);
  assert.ok((await first.operator.client.storage.from('rastro-scan-evidence').createSignedUrl(a.objectPath,60)).error);
  await rpc(platform,'platform_set',{p_org:first.org,p_state:'active',p_subscription:'trial',p_reason:'Recuperación controlada'});
  assert.equal((await paused.list('captures',signal())).length,1);
  if(process.env.RASTRO_RC_FIXTURE) await writeFile(process.env.RASTRO_RC_FIXTURE,JSON.stringify({
    url:api.href,publishableKey:browserKey,session:first.operator.session,org:first.org,main:first.main,scoped:true,
  }),{mode:0o600,flag:'wx'});
  console.log(JSON.stringify({companies:2,pairsEach:3,concurrentWorkers:2,scanMs:[a.scanMs,b.scanMs],snapshot:true,revocation:true,storage:true,
    catalogIsolation:true,platformIsolation:true}));
  }
} finally {
  await Promise.allSettled([admin.end(),...workers.map(worker=>worker.end())]);
}
