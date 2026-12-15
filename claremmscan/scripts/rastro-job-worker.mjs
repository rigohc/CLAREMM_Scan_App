import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const healthFile = process.env.RASTRO_WORKER_HEALTH_FILE;
const limits = { statementMs: 480_000, queryMs: 510_000 };
if (process.argv.includes('--health')) {
  try {
    if (!healthFile) throw Error('Health file');
    const health = JSON.parse(await readFile(healthFile, 'utf8'));
    if (!Number.isSafeInteger(health.pid) || health.pid < 1) throw Error('PID');
    process.kill(health.pid, 0);
    const freshness = health.state === 'busy' ? limits.queryMs + 10_000 : health.state === 'ready' ? 15_000 : 0;
    if (!freshness || Date.now() - health.at > freshness) throw Error('Stale');
    process.exit(0);
  } catch { process.exit(1); }
}

const worker = process.env.RASTRO_WORKER_ID || randomUUID();
const log = (event, details = {}) => process.stdout.write(JSON.stringify({
  event, worker, at: new Date().toISOString(), ...details,
}) + '\n');
const controller = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => controller.abort());
const once = process.argv.includes('--once');

async function status(state) {
  if (!healthFile) return;
  const draft = healthFile + '.' + process.pid;
  await writeFile(draft, JSON.stringify({ state, pid: process.pid, at: Date.now() }), { mode: 0o600 });
  await rename(draft, healthFile);
}

async function configuration() {
  if (!/^[A-Za-z0-9_-]{1,45}$/.test(worker)) throw Error('worker_id');
  const url = new URL(process.env.RASTRO_QUEUE_DATABASE_URL || '');
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw Error('protocol');
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  const enforceTls = !local || url.searchParams.has('sslmode');
  if (enforceTls && (url.searchParams.get('sslmode') !== 'verify-full' ||
      (!local && process.env.RASTRO_QUEUE_ALLOW_REMOTE !== '1'))) throw Error('tls');
  if ([...url.searchParams.keys()].some(key => key !== 'sslmode')) throw Error('postgres_options');
  url.search = '';
  const cert = process.env.RASTRO_QUEUE_CA_FILE;
  const ssl = enforceTls ? { rejectUnauthorized: true, ...(cert ? { ca: await readFile(cert, 'utf8') } : {}) } : false;
  const directory = process.env.RASTRO_QUEUE_DEPS;
  const require = createRequire(directory ? join(resolve(directory), 'package.json') : fileURLToPath(new URL('./rastro-job-worker.mjs', import.meta.url)));
  const { Client } = require('pg');
  return () => new Client({
    connectionString: url.href, ssl, application_name: 'rastro-worker:' + worker,
    connectionTimeoutMillis: 6000, query_timeout: limits.queryMs, keepAlive: true, keepAliveInitialDelayMillis: 5000,
  });
}

async function consume(connect) {
  const client = connect();
  let delay = 1000;
  client.on('error', () => {});
  try {
    await client.connect();
    await client.query("set statement_timeout='480s'; set lock_timeout='8s'; set idle_in_transaction_session_timeout='20s'");
    log('worker.ready', { rssBytes: process.memoryUsage.rss() });
    while (!controller.signal.aborted) {
      await status('ready');
      const { rows: [row] } = await client.query({ text: 'select public.rastro_job_claim() job', query_timeout: 12_000 });
      if (!row.job) {
        if (once) return;
        await sleep(delay, undefined, { signal: controller.signal });
        delay = Math.min(delay * 2, 4000);
        continue;
      }
      // A shutdown after claim leaves a recoverable lease or drains the active transaction.
      if (controller.signal.aborted) break;
      delay = 1000;
      const start = performance.now();
      await status('busy');
      log('worker.started', { job: row.job.id, kind: row.job.kind });
      const { rows: [outcome] } = await client.query('select public.rastro_job_execute($1,$2) result', [row.job.id, row.job.lease]);
      log('worker.finished', { job: row.job.id, kind: row.job.kind, state: outcome.result?.state || 'lease_changed',
        code: /^[A-Z0-9]{5}$/.test(outcome.result?.error || '') ? outcome.result.error : undefined,
        ms: Math.round(performance.now() - start), rssBytes: process.memoryUsage.rss() });
      if (once) return;
    }
  } finally {
    await status('offline').catch(() => {});
    await client.end().catch(() => {});
  }
}

let connect;
try { connect = await configuration(); }
catch { log('worker.configuration_error'); process.exit(1); }
try {
  while (!controller.signal.aborted) {
    try { await consume(connect); break; }
    catch (error) {
      if (controller.signal.aborted) break;
      log('worker.connection', { code: /^[A-Z0-9_]{2,16}$/.test(error.code || '') ? error.code : 'unavailable' });
      if (once) { process.exitCode = 1; break; }
      await sleep(3000, undefined, { signal: controller.signal }).catch(() => {});
    }
  }
} finally {
  if (healthFile) await rm(healthFile, { force: true }).catch(() => {});
  log('worker.stopped');
}
