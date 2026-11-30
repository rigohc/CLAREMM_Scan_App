import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp,readFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';

const env=await readFile(process.env.RASTRO_SUPABASE_STATUS_FILE,'utf8');
const db=new URL(env.match(/^DB_URL="?([^"\n]+)"?$/m)[1]);
const workerUrl=new URL((await readFile(process.env.RASTRO_TEST_QUEUE_URL_FILE,'utf8')).trim());
for(const url of [db,workerUrl]) assert.ok(['127.0.0.1','localhost','[::1]'].includes(url.hostname));
const {Client}=createRequire(join(resolve(process.env.RASTRO_TEST_PG_DEPS),'package.json'))('pg');
const admin=new Client({connectionString:db.href});
const work=await mkdtemp(join(tmpdir(),'rastro-rc-worker-'));
const jobs=new Set();
function worker(identity,flags=[]){
  const health=join(work,identity+'.json');
  const child=spawn(process.execPath,['claremmscan/scripts/rastro-job-worker.mjs',...flags],{
    env:{...process.env,RASTRO_QUEUE_DATABASE_URL:workerUrl.href,RASTRO_WORKER_ID:identity,
      RASTRO_QUEUE_DEPS:process.env.RASTRO_TEST_PG_DEPS,RASTRO_WORKER_HEALTH_FILE:health},stdio:['ignore','pipe','pipe'],
  });
  const exited=once(child,'exit');
  let log='';
  child.stdout.on('data',data=>{ log+=data; });
  child.stderr.resume();
  jobs.add(child);
  exited.then(()=>jobs.delete(child));
  return {child,exited,health,log:()=>log};
}
const wait=async check=>{
  for(let i=0;i<150;i+=1){ if(await check()) return; await sleep(100); }
  assert.fail('Tiempo de espera del trabajador local vencido.');
};
await admin.connect();
try {
  const fixture=(await admin.query(`select s.organization_id org,s.branch_id branch,s.actor
    from public.rastro_scan_sessions s join rastro_private.tenants t on t.organization_id=s.organization_id
    where t.state='active' and t.subscription<>'paused' order by s.received_at desc limit 1`)).rows[0];
  assert.ok(fixture);
  const id=randomUUID();
  await admin.query("insert into rastro_private.jobs(id,organization_id,branch_id,actor,kind,payload,fingerprint) values($1,$2,$3,$4,'stock_report','{}',sha256(''::bytea))",
    [id,fixture.org,fixture.branch,fixture.actor]);
  await admin.query('begin');
  await admin.query("select pg_advisory_xact_lock(hashtextextended('TenantAdmin:'||$1::text,0))",[fixture.org]);
  const abrupt=worker('rc-abrupt');
  await wait(()=>abrupt.log().includes(id));
  abrupt.child.kill('SIGKILL');
  assert.equal((await abrupt.exited)[1],'SIGKILL');
  await admin.query("select pg_terminate_backend(pid) from pg_stat_activity where application_name='rastro-worker:rc-abrupt'");
  await admin.query('commit');
  const running=(await admin.query('select state,attempts,result from rastro_private.jobs where id=$1',[id])).rows[0];
  assert.deepEqual(running,{state:'running',attempts:1,result:null});
  await admin.query("update rastro_private.jobs set leased_until=clock_timestamp()-interval '1 second' where id=$1",[id]);
  const recovered=worker('rc-recovered',['--once']);
  assert.equal((await recovered.exited)[0],0);
  assert.match(recovered.log(),/worker.finished/);
  const finished=(await admin.query('select state,attempts,result from rastro_private.jobs where id=$1',[id])).rows[0];
  assert.equal(finished.state,'completed');
  assert.equal(finished.attempts,2);
  assert.ok(Number.isInteger(finished.result.rows));
  const pending = [randomUUID(),randomUUID()];
  for (const key of pending) await admin.query("insert into rastro_private.jobs(id,organization_id,branch_id,actor,kind,payload,fingerprint) values($1,$2,$3,$4,'stock_report','{}',sha256(''::bytea))",
    [key,fixture.org,fixture.branch,fixture.actor]);
  const parallel=[worker('rc-parallel-a',['--once']),worker('rc-parallel-b',['--once'])];
  assert.deepEqual((await Promise.all(parallel.map(run=>run.exited))).map(([code])=>code),[0,0]);
  const completed=(await admin.query("select count(*)::int total from rastro_private.jobs where id=any($1::uuid[]) and state='completed' and attempts=1",[pending])).rows[0].total;
  assert.equal(completed,2);
  const steady=worker('rc-steady');
  await wait(async()=>{
    const get=await readFile(steady.health,'utf8').catch(()=>null);
    return get && JSON.parse(get).state==='ready';
  });
  assert.equal((await worker('rc-steady',['--health']).exited)[0],0);
  steady.child.kill('SIGTERM');
  assert.equal((await steady.exited)[0],0);
  assert.equal((await worker('rc-steady',['--health']).exited)[0],1);
  console.log(JSON.stringify({crash:'SIGKILL',recoveredAttempts:2,graceful:'SIGTERM',leaseExpiry:'synthetic clock',health:true,parallelWorkers:2}));
} finally {
  for(const child of jobs) child.kill('SIGTERM');
  await admin.query('rollback').catch(()=>{});
  await admin.end();
  await rm(work,{recursive:true,force:true});
}
