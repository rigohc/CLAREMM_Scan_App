import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir,readFile,writeFile } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { createRequire } from 'node:module';
const [mode,status,folder]=process.argv.slice(2);
assert.ok(['export','restore','compare'].includes(mode) && status && folder);
const entries=await readFile(status,'utf8');
const env=Object.fromEntries(entries.split('\n').filter(line=>/^[A-Z0-9_]+=/.test(line))
  .map(line=>[line.slice(0,line.indexOf('=')),line.slice(line.indexOf('=')+1).replace(/^"|"$/g,'')]));
const api=new URL(env.API_URL||env.SUPABASE_URL), db=new URL(env.DB_URL);
for(const url of [api,db]) assert.ok(['127.0.0.1','localhost','[::1]'].includes(url.hostname));
const dependency=path=>createRequire(join(resolve(path),'package.json'));
const {createClient}=dependency(process.env.RASTRO_TEST_DEPS)('@supabase/supabase-js');
const {Client}=dependency(process.env.RASTRO_TEST_PG_DEPS)('pg');
const service=createClient(api.href,env.SERVICE_ROLE_KEY||env.SECRET_KEY,{auth:{persistSession:false}});
const postgres=new Client({connectionString:db.href});
const manifest=join(folder,'inventory.json');
const storage=new Set(['product-images','rastro-scan-evidence']);
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const objects=async()=> (await postgres.query("select bucket_id bucket,name from storage.objects where bucket_id in ('product-images','rastro-scan-evidence') order by bucket_id,name")).rows;
async function download({bucket,name}){
  const entry=await service.storage.from(bucket).download(name);
  assert.equal(entry.error,null);
  return {bytes:Buffer.from(await entry.data.arrayBuffer()),type:entry.data.type};
}
async function snapshot(){
  const rows=(await postgres.query(`select
    (select count(*)::int from public.organizations) organizations,
    (select count(*)::int from public.organization_members) memberships,
    (select count(*)::int from public.products) products,
    (select count(*)::int from public.product_variants) variants,
    (select count(*)::int from public.inventory_levels) levels,
    (select coalesce(sum(quantity),0)::text from public.inventory_levels) pairs,
    (select count(*)::int from public.inventory_movements_relational) movements,
    (select count(*)::int from public.rastro_scan_receipts) receipts,
    (select count(*)::int from public.rastro_scan_audit) scan_audit,
    (select count(*)::int from rastro_private.jobs) jobs,
    (select count(*)::int from rastro_private.events) audit,
    (select count(*)::int from rastro_private.report_rows) report_rows,
    (select count(*)::int from public.inventory_levels l join public.branches b on b.id=l.branch_id
      join public.product_variants v on v.id=l.variant_id join public.products p on p.id=v.product_id
      where b.organization_id<>p.organization_id) invalid_relations,
    (select count(*)::int from public.rastro_scan_photos p left join storage.objects s
      on s.bucket_id='rastro-scan-evidence' and s.name=p.object_path
      where p.backed_at is not null and p.retired_at is null and s.id is null) missing_evidence`)).rows;
  const tables=(await postgres.query(`select n.nspname schema,c.relname name from pg_class c
    join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' and
    (n.nspname in ('public','rastro_private') or n.nspname='auth' and c.relname in ('users','identities')) order by 1,2`)).rows;
  const quote=value=>'"'+value.replaceAll('"','""')+'"';
  const fingerprints={};
  for(const {schema,name} of tables){
    const table=quote(schema)+'.'+quote(name);
    const digest=await postgres.query("select count(*)::integer rows,md5(coalesce(string_agg(fingerprint, '' order by fingerprint),'')) fingerprint from (select md5(to_jsonb(t)::text) fingerprint from "+table+" t) d");
    fingerprints[schema+'.'+name]=digest.rows[0];
  }
  return {summary:rows[0],fingerprints};
}
await postgres.connect();
try {
  if(mode==='export'){
    await mkdir(folder,{recursive:true,mode:0o700});
    const recorded=[];
    for(const row of await objects()){
      const {bytes,type}=await download(row), digest=hash(bytes);
      await writeFile(join(folder,digest),bytes,{mode:0o600});
      recorded.push({...row,digest,type,bytes:bytes.length});
    }
    const result=await snapshot();
    await writeFile(manifest,JSON.stringify({source:api.origin,objects:recorded,...result},null,2),{mode:0o600,flag:'wx'});
    console.log(JSON.stringify({exported:recorded.length,...result.summary}));
  } else {
    const backup=JSON.parse(await readFile(manifest,'utf8'));
    assert.notEqual(api.origin,backup.source);
    if(mode==='restore'){
      for(const object of backup.objects){
        assert.ok(storage.has(object.bucket)&&/^[a-f0-9]{64}$/.test(object.digest));
        const bytes=await readFile(join(folder,object.digest));
        assert.equal(hash(bytes),object.digest);
        const upload=await service.storage.from(object.bucket).upload(object.name,bytes,{contentType:object.type,upsert:false});
        assert.equal(upload.error,null);
      }
    }
    assert.deepEqual(await objects(),backup.objects.map(({bucket,name})=>({bucket,name})));
    for(const object of backup.objects) assert.equal(hash((await download(object)).bytes),object.digest);
    const checked=await snapshot();
    assert.deepEqual(checked,{summary:backup.summary,fingerprints:backup.fingerprints});
    assert.equal(checked.summary.invalid_relations,0);
    assert.equal(checked.summary.missing_evidence,0);
    console.log(JSON.stringify({restored:backup.objects.length,...checked.summary,
      identicalTables:Object.keys(checked.fingerprints).length}));
  }
} finally { await postgres.end(); }
