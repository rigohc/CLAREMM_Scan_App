import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import agentApi from '../api/v1.js';
import { loadContext } from '../app/data.mjs';
import { selectTenant } from '../app/tenant-service.mjs';

const env=Object.fromEntries((await readFile(process.env.RASTRO_SUPABASE_STATUS_FILE,'utf8')).split('\n')
  .filter(line=>/^[A-Z0-9_]+=/.test(line)).map(line=>[line.slice(0,line.indexOf('=')),line.slice(line.indexOf('=')+1).replace(/^"|"$/g,'')]));
const api = new URL(env.API_URL||env.SUPABASE_URL), db = new URL(env.DB_URL);
for (const url of [api,db]) assert.ok(['localhost','127.0.0.1','[::1]'].includes(url.hostname));
const dependencies = path => createRequire(join(resolve(path),'package.json'));
const {createClient} = dependencies(process.env.RASTRO_TEST_DEPS)('@supabase/supabase-js');
const {Client} = dependencies(process.env.RASTRO_TEST_PG_DEPS)('pg');
const key=env.ANON_KEY||env.PUBLISHABLE_KEY;
const sdk=token=>createClient(api.href,token,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
const service=sdk(env.SERVICE_ROLE_KEY||env.SECRET_KEY);
const admin=new Client({connectionString:db.href});
const workerUrl=new URL((await readFile(process.env.RASTRO_TEST_QUEUE_URL_FILE,'utf8')).trim());
assert.ok(['localhost','127.0.0.1','[::1]'].includes(workerUrl.hostname));
const worker=new Client({connectionString:workerUrl.href});
const call=(actor,name,args={})=>data(actor.client.rpc('rastro_'+name,args));
async function agentBranches(org) {
  const settings={SUPABASE_URL:api.href,SUPABASE_SERVICE_ROLE_KEY:env.SERVICE_ROLE_KEY||env.SECRET_KEY,
    RASTRO_SAAS_ENABLED:'1',CLAREMM_AGENT_ORGANIZATION_ID:org,CLAREMM_AGENT_API_KEY:randomUUID()};
  const previous=Object.fromEntries(Object.keys(settings).map(name=>[name,process.env[name]]));
  Object.assign(process.env,settings);
  try {
    const response={setHeader(){},status(code){this.code=code;return this;},json(body){this.body=body;return this;}};
    return await agentApi({method:'GET',url:'/api/v1/branches',headers:{'x-api-key':settings.CLAREMM_AGENT_API_KEY}},response);
  } finally {
    for (const [name,value] of Object.entries(previous)) {
      if (value===undefined) delete process.env[name];
      else process.env[name]=value;
    }
  }
}
async function data(reply) {
  const result=await reply;
  if (result.error) throw Object.assign(Error(result.error.message),{code:result.error.code});
  return result.data;
}
async function account(prefix) {
  const email=prefix+'-'+randomUUID().slice(0,8)+'@rastro.test', password=randomUUID()+'Aa0';
  const {user}=await data(service.auth.admin.createUser({email,password,email_confirm:true}));
  const client=sdk(key);
  const {session}=await data(client.auth.signInWithPassword({email,password}));
  return {user,email,client,session};
}
await admin.connect();
await worker.connect();
try {
  const [owner,neighbor,scoped,observer] = await Promise.all(['owner','neighbor','scoped','platform'].map(account));
  await worker.query("set statement_timeout='480s'; set lock_timeout='8s'");
  await assert.rejects(worker.query('select payload from rastro_private.jobs'),{code:'42501'});
  const org=randomUUID(), other=randomUUID();
  const profile={ name:'Almacén Atlas',currency:'USD',timezone:'America/Mexico_City',business:'almacen',branch:'Centro' };
  await assert.rejects(call(owner,'tenant_create',{p_id:org,p_profile:profile}),{code:'42501'});
  await assert.rejects(data(owner.client.from('organizations').insert({id:org,name:'Empresa sin permiso',created_by:owner.user.id})),{code:'42501'});
  await admin.query('insert into rastro_private.provisioning values($1,1),($2,1)',[owner.user.id,neighbor.user.id]);
  await admin.query("insert into rastro_private.platform_members values($1,'admin')",[observer.user.id]);
  assert.equal(await call(owner,'tenant_create',{p_id:org,p_profile:profile}),org);
  assert.equal(await call(owner,'tenant_create',{p_id:org,p_profile:profile}),org);
  assert.equal(await call(neighbor,'tenant_create',{p_id:other,p_profile:{...profile,name:'Depósito B',currency:'MXN'}}),other);
  const agentDenied=await agentBranches(org);
  assert.equal(agentDenied.code,503);
  assert.equal(agentDenied.body.error.code,'managed_org');
  const historical=randomUUID();
  await admin.query("insert into public.organizations(id,name,created_by) values($1,'Empresa histórica de ensayo',$2)",[historical,owner.user.id]);
  assert.equal((await agentBranches(historical)).code,200);

  const context=(actor,id)=>loadContext(actor.client,actor.session,undefined,id,{tenantPilot:true});
  const c=await context(owner);
  assert.equal(c.organization.id,org);
  const main=c.branches[0].id;
  const change=(actor,tenant,action,value)=>call(actor,'tenant_change',{p_org:tenant,p_action:action,p_value:value});
  const branch=(await change(owner,org,'branch',{code:'NORTE',name:'Norte'})).id;
  await change(owner,org,'location',{branch:main,room:'Cuarto A',zone:'Calzado',shelf:'1'});
  await change(owner,org,'profile',{name:profile.name,currency:'USD',timezone:profile.timezone,business:'almacen',attributes:['marca','ubicacion']});
  assert.equal((await call(owner,'tenant_details',{p_org:org})).locations.length,1);
  await assert.rejects(change(owner,org,'policy',{version:1,bulk:true,saz:true,reason:'Moneda no verificada'}),{code:'22023'});
  await change(owner,org,'policy',{version:1,bulk:true,saz:false,reason:'Política de prueba'});
  await assert.rejects(change(owner,org,'policy',{version:1,bulk:false,saz:false,reason:'Versión vieja'}),{code:'40001'});
  const invitation=(await change(owner,org,'invite',{email:scoped.email,role:'viewer',branch:main})).code;
  await assert.rejects(call(neighbor,'tenant_accept',{p_code:invitation}),{code:'42501'});
  assert.equal(await call(scoped,'tenant_accept',{p_code:invitation}),org);
  assert.equal(await call(scoped,'tenant_accept',{p_code:invitation}),org);
  const granted=(await change(neighbor,other,'invite',{email:owner.email,role:'viewer'})).code;
  await call(owner,'tenant_accept',{p_code:granted});
  assert.equal((await context(owner)).organization.id,org);
  assert.equal((await context(owner,other)).organization.id,other);
  assert.equal(selectTenant([{id:org,active:true},{id:other,active:true}],null,null),null);
  await call(owner,'tenant_default',{p_org:other});
  assert.equal((await context(owner)).organization.id,other);
  await call(owner,'tenant_default',{p_org:org});
  assert.deepEqual((await context(scoped)).branches.map(b=>b.id),[main]);
  await assert.rejects(call(scoped,'tenant_branch_stock',{p_org:org,p_branch:branch,p_style:null,p_after_product:null,p_after_variant:null}),{code:'42501'});
  await assert.rejects(change(scoped,org,'branch',{code:'ESTE',name:'Este'}),{code:'42501'});
  assert.deepEqual(await data(observer.client.from('products').select('id').eq('organization_id',org)),[]);
  const overview=(await call(observer,'platform_overview')).find(row=>row.id===org);
  assert.equal(overview.users,2);
  assert.equal(Object.values(overview.memberRoles).reduce((sum,count)=>sum+count,0),overview.users);
  assert.ok(overview.quotas.evidenceBytes>0);
  assert.equal(overview.evidenceBytes,0);
  assert.deepEqual(overview.errors,{});
  await assert.rejects(call(scoped,'platform_overview'),{code:'42501'});

  const product=randomUUID();
  await call(owner,'tenant_create_product',{p_org:org,p_id:product,p_value:{style:'000034',color:'NEGRO',run:'21-22',brand:'Prueba'}});
  await assert.rejects(data(owner.client.from('products').insert({
    organization_id:org,source_system:'fake',source_id:randomUUID(),match_key:'X',estilo:'X',color:'NEGRO'})),{code:'42501'});
  assert.deepEqual(await data(scoped.client.from('products').select('id').eq('organization_id',org)),[]);
  const storedPhoto=org+'/products/aislamiento.png';
  const png=new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aV1sAAAAASUVORK5CYII=','base64')],{type:'image/png'});
  await data(owner.client.storage.from('product-images').upload(storedPhoto,png,{contentType:'image/png'}));
  for (const actor of [neighbor,scoped,observer]) {
    assert.ok((await actor.client.storage.from('product-images').createSignedUrl(storedPhoto,60)).error);
  }

  const planRows=[{style:'000034',color:'NEGRO',size:'21.5',quantity:2},
    {style:'ESTILO-INEXISTENTE',color:'NEGRO',size:'21.5',quantity:99}];
  const book={kind:'import',mode:'sum',file:'ensayo.xlsx',hash:'a'.repeat(64)};
  const enqueue=(actor,tenant,branchId,id,kind,payload)=>call(actor,'job_enqueue',{p_id:id,p_org:tenant,p_branch:branchId,p_kind:kind,p_payload:payload});
  const status=(actor,tenant,id)=>call(actor,'job_state',{p_org:tenant,p_id:id}).then(rows=>rows[0]);
  const claim=()=>worker.query('select public.rastro_job_claim() as job').then(res=>res.rows[0].job);
  const execute=job=>worker.query('select public.rastro_job_execute($1,$2) as job',[job.id,job.lease]).then(res=>res.rows[0].job);
  const preparedId=randomUUID();
  await assert.rejects(enqueue(owner,org,main,randomUUID(),'prepare',{meta:{...book,mode:'set'},rows:planRows}),{code:'42501'});
  await enqueue(owner,org,main,preparedId,'prepare',{meta:book,rows:planRows});
  assert.equal((await enqueue(owner,org,main,preparedId,'prepare',{meta:book,rows:planRows})).id,preparedId);
  await assert.rejects(enqueue(owner,org,main,preparedId,'prepare',{meta:book,rows:[]}));
  await assert.rejects(call(owner,'job_claim'));
  const leased=await claim();
  await admin.query("update rastro_private.jobs set leased_until=now()-interval '1 second' where id=$1",[leased.id]);
  const recovered=await claim();
  assert.equal(recovered.id,leased.id);
  assert.notEqual(recovered.lease,leased.lease);
  assert.equal(await execute(leased),null);
  assert.equal((await execute(recovered)).state,'completed');
  const prepared=await status(owner,org,preparedId);
  assert.equal(prepared.attempts,2);
  assert.equal(prepared.result.summary.ready,1);
  assert.equal(prepared.result.summary.issues,1);
  const commitId=randomUUID();
  await enqueue(owner,org,main,commitId,'commit',{batch:preparedId,reason:'Conteo de verificación'});
  assert.equal((await execute(await claim())).state,'completed');
  const committed=(await status(owner,org,commitId)).result;
  assert.equal(committed.netPairs,2);
  assert.equal(committed.movements,1);
  const branchStock=(branchId=main)=>call(scoped,'tenant_branch_stock',{p_org:org,p_branch:branchId,p_style:'34',p_after_product:null,p_after_variant:null});
  assert.equal((await branchStock())[0].pairs,2);
  assert.equal((await call(scoped,'tenant_summary',{p_org:org,p_branch:null})).pairs,2);
  const report=randomUUID();
  await enqueue(scoped,org,main,report,'stock_report',{});
  assert.equal((await execute(await claim())).state,'completed');
  assert.equal((await call(scoped,'job_report',{p_org:org,p_id:report,p_after:0}))[0].pairs,2);
  assert.deepEqual(await call(neighbor,'job_report',{p_org:org,p_id:report,p_after:0}),[]);
  const added=randomUUID();
  await enqueue(owner,org,main,added,'prepare',{meta:book,rows:[{...planRows[0],quantity:3}]});
  assert.equal((await execute(await claim())).state,'completed');
  const addition=randomUUID();
  await enqueue(owner,org,main,addition,'commit',{batch:added,reason:'Verificar corte inmutable'});
  assert.equal((await execute(await claim())).state,'completed');
  assert.equal((await branchStock())[0].pairs,5);
  assert.equal((await call(scoped,'job_report',{p_org:org,p_id:report,p_after:0}))[0].pairs,2);
  const suspendedId=randomUUID();
  await enqueue(scoped,org,main,suspendedId,'stock_report',{});
  await call(observer,'platform_set',{p_org:org,p_state:'suspended',p_subscription:'trial',p_reason:'Ejercicio de suspensión'});
  assert.equal((await context(scoped,org)).suspended,true);
  assert.ok((await owner.client.storage.from('product-images').createSignedUrl(storedPhoto,60)).error);
  assert.equal((await execute(await claim())).state,'failed');
  await call(observer,'platform_set',{p_org:org,p_state:'active',p_subscription:'trial',p_reason:'Reapertura autorizada'});
  const canceled=randomUUID();
  await enqueue(owner,org,main,canceled,'stock_report',{});
  assert.equal(await call(owner,'job_cancel',{p_org:org,p_id:canceled}),true);
  assert.equal(await claim(),null);

  const pending=randomUUID();
  await enqueue(scoped,org,main,pending,'stock_report',{});
  await change(owner,org,'remove_member',{actor:scoped.user.id});
  assert.equal((await execute(await claim())).state,'failed');
  await assert.rejects(branchStock(),{code:'42501'});
  assert.equal(await status(scoped,org,report),undefined);
  await admin.query("update rastro_private.plans set ocr=2 where id='pilot'");
  const ocr=()=>call(owner,'scan_ocr_admit',{p_org:org,p_branch:main});
  const attempts=await Promise.all(Array.from({length:5},ocr));
  assert.equal(attempts.filter(Boolean).length,2);
  const aggregate=(await call(observer,'platform_overview')).find(row=>row.id===org);
  assert.equal(aggregate.usage.ocr,2);
  assert.equal(aggregate.errors['42501'],2);
  await admin.query("update rastro_private.plans set ocr=1500 where id='pilot'");
  console.log(JSON.stringify({tenant:'creación, selección, invitaciones, permisos, Storage, suspensión, reanudación y cuota concurrente',pairs:2,ocr:attempts.filter(Boolean).length}));
  if (process.env.RASTRO_SAAS_FIXTURE) {
    await writeFile(process.env.RASTRO_SAAS_FIXTURE,JSON.stringify({url:api.href,publishableKey:key,session:owner.session,platform:observer.session,org,other,main}),{mode:0o600,flag:'wx'});
  }

  if (process.env.RASTRO_SAAS_SCALE==='1') {
    const { benchmark } = await import('./rastro-saas-scale.mjs');
    await benchmark({admin,worker,owner,org,enqueue,status,claim,execute,change,call,profile,book});
  }
} finally { await Promise.allSettled([admin.end(),worker.end()]); }
