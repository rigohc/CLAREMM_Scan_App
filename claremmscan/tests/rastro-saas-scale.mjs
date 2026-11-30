import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile,writeFile } from 'node:fs/promises';

export async function benchmark({admin,owner,org,enqueue,status,claim,execute,change,call,book}) {
  const branch=(await change(owner,org,'branch',{code:'ESCALA',name:'Carga sintética'})).id;
  await admin.query(`
    with seeded as (
      insert into products(organization_id,source_system,source_id,match_key,estilo,color,marca,corrida)
      select $1,'rastro-saas-bench',i::text,'R7'||lpad(i::text,6,'0')||'|NEGRO','R7'||lpad(i::text,6,'0'),'NEGRO','Marca '||(i%12)::text,'21-22'
      from generate_series(0,49999) i returning id
    ) insert into product_variants(product_id,size) select id,'21.5' from seeded
  `,[org]);
  const metrics=[];
  const measure=async (id,remote=false)=>{
    const start=performance.now();
    if (remote) {
      const connection=(await readFile(process.env.RASTRO_TEST_QUEUE_URL_FILE,'utf8')).trim();
      const processWorker=spawn(process.execPath,['claremmscan/scripts/rastro-job-worker.mjs','--once'],{stdio:['ignore','pipe','pipe'],
        env:{...process.env,RASTRO_QUEUE_DATABASE_URL:connection,RASTRO_QUEUE_DEPS:process.env.RASTRO_TEST_PG_DEPS}});
      const output=[];
      processWorker.stdout.on('data',chunk=>output.push(chunk));
      processWorker.stderr.resume();
      const [code]=await once(processWorker,'exit');
      assert.equal(code,0);
      const log=Buffer.concat(output).toString();
      assert.match(log,/worker.finished/);
      assert.ok(!log.includes(connection));
    } else {
      const lease=await claim();
      assert.equal(lease.id,id);
      const result=await execute(lease);
      assert.equal(result.state,'completed',result.error);
    }
    return +(performance.now()-start).toFixed(1);
  };
  for (const count of [1000,10000,50000]) {
    const rows=Array.from({length:count},(_,i)=>({style:'R7'+String(i).padStart(6,'0'),color:'NEGRO',size:'21.5',quantity:1,row:i+2}));
    const prepare=randomUUID(), commit=randomUUID();
    let start=performance.now();
    const first=await enqueue(owner,org,branch,prepare,'prepare',{meta:{...book,file:'escala-'+count+'.xlsx'},rows});
    const enqueueMs=+(performance.now()-start).toFixed(1);
    assert.equal(first.state,'queued');
    assert.equal(first.input_rows,count);
    const prepareMs=await measure(prepare,count===1000);
    assert.equal((await status(owner,org,prepare)).result.summary.ready,count);
    start=performance.now();
    await enqueue(owner,org,branch,commit,'commit',{batch:prepare,reason:'Verificación sintética'});
    const confirmRequestMs=+(performance.now()-start).toFixed(1);
    const commitMs=await measure(commit);
    const confirmed=await status(owner,org,commit);
    assert.equal(confirmed.result.movements,count);
    assert.equal(confirmed.result.netPairs,count);
    const {rows:[ledger]}=await admin.query("select count(*)::int total from inventory_movements_relational where branch_id=$1 and import_key like $2",
      [branch,'rastro-import:'+prepare+':%']);
    assert.equal(ledger.total,count);
    const result={count,enqueueMs,prepareMs,confirmRequestMs,commitMs,ledger:ledger.total};
    console.log(JSON.stringify(result));
    metrics.push(result);
    if(process.env.RASTRO_SAAS_METRICS) await writeFile(process.env.RASTRO_SAAS_METRICS,JSON.stringify(metrics,null,2));
  }
  let start=performance.now();
  const summary=await call(owner,'tenant_summary',{p_org:org,p_branch:branch});
  const dashboardMs=+(performance.now()-start).toFixed(1);
  assert.equal(summary.variants,50000);
  assert.equal(summary.pairs,61000);
  start=performance.now();
  const ordered=await owner.client.from('products').select('id,marca').eq('organization_id',org).eq('activo',true).order('marca').order('id').limit(30);
  assert.equal(ordered.error,null);
  assert.equal(ordered.data.length,30);
  const brandOrderMs=+(performance.now()-start).toFixed(1);
  const report=randomUUID();
  await enqueue(owner,org,branch,report,'stock_report',{});
  const reportMs=await measure(report);
  assert.equal((await status(owner,org,report)).result.rows,50000);
  const first=await call(owner,'job_report',{p_org:org,p_id:report,p_after:0});
  const second=await call(owner,'job_report',{p_org:org,p_id:report,p_after:first.at(-1).position});
  assert.equal(first.length,400);
  assert.equal(second[0].position,401);
  const reads={dashboardMs,brandOrderMs,reportMs,reportRows:50000,dashboardBytes:Buffer.byteLength(JSON.stringify(summary))};
  console.log(JSON.stringify(reads));
  if(process.env.RASTRO_SAAS_METRICS) await writeFile(process.env.RASTRO_SAAS_METRICS,JSON.stringify({jobs:metrics,reads},null,2));
}
