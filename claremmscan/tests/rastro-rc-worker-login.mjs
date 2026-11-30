import assert from 'node:assert/strict';
import { randomBytes,randomUUID } from 'node:crypto';
import { readFile,writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve,join } from 'node:path';
const env=await readFile(process.env.RASTRO_SUPABASE_STATUS_FILE,'utf8');
const url=new URL(env.match(/^DB_URL="?([^"\n]+)"?$/m)[1]);
assert.ok(['127.0.0.1','localhost','[::1]'].includes(url.hostname));
const { Client }=createRequire(join(resolve(process.env.RASTRO_TEST_PG_DEPS),'package.json'))('pg');
const client=new Client({connectionString:url.href});
const login='rastro_rc_'+randomUUID().replace(/-/g,'');
const password=randomBytes(24).toString('hex');
await client.connect();
try {
  await client.query("select 1 from rastro_private.jobs limit 1");
  await client.query("create role "+login+" login nosuperuser nocreatedb nocreaterole noinherit password '"+password+"'");
  await client.query('grant rastro_queue_worker to '+login+' with inherit true, set false');
  url.username=login;
  url.password=password;
  await writeFile(process.env.RASTRO_TEST_QUEUE_URL_FILE,url.href+'\n',{mode:0o600,flag:'wx'});
} finally { await client.end(); }
