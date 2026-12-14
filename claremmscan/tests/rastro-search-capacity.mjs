import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { cpus, totalmem } from 'node:os';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

const connection = new URL(process.env.RASTRO_SEARCH_DB_URL);
assert(['127.0.0.1', 'localhost', '[::1]'].includes(connection.hostname));
assert.match(connection.pathname, /^\/rastro_104_[a-z0-9_]+$/);
const { Pool } = createRequire(resolve(process.env.RASTRO_TEST_DEPS, 'package.json'))('pg');
const db = new Pool({ connectionString: connection.href, max: 25 });
const directory = new URL('../supabase/proposals/', import.meta.url);
const sql = name => readFile(new URL(name, directory), 'utf8');
const uuid = suffix => '10400000-0000-4000-8000-' + String(suffix).padStart(12, '0');
const org = uuid(10), branch = uuid(20), actor = uuid(1);
const results = [];
const phases = [];
const output = process.argv[2];
const save = () => writeFile(output, JSON.stringify({
  generatedAt: new Date().toISOString(), machine: { cpu: cpus()[0].model, threads: cpus().length, ramBytes: totalmem() },
  transport: 'PostgreSQL local mediante loopback', phases, results,
}, null, 2));
const originalPolicies = `
ALTER POLICY products_select ON public.products USING (public.claremm_is_org_member(organization_id));
ALTER POLICY products_write ON public.products USING (public.claremm_can_edit_org(organization_id));
ALTER POLICY variants_select ON public.product_variants USING (
  EXISTS (SELECT 1 FROM public.products p WHERE p.id=product_id AND public.claremm_is_org_member(p.organization_id)));
ALTER POLICY variants_write ON public.product_variants USING (
  EXISTS (SELECT 1 FROM public.products p WHERE p.id=product_id AND public.claremm_can_edit_org(p.organization_id)));
ALTER POLICY levels_select ON public.inventory_levels USING (
  EXISTS (SELECT 1 FROM public.branches b WHERE b.id=branch_id AND public.claremm_is_org_member(b.organization_id)));
ALTER POLICY levels_write ON public.inventory_levels USING (
  EXISTS (SELECT 1 FROM public.branches b WHERE b.id=branch_id AND public.claremm_can_edit_org(b.organization_id)));
`;
const memberIds = Array.from({ length: 8 }, (_, index) => uuid(index + 1));
async function setup() {
  const { count, synthetic } = (await db.query("select count(*)::int as count, count(*) filter(where source_system='capacity')::int as synthetic from public.products")).rows[0];
  assert.equal(count, synthetic, 'La base debe contener solo los datos sintéticos de esta prueba');
  assert([0,10_000].includes(count));
  await db.query(`grant usage on schema public,auth to authenticated;
    grant select on all tables in schema public to authenticated;
    revoke select on public.rastro_operation_batches,public.rastro_operation_lines from authenticated;
    grant execute on function auth.uid() to authenticated;
    grant select on rastro_private.locations to authenticated;
    drop policy if exists rastro_products_insert on public.products;
    drop policy if exists rastro_products_update on public.products;
    drop policy if exists rastro_products_delete on public.products;
    drop policy if exists products_write on public.products;
    create policy products_write on public.products for all to authenticated
      using (public.claremm_can_edit_org(organization_id)) with check (public.claremm_can_edit_org(organization_id));`);
  await db.query(`insert into auth.users(id,email)
    select actor, actor||'@rastro.test' from unnest($1::uuid[]) actor on conflict(id) do nothing`, [memberIds]);
  await db.query(`insert into public.organizations(id,name,created_by) values
    ($1,'Capacidad A',$4),($2,'Capacidad B',$5),($3,'Capacidad suspendida',$6) on conflict(id) do nothing`, [org, uuid(11), uuid(12), actor, uuid(6), uuid(8)]);
  await db.query(`insert into public.organization_members(organization_id,user_id,role) values
    ($1,$4,'admin'),($1,$5,'editor'),($1,$6,'operator'),($1,$7,'viewer'),($1,$8,'operator'),
    ($2,$9,'admin'),($3,$10,'admin') on conflict do nothing`, [org,uuid(11),uuid(12),...memberIds.filter((_, index) => index !== 6)]);
  await db.query(`insert into public.branches(id,organization_id,code,name) values
    ($1,$4,'NUEVO_LEON','Sucursal A1'),($2,$4,'JUAREZ','Sucursal A2'),($3,$5,'NUEVO_LEON','Sucursal B1') on conflict(id) do nothing`, [branch,uuid(21),uuid(22),org,uuid(11)]);
  await db.query(`insert into public.corridas(id,organization_id,linea,nombre,product_type,size_system,size_brand,size_values)
    values($1,$3,'ROPA','CH a XL','ropa','MX','MUESTRA',array['CH','M','G','XL']),
          ($2,$4,'ROPA','CH a XL','ropa','MX','MUESTRA',array['CH','M','G','XL']) on conflict(id) do nothing`,
    [uuid(31),uuid(32),org,uuid(11)]);
  await db.query(`insert into rastro_private.scopes values($1,$2,$3) on conflict do nothing`, [org,uuid(5),branch]);
  await db.query("insert into rastro_private.plans values ('pilot','Piloto',10,4,100,1500,10000,268435456) on conflict do nothing");
  await db.query(`insert into rastro_private.tenants(organization_id,state,subscription,currency,timezone,business)
    values($1,'suspended','paused','MXN','America/Mexico_City','footwear') on conflict do nothing`, [uuid(12)]);
  await db.query(`insert into rastro_private.locations(organization_id,branch_id,room,zone,shelf)
    select b.organization_id,b.id,lpad(((s-1)/25+1)::text,2,'0'),'A','A-'||lpad(s::text,2,'0')
    from public.branches b cross join generate_series(1,100) s where b.id=any($1::uuid[]) on conflict do nothing`, [[branch,uuid(21),uuid(22)]]);
}

async function seed(from, to) {
  const conn = await db.connect();
  try {
    await conn.query('begin');
    await conn.query(`create temporary table added_search (id uuid, n integer, org uuid, branch uuid,
      type text, brand text, color text, style text) on commit drop`);
    await conn.query(`insert into added_search
      select md5('search-product-'||n)::uuid,n,
        case when n%5=0 then $4::uuid else $3::uuid end,
        case when n%5=0 then $7::uuid when n%3=0 then $6::uuid else $5::uuid end,
        case when n%4=0 then 'ropa' else 'calzado' end,
        (array['FLEXI','MIRLO','OCMI','LIBETY','MUESTRA','PIRMA','VIT'])[(n/7)%7+1],
        (array['NEGRO','BLANCO','GRIS','BEIGE','NEGRO TEXTIL'])[(n/11)%5+1],
        case when n=34 then '000034' when n=901 then 'COS901' when n=5807 then '005807'
          when n%149=0 then 'VIT'||n when n%199=0 then 'COS'||n else 'Z'||lpad(n::text,7,'0') end
      from generate_series($1::int,$2::int) n`, [from,to,org,uuid(11),branch,uuid(21),uuid(22)]);
    await conn.query(`insert into public.products(id,organization_id,source_system,source_id,match_key,estilo,
      marca,color,codigo_barras,product_type,activo,linea,sublinea,acabado,material,clasificacion,precio,corrida,size_run_id)
      select id,org,'capacity',n::text,style||'|'||color,style,brand,color,lpad((7500380000000+n)::text,13,'0'),
        type,n%97<>0,case when type='ropa' then 'ROPA' else 'DAMA' end,
        case when type='ropa' then 'PLAYERA' else 'TENIS' end,
        case when type='ropa' then 'TEXTIL' else 'PIEL' end,
        case when type='ropa' then 'ALGODON' else 'PIEL' end,'CASUAL',399+n%450,
        case when type='ropa' then 'CH-XL' else '21.5-26.0' end,
        case when type='ropa' then case when org=$1 then $2::uuid else $3::uuid end end from added_search`, [org,uuid(31),uuid(32)]);
    await conn.query(`insert into public.product_variants(id,product_id,size)
      select md5(a.id::text||s.ord)::uuid,a.id,s.size from added_search a
      cross join lateral unnest(case when type='ropa' then array['CH','M','G','XL'] else
        array['21.5',case when n%2=0 then '23,5' else '23.50' end,'24.0','25.0'] end)
        with ordinality s(size,ord) where a.n%5<>1`);
    await conn.query(`insert into public.inventory_levels(branch_id,variant_id,quantity)
      select a.branch,v.id,case when a.n%7=0 then 0 else 1+a.n%6 end
      from added_search a join public.product_variants v on v.product_id=a.id where a.n%5<>2`);
    await conn.query(`with ranked as (
        select l.id,l.branch_id,row_number() over(partition by l.branch_id order by l.shelf) position
        from rastro_private.locations l where l.branch_id=any($2::uuid[])
      )
      insert into public.rastro_product_locations(organization_id,branch_id,product_id,location_id,source,created_by)
      select a.org,a.branch,a.id,l.id,'manual',$1 from added_search a join ranked l
      on l.branch_id=a.branch and l.position=(a.n/3)%100+1 where a.n%3=0`, [actor,[branch,uuid(21),uuid(22)]]);
    await conn.query(`insert into rastro_private.media_galleries(organization_id,product_id,legacy_image)
      select org,id,'' from added_search where n%4=1`);
    await conn.query(`insert into rastro_private.product_media(organization_id,product_id,id,name,alt,position,state,author,revision,fingerprint,roles,variants)
      select org,id,md5(id::text||'photo')::uuid,'sintetica.webp','',1,'active',$1,1,repeat('a',64),
        array['base','thumbnail'],'{}'::jsonb from added_search where n%4=1`, [actor]);
    await conn.query('commit');
  } catch (error) {
    await conn.query('rollback');
    throw error;
  } finally { conn.release(); }
  for (const table of ['products','product_variants','inventory_levels','rastro_product_locations']) {
    await db.query('analyze public.' + table);
  }
}

const head = 'select p.id,p.estilo from public.products p where p.organization_id=$1 and p.activo ';
const order = ' order by p.estilo,p.id';
const queries = {
  barcode: [head + " and p.codigo_barras='7500380000034'" + order + ' limit 21', [org]],
  exact: [head + " and public.rastro_style_key(p.estilo)='34'" + order + ' limit 21', [org]],
  prefix: [head + " and public.rastro_style_key(p.estilo) like 'VIT%'" + order + ' limit 21', [org]],
  combined: [head + " and p.marca='FLEXI' and public.rastro_color_key(p.color)='NEGRO'" + order + ' limit 21', [org]],
  size: [head + " and exists(select from public.product_variants v where v.product_id=p.id and public.rastro_size_key(v.size)='23.5')" + order + ' limit 21', [org]],
  stockSize: [head + " and exists(select from public.product_variants v join public.inventory_levels s on s.variant_id=v.id where v.product_id=p.id and public.rastro_size_key(v.size)='23.5' and s.branch_id=$2 and s.quantity>0)" + order + ' limit 21', [org,branch]],
  shelf: [head + " and exists(select from public.rastro_product_location_rows l where l.product_id=p.id and l.branch_id=$2 and l.shelf_key='A-03')" + order + ' limit 21', [org,branch]],
  keyset: [head + " and p.estilo>'Z0007000'" + order + ' limit 21', [org]],
  deep: [head + order + ' offset $2 limit 21', [org]],
  count: ['select count(*) from public.products p where p.organization_id=$1 and p.activo', [org]],
};
const rounded = value => Math.round(value * 100) / 100;
const percentile = (sorted, fraction) => sorted.length ? rounded(sorted[Math.ceil(sorted.length * fraction) - 1]) : null;
async function asActor(conn, user = actor) {
  await conn.query('begin read only');
  await conn.query("set local statement_timeout='3000ms'");
  await conn.query('set local role authenticated');
  await conn.query("select set_config('request.jwt.claim.sub',$1,true)", [user]);
}
async function measure(volume, phase, concurrency, samples = 2) {
  const conns = await Promise.all(Array.from({ length: concurrency }, () => db.connect()));
  try {
    for (const [route,[query,args]] of Object.entries(queries)) {
      const parameters = route === 'deep' ? [...args,Math.floor(volume*0.50)] : args;
      const observations = (await Promise.all(conns.map(async conn => {
        const times = [];
        for (let repetition=0; repetition<samples; repetition++) {
          await asActor(conn);
          const started = performance.now();
          try {
            const response = await conn.query(query, parameters);
            times.push({ elapsed: performance.now() - started, rows: response.rowCount });
          } catch (error) {
            if (error.code !== '57014') throw error;
            times.push({ elapsed: performance.now() - started, timeout: true });
          } finally { await conn.query('rollback'); }
        }
        return times;
      }))).flat();
      const success = observations.filter(row => !row.timeout).map(row => row.elapsed).sort((a,b) => a-b);
      results.push({volume,phase,concurrency,route,samples:observations.length,timeouts:observations.length-success.length,
        rows:observations.find(row => !row.timeout)?.rows ?? null,p50:percentile(success,.5),p95:percentile(success,.95),p99:percentile(success,.99)});
    }
  } finally { for (const conn of conns) conn.release(); }
  await save();
  console.log([volume,phase,concurrency].join(' '));
}
async function visibility() {
  const checks = [];
  const conn = await db.connect();
  try {
    const ids = (await conn.query("select array_agg(md5('search-product-'||n)::uuid) ids from generate_series(1,39) n")).rows[0].ids;
    for (const user of memberIds) {
      await asActor(conn,user);
      try {
        const response = await conn.query(`select
          (select array_agg(organization_id order by organization_id) from (select distinct organization_id from public.products where id=any($1::uuid[])) p) as organizations,
          (select count(*)::int from public.product_variants v join public.products p on p.id=v.product_id where p.id=any($1::uuid[])) as variants,
          (select count(*)::int from public.inventory_levels s join public.product_variants v on v.id=s.variant_id
            join public.products p on p.id=v.product_id where p.id=any($1::uuid[])) as levels`, [ids]);
        checks.push(response.rows[0]);
      } finally { await conn.query('rollback'); }
    }
    return checks;
  } finally { conn.release(); }
}
async function volumeFacts(volume) {
  const payload = await db.query(`select version() as database,
    (select count(*) from public.products) products,
    (select count(*) from public.product_variants) variants,
    (select count(*) from public.inventory_levels) levels,
    (select count(*) from public.rastro_product_locations) locations,
    (select count(*) from rastro_private.product_media) photos,
    pg_relation_size('rastro_products_active_style_page_idx') active_order_bytes,
    pg_relation_size('rastro_variants_size_product_idx') size_index_bytes`);
  phases.push({volume,...payload.rows[0]});
}
async function plans(volume, phase) {
  const conn = await db.connect();
  const result = {};
  try {
    for (const [route,[query,args]] of Object.entries(queries)) {
      await asActor(conn);
      try {
        const res = await conn.query('explain (analyze,buffers,format json) '+query,
          route === 'deep' ? [...args,Math.floor(volume*0.50)] : args);
        result[route] = res.rows[0]['QUERY PLAN'][0];
      } catch (error) {
        if (error.code !== '57014') throw error;
        result[route] = { timeout: true };
      } finally { await conn.query('rollback'); }
    }
  } finally { conn.release(); }
  await writeFile(output.replace(/\.json$/, '-') + volume + '-' + phase + '.json', JSON.stringify(result,null,2));
}

try {
  await setup();
  let previous = (await db.query('select count(*)::int as n from public.products')).rows[0].n;
  for (const volume of [10_000,50_000,100_000,250_000]) {
    await db.query(originalPolicies);
    if (previous < volume) await seed(previous + 1, volume);
    previous = volume;
    const visible = volume === 10_000 ? await visibility() : null;
    await measure(volume,'baseline',1,1);
    if (volume === 50_000) await plans(volume,'baseline');
    await db.query(await sql('rastro-search-rls.sql'));
    if (visible) {
      assert.deepEqual(await visibility(),visible);
      assert.deepEqual(visible.map(row => Boolean(row.organizations)),[true,true,true,true,false,true,false,false]);
    }
    if (volume === 50_000) await plans(volume,'rls');
    for (const index of ['rastro-search-active-order.sql','rastro-search-variant-size.sql']) await db.query(await sql(index));
    await volumeFacts(volume);
    if (volume === 50_000) await plans(volume,'candidate');
    for (const concurrency of [1,5,10,25]) await measure(volume,'candidate',concurrency);
    await db.query('drop index public.rastro_products_active_style_page_idx,public.rastro_variants_size_product_idx');
  }
} finally { await db.end(); }
