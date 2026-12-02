-- Phase 10.1. Apply after the release branch and catalog policies.
begin;

create function rastro_private.dynamic_size(p_size text)
returns text language sql immutable strict set search_path='' as $$
  select case
    when raw ~ '^[0-9]{1,6}([.][0-9]{1,3})?$' then
      case when raw::numeric > 0 then
        case when mod(raw::numeric,1)=0 then round(raw::numeric,1)::text else trim_scale(raw::numeric)::text end
      else '' end
    when raw ~ '^[A-Z0-9][A-Z0-9/.-]{0,23}$' and raw ~ '[A-Z]' then raw
    else '' end
  from (select replace(upper(btrim(p_size)),',','.') as raw) v
$$;

create function rastro_private.size_set(p_sizes text[])
returns text[] language sql immutable strict set search_path='' as $$
  select coalesce(array_agg(distinct value collate "C" order by value collate "C"),array[]::text[])
  from unnest(p_sizes) entry(value)
$$;

create function rastro_private.size_signature(p_sizes text[])
returns bytea language sql immutable strict set search_path='' as $$
  select sha256(convert_to(rastro_private.size_set(p_sizes)::text,'UTF8'))
$$;

create function rastro_private.valid_dynamic_sizes(p_sizes text[])
returns boolean language sql immutable strict set search_path='' as $$
  select cardinality(p_sizes) between 1 and 100
    and cardinality(p_sizes)=cardinality(rastro_private.size_set(p_sizes))
    and not exists(select 1 from unnest(p_sizes) entry(value)
      where value is null or value='' or value<>rastro_private.dynamic_size(value))
$$;

alter table public.corridas
  alter column talla_inicial drop not null, alter column talla_final drop not null, alter column incremento drop not null,
  add column product_type text not null default 'calzado',
  add column size_system text,
  add column size_brand text,
  add column size_values text[],
  add constraint corridas_size_type check (
    (product_type='calzado' and size_values is null and size_brand is null and size_system is null
      and talla_inicial is not null and talla_final is not null and incremento is not null)
    or (product_type in ('ropa','accesorios','otros') and talla_inicial is null and talla_final is null and incremento is null
      and size_system is not null and length(size_system) between 1 and 32 and size_brand is not null and length(size_brand)<=80
      and size_values is not null and rastro_private.valid_dynamic_sizes(size_values)));
create unique index corridas_dynamic_scope_unique on public.corridas
  (organization_id,product_type,size_brand,size_system,rastro_private.size_signature(size_values))
  where size_values is not null;
create index corridas_dynamic_scope_idx on public.corridas(organization_id,product_type,size_brand) where size_values is not null and activa;

alter table public.corridas add constraint corridas_org_type_id_key unique (organization_id,product_type,id);
alter table public.products
  add column product_type text not null default 'calzado',
  add column size_run_id uuid,
  add constraint products_size_run_scope_fkey foreign key (organization_id,product_type,size_run_id)
    references public.corridas(organization_id,product_type,id) on delete restrict,
  add constraint products_size_type check (
    (product_type='calzado' and size_run_id is null) or
    (product_type in ('ropa','accesorios','otros') and size_run_id is not null));

create function rastro_private.scan_size(p_reading jsonb)
returns text language sql immutable set search_path='' as $$
  select case when p_reading->>'productType' in ('ropa','accesorios','otros')
    then rastro_private.dynamic_size(p_reading->>'size') else public.rastro_size_key(p_reading->>'size') end
$$;

create index products_scan_style_prefix_idx on public.products
  (organization_id,public.rastro_style_key(estilo) text_pattern_ops) where activo;

create function public.rastro_scan_style_hints(p_org uuid,p_branch uuid,p_style text,p_prefix boolean)
returns text[] language plpgsql stable security definer set search_path='' as $$
begin
  if not rastro_private.branch_allows(p_org,p_branch,'review') then
    raise exception 'Catálogo fuera del alcance de la sucursal.' using errcode='42501';
  end if;
  if coalesce(p_style,'') !~ '^[A-Z0-9-]{3,80}$' then return array[]::text[]; end if;
  if p_prefix and p_style ~ '^[A-Z]' then
    return array(select distinct p.estilo from public.products p where p.organization_id=p_org
      and p.activo and public.rastro_style_key(p.estilo) like p_style||'%' order by p.estilo limit 12);
  end if;
  return array(select distinct p.estilo from public.products p where p.organization_id=p_org
    and p.activo and public.rastro_style_key(p.estilo)=p_style order by p.estilo limit 12);
end
$$;

create function public.rastro_scan_presentations(p_org uuid,p_branch uuid,p_style text,p_type text,p_brand text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not rastro_private.branch_allows(p_org,p_branch,'review') then
    raise exception 'Catálogo fuera del alcance de la sucursal.' using errcode='42501';
  end if;
  if coalesce(p_type,'') not in ('ropa','accesorios','otros') or coalesce(length(p_style),0) not between 1 and 90
    or coalesce(length(p_brand),0)>90 then raise exception 'Identidad de captura inválida.' using errcode='22023'; end if;
  with products as materialized (
    select p.id,p.estilo,p.color,p.marca,p.acabado,p.corrida,p.size_run_id,p.product_type,p.precio,p.codigo_barras,
      (p.product_type='calzado') as legacy
    from public.products p where p.organization_id=p_org and p.activo
      and (p.product_type=p_type or (p.product_type='calzado' and upper(p_type) in
        (public.rastro_normalize_key(p.linea),public.rastro_normalize_key(p.departamento))))
      and public.rastro_style_key(p.estilo)=p_style
    order by p.id limit 21
  ), runs as (
    select c.id,c.nombre,c.size_system,c.size_brand,c.size_values,c.product_type,
      exists(select 1 from products p where p.size_run_id=c.id) as assigned
    from public.corridas c where c.organization_id=p_org and c.product_type=p_type and c.size_values is not null and c.activa
      and (c.size_brand='' or c.size_brand=public.rastro_normalize_key(p_brand)
        or exists(select 1 from products p where p.size_run_id=c.id))
    order by assigned desc,(c.size_brand<>'') desc,c.nombre,c.id limit 25
  )
  select jsonb_build_object('products',coalesce((select jsonb_agg(to_jsonb(p)) from products p),'[]'),
    'runs',coalesce((select jsonb_agg(to_jsonb(r)) from runs r),'[]'),
    'complete',(select count(*)<=20 from products)) into result;
  return result;
end
$$;

create function public.rastro_scan_define_run(p_org uuid,p_branch uuid,p_type text,p_brand text,p_name text,p_system text,p_sizes text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  brand text:=public.rastro_normalize_key(p_brand);
  system text:=public.rastro_normalize_key(p_system);
  name text:=btrim(p_name);
  sizes text[];
  run public.corridas%rowtype;
  created boolean;
begin
  perform rastro_private.lock_branch_write(p_org,p_branch,'review');
  if coalesce(rastro_private.role(p_org),'') not in ('admin','editor') then
    raise exception 'Se requiere permiso de catálogo para definir corridas.' using errcode='42501';
  end if;
  if coalesce(p_type,'') not in ('ropa','accesorios','otros') or coalesce(length(name),0) not between 1 and 90
    or length(brand)>80 or length(system) not between 1 and 32 or coalesce(cardinality(p_sizes),0) not between 1 and 100 then
    raise exception 'Completa nombre, tipo, sistema y tallas.' using errcode='22023';
  end if;
  select array_agg(rastro_private.dynamic_size(v) order by position) into sizes
  from unnest(p_sizes) with ordinality item(v,position);
  if not rastro_private.valid_dynamic_sizes(sizes) then raise exception 'La corrida contiene tallas inválidas o repetidas.' using errcode='22023'; end if;

  insert into public.corridas(organization_id,linea,nombre,product_type,size_brand,size_system,size_values,created_by)
  values(p_org,upper(p_type),name,p_type,brand,system,sizes,auth.uid())
  on conflict (organization_id,product_type,size_brand,size_system,rastro_private.size_signature(size_values))
    where size_values is not null do nothing returning * into run;
  created := found;
  if not created then
    select * into strict run from public.corridas c where c.organization_id=p_org and c.product_type=p_type
      and c.size_brand=brand and c.size_system=system and c.size_values is not null
      and rastro_private.size_signature(c.size_values)=rastro_private.size_signature(sizes);
    if rastro_private.size_set(run.size_values) is distinct from rastro_private.size_set(sizes) then
      raise exception 'El catálogo no pudo verificar la equivalencia de tallas.' using errcode='22023';
    end if;
    if not run.activa then raise exception 'Ya existe una corrida equivalente archivada.' using errcode='22023'; end if;
  else
    insert into public.corrida_events(organization_id,event_type,corrida_id,motivo,payload,created_by)
    values(p_org,'SizeRunDefined',run.id,'Centro de revisión',jsonb_build_object('type',p_type,'system',system,'sizes',sizes),auth.uid());
  end if;
  return jsonb_build_object('id',run.id,'nombre',run.nombre,'size_brand',run.size_brand,'size_system',run.size_system,
    'size_values',run.size_values,'product_type',run.product_type,'created',created);
end
$$;

create function public.rastro_scan_create_presentation(p_org uuid,p_branch uuid,p_value jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
<<input>>
declare
  style text:=btrim(p_value->>'style');
  color text:=public.rastro_color_key(p_value->>'color');
  brand text:=btrim(p_value->>'brand');
  material text:=btrim(p_value->>'material');
  barcode text:=coalesce(btrim(p_value->>'barcode'),'');
  price text:=p_value->>'price';
  size text:=rastro_private.dynamic_size(p_value->>'size');
  run public.corridas%rowtype;
  existing uuid;
begin
  perform rastro_private.lock_branch_write(p_org,p_branch,'review');
  if coalesce(rastro_private.role(p_org),'') not in ('admin','editor') then
    raise exception 'Se requiere permiso de catálogo para crear fichas.' using errcode='42501';
  end if;
  if coalesce(length(style),0) not between 1 and 80 or public.rastro_style_key(style)=''
    or coalesce(length(color),0) not between 1 and 80 or coalesce(length(material),0) not between 1 and 80
    or coalesce(length(brand),0) not between 1 and 80 or length(barcode)>100
    or (price is not null and price !~ '^[0-9]{1,8}([.][0-9]{1,2})?$') then
    raise exception 'Completa estilo, color, marca y acabado con datos válidos.' using errcode='22023';
  end if;
  select c.* into run from public.corridas c where c.id=(p_value->>'run')::uuid and c.organization_id=p_org
    and c.product_type=p_value->>'type' and c.size_values is not null and c.activa for share;
  if not found or coalesce(size,'')='' or not(size=any(run.size_values))
    or run.size_brand not in ('',public.rastro_normalize_key(brand)) then
    raise exception 'La talla o la marca no pertenece a esa corrida.' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('CatalogPresentation:'||p_org||':'||public.rastro_style_key(style),0));
  select p.id into existing from public.products p where p.organization_id=p_org and p.activo
    and public.rastro_style_key(p.estilo)=public.rastro_style_key(style)
    and public.rastro_color_key(p.color)=input.color and p.product_type=run.product_type and p.size_run_id=run.id
    and public.rastro_normalize_key(p.marca)=public.rastro_normalize_key(brand)
    and public.rastro_normalize_key(p.acabado)=public.rastro_normalize_key(material)
    order by p.id limit 1;
  if found then return existing; end if;
  if exists(select 1 from public.products p where p.organization_id=p_org and p.activo and p.product_type='calzado'
    and upper(run.product_type) in (public.rastro_normalize_key(p.linea),public.rastro_normalize_key(p.departamento))
    and public.rastro_style_key(p.estilo)=public.rastro_style_key(style) and public.rastro_color_key(p.color)=input.color
    and public.rastro_normalize_key(p.marca)=public.rastro_normalize_key(brand)
    and public.rastro_normalize_key(p.acabado)=public.rastro_normalize_key(material)) then
    raise exception 'Existe una ficha histórica de esta presentación. Solicita revisión de catálogo.' using errcode='23505';
  end if;
  existing:=gen_random_uuid();
  insert into public.products(id,organization_id,source_system,source_id,match_key,estilo,color,marca,acabado,
    corrida,linea,departamento,codigo_barras,precio,product_type,size_run_id)
  values(existing,p_org,'rastro_dynamic_catalog',existing::text,public.rastro_match_key(style,color,brand),style,color,brand,material,
    run.nombre,run.linea,run.linea,barcode,coalesce(price::numeric,0),run.product_type,run.id);
  perform rastro_private.event(p_org,'catalog.created',jsonb_build_object('product',existing,'run',run.id));
  return existing;
end
$$;

-- Preserve the audited receipt and branch contracts. Replace only version-checked segments.
create function pg_temp.rastro_hotfix_replace(signature regprocedure, previous text, replacement text, tail text default null, ending text default null)
returns void language plpgsql set search_path='' as $$
declare body text:=pg_get_functiondef(signature);
begin
  if previous='' or length(body)-length(replace(body,previous,''))<>length(previous)
    or (tail is not null and length(body)-length(replace(body,tail,''))<>length(tail)) then
    raise exception 'Contrato incompatible: %',signature;
  end if;
  body := replace(body,previous,replacement);
  if tail is not null then body := replace(body,tail,ending); end if;
  execute body;
end
$$;

select pg_temp.rastro_hotfix_replace('public.claremm_reuse_shoe_size()',
  'if v_input !~', E'if exists(select 1 from public.products p where p.id=new.product_id and p.product_type<>''calzado'') then return new; end if;\n  if v_input !~');

select pg_temp.rastro_hotfix_replace('rastro_private.claremm_increase_stock(uuid,uuid,text,integer,text,text)',
  'v_org uuid;', 'v_org uuid; v_type text;');
select pg_temp.rastro_hotfix_replace('rastro_private.claremm_increase_stock(uuid,uuid,text,integer,text,text)',
  'or p_size is null or p_size !~ ''^[0-9]+[.][05]$''', 'or p_size is null or p_size = ''''');
select pg_temp.rastro_hotfix_replace('rastro_private.claremm_increase_stock(uuid,uuid,text,integer,text,text)',
  E'  if p_size::numeric <= 0 then\n    raise exception ''Talla inválida'' using errcode = ''22023'';\n  end if;\n  select p.organization_id, b.code into v_org, v_branch_code',
  '  select p.organization_id, b.code, p.product_type into v_org, v_branch_code, v_type');
select pg_temp.rastro_hotfix_replace('rastro_private.claremm_increase_stock(uuid,uuid,text,integer,text,text)',
  'v_key := ''StockIncreased:', $part$
  if (case when v_type='calzado' then p_size !~ '^[0-9]+[.][05]$' or public.rastro_size_key(p_size)=''
      else rastro_private.dynamic_size(p_size) is distinct from p_size end) then
    raise exception 'Talla inválida.' using errcode='22023';
  end if;
  v_key := 'StockIncreased:$part$);
select pg_temp.rastro_hotfix_replace('rastro_private.claremm_increase_stock(uuid,uuid,text,integer,text,text)',
  'or replace(btrim(v_size), '','', ''.'')::numeric <> p_size::numeric',
  $part$or (case when v_type='calzado' then public.rastro_size_key(v_size) is distinct from public.rastro_size_key(p_size)
           else v_size is distinct from p_size end)$part$);
select pg_temp.rastro_hotfix_replace('rastro_private.claremm_increase_stock(uuid,uuid,text,integer,text,text)',
  'and case when replace(btrim(v.size)', 'and case when v_type<>''calzado'' then v.size=p_size when replace(btrim(v.size)');
select pg_temp.rastro_hotfix_replace('rastro_private.claremm_increase_stock(uuid,uuid,text,integer,text,text)',
  'if v_branch_code = ''JUAREZ'' then', 'if v_type=''calzado'' and v_branch_code = ''JUAREZ'' then');
select pg_temp.rastro_hotfix_replace('public.claremm_increase_stock(uuid,uuid,text,integer,text,text)',
  'return query select * from rastro_private.claremm_increase_stock',
  $part$if exists(select 1 from public.products p where p.id=p_product and p.product_type<>'calzado') then
    raise exception 'Se requiere confirmar la presentación y su corrida.' using errcode='42501';
  end if;
  return query select * from rastro_private.claremm_increase_stock$part$);

select pg_temp.rastro_hotfix_replace('public.rastro_confirm_scan_internal(jsonb,boolean)',
  'v_run text;', 'v_run text; v_catalog_run public.corridas%rowtype;');
select pg_temp.rastro_hotfix_replace('public.rastro_confirm_scan_internal(jsonb,boolean)',
  'coalesce(v_size, '''') !~ ''^[0-9]{1,12}[.][05]$''', 'coalesce(v_size, '''') = '''' or length(v_size)>24');
select pg_temp.rastro_hotfix_replace('public.rastro_confirm_scan_internal(jsonb,boolean)',
  'v_run := public.rastro_run_key(v_row.corrida);', $part$
  if v_row.product_type<>'calzado' then
    select c.* into v_catalog_run from public.corridas c where c.organization_id=v_organization and c.id=v_row.size_run_id
      and c.product_type=v_row.product_type and c.activa for share;
    if not found or p_intent->>'productType' is distinct from v_row.product_type
      or p_intent->>'run' is distinct from v_catalog_run.id::text
      or public.rastro_normalize_key(p_intent->>'brand') is distinct from public.rastro_normalize_key(v_row.marca)
      or public.rastro_normalize_key(p_intent->>'material') is distinct from public.rastro_normalize_key(v_row.acabado)
      or v_catalog_run.size_brand not in ('',public.rastro_normalize_key(v_row.marca))
      or not(v_size=any(v_catalog_run.size_values)) then
      raise exception 'Verifica la presentación y que la talla forme parte de su corrida.' using errcode='22023';
    end if;
  else
  if coalesce(p_intent->>'productType','calzado') <> 'calzado' or v_size !~ '^[0-9]{1,12}[.][05]$' then
    raise exception 'La talla no corresponde al tipo de producto.' using errcode='22023';
  end if;
  v_run := public.rastro_run_key(v_row.corrida);$part$,
  'perform rastro_private.claremm_increase_stock(v_product', E'end if;\n  perform rastro_private.claremm_increase_stock(v_product');

select pg_temp.rastro_hotfix_replace('public.rastro_scan_commit(uuid,uuid,integer)',
  'public.rastro_size_key(v_row.body->''reading''->>''size'')', 'rastro_private.scan_size(v_row.body->''reading'')');
select pg_temp.rastro_hotfix_replace('public.rastro_scan_commit(uuid,uuid,integer)',
  'v_receipt := public.rastro_confirm_scan_internal(v_intent, true);', $part$
  if v_row.body->'reading'->>'productType' in ('ropa','accesorios','otros') then
    v_intent := v_intent || jsonb_build_object('productType',v_row.body->'reading'->>'productType',
      'run',v_row.body->'reading'->>'run','brand',v_row.body->'reading'->>'brand','material',v_row.body->'reading'->>'material');
  end if;
  v_receipt := public.rastro_confirm_scan_internal(v_intent, true);$part$);
select pg_temp.rastro_hotfix_replace('rastro_private.rastro_scan_save(text,integer,jsonb)',
  'public.rastro_size_key(v_payload->''reading''->>''size'')', 'rastro_private.scan_size(v_payload->''reading'')');

select pg_temp.rastro_hotfix_replace('rastro_private.rastro_apply_catalog_command(uuid,jsonb)',
  'style := public.rastro_style_key(anchor.estilo);', $part$
  if anchor.product_type<>'calzado' then
    raise exception 'Usa el flujo de revisión de la presentación para cambios de catálogo.' using errcode='22023';
  end if;
  style := public.rastro_style_key(anchor.estilo);$part$);
select pg_temp.rastro_hotfix_replace('rastro_private.rastro_apply_catalog_command(uuid,jsonb)',
  'public.rastro_style_key(p.estilo) = style and public.rastro_run_key(p.corrida) <>',
  'p.product_type=''calzado'' and public.rastro_style_key(p.estilo) = style and public.rastro_run_key(p.corrida) <>');
select pg_temp.rastro_hotfix_replace('rastro_private.rastro_apply_catalog_command(uuid,jsonb)',
  'public.rastro_style_key(p.estilo) = style and public.rastro_run_key(p.corrida) = run',
  'p.product_type=''calzado'' and public.rastro_style_key(p.estilo) = style and public.rastro_run_key(p.corrida) = run');
select pg_temp.rastro_hotfix_replace('rastro_private.rastro_apply_catalog_command(uuid,jsonb)',
  'public.rastro_style_key(p.estilo) = style and public.rastro_color_key(p.color) = color_key',
  'p.product_type=''calzado'' and public.rastro_style_key(p.estilo) = style and public.rastro_color_key(p.color) = color_key');
select pg_temp.rastro_hotfix_replace('rastro_private.rastro_apply_catalog_command(uuid,jsonb)',
  'and public.rastro_style_key(p.estilo) = style;',
  'and p.product_type=''calzado'' and public.rastro_style_key(p.estilo) = style;');

select pg_temp.rastro_hotfix_replace('public.rastro_branch_catalog(uuid,text,uuid[])',
  '''marca'',p.marca,''linea'',p.linea', '''marca'',p.marca,''acabado'',p.acabado,''product_type'',p.product_type,''size_run_id'',p.size_run_id,''linea'',p.linea');

select pg_temp.rastro_hotfix_replace('public.rastro_branch_catalog(uuid,text,uuid[])',
  '''size_run_id'',p.size_run_id,''linea'',p.linea',
  $part$'size_run_id',p.size_run_id,'size_run',(select jsonb_build_object('id',c.id,'nombre',c.nombre,
    'size_values',c.size_values,'size_system',c.size_system,'product_type',c.product_type)
    from public.corridas c where c.id=p.size_run_id and c.organization_id=p_org and c.activa),'linea',p.linea$part$);

select pg_temp.rastro_hotfix_replace('rastro_private.rastro_label_catalog(uuid,uuid,text)',
  'if not found or public.rastro_size_key(p_size) = '''' then return null; end if;', $part$
  if not found then return null; end if;
  if p.product_type<>'calzado' then
    return (select jsonb_build_object('product',p.id,'style',p.estilo,'color',p.color,'brand',p.marca,
      'size',p_size,'barcode',p.codigo_barras,'sku',null,'price',p.precio,'run',p.corrida,'line',p.linea,
      'type',p.product_type,'unit','pieza','sizeSystem',c.size_system)
      from public.corridas c where c.id=p.size_run_id and c.organization_id=p_org and c.activa
        and c.product_type=p.product_type and rastro_private.dynamic_size(p_size)=any(c.size_values));
  end if;
  if public.rastro_size_key(p_size) = '' then return null; end if;$part$);
select pg_temp.rastro_hotfix_replace('public.rastro_label_origin(uuid,uuid,uuid,uuid)',
  'public.rastro_size_key(v.size)=public.rastro_size_key(c.receipt->>''size'')',
  $part$rastro_private.scan_size(c.body->'reading'||jsonb_build_object('size',v.size))
      = rastro_private.scan_size(c.body->'reading'||jsonb_build_object('size',c.receipt->>'size'))$part$);

-- The numeric SAZ and branch-workbook adapters keep their existing shoe contract.
select pg_temp.rastro_hotfix_replace('public.rastro_ops_plan(uuid,uuid,text,jsonb)',
  E'p.organization_id=p_org and p.activo
      and public.rastro_style_key', E'p.organization_id=p_org and p.activo and p.product_type=''calzado''
      and public.rastro_style_key');
select pg_temp.rastro_hotfix_replace('public.rastro_ops_plan(uuid,uuid,text,jsonb)',
  'p.organization_id=p_org and p.activo and p.codigo_barras', 'p.organization_id=p_org and p.activo and p.product_type=''calzado'' and p.codigo_barras');
select pg_temp.rastro_hotfix_replace('rastro_private.rastro_ops_prepare(uuid,uuid,uuid,jsonb,jsonb)',
  'p.organization_id=p_org and p.activo', 'p.organization_id=p_org and p.activo and p.product_type=''calzado''');
select pg_temp.rastro_hotfix_replace('public.rastro_ops_registry(uuid,uuid,uuid,text,integer)',
  'p.organization_id=p_org and p.activo', 'p.organization_id=p_org and p.activo and p.product_type=''calzado''');
select pg_temp.rastro_hotfix_replace('public.rastro_ops_stock(uuid,uuid,uuid,text,integer,boolean)',
  'public.rastro_ops_size(v.size) as size', 'sizes.size',
  'where p.organization_id=p_org and p.activo and l.quantity>0', $part$
  cross join lateral (select case when p.product_type='calzado' then public.rastro_ops_size(v.size)
    else rastro_private.dynamic_size(v.size) end size) sizes
  where p.organization_id=p_org and p.activo and l.quantity>0 and (not p_pending or p.product_type='calzado')$part$);
select pg_temp.rastro_hotfix_replace('public.rastro_ops_stock(uuid,uuid,uuid,text,integer,boolean)',
  'public.rastro_ops_size(v.size)<>''''', 'sizes.size<>''''',
  'group by p.id,public.rastro_ops_size(v.size)', 'group by p.id,sizes.size');
select pg_temp.rastro_hotfix_replace('public.rastro_ops_stock(uuid,uuid,uuid,text,integer,boolean)',
  '''brand'',p.marca,''run'',p.corrida', $part$'brand',p.marca,'run',p.corrida,'type',p.product_type,
    'material',p.acabado,'barcode',p.codigo_barras,'price',p.precio,'sizeSystem',(select c.size_system from public.corridas c
      where c.id=p.size_run_id and c.organization_id=p_org),'unit',case when p.product_type='calzado' then 'par' else 'pieza' end$part$);
select pg_temp.rastro_hotfix_replace('public.rastro_ops_stock(uuid,uuid,uuid,text,integer,boolean)',
  'peer.organization_id=p_org and peer.activo and peer.id<>p.id', 'peer.organization_id=p_org and peer.activo and peer.product_type=''calzado'' and peer.id<>p.id');

revoke all on function public.rastro_scan_style_hints(uuid,uuid,text,boolean),
  public.rastro_scan_presentations(uuid,uuid,text,text,text),
  public.rastro_scan_define_run(uuid,uuid,text,text,text,text,text[]),public.rastro_scan_create_presentation(uuid,uuid,jsonb)
  from public,anon,authenticated;
grant execute on function public.rastro_scan_style_hints(uuid,uuid,text,boolean),
  public.rastro_scan_presentations(uuid,uuid,text,text,text),
  public.rastro_scan_define_run(uuid,uuid,text,text,text,text,text[]),public.rastro_scan_create_presentation(uuid,uuid,jsonb) to authenticated;
revoke all on all functions in schema rastro_private from public,anon,authenticated,rastro_queue_worker;

notify pgrst,'reload schema';
commit;
