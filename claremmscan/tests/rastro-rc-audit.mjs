import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve,join } from 'node:path';

const env=await readFile(process.env.RASTRO_SUPABASE_STATUS_FILE,'utf8');
const db=new URL(env.match(/^DB_URL="?([^"\n]+)"?$/m)[1]);
assert.ok(['127.0.0.1','localhost','[::1]'].includes(db.hostname));
const {Client}=createRequire(join(resolve(process.env.RASTRO_TEST_PG_DEPS),'package.json'))('pg');
const pg=new Client({connectionString:db.href});
const fixture=['schema.sql','branch-upload-api.sql','sqlite-local-archive-schema.sql'];
await pg.connect();
try {
  // Reproducir una instalación antigua dentro de una transacción descartable.
  await pg.query('begin');
  for(const file of fixture) await pg.query(await readFile(new URL('../supabase/'+file,import.meta.url),'utf8'));
  const patch=(await readFile(new URL('../supabase/rastro-release-hardening.sql',import.meta.url),'utf8'))
    .split('create table rastro_private.claremm_adoptions')[0].replace(/\bbegin;/,'');
  await pg.query(patch);

  const tables=(await pg.query(`
    select n.nspname schema,c.relname name,c.relrowsecurity rls,
      has_table_privilege('anon',c.oid,'select,insert,update,delete') anonymous,
      has_table_privilege('rastro_queue_worker',c.oid,'select,insert,update,delete') worker
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where (n.nspname in ('public','rastro_private') or (n.nspname='storage' and c.relname in ('buckets','objects')))
      and c.relkind in ('r','p') order by n.nspname,c.relname
  `)).rows;
  for(const table of tables){
    assert.equal(table.worker,false,table.name);
    if(table.schema!=='storage') assert.equal(table.anonymous,false,table.name);
    if(table.schema!=='rastro_private') assert.equal(table.rls,true,table.name);
  }
  assert.equal((await pg.query("select has_table_privilege('authenticated','public.inventory_items','select,insert,update,delete') access")).rows[0].access,false);
  const defs=(await pg.query(`
    select n.nspname schema,p.oid::regprocedure::text name,p.proconfig,
      has_function_privilege('anon',p.oid,'execute') anonymous,
      has_function_privilege('authenticated',p.oid,'execute') authenticated,
      has_function_privilege('rastro_queue_worker',p.oid,'execute') worker
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','rastro_private') and p.prosecdef
      and not exists(select 1 from pg_depend d where d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e')
    order by 1,2
  `)).rows;
  for(const fn of defs){
    assert.ok(fn.proconfig?.some(value=>value==="search_path=\"\"" || value==="search_path="),fn.name);
    assert.equal(fn.anonymous,false,fn.name);
    if(fn.schema==='rastro_private') assert.equal(fn.authenticated,false,fn.name);
  }
  assert.deepEqual(defs.filter(fn=>fn.worker).map(fn=>fn.name).sort(),[
    'rastro_job_claim()','rastro_job_execute(uuid,uuid)',
  ]);
  const views=(await pg.query(`
    select c.relname,c.reloptions,has_table_privilege('anon',c.oid,'select') anonymous
    from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='v'
  `)).rows;
  for(const view of views) {
    assert.ok(view.reloptions?.includes('security_invoker=true'),view.relname);
    assert.equal(view.anonymous,false,view.relname);
  }
  const surface=(await pg.query(`select
    (select count(*)::int from pg_views where schemaname in ('public','rastro_private')) views,
    (select count(*)::int from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
      where not t.tgisinternal and n.nspname in ('public','rastro_private')) triggers,
    (select count(*)::int from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace
      where n.nspname in ('public','rastro_private','storage')) policies`)).rows[0];
  const buckets=(await pg.query("select id,public,file_size_limit from storage.buckets where id in ('product-images','product-media','rastro-scan-evidence') order by id")).rows;
  assert.equal(buckets.length,3);
  assert.ok(buckets.every(bucket=>!bucket.public && +bucket.file_size_limit>0));
  console.log(JSON.stringify({tables:tables.length,definers:defs.length,...surface,buckets:buckets.map(bucket=>bucket.id),history:'verified'}));
} finally { await pg.query('rollback').finally(()=>pg.end()); }
