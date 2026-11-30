import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { catalogIntent, createInventoryRepository, rpcCatalogWriter } from '../app/inventory-repository.mjs';

import { installRastroFixture } from './rastro-sql-fixture.mjs';
import { verifyIdentities } from './rastro-identities.mjs';
const PGlite = process.env.RASTRO_PGLITE || '@electric-sql/pglite';
const { PGlite: Postgres } = await import(PGlite);

const db = new Postgres();
const org = randomUUID();
const outsiderOrg = randomUUID();
const user = randomUUID();
const viewer = randomUUID();
const branch = randomUUID();
const anchor = randomUUID();
const secondary = randomUUID();
const otherRun = randomUUID();
const thirdStyle = randomUUID();
const foreignProduct = randomUUID();
const variant = randomUUID();
let actor = user;
const uid = () => db.query("select set_config('rastro_fixture.user_id', $1, false)", [actor]);
const find = async ids => (await db.query('select * from public.products where id = any($1::uuid[]) order by id', [ids])).rows;
const withRole = async operation => {
  await uid();
  await db.exec('set role authenticated');
  try { return await operation(); } finally { await db.exec('reset role'); }
};

try {
  await installRastroFixture(db, { embedded: true });
  await verifyIdentities(db);

  await db.query('insert into auth.users values ($1),($2)', [user, viewer]);
  await db.query("insert into public.organizations(id,name,created_by) values ($1,'Rastro local',$3),($2,'Otra empresa',$3)", [org, outsiderOrg, user]);
  await db.query("insert into public.organization_members(organization_id,user_id,role) values ($1,$2,'operator'),($1,$3,'viewer')", [org, user, viewer]);
  await db.query("insert into public.branches(id,organization_id,code,name) values ($1,$2,'JUAREZ','Juárez')", [branch, org]);
  const products = [
    [anchor, org, '000034', 'NEGRO', '18.0-21.5', 450],
    [secondary, org, '034', 'ROJO', '18-21.5', 470],
    [otherRun, org, '34', 'NEGRO', '21.5-27.0', 500],
    [thirdStyle, org, '0899', 'NEGRO', '18-21.5', 350],
    [foreignProduct, outsiderOrg, '034', 'NEGRO', '18-21.5', 675],
  ];
  for (const [id, organization, style, color, run, price] of products) {
    await db.query(`insert into public.products(id,organization_id,source_system,source_id,match_key,estilo,color,marca,linea,corrida,precio)
      values ($1::uuid,$2,'scanner',$1::uuid::text,$3||'|'||$4||'|MIRLO',$3,$4,'MIRLO','NIÑAS',$5,$6)`, [id, organization, style, color, run, price]);
  }
  await db.query("insert into public.product_variants(id,product_id,size) values ($1,$2,'21.0')", [variant, anchor]);
  await db.query("insert into public.inventory_levels(branch_id,variant_id,quantity) values ($1,$2,7)", [branch, variant]);
  const [catalogRun] = (await db.query("insert into public.corridas(organization_id,linea,nombre,talla_inicial,talla_final,incremento) values ($1,'NIÑAS','18–21.5',18,21.5,0.5) returning id", [org])).rows;
  await db.query("insert into public.estilo_corridas(organization_id,estilo_key,corrida_id) values ($1,'34',$2)", [org, catalogRun.id]);

  const context = { user: { id: user }, organization: { id: org }, branches: [{ id: branch }], canOperate: true };
  const detail = async () => ({ id: anchor, estilo: '034', products: await find([anchor, secondary, otherRun]), runs: [] });
  let uploadFailure = false;
  let calledRpc = 0;
  const client = {
    async rpc(name, options) {
      calledRpc++;
      assert.equal(name, 'rastro_apply_catalog_command');
      try {
        const res = await withRole(() => db.query('select public.rastro_apply_catalog_command($1,$2::jsonb) as receipt',
          [options.p_organization, JSON.stringify(options.p_intent)]));
        return { data: res.rows[0].receipt };
      } catch (error) { return { error }; }
    },
    storage: { from: bucket => ({ async upload(path, blob) {
      if (uploadFailure) return { error: { statusCode: 503, message: 'Storage de prueba no disponible' } };
      const res = await db.query('insert into storage.objects(bucket_id,name,metadata) values ($1,$2,$3::jsonb) on conflict do nothing returning name',
        [bucket, path, JSON.stringify({ mimetype: blob.type, size: blob.size })]);
      return res.rows.length ? {} : { error: { statusCode: 409 } };
    } }) },
  };
  const receipts = [];
  const repository = createInventoryRepository({
    source: { detail }, context, writer: rpcCatalogWriter(client), isOnline: () => true, onChange: event => receipts.push(event),
  });
  const prepare = (kind, value, state) => repository.preview({ kind, value, productId: anchor, reason: 'Validación aislada' }, state);
  const initial = await detail();
  const price = prepare('price', '525.50', initial);
  assert.equal(price.overwrite, true);
  assert.equal(price.records.length, 2);
  await assert.rejects(repository.commit(price, false), { code: 'confirmation' });
  const request = repository.commit(price, true);
  assert.equal(repository.commit(price, true), request);
  const first = await request;
  assert.equal(first.updated, 2);
  assert.deepEqual(await repository.commit(price, true), first);
  assert.deepEqual((await find([anchor, secondary, otherRun, foreignProduct])).map(row => [row.id, Number(row.precio)]).sort(),
    [[anchor, 525.5], [secondary, 525.5], [otherRun, 500], [foreignProduct, 675]].sort());
  await assert.rejects(repository.commit(prepare('price', 510, initial), true), { code: 'conflict' });
  assert.equal((await db.query('select count(*)::int as count from public.rastro_catalog_events')).rows[0].count, 1);

  const png = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==', 'base64')], { type: 'image/png' });
  const image = prepare('image', png, await detail());
  assert.equal(image.records.length, 2);
  const countBeforeUpload = calledRpc;
  uploadFailure = true;
  await assert.rejects(repository.commit(image, true), { code: 'upload' });
  assert.equal(calledRpc, countBeforeUpload);
  assert.equal((await db.query('select count(*)::int as count from storage.objects')).rows[0].count, 0);
  uploadFailure = false;
  await assert.rejects(repository.commit(prepare('image', new Blob([new Uint8Array(8)], { type: 'image/png' }), await detail()), true), { code: 'validation' });
  assert.throws(() => prepare('image', new Blob([new Uint8Array(102401)], { type: 'image/png' }), initial), { code: 'validation' });
  const imageReceipt = await repository.commit(image, true);
  assert.deepEqual(await repository.commit(image, true), imageReceipt);
  const attached = await find([anchor, secondary, otherRun]);
  assert.ok(attached.filter(row => row.color === 'NEGRO').every(row => row.imagen.endsWith('/000034-NEGRO.png')));
  assert.equal(attached.find(row => row.id === secondary).imagen, '');
  assert.equal((await db.query('select count(*)::int as count from storage.objects')).rows[0].count, 1);
  const staleImage = prepare('image', png, initial);
  await assert.rejects(repository.commit(staleImage, true), { code: 'conflict' });
  const expiredPath = (await db.query('select name from storage.objects where name like $1', ['%/' + staleImage.eventId + '/%'])).rows[0].name;
  assert.equal((await db.query('select * from public.rastro_orphan_images($1)', [org])).rows.length, 0);
  await db.query("update storage.objects set created_at=now()-interval '9 days'");
  const candidates = await db.query('select path from public.rastro_orphan_images($1)', [org]);
  assert.deepEqual(candidates.rows.map(row => row.path), [expiredPath]);
  await assert.rejects(repository.commit(staleImage, true), { code: 'validation' });
  await db.query('update public.products set imagen_thumbnail=$1 where id=$2', [expiredPath, secondary]);
  assert.equal((await db.query('select * from public.rastro_orphan_images($1)', [org])).rows.length, 0);
  await withRole(async () => { await assert.rejects(db.query('select * from public.rastro_orphan_images($1)', [org]), { code: '42501' }); });

  await assert.rejects(repository.commit(prepare('style', '000899', await detail()), true), { code: 'duplicate' });
  const rename = prepare('style', 'FIX100', await detail());
  actor = viewer;
  await assert.rejects(repository.commit(rename, true), { code: 'permission' });
  actor = user;
  const forbidden = await client.rpc('rastro_apply_catalog_command', {
    p_organization: outsiderOrg, p_intent: { ...rename, confirmed: true, productId: foreignProduct },
  });
  assert.equal(forbidden.error.code, '42501');
  assert.equal((await repository.commit(rename, true)).updated, 3);
  assert.ok((await find([anchor, secondary, otherRun])).every(row => row.estilo === 'FIX100' && row.match_key.startsWith('FIX100|')));
  assert.equal((await db.query('select estilo_key from public.estilo_corridas where corrida_id = $1', [catalogRun.id])).rows[0].estilo_key, 'FIX100');
  assert.equal((await db.query('select quantity from public.inventory_levels where variant_id = $1', [variant])).rows[0].quantity, 7);

  const changed = await detail();
  const field = prepare('fields', { proveedor: 'Proveedor confirmado', marca: 'MARCA DE PRUEBA' }, changed);
  const parallel = prepare('fields', { proveedor: 'Edición sobre la misma versión' }, changed);
  assert.deepEqual(field.records.map(row => row.id), [anchor]);
  assert.equal(field.records[0].previous.marca, 'MIRLO');
  await repository.commit(field, true);
  await assert.rejects(repository.commit(parallel, true), { code: 'conflict' });
  assert.equal((await find([anchor]))[0].proveedor, 'Proveedor confirmado');
  assert.equal((await find([anchor]))[0].match_key, 'FIX100|NEGRO|MARCA DE PRUEBA');
  assert.equal((await find([secondary]))[0].marca, 'MIRLO');
  await db.query("insert into public.saz_product_registry(organization_id,product_id,lookup_key,estilo,color) values ($1,$2,'FIX100|NEGRO','FIX100','NEGRO')",
    [org, anchor]);
  const sazDetail = await detail();
  await assert.rejects(repository.commit(prepare('style', 'FIX200', sazDetail), true), { code: 'validation' });
  sazDetail.products.find(row => row.id === anchor).registry = [{ id: 'fixture' }];
  assert.throws(() => prepare('style', 'FIX200', sazDetail), { code: 'saz_identity' });
  const visible = await withRole(() => db.query('select id from public.products where id = $1', [foreignProduct]));
  assert.equal(visible.rows.length, 0);
  assert.throws(() => catalogIntent({ kind: 'price', value: '-1', reason: 'prueba', productId: anchor }, initial), { code: 'validation' });
  assert.equal((await db.query('select count(*)::int as count from public.rastro_catalog_events')).rows[0].count, 4);
  assert.equal(receipts.length, 6);
  repository.close();
  console.log('PostgreSQL aislado · precio, imagen, corrección, historial, idempotencia, concurrencia y permisos verificados');

  if (process.env.RASTRO_SQL_BENCH === '1') {
    const benchmarkOrg = randomUUID();
    const benchmarkBranch = randomUUID();
    await db.query("insert into public.organizations(id,name,created_by) values ($1,'Benchmark aislado',$2)", [benchmarkOrg, user]);
    await db.query("insert into public.organization_members(organization_id,user_id,role) values ($1,$2,'viewer')", [benchmarkOrg, user]);
    await db.query("insert into public.branches(id,organization_id,code,name) values ($1,$2,'NUEVO_LEON','Sucursal de prueba')", [benchmarkBranch, benchmarkOrg]);
    const queries = {
      initial: ['', []],
      exact: ["and p.estilo in ('000034','00034','0034','034','34','PI34')", []],
      text: ["and (p.marca ilike 'MIRLO%' or p.color ilike 'MIRLO%') and (p.color ilike '%ROJO%' or p.marca ilike '%ROJO%')", []],
      branch: ["and exists (select 1 from public.product_variants v join public.inventory_levels l on l.variant_id=v.id where v.product_id=p.id and l.branch_id=$2 and l.quantity>0)", [benchmarkBranch]],
    };
    const reports = [];
    let seeded = 0;
    async function measureQueries(records, indexes = 'vigentes') {
      const report = { records, indexes };
      await withRole(async () => {
        for (const [name, [condition, extra]] of Object.entries(queries)) {
          const start = performance.now();
          const { rows } = await db.query(`with page as materialized (
            select p.id,p.estilo,p.color,p.marca,p.corrida,p.precio from public.products p
            where p.organization_id=$1 and p.activo ${condition} order by p.estilo,p.id limit 21
          ) select page.*, coalesce((select jsonb_agg(jsonb_build_object('size',v.size,'quantity',l.quantity))
            from public.product_variants v join public.inventory_levels l on l.variant_id=v.id where v.product_id=page.id), '[]') as stock
          from page`, [benchmarkOrg, ...extra]);
          assert.ok(rows.length > 0 && rows.length <= 21);
          report[name + 'Ms'] = Number((performance.now() - start).toFixed(2));
        }
      });
      reports.push(report);
    }
    for (const records of [2500, 10_000, 50_000]) {
      await db.query(`
        with inserted as (
          insert into public.products(organization_id,source_system,source_id,match_key,estilo,color,marca,linea,sublinea,corrida,precio)
          select $1,'benchmark',n::text,n::text,case when n=1 then '034' else 'RA'||lpad(n::text,6,'0') end,
            case when n%5=0 then 'ROJO' else 'NEGRO' end, case when n%10=0 then 'MIRLO' else 'OTRA' end,
            'NIÑAS','BOTA','18.0-21.5',599
          from generate_series($3::integer,$4::integer) n returning id,source_id
        ), variants as (
          insert into public.product_variants(product_id,size) select id,'21.0' from inserted where source_id::integer%3=0 returning id
        )
        insert into public.inventory_levels(branch_id,variant_id,quantity) select $2,id,2 from variants`,
      [benchmarkOrg, benchmarkBranch, seeded + 1, records]);
      seeded = records;
      await db.exec('analyze public.products, public.product_variants, public.inventory_levels');
      await measureQueries(records);
    }
    await db.exec(`create index fixture_catalog_page_idx on public.products (organization_id, estilo, id) where activo;
      analyze public.products;`);
    await measureQueries(seeded, 'índice de paginación');
    console.table(reports);
  }
} catch (error) {
  console.error(error.code || error.name, error.message, error.where || '');
  process.exitCode = 1;
} finally {
  await db.close();
}
