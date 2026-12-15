'use strict';
const assert=require('node:assert/strict');
const handler=require('../api/supabase-config.js');
const id='60000000-0000-4000-8000-000000000001';

async function test(){
 const keys=['RASTRO_ENVIRONMENT','SUPABASE_URL','SUPABASE_PUBLISHABLE_KEY','RASTRO_STAGING_SUPABASE_HOST','RASTRO_STAGING_ORGANIZATIONS','RASTRO_STAGING_CAPABILITIES',
  'RASTRO_PILOT_SUPABASE_HOST','RASTRO_PILOT_ORGANIZATION_ID','RASTRO_PILOT_SCHEMA_READY','RASTRO_PILOT_ADOPTED','RASTRO_PILOT_CAPABILITIES','RASTRO_PILOT_WORKER_READY','RASTRO_PILOT_SCAN_DRAFTS','VERCEL_ENV'];
 const initial=keys.map(key=>process.env[key]);
 delete process.env.VERCEL_ENV;
 delete process.env.RASTRO_PILOT_SCAN_DRAFTS;
 const config=(environment,url,host,organizations,expected=200,key='sb_publishable_fixture')=>{
  Object.assign(process.env,{RASTRO_ENVIRONMENT:environment,SUPABASE_URL:url,SUPABASE_PUBLISHABLE_KEY:key,
    RASTRO_STAGING_SUPABASE_HOST:host,RASTRO_STAGING_ORGANIZATIONS:organizations,RASTRO_STAGING_CAPABILITIES:'scan,operations,bogus'});
  return handler({method:'GET'},{setHeader(){},status(value){assert.equal(value,expected);return this;},json(payload){return payload;}});
 };
 try {
  const legacy=role=>'fixture.'+Buffer.from(JSON.stringify({role})).toString('base64url')+'.signature';
  for(const key of ['sb_secret_fixture',legacy('service_role'),legacy('authenticated'),'not-a-key']){
   const value=await config('production','https://pilot.example.test','pilot.example.test',id,503,key);
   assert.equal(value.publishableKey,undefined);
  }
  assert.equal((await config('production','https://pilot.example.test','pilot.example.test',id,200,legacy('anon'))).publishableKey,legacy('anon'));
  for(const environment of ['development','demo','production']){
   const value=await config(environment,'https://pilot.example.test','pilot.example.test',id);
   assert.equal(value.staging,undefined);
  }
  assert.equal((await config('staging','http://127.0.0.1','127.0.0.1',id)).staging,undefined);
  assert.equal((await config('staging','https://different.example.test','pilot.example.test',id)).staging,undefined);
  assert.equal((await config('staging','https://pilot.example.test','pilot.example.test','bad-id')).staging,undefined);
  assert.deepEqual((await config('staging','https://pilot.example.test','pilot.example.test',id)).staging,
    {organizations:[id],capabilities:['scan','operations']});
  Object.assign(process.env,{RASTRO_PILOT_SUPABASE_HOST:'pilot.example.test', RASTRO_PILOT_ORGANIZATION_ID:id,
    RASTRO_PILOT_SCHEMA_READY:'0',RASTRO_PILOT_ADOPTED:'1',RASTRO_PILOT_CAPABILITIES:'scan,operations,otra',RASTRO_PILOT_WORKER_READY:'1'});
  assert.equal((await config('pilot','https://otro.example.test','pilot.example.test',id,503)).error,'pilot_not_configured');
  assert.deepEqual((await config('pilot','https://pilot.example.test','pilot.example.test',id)).pilot,
    {organization:id,capabilities:[],managed:false,workerReady:false});
  process.env.VERCEL_ENV='production';
  assert.deepEqual((await config('pilot','https://pilot.example.test','pilot.example.test',id)).pilot,
    {organization:id,capabilities:['scan-drafts'],managed:false,workerReady:false});
  process.env.RASTRO_PILOT_SCAN_DRAFTS='0';
  assert.deepEqual((await config('pilot','https://pilot.example.test','pilot.example.test',id)).pilot.capabilities,[]);
  delete process.env.RASTRO_PILOT_SCAN_DRAFTS;
  process.env.VERCEL_ENV='preview';
  process.env.RASTRO_PILOT_SCHEMA_READY='1';
  assert.deepEqual((await config('pilot','https://pilot.example.test','pilot.example.test',id)).pilot,
    {organization:id,capabilities:['scan','operations'],managed:true,workerReady:true});
  process.env.RASTRO_PILOT_ADOPTED='0';
  process.env.RASTRO_PILOT_CAPABILITIES='scan';
  assert.deepEqual((await config('pilot','https://pilot.example.test','pilot.example.test',id)).pilot.capabilities,['scan','reports']);
  assert.equal((await config('production','https://pilot.example.test','pilot.example.test',id)).pilot,undefined);
  console.log('Configuración RC por entorno, host y empresas verificada.');
 } finally {
  keys.forEach((key,index)=>{ if(initial[index]===undefined) delete process.env[key]; else process.env[key]=initial[index]; });
 }
}
test().catch(error=>{ console.error(error);process.exitCode=1; });
