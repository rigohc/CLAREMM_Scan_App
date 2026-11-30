import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const credentials = process.env.RASTRO_QUEUE_DATABASE_URL;
if (!credentials) throw Error('Configura la conexión del rol trabajador.');
const url = new URL(credentials);
if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw Error('La conexión del trabajador debe usar PostgreSQL.');
if (!['localhost','127.0.0.1','[::1]'].includes(url.hostname) &&
  (process.env.RASTRO_QUEUE_ALLOW_REMOTE !== '1' || url.searchParams.get('sslmode') !== 'verify-full')) {
  throw Error('La conexión remota requiere permiso explícito y TLS verificado.');
}
const deps = createRequire(join(resolve(process.env.RASTRO_QUEUE_DEPS || '.'),'package.json'));
const { Client } = deps('pg');
const controller = new AbortController();
for (const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>controller.abort());
const log = (event,details = {}) => process.stdout.write(JSON.stringify({event,at:new Date().toISOString(),...details})+'\n');

async function consume() {
  const client = new Client({connectionString:url.href,application_name:'rastro-job-worker',connectionTimeoutMillis:6000,keepAlive:true});
  client.on('error',()=>{});
  let delay=1000;
  try {
    await client.connect();
    await client.query("set statement_timeout='480s'; set lock_timeout='8s'; set idle_in_transaction_session_timeout='20s'");
    log('worker.ready');
    while (!controller.signal.aborted) {
      const { rows:[row] } = await client.query('select public.rastro_job_claim() job');
      if (!row.job) {
        if (process.argv.includes('--once')) return;
        await sleep(delay,undefined,{signal:controller.signal});
        delay=Math.min(delay*2,4000);
        continue;
      }
      delay=1000;
      const start=performance.now();
      const { rows:[outcome] } = await client.query('select public.rastro_job_execute($1,$2) result',[row.job.id,row.job.lease]);
      log('worker.finished',{job:row.job.id,kind:row.job.kind,state:outcome.result?.state || 'lease_changed',
        code:outcome.result?.error || undefined,ms:Math.round(performance.now()-start)});
      if (process.argv.includes('--once')) return;
    }
  } finally { await client.end().catch(()=>{}); }
}

while (!controller.signal.aborted) {
  try { await consume(); break; }
  catch (error) {
    if (controller.signal.aborted) break;
    log('worker.connection',{code:/^[A-Z0-9_]{2,16}$/.test(error.code || '') ? error.code : 'unavailable'});
    if (process.argv.includes('--once')) { process.exitCode=1; break; }
    await sleep(3000,undefined,{signal:controller.signal}).catch(()=>{});
  }
}
