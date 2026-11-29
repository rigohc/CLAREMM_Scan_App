import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';

const page = (condition, ordering = 'p.estilo,p.id') => `
  with page as materialized (
    select p.id,p.estilo,p.color,p.marca,p.corrida,p.precio
    from public.products p where p.organization_id=$1 and p.activo ${condition}
    order by ${ordering} limit 21
  )
  select page.*,
    coalesce((select jsonb_agg(jsonb_build_object('size', v.size, 'branch', l.branch_id, 'quantity', l.quantity))
      from public.product_variants v join public.inventory_levels l on l.variant_id=v.id
      where v.product_id=page.id and l.branch_id=$2), '[]') stock,
    exists(select 1 from public.saz_product_registry r where r.organization_id=$1 and r.product_id=page.id) registered
  from page`;

const structured = "and p.marca ilike 'MIRLO%' and p.color ilike 'ROJO'";
const byWords = ["(p.estilo='MIRLO' or p.codigo_barras='MIRLO' or p.color ilike 'MIRLO%' or p.marca ilike 'MIRLO%'",
  "or p.linea ilike 'MIRLO%' or p.sublinea ilike 'MIRLO%') and",
  "(p.color ilike '%ROJO%' or p.marca ilike '%ROJO%' or p.linea ilike '%ROJO%' or p.sublinea ilike '%ROJO%')"].join(' ');
const queries = {
  inicio: page(''),
  estilo: page("and (p.estilo in ('000034','00034','0034','034','34') or p.codigo_barras='000034')"),
  texto: page('and ' + byWords),
  filtros: page(structured),
  igualdad: page("and public.rastro_normalize_key(p.marca)='MIRLO' and public.rastro_color_key(p.color)='ROJO'"),
  igualdadPersistida: page("and p.fixture_marca_key='MIRLO' and p.fixture_color_key='ROJO'"),
  cursor: page("and (p.estilo>'RA001001' or (p.estilo='RA001001' and p.id>'00000000-0000-0000-0000-000000000000'))"),
  ordenPrecio: page(structured, 'p.precio desc,p.id desc'),
  ordenMarca: page("and p.color ilike 'ROJO'", 'p.marca,p.id'),
  sucursalTalla: page(`and exists(select 1 from public.product_variants v
    join public.inventory_levels l on l.variant_id=v.id where v.product_id=p.id and l.branch_id=$2
      and l.quantity>0 and v.size in ('21','21.0','21.00','21,0','21,00'))`),
  dashboard: `select count(distinct public.rastro_style_key(p.estilo)) as styles,
    count(distinct (public.rastro_style_key(p.estilo),public.rastro_color_key(p.color),public.rastro_size_key(v.size))) as variants,
    sum(l.quantity) as pairs
    from public.inventory_levels l join public.product_variants v on v.id=l.variant_id
    join public.products p on p.id=v.product_id and p.organization_id=$1 and p.activo
    where l.branch_id=$2 and l.quantity>0`,
};

const candidateIndexes = `
  create index fixture_page_style_idx on public.products (organization_id, estilo, id) where activo;
  create index fixture_page_brand_idx on public.products (organization_id, marca, id) where activo;
  create index fixture_page_price_idx on public.products (organization_id, precio, id) where activo;
  create index fixture_active_barcode_idx on public.products (organization_id, codigo_barras) where activo;
  create index fixture_exact_brand_color_idx on public.products
    (organization_id, public.rastro_normalize_key(marca), public.rastro_color_key(color), estilo, id) where activo;
`;
const trgmIndexes = `
  create extension if not exists pg_trgm;
  create index fixture_brand_trgm on public.products using gin (marca gin_trgm_ops) where activo;
  create index fixture_color_trgm on public.products using gin (color gin_trgm_ops) where activo;
  create index fixture_line_trgm on public.products using gin (linea gin_trgm_ops) where activo;
  create index fixture_subline_trgm on public.products using gin (sublinea gin_trgm_ops) where activo;
`;
const storedColumns = `
  alter table public.products
    add column fixture_marca_key text generated always as (public.rastro_normalize_key(marca)) stored,
    add column fixture_color_key text generated always as (public.rastro_color_key(color)) stored;
  create index fixture_stored_brand_color_idx on public.products
    (organization_id, fixture_marca_key, fixture_color_key, estilo, id) where activo;
`;
const standardQueries = Object.keys(queries).filter(name => name !== 'igualdadPersistida');

const percentile = (times, fraction) => Number(times[Math.ceil(times.length * fraction) - 1].toFixed(3));

export async function benchmark(admin, reader, { user, org, branch, beginAs, pilot }) {
  await admin.query("insert into public.organizations(id,name,created_by) values($1,'Benchmark aislado',$2)", [org, user]);
  await admin.query("insert into public.organization_members(organization_id,user_id,role) values($1,$2,'viewer')", [org, user]);
  await admin.query("insert into public.branches(id,organization_id,code,name) values($1,$2,'NUEVO_LEON','Sucursal benchmark')", [branch, org]);
  const measurements = [];
  const plans = {};
  const parameters = [org, branch];
  const candidatesOnly = process.env.RASTRO_BENCH_CANDIDATES_ONLY === '1';
  const storedOnly = process.env.RASTRO_BENCH_STORED_ONLY === '1';

  async function measure(records, indexes, names, samples) {
    const cap = Number(process.env.RASTRO_BENCH_SAMPLE_CAP);
    if (Number.isInteger(cap) && cap >= 5) samples = Math.min(cap, samples);
    await beginAs(reader, user);
    await reader.query("set local statement_timeout='20s'");
    try {
      for (const name of names) {
        await reader.query('savepoint query_measurement');
        const sql = queries[name];
        const measurement = { records, indexes, consulta: name, samples };
        try {
          const { rows } = await reader.query(sql, parameters);
          assert.ok(rows.length && rows.length <= 21, name);
          const times = [];
          for (let sample = 0; sample <= samples; sample++) {
            const response = await reader.query('explain (analyze, buffers, timing off, format json) ' + sql, parameters);
            const plan = response.rows[0]['QUERY PLAN'][0];
            if (sample === 0) plans[records + '/' + indexes + '/' + name] = plan;
            else times.push(plan['Execution Time']);
          }
          times.sort((a, b) => a - b);
          Object.assign(measurement, { p50: percentile(times, .5), p95: percentile(times, .95), p99: percentile(times, .99) });
        } catch (error) {
          if (error.code !== '57014') throw error;
          await reader.query('rollback to savepoint query_measurement');
          measurement.timeoutMs = 20_000;
        }
        await reader.query('release savepoint query_measurement');
        measurements.push(measurement);
        console.error(JSON.stringify(measurement));
        if (process.env.RASTRO_BENCH_OUT) {
          await writeFile(process.env.RASTRO_BENCH_OUT, JSON.stringify({ measurements, plans }, null, 2) + '\n');
        }
      }
    } finally { await reader.query('rollback'); }
  }

  let seeded = 0;
  const core = ['inicio', 'estilo', 'texto', 'filtros', 'sucursalTalla'];
  for (const records of (candidatesOnly || storedOnly) ? [50_000] : [2500, 10_000, 50_000]) {
    await admin.query(`
      with products as (
        insert into public.products(organization_id,source_system,source_id,match_key,estilo,color,marca,linea,sublinea,corrida,precio,codigo_barras)
        select $1,'benchmark',n::text,n::text,
          case when n=1 then '034' else 'RA'||lpad(((n+2)/3)::text,6,'0') end,
          (array['ROJO','NEGRO','MARINO','ROSA','BLANCO','CAFÉ'])[1+(n%6)],
          case when (n/7)%11=0 then 'MIRLO' when n%9=0 then 'MIRLO KIDS' else 'OTRA' end,
          (array['NIÑAS','DAMA','JOVEN'])[1+(n%3)], case when n%4=0 then 'BOTA' else 'TENIS' end,
          '18.0-21.5', 350+n%450, (7500000000000+n)::text
        from generate_series($3::int,$4::int) n returning id,source_id,estilo,color
      ), variants as (
        insert into public.product_variants(product_id,size)
        select id,talla from products cross join (values ('21.0'),('21.5')) sizes(talla)
        where source_id::int%3<>0 returning id,product_id
      ), registry as (
        insert into public.saz_product_registry(organization_id,product_id,lookup_key,estilo,color)
        select $1,id,source_id,estilo,color from products where source_id::int%7=0 returning id
      )
      insert into public.inventory_levels(branch_id,variant_id,quantity)
      select $2,id,1+(ascii(right(id::text,1))%6) from variants`, [org, branch, seeded + 1, records]);
    seeded = records;
    await admin.query('analyze public.products,public.product_variants,public.inventory_levels,public.saz_product_registry');
    if (!candidatesOnly && !storedOnly) {
      await measure(records, pilot ? 'RLS de piloto' : 'base', records === 50_000 ? standardQueries : core, records === 50_000 ? 25 : 15);
    }
  }
  if (!storedOnly) {
    await admin.query(candidateIndexes);
    await admin.query('analyze public.products');
    await measure(50_000, pilot ? 'RLS + compuestos' : 'compuestos',
      candidatesOnly ? ['texto', 'filtros', 'igualdad'] : standardQueries.filter(name => name !== 'dashboard'), 25);
    await admin.query(trgmIndexes);
    await admin.query('analyze public.products');
    await measure(50_000, pilot ? 'RLS + compuestos + trgm' : 'compuestos + trgm', ['texto', 'filtros', 'igualdad'], 100);
  }
  await admin.query(storedColumns);
  await admin.query('analyze public.products');
  await measure(50_000, pilot ? 'RLS + columnas persistidas' : 'columnas persistidas', ['igualdadPersistida'], 100);
  console.table(measurements);
}
