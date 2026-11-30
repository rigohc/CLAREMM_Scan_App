import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join,resolve } from 'node:path';
import { jpeg } from './rastro-scan-cloud-http.mjs';
import { sha256 } from '../app/recognition.mjs';
import { scanCloudSource } from '../app/scan-cloud.mjs';
const raw=await readFile(process.env.RASTRO_SUPABASE_STATUS_FILE,'utf8');
const env=Object.fromEntries(raw.split('\n').filter(line=>/^[A-Z0-9_]+=/.test(line))
 .map(line=>[line.slice(0,line.indexOf('=')),line.slice(line.indexOf('=')+1).replace(/^"|"$/g,'')]));
const db=new URL(env.DB_URL), api=new URL(env.API_URL||env.SUPABASE_URL);
assert.ok(['localhost','127.0.0.1','[::1]'].includes(db.hostname)&&['localhost','127.0.0.1','[::1]'].includes(api.hostname));
const deps=path=>createRequire(join(resolve(path),'package.json'));
const {Client}=deps(process.env.RASTRO_TEST_PG_DEPS)('pg');
const {createClient}=deps(process.env.RASTRO_TEST_DEPS)('@supabase/supabase-js');
const sdk=token=>createClient(api.href,token,{auth:{persistSession:false,autoRefreshToken:false}});
const valid=async pending=>{
 const result=await pending;
 if(result.error) throw Object.assign(Error(result.error.message),{code:result.error.code});
 return result.data;
};
const admin=new Client({connectionString:db.href});
const service=sdk(env.SERVICE_ROLE_KEY||env.SECRET_KEY);
const client=sdk(env.ANON_KEY||env.PUBLISHABLE_KEY);
const email='clar-local-'+id().slice(0,8)+'@rastro.test',password=id()+'Aa2',org=id(),juarez=id(),north=id(),product=id(),variant=id();
const {user}=await valid(service.auth.admin.createUser({email,password,email_confirm:true}));
await valid(client.auth.signInWithPassword({email,password}));
await admin.connect();
const rpc=(name,args)=>valid(client.rpc(name,args));
const count=(branch)=>admin.query('select coalesce(sum(quantity),0)::int n from inventory_levels where branch_id=$1',[branch]).then(r=>r.rows[0].n);
async function snapshot() {
 const records={};
 const specs={
  organizations:'id=$1', organization_members:'organization_id=$1', branches:'organization_id=$1', products:'organization_id=$1',
  product_variants:'product_id in (select id from public.products where organization_id=$1)',
  inventory_levels:'branch_id in (select id from public.branches where organization_id=$1)',
  inventory_movements_relational:'organization_id=$1', inventory_migration_runs:'organization_id=$1',
  corridas:'organization_id=$1', estilo_corridas:'organization_id=$1', saz_product_registry:'organization_id=$1',
  saz_registered_stock:'organization_id=$1', rastro_scan_sessions:'organization_id=$1', rastro_scan_photos:'organization_id=$1',
  rastro_scan_captures:'organization_id=$1', rastro_scan_receipts:'organization_id=$1',
  'storage.objects':"name like $1::text || '/%'",
 };
 for(const [table,where] of Object.entries(specs)){
  const qualified=table.includes('.')?table:'public.'+table;
  records[table]=(await admin.query('select to_jsonb(t) as obj from '+qualified+' t where '+where+' order by to_jsonb(t)::text',[org])).rows;
 }
 return records;
}
try {
 await admin.query("insert into organizations(id,name,created_by) values($1,'CLAREMM',$2)",[org,user.id]);
 await admin.query("insert into organization_members(organization_id,user_id,role) values($1,$2,'admin')",[org,user.id]);
 await admin.query("insert into branches(id,organization_id,code,name) values($1,$3,'JUAREZ','Juárez prueba'),($2,$3,'NUEVO_LEON','Nuevo León prueba')",[juarez,north,org]);
 await admin.query("insert into products(id,organization_id,estilo,color,linea,corrida,source_system,source_id,match_key) values($1,$2,'000034','CAFE','NIÑAS','18-21.5','fixture',$3,'34|CAFE')",[product,org,product]);
 await admin.query("insert into product_variants(id,product_id,size) values($1,$2,'21.5')",[variant,product]);
 const registry=(await admin.query("insert into saz_product_registry(organization_id,lookup_key,product_id,estilo,color) values($1,'34|CAFE',$2,'000034','CAFE') returning id",[org,product])).rows[0].id;
 await admin.query("insert into saz_registered_stock(organization_id,branch_id,registry_id,variant_id,size,quantity) values($1,$2,$3,$4,'21.5',2)",[org,juarez,registry,variant]);
 const corrida=(await admin.query("insert into corridas(organization_id,linea,nombre,talla_inicial,talla_final,incremento) values($1,'NIÑAS','18 a 21.5',18,21.5,0.5) returning id",[org])).rows[0].id;
 await admin.query("insert into estilo_corridas(organization_id,estilo_key,corrida_id) values($1,'34',$2)",[org,corrida]);
 for(const branch of [juarez,north]){
  await rpc('claremm_increase_stock',{p_product:product,p_branch:branch,p_size:'21.5',p_quantity:2,p_reason:'Saldo sintético histórico',p_event_key:id()});
 }
 const imagePath=org+'/products/adoption.png';
 const png=new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aV1sAAAAASUVORK5CYII=','base64')],{type:'image/png'});
 await valid(client.storage.from('product-images').upload(imagePath,png,{contentType:'image/png'}));
 const scan=scanCloudSource(client,{organization:{id:org}}), signal=()=>AbortSignal.timeout(12000);
 const session=id(),photo=id(),at=new Date().toISOString(),fingerprint=id().replaceAll('-','').repeat(2);
 const base={organization:org,branch:juarez,actor:user.id,sequence:1,location:{room:'01',zone:'A',shelf:'1'}};
 await scan.save('sessions',0,{...base,id:session,status:'active',startedAt:at,updatedAt:at},signal());
 const evidence=await scan.save('photos',0,{...base,id:photo,sessionId:session,source:'file',capturedAt:at,receivedAt:at,name:'adopcion.jpg',
   state:'queued',fingerprint,bytes:jpeg.size,perceptual:'0202020202020202',evidenceHash:await sha256(jpeg),clarificationOf:null},signal());
 await scan.upload(evidence.object_path,jpeg,signal());
 await scan.backed(photo,signal());
 const reading={style:'000034',color:'CAFE',size:'21.5'};
 const captured=await scan.save('captures',0,{...base,id:id(),eventId:id(),sessionId:session,photoId:photo,ordinal:1,fingerprint,source:'file',
   capturedAt:at,receivedAt:at,reading,original:reading,clarification:[],state:'ready',quantity:1,candidate:product,candidates:[]},signal());
 assert.ok((await scan.commit(captured.id,captured.version,signal())).movement_id);
 const prior=await snapshot();
 assert.equal(prior.inventory_movements_relational.length,3);
 assert.equal(prior.rastro_scan_receipts.length,1);
 assert.equal(prior['storage.objects'].length,2);
 assert.equal(await count(juarez),3);
 await admin.query('select rastro_private.adopt_claremm($1,$2)',[org,'Simulación sintética de adopción']);
 assert.deepEqual(await snapshot(),prior);
 assert.equal(await rpc('rastro_legacy_writable',{p_org:org}),false);
 assert.equal((await rpc('rastro_tenant_context')).organizations.find(item=>item.id===org).legacySet,true);
 const writer=(branch,kind,p_payload)=>rpc('rastro_job_enqueue',{p_org:org,p_branch:branch,p_kind:kind,p_payload,p_id:id()});
 const set={meta:{kind:'import',mode:'set',file:'nuevo-leon.xlsx',hash:'a'.repeat(64)},rows:[{style:'000034',color:'CAFE',size:'21.5',quantity:1}]};
 await assert.rejects(writer(juarez,'prepare',set),{code:'42501'});
 const job=await writer(north,'prepare',set);
 assert.equal(job.state,'queued');
 assert.equal(await rpc('rastro_job_cancel',{p_org:org,p_id:job.id}),true);
 await assert.rejects(rpc('claremm_increase_stock',{p_product:product,p_branch:juarez,p_size:'21.5',p_quantity:2,p_reason:'Puerta anterior',p_event_key:id()}),{code:'42501'});
 await assert.rejects(admin.query('update inventory_levels set quantity=0 where branch_id=$1',[juarez]),{code:'23514'});
 assert.equal((await valid(client.storage.from('product-images').download(imagePath))).size,png.size);
 assert.equal((await valid(client.storage.from('rastro-scan-evidence').download(evidence.object_path))).size,jpeg.size);
 assert.deepEqual(await snapshot(),prior);
 console.log(JSON.stringify({products:prior.products.length,variants:prior.product_variants.length,branches:2,
   pairs:[await count(juarez),await count(north)],movements:3,receipts:1,evidenceAndImagesPreserved:true,
   saz:prior.saz_registered_stock.length,runs:prior.estilo_corridas.length}));
} finally { await admin.end(); }
