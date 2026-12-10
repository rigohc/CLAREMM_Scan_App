begin;

create table public.rastro_product_locations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  product_id uuid not null references public.products(id),
  variant_id uuid references public.product_variants(id),
  location_id uuid not null references rastro_private.locations(id),
  position text not null default '' check(length(position)<=70),
  source text not null check(source in ('manual','capture')),
  capture_id uuid,
  revision integer not null default 1,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  retired_at timestamptz
);
create unique index rastro_product_locations_active on public.rastro_product_locations
  (organization_id,branch_id,product_id,variant_id,location_id,position) nulls not distinct where retired_at is null;
create index rastro_product_locations_lookup on public.rastro_product_locations
  (organization_id,branch_id,location_id,product_id) where retired_at is null;
create index rastro_product_locations_product on public.rastro_product_locations
  (organization_id,product_id,branch_id) where retired_at is null;
create index rastro_product_locations_report on public.rastro_product_locations
  (organization_id,branch_id,id) where retired_at is null;
create index rastro_location_master_lookup on rastro_private.locations(organization_id,branch_id,
  public.rastro_normalize_key(room),public.rastro_normalize_key(zone),public.rastro_normalize_key(shelf));
create index rastro_physical_capture_history on public.rastro_scan_receipts(organization_id,(intent->>'product'));
create table rastro_private.physical_receipts (
  organization_id uuid not null references public.organizations(id),
  actor uuid not null references auth.users(id),
  event_id uuid not null,
  intent jsonb not null,
  receipt jsonb not null,
  recorded_at timestamptz not null default now(),
  primary key(organization_id,actor,event_id)
);
alter table rastro_private.physical_receipts enable row level security;
alter table public.rastro_product_locations enable row level security;
alter table rastro_private.locations enable row level security;

create function public.rastro_physical_readable(p_org uuid,p_branch uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select rastro_private.branch_access(p_org,p_branch)
$$;
revoke all on function public.rastro_physical_readable(uuid,uuid) from public,anon;
grant execute on function public.rastro_physical_readable(uuid,uuid) to authenticated;
revoke all on public.rastro_product_locations from public,anon,authenticated;
grant select on public.rastro_product_locations,rastro_private.locations to authenticated;
create policy rastro_assignments_read on public.rastro_product_locations for select to authenticated
  using(retired_at is null and public.rastro_physical_readable(organization_id,branch_id));
create policy rastro_location_master_read on rastro_private.locations for select to authenticated
  using(public.rastro_physical_readable(organization_id,branch_id));

create view public.rastro_product_location_rows with(security_invoker=true) as
select a.id,a.organization_id,a.branch_id,a.product_id,a.variant_id,a.position,a.source,a.revision,
  l.room,l.zone,l.shelf,public.rastro_normalize_key(l.room) room_key,public.rastro_normalize_key(l.zone) zone_key,
  public.rastro_normalize_key(l.shelf) shelf_key
from public.rastro_product_locations a join rastro_private.locations l
  on l.id=a.location_id and l.organization_id=a.organization_id and l.branch_id=a.branch_id
where a.retired_at is null;
revoke all on public.rastro_product_location_rows from public,anon,authenticated;
grant select on public.rastro_product_location_rows to authenticated;

create function rastro_private.physical_revision(p public.products)
returns text language sql stable set search_path='' as $$
  select md5(jsonb_build_array(p.estilo,p.color,p.marca,p.acabado,p.linea,p.product_type,p.size_run_id,p.corrida)::text)
$$;

create function rastro_private.physical_location(p_org uuid,p_branch uuid,p_place jsonb)
returns uuid language plpgsql set search_path='' as $$
declare room_value text:=btrim(coalesce(p_place->>'room','')); zone_value text:=btrim(coalesce(p_place->>'zone',''));
  shelf_value text:=btrim(coalesce(p_place->>'shelf','')); location uuid;
begin
  if least(length(room_value),length(shelf_value))=0 or greatest(length(room_value),length(zone_value),length(shelf_value))>70 then
    raise exception 'Completa cuarto y estante. Cada campo admite hasta 70 caracteres.' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('Location:'||p_branch||':'||
    jsonb_build_array(public.rastro_normalize_key(room_value),public.rastro_normalize_key(zone_value),public.rastro_normalize_key(shelf_value))::text,0));
  select l.id into location from rastro_private.locations l where l.organization_id=p_org and l.branch_id=p_branch
    and public.rastro_normalize_key(l.room)=public.rastro_normalize_key(room_value)
    and public.rastro_normalize_key(l.zone)=public.rastro_normalize_key(zone_value)
    and public.rastro_normalize_key(l.shelf)=public.rastro_normalize_key(shelf_value)
    order by l.id limit 1;
  if location is null then
    insert into rastro_private.locations(organization_id,branch_id,room,zone,shelf)
    values(p_org,p_branch,room_value,zone_value,shelf_value)
    on conflict(branch_id,room,zone,shelf) do update set room=excluded.room
    returning id into location;
  end if;
  return location;
end
$$;

create function rastro_private.physical_size(p_type text,p_size text)
returns text language sql immutable set search_path='' as $$
  select case when p_type='calzado' then public.rastro_size_key(p_size) else rastro_private.dynamic_size(p_size) end
$$;

create function rastro_private.physical_fits(p_run public.corridas,p_size text)
returns boolean language sql immutable set search_path='' as $$
  select case when coalesce(p_size,'')='' then false when p_run.product_type='calzado' then
    p_size::numeric between p_run.talla_inicial and p_run.talla_final and mod(p_size::numeric-p_run.talla_inicial,p_run.incremento)=0
    else p_size=any(p_run.size_values) end
$$;

create function rastro_private.physical_current_run(p public.products)
returns public.corridas language plpgsql stable set search_path='' as $$
declare run public.corridas; range_key text:=public.rastro_run_key(p.corrida); first_size numeric; last_size numeric; matches integer;
begin
  if p.product_type<>'calzado' then
    select c.* into run from public.corridas c where c.organization_id=p.organization_id and c.id=p.size_run_id and c.activa
      and c.product_type=p.product_type and c.size_brand in ('',public.rastro_normalize_key(p.marca));
    return run;
  end if;
  if range_key !~ '^[0-9]{1,3}([.]5)?-[0-9]{1,3}([.]5)?$' then return null; end if;
  first_size:=split_part(range_key,'-',1)::numeric; last_size:=split_part(range_key,'-',2)::numeric;
  if first_size<=0 or last_size<first_size then return null; end if;
  select count(*) into matches from public.estilo_corridas e join public.corridas c on c.id=e.corrida_id
    where e.organization_id=p.organization_id and e.estilo_key=replace(public.rastro_style_key(p.estilo),'-','')
      and c.activa and c.organization_id=p.organization_id and c.product_type='calzado'
      and regexp_replace(public.rastro_normalize_key(c.linea),'^(NINA|NINO)$','\1S')=
        regexp_replace(public.rastro_normalize_key(p.linea),'^(NINA|NINO)$','\1S')
      and c.talla_inicial=first_size and c.talla_final=last_size;
  if matches>1 then return null; end if;
  select c.* into run from public.estilo_corridas e join public.corridas c on c.id=e.corrida_id
    where e.organization_id=p.organization_id and e.estilo_key=replace(public.rastro_style_key(p.estilo),'-','')
      and c.activa and c.organization_id=p.organization_id and c.product_type='calzado'
      and regexp_replace(public.rastro_normalize_key(c.linea),'^(NINA|NINO)$','\1S')=
        regexp_replace(public.rastro_normalize_key(p.linea),'^(NINA|NINO)$','\1S')
      and c.talla_inicial=first_size and c.talla_final=last_size;
  if not found then
    -- Mismo rango de respaldo que usa la confirmación de lecturas históricas.
    run.product_type:='calzado'; run.talla_inicial:=first_size; run.talla_final:=last_size; run.incremento:=0.5;
  end if;
  return run;
end
$$;

create function public.rastro_physical_choices(p_org uuid,p_branch uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) from (
    select l.room,l.zone,l.shelf from rastro_private.locations l
    where l.organization_id=p_org and l.branch_id=p_branch and rastro_private.branch_access(p_org,p_branch)
    order by l.room,l.zone,l.shelf limit 250
  ) x
$$;

create function public.rastro_physical_facts(p_org uuid,p_product uuid,p_branch uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare p public.products; current_run public.corridas;
begin
  perform public.rastro_ops_access(p_org,p_branch,false);
  select * into p from public.products t where t.id=p_product and t.organization_id=p_org and t.activo;
  if not found then raise exception 'Ficha fuera de alcance.' using errcode='42501'; end if;
  if rastro_private.role(p_org) is null and not exists(
    select 1 from public.product_variants v join public.inventory_levels l on l.variant_id=v.id
    where v.product_id=p_product and l.branch_id=p_branch and l.quantity>0
  ) and not exists(select 1 from public.rastro_product_locations a where a.organization_id=p_org and a.branch_id=p_branch
    and a.product_id=p_product and a.retired_at is null) then
    raise exception 'Ficha fuera del catálogo visible de la sucursal.' using errcode='42501';
  end if;
  current_run:=rastro_private.physical_current_run(p);
  return jsonb_build_object(
    'product',jsonb_build_object('id',p.id,'estilo',p.estilo,'color',p.color,'marca',p.marca,'linea',p.linea,
      'corrida',p.corrida,'acabado',p.acabado,'product_type',p.product_type,'size_run_id',p.size_run_id),
    'revision',rastro_private.physical_revision(p),'run',to_jsonb(current_run),
    'canWrite',coalesce(rastro_private.role(p_org,false) in ('admin','editor','operator'),false),
    'canChangeRun',coalesce(rastro_private.role(p_org) in ('admin','editor'),false),
    'variants',coalesce((select jsonb_agg(to_jsonb(s)) from (
      select v.id,v.size from public.product_variants v where v.product_id=p_product order by v.size,v.id limit 150
    ) s),'[]'::jsonb),
    'related',coalesce((select jsonb_agg(to_jsonb(s)) from (
      select q.id,q.estilo,q.color,q.marca,q.corrida,q.product_type
      from public.products q where rastro_private.role(p_org) is not null and q.organization_id=p_org and q.activo
        and q.id<>p.id and q.product_type=p.product_type and public.rastro_style_key(q.estilo)=public.rastro_style_key(p.estilo)
        and public.rastro_normalize_key(q.marca)=public.rastro_normalize_key(p.marca)
      order by q.color,q.corrida,q.id limit 40
    ) s),'[]'::jsonb),
    'runs',coalesce((select jsonb_agg(to_jsonb(s)) from (
      select c.id,c.nombre,c.product_type,c.talla_inicial,c.talla_final,c.incremento,c.size_values,c.size_system
      from public.corridas c where c.organization_id=p_org and c.activa and c.product_type=p.product_type
        and (c.product_type='calzado' and public.rastro_normalize_key(c.linea)=public.rastro_normalize_key(p.linea)
          or c.product_type<>'calzado' and c.size_brand in ('',public.rastro_normalize_key(p.marca)))
      order by c.id=p.size_run_id desc nulls last,c.nombre,c.id limit 100
    ) s),'[]'::jsonb),
    'locations',coalesce((select jsonb_agg(to_jsonb(s)) from (
      select a.id,a.branch_id,a.variant_id,v.size,l.room,l.zone,l.shelf,a.position,a.source,a.revision
      from public.rastro_product_locations a join rastro_private.locations l on l.id=a.location_id
      left join public.product_variants v on v.id=a.variant_id
      where a.organization_id=p_org and a.product_id=p_product and a.retired_at is null
        and (p_branch is null or a.branch_id=p_branch) and rastro_private.branch_access(p_org,a.branch_id)
      order by l.room,l.zone,l.shelf,a.position,a.id limit 201
    ) s),'[]'::jsonb),
    'history',coalesce((select jsonb_agg(to_jsonb(s)) from (
      select r.intent->>'capture' id,m.branch_id,r.intent->'location' location,r.intent->>'size' size,m.created_at received_at
      from public.rastro_scan_receipts r join public.inventory_movements_relational m on m.id=r.movement_id
      where r.organization_id=p_org and r.intent->>'product'=p_product::text
        and (p_branch is null or m.branch_id=p_branch) and rastro_private.branch_access(p_org,m.branch_id)
        and coalesce(r.intent->'location'->>'shelf','')<>''
      order by m.created_at desc,m.id limit 20
    ) s),'[]'::jsonb));
end
$$;

create function public.rastro_physical_cards(p_org uuid,p_branch uuid,p_ids uuid[],p_filter jsonb)
returns setof jsonb language sql stable security definer set search_path='' as $$
  select to_jsonb(place) from unnest(p_ids[1:100]) ids(id)
  cross join lateral (
    select a.product_id,a.branch_id,l.room,l.zone,l.shelf,a.position from public.rastro_product_locations a
      join rastro_private.locations l on l.id=a.location_id
    where a.organization_id=p_org and a.product_id=ids.id and a.retired_at is null
      and (p_branch is null or a.branch_id=p_branch) and rastro_private.branch_access(p_org,a.branch_id)
    order by (coalesce(p_filter->>'room',public.rastro_normalize_key(l.room))=public.rastro_normalize_key(l.room)
      and coalesce(p_filter->>'zone',public.rastro_normalize_key(l.zone))=public.rastro_normalize_key(l.zone)
      and coalesce(p_filter->>'shelf',public.rastro_normalize_key(l.shelf))=public.rastro_normalize_key(l.shelf)) desc,
      a.branch_id,a.id limit 2
  ) place
$$;

create function public.rastro_physical_report(p_org uuid,p_branch uuid,p_after uuid,p_limit integer)
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform public.rastro_ops_access(p_org,p_branch,false);
  return query select jsonb_build_object('id',a.id,'style',p.estilo,'color',p.color,'run',p.corrida,'size',v.size,
    'room',l.room,'zone',l.zone,'shelf',l.shelf,'position',a.position)
  from public.rastro_product_locations a join rastro_private.locations l on l.id=a.location_id
    join public.products p on p.id=a.product_id and p.activo left join public.product_variants v on v.id=a.variant_id
  where a.organization_id=p_org and a.branch_id=p_branch and a.retired_at is null and (p_after is null or a.id>p_after)
  order by a.id limit least(greatest(p_limit,1),400);
end
$$;

create function rastro_private.physical_assign_run(p public.products,p_branch uuid,p_size text,p_command jsonb)
returns uuid language plpgsql set search_path='' as $$
declare run public.corridas; first_size numeric; last_size numeric; step numeric; new_id uuid;
  style_key text:=replace(public.rastro_style_key(p.estilo),'-',''); range_text text;
  definition jsonb:=p_command->'definition';
begin
  if coalesce(rastro_private.role(p.organization_id),'') not in ('admin','editor') then
    raise exception 'Se requiere edición de catálogo para cambiar la corrida.' using errcode='42501';
  end if;
  if p_command->>'confirmRun' is distinct from 'true' then
    raise exception 'Confirma el cambio de corrida para esta ficha.' using errcode='22023';
  end if;
  if p_command->>'run' is not null then
    new_id:=(p_command->>'run')::uuid;
  elsif p.product_type<>'calzado' then
    new_id:=(public.rastro_scan_define_run(p.organization_id,p_branch,p.product_type,p.marca,definition->>'name',
      definition->>'system',array(select jsonb_array_elements_text(definition->'sizes')))->>'id')::uuid;
  else
    first_size:=nullif(public.rastro_size_key(definition->>'start'),'')::numeric;
    last_size:=nullif(public.rastro_size_key(definition->>'end'),'')::numeric;
    step:=case definition->>'step' when '0.5' then 0.5 when '1.0' then 1.0 end;
    if coalesce(p.linea,'')='' or not coalesce(first_size>0 and last_size between first_size and 999.5 and step>0
      and mod(last_size-first_size,step)=0,false) then
      raise exception 'Indica un inicio, fin e incremento válidos para la línea de la ficha.' using errcode='22023';
    end if;
    insert into public.corridas(organization_id,linea,nombre,talla_inicial,talla_final,incremento,fuente,created_by)
      values(p.organization_id,p.linea,first_size||' al '||last_size||' inc '||step,first_size,last_size,step,'rastro',auth.uid())
      on conflict(organization_id,linea,talla_inicial,talla_final,incremento) do nothing returning id into new_id;
    if found then
      insert into public.corrida_events(organization_id,event_type,corrida_id,motivo,payload,created_by)
        values(p.organization_id,'SizeRunDefined',new_id,'Corrida desde la ficha',definition,auth.uid());
    else
      select c.id into new_id from public.corridas c where c.organization_id=p.organization_id and c.linea=p.linea
        and c.talla_inicial=first_size and c.talla_final=last_size and c.incremento=step;
    end if;
  end if;
  select * into run from public.corridas c where c.organization_id=p.organization_id and c.id=new_id
    and c.product_type=p.product_type and c.activa for share;
  if not found or not coalesce(rastro_private.physical_fits(run,p_size),false) or (p.product_type='calzado' and
    public.rastro_normalize_key(p.linea)<>public.rastro_normalize_key(run.linea)) or
    (p.product_type<>'calzado' and run.size_brand not in ('',public.rastro_normalize_key(p.marca))) then
    raise exception 'La corrida no corresponde a la ficha o no contiene la talla.' using errcode='22023';
  end if;
  if exists(select 1 from public.product_variants v where v.product_id=p.id and
    not coalesce(rastro_private.physical_fits(run,rastro_private.physical_size(p.product_type,v.size)),false)) then
    raise exception 'La nueva corrida debe conservar las tallas de esta ficha. Puedes usar otra presentación compatible.' using errcode='22023';
  end if;
  if p.product_type='calzado' then
    range_text:=run.talla_inicial||'-'||run.talla_final;
    if exists(select 1 from public.estilo_corridas e join public.corridas c on c.id=e.corrida_id
      where e.organization_id=p.organization_id and e.estilo_key=style_key and c.activa and c.id<>run.id
        and c.linea=run.linea and c.talla_inicial=run.talla_inicial and c.talla_final=run.talla_final) then
      raise exception 'El estilo ya tiene otro incremento activo en ese rango.' using errcode='23505';
    end if;
    if exists(select 1 from public.products x where x.organization_id=p.organization_id and x.id<>p.id and x.activo
      and x.product_type=p.product_type and public.rastro_style_key(x.estilo)=public.rastro_style_key(p.estilo)
      and public.rastro_color_key(x.color)=public.rastro_color_key(p.color) and public.rastro_run_key(x.corrida)=public.rastro_run_key(range_text)) then
      raise exception 'Ya existe esa presentación. Selecciónala en la ficha.' using errcode='23505';
    end if;
    insert into public.estilo_corridas(organization_id,estilo_key,corrida_id,orden,fuente,created_by)
      select p.organization_id,style_key,run.id,coalesce(max(e.orden),0)+1,'rastro',auth.uid()
      from public.estilo_corridas e where e.organization_id=p.organization_id and e.estilo_key=style_key
      on conflict do nothing;
    update public.products set corrida=range_text where id=p.id;
  else
    if exists(select 1 from public.products x where x.organization_id=p.organization_id and x.id<>p.id and x.activo
      and x.product_type=p.product_type and public.rastro_style_key(x.estilo)=public.rastro_style_key(p.estilo)
      and public.rastro_color_key(x.color)=public.rastro_color_key(p.color) and public.rastro_normalize_key(x.marca)=public.rastro_normalize_key(p.marca)
      and public.rastro_normalize_key(x.acabado)=public.rastro_normalize_key(p.acabado) and x.size_run_id=run.id) then
      raise exception 'Ya existe esa presentación. Selecciónala en la ficha.' using errcode='23505';
    end if;
    update public.products set corrida=run.nombre,size_run_id=run.id where id=p.id;
  end if;
  insert into public.corrida_events(organization_id,event_type,corrida_id,estilo_key,motivo,payload,created_by)
    values(p.organization_id,'StyleSizeRunAssigned',run.id,style_key,'Corrida desde la ficha',jsonb_build_object('product',p.id),auth.uid());
  return run.id;
end
$$;

create function public.rastro_physical_receipt(p_org uuid,p_event uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select r.receipt from rastro_private.physical_receipts r where r.organization_id=p_org and r.actor=auth.uid()
    and r.event_id=p_event and rastro_private.branch_access(p_org,(r.intent->>'branch')::uuid)
$$;

create function public.rastro_physical_command(p_org uuid,p_command jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  branch uuid:=(p_command->>'branch')::uuid; product uuid:=(p_command->>'productId')::uuid;
  event uuid:=(p_command->>'eventId')::uuid; op text:=p_command->>'op'; target public.products;
  saved rastro_private.physical_receipts; item public.rastro_product_locations; assignment uuid;
  place uuid; v_variant uuid; slot text:=btrim(coalesce(p_command->>'position','')); run public.corridas; v_size text;
  v_quantity integer; result jsonb; domain_event text; applied jsonb:='{}'; reason text:=btrim(coalesce(p_command->>'reason',''));
begin
  if event is null or product is null or branch is null or length(p_command::text)>16000 or
    op not in ('assign','edit','retire','size','entry','run') or op is null then
    raise exception 'Operación de inventario incompleta.' using errcode='22023';
  end if;
  perform rastro_private.lock_branch_write(p_org,branch,'confirm');
  perform pg_advisory_xact_lock(hashtextextended('Physical:'||p_org||':'||auth.uid()||':'||event,0));
  select * into saved from rastro_private.physical_receipts r where r.organization_id=p_org and r.actor=auth.uid() and r.event_id=event;
  if found then
    if saved.intent<>p_command then raise exception 'El evento ya corresponde a otro cambio.' using errcode='23505'; end if;
    return saved.receipt;
  end if;
  if op='run' then
    select * into target from public.products p where p.id=product and p.organization_id=p_org and p.activo;
    if found then perform pg_advisory_xact_lock(hashtextextended('CatalogPresentation:'||p_org||':'||public.rastro_style_key(target.estilo),0)); end if;
  end if;
  select * into target from public.products p where p.id=product and p.organization_id=p_org and p.activo for no key update;
  if not found then raise exception 'Ficha fuera de alcance.' using errcode='42501'; end if;
  if rastro_private.role(p_org) is null and not exists(
    select 1 from public.product_variants v join public.inventory_levels l on l.variant_id=v.id
    where v.product_id=product and l.branch_id=branch and l.quantity>0
  ) and not exists(select 1 from public.rastro_product_locations a where a.organization_id=p_org and a.branch_id=branch
    and a.product_id=product and a.retired_at is null) then
    raise exception 'Ficha fuera del catálogo visible de la sucursal.' using errcode='42501';
  end if;
  if rastro_private.physical_revision(target) is distinct from p_command->>'revision' then
    raise exception 'La ficha o su corrida cambió.' using errcode='40001';
  end if;
  if op in ('assign','edit','retire') then
    if op<>'assign' then
      select * into item from public.rastro_product_locations a where a.id=(p_command->>'assignment')::uuid and a.organization_id=p_org
        and a.branch_id=branch and a.product_id=product and a.retired_at is null for update;
      if not found or item.revision is distinct from (p_command->>'assignmentRevision')::integer then
        raise exception 'La asignación cambió. Vuelve a abrirla.' using errcode='40001';
      end if;
    end if;
    assignment:=item.id;
    if op='retire' then
      update public.rastro_product_locations set retired_at=now(),revision=revision+1 where id=item.id;
      domain_event:='ProductLocationRetired';
    else
      v_variant:=nullif(p_command->>'variant','')::uuid;
      if length(slot)>70 or (v_variant is not null and not exists(select 1 from public.product_variants v where v.id=v_variant and v.product_id=product)) then
        raise exception 'La talla o posición no corresponde a la ficha.' using errcode='22023';
      end if;
      place:=rastro_private.physical_location(p_org,branch,p_command->'place');
      if exists(select 1 from public.rastro_product_locations a where a.organization_id=p_org and a.branch_id=branch
        and a.product_id=product and a.retired_at is null and a.variant_id is not distinct from v_variant
        and a.location_id=place and a.position=slot and a.id is distinct from item.id) then
        raise exception 'Esa ubicación y posición ya están asignadas a la ficha o talla.' using errcode='23505';
      end if;
      if op='assign' then
        insert into public.rastro_product_locations(organization_id,branch_id,product_id,variant_id,location_id,position,source,created_by)
          values(p_org,branch,product,v_variant,place,slot,'manual',auth.uid()) returning id into assignment;
        domain_event:='ProductLocationAssigned';
      else
        update public.rastro_product_locations set variant_id=v_variant,location_id=place,position=slot,revision=revision+1 where id=item.id;
        domain_event:='ProductLocationUpdated';
      end if;
    end if;
    applied:=jsonb_build_object('assignment',assignment,'previousLocation',item.location_id,'location',place);
  else
    v_size:=rastro_private.physical_size(target.product_type,p_command->>'size');
    if coalesce(v_size,'')='' then raise exception 'Escribe una talla válida para esta presentación.' using errcode='22023'; end if;
    if op='run' then
      applied:=jsonb_build_object('run',rastro_private.physical_assign_run(target,branch,v_size,p_command));
      domain_event:='StyleSizeRunAssigned';
    else
      run:=rastro_private.physical_current_run(target);
      if not coalesce(rastro_private.physical_fits(run,v_size),false) then
        raise exception 'La talla está fuera de la corrida. Selecciona otra presentación o confirma una corrida compatible.' using errcode='22023';
      end if;
      select v.id into v_variant from public.product_variants v where v.product_id=product
        and rastro_private.physical_size(target.product_type,v.size)=v_size order by (v.size=v_size) desc,v.id limit 1;
      if op='size' then
        if v_variant is not null then raise exception 'La talla ya existe en esta ficha.' using errcode='23505'; end if;
        insert into public.product_variants(product_id,size) values(product,v_size) returning id into v_variant;
        domain_event:='ProductSizeAdded';
        applied:=jsonb_build_object('variant',v_variant,'size',v_size,'quantity',0);
      else
        v_quantity:=(p_command->>'quantity')::integer;
        if not coalesce(v_quantity between 1 and 100 and length(reason) between 3 and 180,false) or v_variant is null then
          raise exception 'Agrega primero la talla y confirma la cantidad de 1 a 100 y el motivo.' using errcode='22023';
        end if;
        perform rastro_private.claremm_increase_stock(product,branch,v_size,v_quantity,'Entrada desde ficha · '||reason,event::text);
        select jsonb_build_object('variant',m.variant_id,'size',v_size,'quantity',m.quantity,'balance',m.new_quantity,'movement',m.id)
          into strict applied from public.inventory_movements_relational m where m.organization_id=p_org and m.branch_id=branch
          and m.import_key='StockIncreased:'||auth.uid()||':'||event;
        domain_event:='StockIncreased';
      end if;
    end if;
  end if;
  result:=jsonb_build_object('eventId',event,'event',domain_event,'updated',1)||applied;
  insert into rastro_private.physical_receipts(organization_id,actor,event_id,intent,receipt)
    values(p_org,auth.uid(),event,p_command,result);
  perform rastro_private.event(p_org,domain_event,jsonb_build_object('product',product,'branch',branch,'eventId',event)||applied);
  return result;
exception when invalid_text_representation or numeric_value_out_of_range then
  raise exception 'Revisa la talla, ubicación o cantidad indicada.' using errcode='22023';
end
$$;

-- La evidencia conserva su cuarto/zona/estante original, aunque una asignación actual se edite o retire.
create function rastro_private.physical_from_capture()
returns trigger language plpgsql security definer set search_path='' as $$
declare details jsonb:=new.intent->'location'; movement public.inventory_movements_relational; p_product uuid; place uuid;
begin
  if coalesce(length(btrim(details->>'room')),0) not between 1 and 70 or
    coalesce(length(btrim(details->>'shelf')),0) not between 1 and 70 or length(coalesce(details->>'zone',''))>70 then return new; end if;
  select m.* into strict movement from public.inventory_movements_relational m where m.id=new.movement_id and m.organization_id=new.organization_id;
  select v.product_id into strict p_product from public.product_variants v where v.id=movement.variant_id;
  place:=rastro_private.physical_location(new.organization_id,movement.branch_id,details);
  insert into public.rastro_product_locations(organization_id,branch_id,product_id,variant_id,location_id,source,capture_id,created_by)
    values(new.organization_id,movement.branch_id,p_product,movement.variant_id,place,'capture',(new.intent->>'capture')::uuid,new.actor)
    on conflict do nothing;
  return new;
end
$$;
create trigger rastro_physical_confirmed_capture after insert on public.rastro_scan_receipts
  for each row execute function rastro_private.physical_from_capture();

revoke all on function rastro_private.physical_revision(public.products),rastro_private.physical_location(uuid,uuid,jsonb),
  rastro_private.physical_size(text,text),rastro_private.physical_fits(public.corridas,text),rastro_private.physical_current_run(public.products),
  rastro_private.physical_assign_run(public.products,uuid,text,jsonb),rastro_private.physical_from_capture() from public,anon,authenticated;
revoke all on function public.rastro_physical_facts(uuid,uuid,uuid),public.rastro_physical_choices(uuid,uuid),
  public.rastro_physical_command(uuid,jsonb),public.rastro_physical_receipt(uuid,uuid),public.rastro_physical_report(uuid,uuid,uuid,integer),
  public.rastro_physical_cards(uuid,uuid,uuid[],jsonb) from public,anon;
grant execute on function public.rastro_physical_facts(uuid,uuid,uuid),public.rastro_physical_choices(uuid,uuid),
  public.rastro_physical_command(uuid,jsonb),public.rastro_physical_receipt(uuid,uuid),public.rastro_physical_report(uuid,uuid,uuid,integer),
  public.rastro_physical_cards(uuid,uuid,uuid[],jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
