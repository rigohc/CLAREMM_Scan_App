'use strict';
const assert=require('node:assert/strict');
const handler=require('../api/supabase-config.js');
const id='60000000-0000-4000-8000-000000000001';

async function test(){
 const keys=['RASTRO_ENVIRONMENT','SUPABASE_URL','SUPABASE_PUBLISHABLE_KEY','RASTRO_STAGING_SUPABASE_HOST','RASTRO_STAGING_ORGANIZATIONS','RASTRO_STAGING_CAPABILITIES'];
 const initial=keys.map(key=>process.env[key]);
 const config=(environment,url,host,organizations)=>{
  Object.assign(process.env,{RASTRO_ENVIRONMENT:environment,SUPABASE_URL:url,SUPABASE_PUBLISHABLE_KEY:'public-fixture',
    RASTRO_STAGING_SUPABASE_HOST:host,RASTRO_STAGING_ORGANIZATIONS:organizations,RASTRO_STAGING_CAPABILITIES:'scan,operations,bogus'});
  return handler({method:'GET'},{setHeader(){},status(value){assert.equal(value,200);return this;},json(payload){return payload;}});
 };
 try {
  for(const environment of ['development','demo','production']){
   const value=await config(environment,'https://pilot.example.test','pilot.example.test',id);
   assert.equal(value.staging,undefined);
  }
  assert.equal((await config('staging','http://127.0.0.1','127.0.0.1',id)).staging,undefined);
  assert.equal((await config('staging','https://different.example.test','pilot.example.test',id)).staging,undefined);
  assert.equal((await config('staging','https://pilot.example.test','pilot.example.test','bad-id')).staging,undefined);
  assert.deepEqual((await config('staging','https://pilot.example.test','pilot.example.test',id)).staging,
    {organizations:[id],capabilities:['scan','operations']});
  console.log('Configuración RC por entorno, host y empresas verificada.');
 } finally {
  keys.forEach((key,index)=>{ if(initial[index]===undefined) delete process.env[key]; else process.env[key]=initial[index]; });
 }
}
test().catch(error=>{ console.error(error);process.exitCode=1; });
