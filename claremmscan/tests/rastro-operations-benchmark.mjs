import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { collectPages } from '../app/operations-service.mjs';

const dep = path => createRequire(join(resolve(path), 'package.json'));
const { createClient } = dep(process.env.RASTRO_TEST_DEPS || '.')('@supabase/supabase-js');
const { Client } = dep(process.env.RASTRO_TEST_PG_DEPS || '.')('pg');
const env = Object.fromEntries((await readFile(process.env.RASTRO_SUPABASE_STATUS_FILE,'utf8')).split('\n')
  .filter(line=>/^[A-Z0-9_]+=/.test(line)).map(line=>[line.slice(0,line.indexOf('=')),line.slice(line.indexOf('=')+1).replace(/^"|"$/g,'')]));
const api = new URL(env.API_URL || env.SUPABASE_URL);
const database = new URL(env.DB_URL);
const rest = process.env.RASTRO_TEST_OPERATIONS_REST_URL ? new URL(process.env.RASTRO_TEST_OPERATIONS_REST_URL) : null;
for (const endpoint of [api,database,rest].filter(Boolean)) assert.ok(['127.0.0.1','localhost','[::1]'].includes(endpoint.hostname));
const allCounts = [1_000,5_000,10_000,50_000];
const counts = process.env.RASTRO_TEST_OPERATIONS_COUNTS?.split(',').map(Number) || allCounts;
assert.ok(counts.length && counts.every(count => allCounts.includes(count)));
const deadline = () => AbortSignal.timeout(210_000);
const client = key => createClient(api.href,key,{auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false}});
const service = client(env.SERVICE_ROLE_KEY || env.SECRET_KEY);
const operator = client(env.ANON_KEY || env.PUBLISHABLE_KEY);
const id = randomUUID();
let branch;
const password = randomUUID()+'G1';
const email = 'bench-'+id.slice(0,10)+'@rastro.test';
let requests = 0;
let bearer;
async function data(request) {
  const response = await request;
  if (response.error) throw Object.assign(Error(response.error.message),{code:response.error.code});
  return response.data;
}
async function call(name,args,signal) {
  requests++;
  const parameters = { p_org:id,p_branch:branch,...args };
  if (!rest || name === 'lines') return data(operator.rpc('rastro_ops_'+name,parameters).abortSignal(signal));
  const response = await fetch(new URL('rpc/rastro_ops_'+name,rest), { method:'POST', signal,
    headers:{ 'Authorization':'Bearer '+bearer,'Content-Type':'application/json' }, body:JSON.stringify(parameters) });
  const payload = await response.json();
  if (!response.ok) throw Error(payload.message || 'PostgREST rechazó el lote sintético.');
  return payload;
}
const { user } = await data(service.auth.admin.createUser({email,password,email_confirm:true}));
bearer = (await data(operator.auth.signInWithPassword({email,password}))).session.access_token;
const sql = new Client({ connectionString:database.href });
await sql.connect();

try {
  await sql.query('insert into organizations(id,name,created_by) values($1,$2,$3)',[id,'Rendimiento sintético',user.id]);
  await sql.query("insert into organization_members(organization_id,user_id,role) values($1,$2,'operator')",[id,user.id]);
  await sql.query(`
    with products as (
      insert into products(organization_id,source_system,source_id,match_key,estilo,color,marca,corrida)
      select $1,'rastro-bench',i::text,'RA'||lpad(i::text,6,'0')||'|CAFE','RA'||lpad(i::text,6,'0'),'CAFÉ',
        'M'||lpad((i%12)::text,2,'0'),'21-22' from generate_series(0,49999) i returning id
    )
    insert into product_variants(product_id,size) select id,'21.5' from products
  `,[id]);
  await sql.query('analyze products; analyze product_variants; analyze inventory_levels');
  const results = [];
  const consume = async (batch,sig) => collectPages(
    (cursor,limit) => call('lines',{p_id:batch,p_after:cursor?.position || 0,p_limit:limit},sig),
    row=>({position:row.position}),sig);
  for (const count of counts) {
    requests = 0;
    branch = randomUUID();
    await sql.query("insert into branches(id,organization_id,code,name) values($1,$2,$3,'Sucursal sintética')",[branch,id,'NORTE_'+count]);
    await sql.query(`insert into inventory_levels(branch_id,variant_id,quantity)
      select $1,v.id,2 from product_variants v join products p on p.id=v.product_id
      where p.organization_id=$2 and case when p.source_system='rastro-bench' then p.source_id::integer end<$3`,[branch,id,count]);
    await sql.query('analyze inventory_levels');
    const batch = randomUUID();
    const cutoff = new Date(Date.now()-60_000).toISOString();
    const rows = Array.from({length:count},(_,i)=>({style:'RA'+String(i).padStart(6,'0'),color:'CAFÉ',size:'21.5',quantity:i%6,row:i+2}));
    const upload = {p_id:batch,p_meta:{kind:'import',file:'carga-bench.xlsx',hash:'a'.repeat(64),mode:'set'},p_rows:rows};
    let start = performance.now();
    const prepared = await call('prepare',upload,deadline());
    const prepareMs = +(performance.now()-start).toFixed(1);
    assert.equal(prepared.summary.ready,count);
    start = performance.now();
    assert.equal((await consume(batch,deadline())).length,count);
    const readMs = +(performance.now()-start).toFixed(1);
    start = performance.now();
    const receipt = await call('commit',{p_id:batch,p_reason:'Medición sintética del lote'},deadline());
    assert.equal(receipt.batch,batch);
    const changed = rows.filter(row => row.quantity !== 2).length;
    assert.equal(receipt.movements,changed);
    const commitMs = +(performance.now()-start).toFixed(1);
    start = performance.now();
    const expected = await call('prepare',{p_id:randomUUID(),p_meta:{kind:'cut',provider:'saz',cutoff,file:'corte-bench.xlsx',hash:'b'.repeat(64)},p_rows:rows},
      deadline());
    assert.equal(expected.summary.matches,count);
    const compareMs = +(performance.now()-start).toFixed(1);
    const { rows: [ledger] } = await sql.query('select count(*)::integer as count from inventory_movements_relational where organization_id=$1 and branch_id=$2',[id,branch]);
    assert.equal(ledger.count,changed);
    const result = {count,prepareMs,readMs,commitMs,compareMs,requests,movements:changed,bytes:Buffer.byteLength(JSON.stringify(upload)),
      transport:rest ? 'PostgREST local' : 'Supabase HTTP'};
    results.push(result);
    console.log(JSON.stringify(result));
    if (process.argv[2]) await writeFile(process.argv[2],JSON.stringify(results,null,2));
  }
} finally { await sql.end(); }
