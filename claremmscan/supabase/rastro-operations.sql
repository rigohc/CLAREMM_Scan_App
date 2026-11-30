-- Rastro Fase 6 · piloto local. Aplicar después de escáner en nube y catálogo.
begin;

create table if not exists public.rastro_operation_batches (
  id uuid primary key,
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  actor uuid not null,
  kind text not null check (kind in ('import', 'cut')),
  provider text,
  mode text check (mode in ('sum', 'set')),
  source_file text not null,
  source_hash text not null,
  manifest text not null,
  cutoff_at timestamptz,
  compared_at timestamptz not null default statement_timestamp(),
  status text not null check (status in ('preview', 'committed', 'review', 'reviewed')),
  summary jsonb not null default '{}'::jsonb,
  resolution jsonb,
  receipt jsonb,
  check ((kind = 'import' and mode is not null and provider is null and cutoff_at is null)
      or (kind = 'cut' and mode is null and provider = 'saz' and cutoff_at is not null))
);

create table if not exists public.rastro_operation_lines (
  batch_id uuid not null references public.rastro_operation_batches(id),
  position integer not null,
  source_rows integer[] not null default '{}',
  product_id uuid references public.products(id),
  variant_id uuid references public.product_variants(id),
  style text not null,
  color text not null,
  size text not null,
  barcode text not null default '',
  external_ref text not null default '',
  catalog_style text,
  catalog_color text,
  run text,
  quantity integer,
  previous integer,
  proposed integer,
  verdict text not null,
  primary key (batch_id, position)
);
create index if not exists rastro_operation_line_product on public.rastro_operation_lines(batch_id,product_id,size);
create index if not exists rastro_operation_line_variant on public.rastro_operation_lines(batch_id,variant_id) where variant_id is not null;
create index if not exists rastro_operation_history on public.rastro_operation_batches(organization_id, branch_id, kind, compared_at desc, id desc);
create index if not exists rastro_operation_find_barcode on public.products(organization_id, codigo_barras) where activo and codigo_barras <> '';
create index if not exists rastro_operation_scan_movement on public.rastro_scan_receipts(organization_id, movement_id);
create index if not exists rastro_operation_move_chronology on public.inventory_movements_relational(organization_id,created_at desc,id desc);

alter table public.rastro_operation_batches enable row level security;
alter table public.rastro_operation_lines enable row level security;
revoke all on public.rastro_operation_batches, public.rastro_operation_lines from public, anon, authenticated;

create or replace function public.rastro_ops_access(p_org uuid, p_branch uuid, p_write boolean)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if p_org is null or auth.uid() is null or not public.claremm_is_org_member(p_org)
    or (p_write and (p_branch is null or not public.claremm_can_edit_org(p_org)))
    or (p_branch is not null and not exists (
      select 1 from public.branches where id = p_branch and organization_id = p_org and active
    )) then
    raise exception 'La empresa o la sucursal no permite esta operación.' using errcode = '42501';
  end if;
end
$$;

-- Las representaciones ya canónicas evitan renormalizar cada nivel del lote.
create or replace function public.rastro_ops_size(value text)
returns text language sql immutable as $$
  select case when value collate pg_catalog."C" ~ '^([1-9][0-9]{0,11}[.][05]|0[.]5)$'
    then value else public.rastro_size_key(value) end
$$;

create or replace function public.rastro_ops_style(value text)
returns text language sql immutable as $$
  select case when value collate pg_catalog."C" ~ '^[A-Z0-9-]+$'
    then regexp_replace(value,'^0+([0-9])','\1') else public.rastro_style_key(value) end
$$;

-- Un solo cotejo set-based. Una talla histórica equivalente conserva su identificador.
create or replace function public.rastro_ops_plan(p_org uuid, p_branch uuid, p_mode text, p_rows jsonb)
returns table (source_rows integer[], product_id uuid, variant_id uuid, style text, color text, size text,
  barcode text, external_ref text, catalog_style text, catalog_color text, run text,
  quantity integer, previous integer, proposed integer, verdict text)
language sql stable set search_path = '' as $$
  with raw as materialized (
    select ordinality as seq, coalesce((val->>'row')::integer, ordinality::integer) as row_number,
      case when jsonb_typeof(val->'sourceRows')='array' then array(select value::integer from jsonb_array_elements_text(val->'sourceRows')) end as trace,
      left(btrim(coalesce(val->>'style','')),120) as style,
      left(btrim(coalesce(val->>'color','')),120) as color,
      left(btrim(coalesce(val->>'size','')),32) as original_size,
      left(btrim(coalesce(val->>'barcode','')),100) as barcode,
      left(btrim(regexp_replace(coalesce(val->>'externalRef',''), '[\r\n]+', ' ', 'g')),160) as external_ref,
      left(btrim(coalesce(val->>'issue','')),200) as issue,
      case when val->>'quantity' ~ '^[0-9]{1,9}$' then (val->>'quantity')::integer end as qty
    from jsonb_array_elements(p_rows) with ordinality e(val, ordinality)
  ), incoming_colors as materialized (
    select color,public.rastro_color_key(color) ck from (select distinct color from raw) source
  ), input as materialized (
    select raw.*,public.rastro_ops_style(style) sk,c.ck,public.rastro_ops_size(original_size) size
    from raw join incoming_colors c using (color)
  ), keys as materialized (
    select distinct sk,ck,barcode from input where issue = '' and size <> '' and qty is not null
  ), style_candidates as materialized (
    select k.sk,k.ck,k.barcode,p.id,p.codigo_barras,p.color
    from keys k join public.products p on p.organization_id=p_org and p.activo
      and public.rastro_style_key(p.estilo)=k.sk
    where k.sk<>''
  ), candidate_colors as materialized (
    select color,public.rastro_color_key(color) ck from (select distinct color from style_candidates) source
  ), candidates as (
    select p.sk,p.ck,p.barcode,p.id,p.codigo_barras from style_candidates p
      join candidate_colors c on c.color=p.color and c.ck=p.ck
    union all
    select k.sk,k.ck,k.barcode,p.id,p.codigo_barras
    from keys k join public.products p on p.organization_id=p_org and p.activo and p.codigo_barras=k.barcode
    where k.sk='' and k.ck='' and k.barcode<>'' and p.codigo_barras<>''
  ), products as materialized (
    select p.sk,p.ck,p.barcode,count(*) matches,
      count(*) filter (where p.barcode <> '' and p.codigo_barras = p.barcode) barcode_count,
      min(p.id::text)::uuid pid
    from candidates p group by p.sk,p.ck,p.barcode
  ), matched as (
    select i.*,
      case when k.matches = 1 and (i.barcode = '' or k.barcode_count = 1) then k.pid end pid,
      case
        when i.issue <> '' then i.issue
        when i.size = '' then 'Talla inválida'
        when i.qty is null or (p_mode = 'sum' and i.qty = 0) then 'Cantidad inválida'
        when (i.style = '') <> (i.color = '') or (i.style = '' and i.barcode = '') then 'Faltan datos de identidad'
        when k.matches > 1 then 'Identidad ambigua'
        when k.matches = 1 and i.barcode <> '' and k.barcode_count <> 1 then 'Código comercial incompatible'
        when coalesce(k.matches,0) = 0 then 'Producto sin correspondencia'
      end rejected
    from input i left join products k on (k.sk,k.ck,k.barcode)=(i.sk,i.ck,i.barcode)
  ), grouped as (
    select array_agg(row_number order by seq) sources, (array_agg(trace::text order by seq))[1]::integer[] trace,
      pid, size, sum(qty) qty,
      (array_agg(style order by seq))[1] style, (array_agg(color order by seq))[1] color,
      (array_agg(barcode order by seq))[1] barcode,
      coalesce(string_agg(distinct nullif(external_ref,''),chr(10) order by nullif(external_ref,'')),'') external_ref
    from matched where rejected is null group by pid, size
  ), variants as materialized (
    select g.*, p.estilo, p.color catalog_color, p.corrida, p.linea,
      v.variants, v.variant_id, v.have
    from grouped g join public.products p on p.id = g.pid
    left join lateral (
      select count(v.id) variants, min(v.id::text)::uuid variant_id, coalesce(sum(l.quantity),0) have
      from public.product_variants v left join public.inventory_levels l on l.variant_id = v.id and l.branch_id = p_branch
      where v.product_id = g.pid and public.rastro_ops_size(v.size) = g.size
    ) v on true
  ), run_keys as materialized (
    select corrida,public.rastro_run_key(corrida) run_key from (
      select distinct corrida from variants where variants=0 and p_mode is not null
    ) missing
  ), checked as (
    select v.*,
      case
        when v.qty > 999999999 or v.have > 2147483647 or (p_mode = 'sum' and v.have + v.qty > 2147483647) then 'Cantidad fuera de límite'
        when p_mode is not null and v.variants > 1 then 'Variantes históricas ambiguas'
        when p_mode is not null and v.variants = 0 and not exists (
          select 1 from public.estilo_corridas e join public.corridas c on c.id = e.corrida_id
          where e.organization_id = p_org and c.organization_id = p_org and c.activa
            and e.estilo_key = replace(public.rastro_style_key(v.estilo),'-','')
            and regexp_replace(public.rastro_normalize_key(c.linea), '^(NINA|NINO)$','\1S') =
                regexp_replace(public.rastro_normalize_key(v.linea), '^(NINA|NINO)$','\1S')
            and case when runs.run_key ~ '^[0-9]+([.]5)?-[0-9]+([.]5)?$' then
              c.talla_inicial = split_part(runs.run_key,'-',1)::numeric and c.talla_final = split_part(runs.run_key,'-',2)::numeric
              else false end
            and v.size::numeric between c.talla_inicial and c.talla_final
            and mod(v.size::numeric-c.talla_inicial, nullif(c.incremento,0)) = 0
        ) and not (
          case when runs.run_key ~ '^[0-9]+([.]5)?-[0-9]+([.]5)?$' then
            v.size::numeric between split_part(runs.run_key,'-',1)::numeric and split_part(runs.run_key,'-',2)::numeric
            and not exists (
              select 1 from public.estilo_corridas e join public.corridas c on c.id = e.corrida_id
              where e.organization_id=p_org and c.organization_id=p_org and c.activa
                and e.estilo_key=replace(public.rastro_style_key(v.estilo),'-','')
                and c.talla_inicial=split_part(runs.run_key,'-',1)::numeric and c.talla_final=split_part(runs.run_key,'-',2)::numeric
                and regexp_replace(public.rastro_normalize_key(c.linea), '^(NINA|NINO)$','\1S') =
                    regexp_replace(public.rastro_normalize_key(v.linea), '^(NINA|NINO)$','\1S')
            )
            else false end
        ) then 'Talla fuera de la corrida vigente'
      end rejected
    from variants v left join run_keys runs using (corrida)
  )
  select coalesce(c.trace,c.sources),c.pid,c.variant_id,c.style,c.color,c.size,c.barcode,c.external_ref,c.estilo,c.catalog_color,c.corrida,
    case when c.qty <= 2147483647 then c.qty::integer end,
    case when c.have <= 2147483647 then c.have::integer end,
    case when c.rejected is null and p_mode = 'sum' then (c.have+c.qty)::integer
      when c.rejected is null then c.qty::integer end,
    coalesce(c.rejected, case when p_mode is not null then 'Lista' when c.have = c.qty then 'Coincide'
      when c.have > c.qty then 'Rastro mayor' else 'SAZ mayor' end)
  from checked c
  union all
  select array[m.row_number],null,null,m.style,m.color,coalesce(nullif(m.size,''),m.original_size),
    m.barcode,m.external_ref,null,null,null,m.qty,null,null,m.rejected
  from matched m where m.rejected is not null
$$;

create or replace function public.rastro_ops_prepare(p_org uuid, p_branch uuid, p_id uuid, p_meta jsonb, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = '' set statement_timeout = '180s'
set plan_cache_mode = force_custom_plan set work_mem = '32MB' as $$
declare
  b public.rastro_operation_batches%rowtype;
  v_kind text := p_meta->>'kind';
  v_provider text := p_meta->>'provider';
  v_mode text := p_meta->>'mode';
  v_file text := btrim(p_meta->>'file');
  v_hash text := p_meta->>'hash';
  v_cutoff timestamptz := (p_meta->>'cutoff')::timestamptz;
  v_manifest text;
  v_summary jsonb;
begin
  perform public.rastro_ops_access(p_org,p_branch,true);
  if p_id is null or coalesce(v_kind,'') not in ('import','cut') or coalesce(length(v_file),0) not between 1 and 250
    or coalesce(v_hash,'') !~ '^[a-f0-9]{64}$' or jsonb_typeof(p_rows) is distinct from 'array'
    or jsonb_array_length(p_rows) not between 1 and 50000 or pg_column_size(p_rows) > 18000000
    or (v_kind='import' and (coalesce(v_mode,'') not in ('sum','set') or v_provider is not null or v_cutoff is not null))
    or (v_kind='cut' and (v_provider is distinct from 'saz' or v_mode is not null or v_cutoff is null or not isfinite(v_cutoff)
      or v_cutoff > statement_timestamp())) then
    raise exception 'El archivo, el modo o el corte no son válidos.' using errcode = '22023';
  end if;
  if v_kind='import' and exists (select 1 from public.branches where id=p_branch and code='JUAREZ') then
    raise exception 'JUÁREZ conserva su captura autorizada. La carga masiva está bloqueada.' using errcode = '42501';
  end if;
  v_manifest := encode(sha256(convert_to(jsonb_build_array(p_org,p_branch,p_meta,p_rows)::text,'UTF8')),'hex');
  perform pg_advisory_xact_lock(hashtextextended('RastroOperation:' || p_id::text,0));
  select * into b from public.rastro_operation_batches where id=p_id;
  if found then
    if b.actor <> auth.uid() or b.organization_id <> p_org or b.branch_id <> p_branch or b.manifest <> v_manifest then
      raise exception 'El identificador ya pertenece a otra operación.' using errcode = '22023';
    end if;
    return to_jsonb(b) - 'manifest';
  end if;
  insert into public.rastro_operation_batches(id,organization_id,branch_id,actor,kind,provider,mode,source_file,source_hash,
    manifest,cutoff_at,status)
  values(p_id,p_org,p_branch,auth.uid(),v_kind,v_provider,v_mode,v_file,v_hash,v_manifest,v_cutoff,
    case when v_kind='cut' then 'review' else 'preview' end);
  -- Cotejo y filas ausentes ven el mismo snapshot MVCC.
  with plan as materialized (
    select * from public.rastro_ops_plan(p_org,p_branch,v_mode,p_rows)
  ), blocked as materialized (
    select distinct public.rastro_style_key(line.style) as sk,public.rastro_color_key(line.color) as ck,
      public.rastro_size_key(line.size) as size
    from plan line where v_kind='cut' and line.product_id is null and line.style<>''
  ), absent_from_file as materialized (
    select array[]::integer[] source_rows,p.id as product_id,min(v.id::text)::uuid as variant_id,p.estilo as style,p.color,
      sizes.size,'' as barcode,'' as external_ref,p.estilo as catalog_style,p.color as catalog_color,p.corrida as run,
      null::integer as quantity,least(sum(l.quantity),2147483647)::integer as previous,null::integer as proposed,'Sin fila externa' as verdict
    from public.inventory_levels l join public.product_variants v on v.id=l.variant_id
      join public.products p on p.id=v.product_id and p.organization_id=p_org and p.activo
      cross join lateral (select public.rastro_ops_size(v.size) size) sizes
    where v_kind='cut' and l.branch_id=p_branch and l.quantity>0 and sizes.size<>''
      and not exists (select 1 from plan line where line.product_id=p.id and line.size=sizes.size)
    group by p.id,sizes.size
  ), without_external as (
    select absent.* from absent_from_file absent
    where not exists (select 1 from blocked item where item.sk=public.rastro_ops_style(absent.style)
      and item.ck=public.rastro_color_key(absent.color) and (item.size='' or item.size=absent.size))
  ), combined as (
    select * from plan union all select * from without_external
  )
  insert into public.rastro_operation_lines(batch_id,position,source_rows,product_id,variant_id,style,color,size,barcode,
    external_ref,catalog_style,catalog_color,run,quantity,previous,proposed,verdict)
  select p_id,row_number() over(order by result.source_rows[1] nulls last,result.product_id,result.size,result.style,result.color),result.*
  from combined result;
  select jsonb_build_object('lines',count(*),'sourceRows',jsonb_array_length(p_rows),
    'ready',count(*) filter(where verdict='Lista'),'changes',count(*) filter(where verdict='Lista' and previous<>proposed),
    'matches',count(*) filter(where verdict='Coincide'),'differences',count(*) filter(where verdict in ('SAZ mayor','Rastro mayor')),
    'toLoad',count(*) filter(where verdict='Rastro mayor'),
    'withoutExternal',count(*) filter(where verdict='Sin fila externa'),
    'issues',count(*) filter(where verdict not in ('Lista','Coincide','SAZ mayor','Rastro mayor','Sin fila externa')))
  into v_summary from public.rastro_operation_lines where batch_id=p_id;
  update public.rastro_operation_batches set summary=v_summary where id=p_id returning * into b;
  return to_jsonb(b)-'manifest';
end
$$;

create or replace function public.rastro_ops_commit(p_org uuid, p_branch uuid, p_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' set statement_timeout = '180s'
set plan_cache_mode = force_custom_plan set work_mem = '32MB' as $$
declare
  b public.rastro_operation_batches%rowtype;
  v_reason text := btrim(p_reason);
  v_inputs jsonb;
  v_moves integer;
  v_delta bigint;
  v_run uuid;
  v_receipt jsonb;
begin
  perform public.rastro_ops_access(p_org,p_branch,true);
  if coalesce(length(v_reason),0) not between 3 and 300 then
    raise exception 'Registra un motivo de 3 a 300 caracteres.' using errcode = '22023';
  end if;
  if not exists(select 1 from public.branches where id=p_branch and code<>'JUAREZ') then
    raise exception 'La carga masiva de JUÁREZ está bloqueada.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('RastroStockBranch:'||p_org||':'||p_branch,0));
  perform public.rastro_ops_access(p_org,p_branch,true);
  select * into b from public.rastro_operation_batches
    where id=p_id and organization_id=p_org and branch_id=p_branch and kind='import' for update;
  if not found or b.actor<>auth.uid() then raise exception 'El lote no está disponible para este operador.' using errcode = '42501'; end if;
  if b.receipt is not null then
    if b.receipt->>'reason'<>v_reason then raise exception 'El lote ya se confirmó con otro motivo.' using errcode = '22023'; end if;
    return b.receipt;
  end if;
  if coalesce((b.summary->>'ready')::integer,0)=0 then raise exception 'El lote no contiene filas aplicables.' using errcode = '22023'; end if;
  perform p.id from public.products p where p.organization_id=p_org and p.id in (
    select l.product_id from public.rastro_operation_lines l where l.batch_id=p_id and l.verdict='Lista'
  ) order by p.id for no key update;
  perform s.variant_id from public.inventory_levels s where s.branch_id=p_branch and s.variant_id in (
    select l.variant_id from public.rastro_operation_lines l where l.batch_id=p_id and l.verdict='Lista'
  ) order by s.variant_id for update;

  select jsonb_agg(jsonb_build_object('row',position,'style',style,'color',color,'size',size,'barcode',barcode,'quantity',quantity))
    into v_inputs from public.rastro_operation_lines where batch_id=p_id and verdict='Lista';
  if exists (
    with expected as materialized (
      select position,product_id,variant_id,catalog_style,catalog_color,run,previous,proposed
      from public.rastro_operation_lines where batch_id=p_id and verdict='Lista'
    ), refreshed as materialized (
      select source_rows[1] as position,product_id,variant_id,catalog_style,catalog_color,run,previous,proposed,verdict
      from public.rastro_ops_plan(p_org,p_branch,b.mode,v_inputs)
    )
    select 1 from expected old full join refreshed live on live.position=old.position
    where old.position is null or live.position is null or live.verdict<>'Lista'
      or (live.product_id,live.variant_id,live.catalog_style,live.catalog_color,live.run,live.previous,live.proposed)
        is distinct from (old.product_id,old.variant_id,old.catalog_style,old.catalog_color,old.run,old.previous,old.proposed)
  ) then raise exception 'Cambió el catálogo o el saldo. Genera una vista previa nueva.' using errcode = '40001'; end if;

  insert into public.product_variants(product_id,size)
  select product_id,size from public.rastro_operation_lines where batch_id=p_id and verdict='Lista'
    and previous<>proposed and variant_id is null
  order by product_id,size on conflict (product_id,size) do nothing;
  update public.rastro_operation_lines l set variant_id=v.id from public.product_variants v
  where l.batch_id=p_id and l.verdict='Lista' and l.previous<>l.proposed and l.variant_id is null
    and v.product_id=l.product_id and public.rastro_ops_size(v.size)=l.size;
  select count(*) into v_moves from public.rastro_operation_lines where batch_id=p_id and verdict='Lista' and previous<>proposed;
  with targets as materialized (
    select variant_id,previous,proposed from public.rastro_operation_lines
    where batch_id=p_id and verdict='Lista' and previous<>proposed
  ), updated as (
    update public.inventory_levels level set quantity=t.proposed,updated_by=auth.uid(),updated_at=now()
    from targets t where level.branch_id=p_branch and level.variant_id=t.variant_id and level.quantity=t.previous
    returning level.variant_id
  ), created as (
    insert into public.inventory_levels(branch_id,variant_id,quantity,updated_by)
    select p_branch,t.variant_id,t.proposed,auth.uid() from targets t
    where t.previous=0 and not exists (
      select 1 from public.inventory_levels level where level.branch_id=p_branch and level.variant_id=t.variant_id
    ) order by t.variant_id
    on conflict (branch_id,variant_id) do nothing returning variant_id
  ) select (select count(*) from updated)+(select count(*) from created) into v_delta;
  if v_delta<>v_moves then raise exception 'Cambió el saldo durante la confirmación.' using errcode = '40001'; end if;

  insert into public.inventory_movements_relational(organization_id,branch_id,variant_id,operation,previous_quantity,
    quantity,new_quantity,reason,import_key,created_by)
  select p_org,p_branch,variant_id,case when b.mode='sum' then 'add' else 'set' end,previous,quantity,proposed,
    v_reason,'rastro-import:'||p_id||':'||position,auth.uid()
  from public.rastro_operation_lines where batch_id=p_id and verdict='Lista' and previous<>proposed;
  select coalesce(sum(proposed::bigint-previous),0) into v_delta from public.rastro_operation_lines
    where batch_id=p_id and verdict='Lista' and previous<>proposed;
  insert into public.inventory_migration_runs(organization_id,branch_id,source_summary,product_count,variant_count,pair_count,created_by)
  select p_org,p_branch,jsonb_build_object('batch_id',p_id,'file',b.source_file,'sha256',b.source_hash,
    'mode',b.mode,'domain_event',case when b.mode='sum' then 'StockIncreased' else 'StockSet' end,'netPairs',v_delta),
    count(distinct product_id)::integer,v_moves,least(sum(quantity)::bigint,2147483647)::integer,auth.uid()
  from public.rastro_operation_lines where batch_id=p_id and verdict='Lista'
  returning id into v_run;
  v_receipt := jsonb_build_object('batch',p_id,'run',v_run,'actor',auth.uid(),'branch',p_branch,
    'mode',b.mode,'reason',v_reason,'at',statement_timestamp(),'movements',v_moves,'netPairs',v_delta);
  update public.rastro_operation_batches set status='committed',receipt=v_receipt where id=p_id;
  return v_receipt;
end
$$;

create or replace function public.rastro_ops_review(p_org uuid,p_branch uuid,p_id uuid,p_note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare b public.rastro_operation_batches%rowtype;
begin
  perform public.rastro_ops_access(p_org,p_branch,true);
  if coalesce(length(btrim(p_note)),0) not between 3 and 300 then
    raise exception 'Registra una nota de 3 a 300 caracteres.' using errcode='22023';
  end if;
  select * into b from public.rastro_operation_batches where organization_id=p_org and branch_id=p_branch and id=p_id and kind='cut' for update;
  if not found then raise exception 'El corte no está disponible.' using errcode='42501'; end if;
  perform public.rastro_ops_access(p_org,p_branch,true);
  if b.resolution is not null then
    if b.resolution->>'actor'=auth.uid()::text and b.resolution->>'note'=btrim(p_note) then return b.resolution; end if;
    raise exception 'Otro operador ya revisó este corte.' using errcode='40001';
  end if;
  b.resolution := jsonb_build_object('actor',auth.uid(),'at',statement_timestamp(),'note',btrim(p_note));
  update public.rastro_operation_batches set status='reviewed',resolution=b.resolution where id=p_id;
  return b.resolution;
end
$$;

create or replace function public.rastro_ops_batches(p_org uuid,p_branch uuid,p_kind text,p_before timestamptz,p_id uuid,p_limit integer)
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform public.rastro_ops_access(p_org,p_branch,false);
  return query select to_jsonb(b)-'manifest' from public.rastro_operation_batches b
    join public.branches branch on branch.id=b.branch_id and branch.active
    where b.organization_id=p_org and (p_branch is null or b.branch_id=p_branch) and b.kind=p_kind
      and (p_before is null or (b.compared_at,b.id)<(p_before,p_id))
    order by b.compared_at desc,b.id desc limit least(greatest(p_limit,1),200);
end
$$;

create or replace function public.rastro_ops_batch(p_org uuid,p_branch uuid,p_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_result jsonb;
begin
  perform public.rastro_ops_access(p_org,p_branch,false);
  select to_jsonb(b)-'manifest' into v_result from public.rastro_operation_batches b join public.branches branch on branch.id=b.branch_id and branch.active
    where b.organization_id=p_org and b.id=p_id and (p_branch is null or b.branch_id=p_branch);
  return v_result;
end
$$;

create or replace function public.rastro_ops_lines(p_org uuid,p_branch uuid,p_id uuid,p_after integer,p_limit integer)
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
declare v_branch uuid;
begin
  perform public.rastro_ops_access(p_org,p_branch,false);
  select b.branch_id into v_branch from public.rastro_operation_batches b join public.branches branch on branch.id=b.branch_id and branch.active
    where b.organization_id=p_org and b.id=p_id and (p_branch is null or b.branch_id=p_branch);
  if v_branch is null then
    raise exception 'El lote no está disponible.' using errcode='42501';
  end if;
  return query select to_jsonb(page)||jsonb_build_object('movement_id',m.id)
  from (
    select l.* from public.rastro_operation_lines l where l.batch_id=p_id and l.position>coalesce(p_after,0)
      order by l.position limit least(greatest(p_limit,1),400)
  ) page left join public.inventory_movements_relational m on m.organization_id=p_org and m.branch_id=v_branch
    and m.import_key='rastro-import:'||p_id||':'||page.position
  order by page.position;
end
$$;

create or replace function public.rastro_ops_movements(p_org uuid,p_branch uuid,p_filters jsonb,p_before timestamptz,p_id uuid,p_limit integer)
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
declare v_product uuid := (p_filters->>'product')::uuid;
  v_actor uuid := (p_filters->>'actor')::uuid;
  v_session uuid := (p_filters->>'session')::uuid;
  v_batch text := p_filters->>'batch';
  v_movement uuid := (p_filters->>'movement')::uuid;
  v_read_evidence boolean;
begin
  perform public.rastro_ops_access(p_org,p_branch,false);
  v_read_evidence := public.claremm_can_edit_org(p_org);
  return query select jsonb_build_object('id',m.id,'branch',m.branch_id,'branchName',b.name,'at',m.created_at,
    'actor',m.created_by,'operation',m.operation,'origin',origin.name,'previous',m.previous_quantity,'delta',m.new_quantity::bigint-m.previous_quantity,
    'next',m.new_quantity,'quantity',m.quantity,'reason',m.reason,'product',p.id,'style',p.estilo,'color',p.color,'size',v.size,
    'batch',line.batch_id,'legacyBatch',historic.batch,'legacyRun',legacy.id,
    'reference',coalesce(nullif(line.external_ref,''),m.import_key),
    'session',case when v_read_evidence then scan.intent->>'session' end,
    'capture',case when v_read_evidence then scan.intent->>'capture' end,
    'receipt',case when v_read_evidence then scan.receipt end)
  from public.inventory_movements_relational m
    join public.branches b on b.id=m.branch_id and b.organization_id=p_org and b.active
    join public.product_variants v on v.id=m.variant_id
    join public.products p on p.id=v.product_id and p.organization_id=p_org
    left join lateral (
      select l.batch_id,l.external_ref from public.rastro_operation_batches operation
        join public.rastro_operation_lines l on l.batch_id=operation.id
      where operation.organization_id=p_org and operation.branch_id=m.branch_id and operation.kind='import'
        and m.import_key='rastro-import:'||l.batch_id||':'||l.position
        and l.batch_id=case when m.import_key ~ '^rastro-import:[a-f0-9-]{36}:[1-9][0-9]{0,5}$'
          and split_part(m.import_key,':',2) ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' then split_part(m.import_key,':',2)::uuid end
        and l.position=case when m.import_key ~ '^rastro-import:[a-f0-9-]{36}:[1-9][0-9]{0,5}$'
          then split_part(m.import_key,':',3)::integer end
    ) line on true
    left join public.rastro_scan_receipts scan on scan.organization_id=p_org and scan.movement_id=m.id and v_read_evidence
    left join lateral (select substring(m.reason from '^API carga sucursal · (.+) · (?:sum|set)$') as batch
      where m.import_key like 'api-v1:%') historic on true
    left join lateral (select run.id from public.inventory_migration_runs run where run.organization_id=p_org
      and historic.batch is not null and run.branch_id=m.branch_id and run.source_summary->>'batch_id'=historic.batch
      order by run.created_at desc limit 1) legacy on true
    cross join lateral (select case when line.batch_id is not null then 'import'
      when scan.movement_id is not null or m.reason='Captura scanner · Rastro' then 'scanner'
      when m.import_key like 'api-v1:%' then 'api'
      when m.import_key like 'StockIncreased:%' then 'entry' else 'historic' end name) origin
  where m.organization_id=p_org and (p_branch is null or m.branch_id=p_branch)
    and (v_product is null or p.id=v_product) and (v_actor is null or m.created_by=v_actor)
    and (v_session is null or scan.intent->>'session'=v_session::text)
    and (v_batch is null or line.batch_id::text=v_batch or historic.batch=v_batch) and (v_movement is null or m.id=v_movement)
    and (p_filters->>'operation' is null or m.operation=p_filters->>'operation')
    and (p_filters->>'origin' is null or origin.name=p_filters->>'origin')
    and (p_filters->>'reference' is null or m.import_key=p_filters->>'reference'
      or (p_filters->>'reference')=any(string_to_array(line.external_ref,chr(10))))
    and (p_filters->>'style' is null or public.rastro_style_key(p.estilo)=any(array(select jsonb_array_elements_text(p_filters->'styles'))))
    and (p_filters->>'from' is null or m.created_at >= (p_filters->>'from')::timestamptz)
    and (p_filters->>'to' is null or m.created_at < (p_filters->>'to')::timestamptz)
    and (p_before is null or (m.created_at,m.id)<(p_before,p_id))
  order by m.created_at desc,m.id desc limit least(greatest(p_limit,1),400);
end
$$;

-- Consulta paginada de la relación existente. Sin saldos replicados.
create or replace function public.rastro_ops_stock(p_org uuid,p_branch uuid,p_after uuid,p_size text,p_limit integer,p_pending boolean)
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform public.rastro_ops_access(p_org,p_branch,false);
  if p_branch is null then raise exception 'Selecciona una sucursal.' using errcode='22023'; end if;
  return query
  with stock as (
    select p.id,public.rastro_ops_size(v.size) as size,sum(l.quantity)::bigint as pairs
    from public.products p join public.product_variants v on v.product_id=p.id
      join public.inventory_levels l on l.variant_id=v.id and l.branch_id=p_branch
    where p.organization_id=p_org and p.activo and l.quantity>0
      and (p_after is null or p.id>=p_after) and public.rastro_ops_size(v.size)<>''
    group by p.id,public.rastro_ops_size(v.size)
  ), page as (
    select s.*, ext.pairs external, ext.registered
    from stock s
    left join lateral (
      select coalesce(sum(ss.quantity),0)::bigint pairs, count(distinct r.id)>0 registered
      from public.saz_product_registry r left join public.saz_registered_stock ss
        on ss.registry_id=r.id and ss.organization_id=p_org and ss.branch_id=p_branch and public.rastro_ops_size(ss.size)=s.size
      where r.organization_id=p_org and r.product_id=s.id
    ) ext on true
    where (p_after is null or (s.id,s.size)>(p_after,p_size))
      and (not p_pending or s.pairs>ext.pairs)
    order by s.id,s.size limit least(greatest(p_limit,1),400)
  )
  select jsonb_build_object('product',p.id,'style',p.estilo,'color',p.color,'size',page.size,
    'brand',p.marca,'run',p.corrida,'pairs',page.pairs,'external',page.external,'registered',page.registered,
    'state',p.estado,'source',p.source_system,'ambiguous',case when p_pending then exists(
      select 1 from public.products peer where peer.organization_id=p_org and peer.activo and peer.id<>p.id
        and public.rastro_style_key(peer.estilo)=public.rastro_style_key(p.estilo)
        and public.rastro_color_key(peer.color)=public.rastro_color_key(p.color)) end,'record',case when p_pending then
      to_jsonb(p)-'source_id'-'organization_id'-'match_key'-'ficha_imagen'-'imagen_thumbnail' end)
  from page join public.products p on p.id=page.id order by p.id,page.size;
end
$$;

-- La consulta del registro oficial también preserva fichas sin existencia declarada.
create or replace function public.rastro_ops_registry(p_org uuid,p_branch uuid,p_after uuid,p_size text,p_limit integer)
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform public.rastro_ops_access(p_org,p_branch,false);
  if p_branch is null then raise exception 'Selecciona una sucursal.' using errcode='22023'; end if;
  return query with registered as (
    select p.id,coalesce(public.rastro_ops_size(ss.size),'') as size,min(r.lookup_key) as reference, sum(ss.quantity)::bigint as external,
      bool_or(r.id is not null) registered,max(ss.registered_at) as registered_at
    from public.products p left join public.saz_product_registry r on r.product_id=p.id and r.organization_id=p_org
      left join public.saz_registered_stock ss on ss.registry_id=r.id and ss.organization_id=p_org and ss.branch_id=p_branch
    where p.organization_id=p_org and p.activo and (r.id is not null or p.source_system='saz_precargado')
      and (p_after is null or p.id>=p_after)
    group by p.id,public.rastro_ops_size(ss.size)
  ), page as (
    select * from registered r where p_after is null or (r.id,r.size)>(p_after,p_size)
      order by r.id,r.size limit least(greatest(p_limit,1),400)
  )
  select jsonb_build_object('product',p.id,'style',p.estilo,'color',p.color,'size',page.size,'brand',p.marca,'run',p.corrida,
    'external',page.external,'registered',page.registered,'reference',page.reference,'registeredAt',page.registered_at,'state',p.estado,'source',p.source_system)
  from page join public.products p on p.id=page.id order by p.id,page.size;
end
$$;

do $$
declare signature text;
begin
  foreach signature in array array[
    'rastro_ops_access(uuid,uuid,boolean)','rastro_ops_size(text)','rastro_ops_style(text)','rastro_ops_plan(uuid,uuid,text,jsonb)',
    'rastro_ops_prepare(uuid,uuid,uuid,jsonb,jsonb)','rastro_ops_commit(uuid,uuid,uuid,text)',
    'rastro_ops_review(uuid,uuid,uuid,text)','rastro_ops_batches(uuid,uuid,text,timestamptz,uuid,integer)',
    'rastro_ops_batch(uuid,uuid,uuid)','rastro_ops_lines(uuid,uuid,uuid,integer,integer)',
    'rastro_ops_movements(uuid,uuid,jsonb,timestamptz,uuid,integer)','rastro_ops_stock(uuid,uuid,uuid,text,integer,boolean)',
    'rastro_ops_registry(uuid,uuid,uuid,text,integer)']
  loop
    execute format('revoke all on function public.%s from public, anon, authenticated',signature);
    if signature !~ '^rastro_ops_(access|plan|size|style)\(' then
      execute format('grant execute on function public.%s to authenticated',signature);
    end if;
  end loop;
end
$$;

notify pgrst, 'reload schema';
commit;
