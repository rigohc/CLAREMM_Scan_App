begin;

create table rastro_private.catalog_references (
  organization_id uuid not null references public.organizations(id),
  field text not null check (field in ('marca','color','acabado','material','linea','sublinea','departamento','clasificacion','proveedor','temporada')),
  key text not null,
  label text not null,
  active boolean not null default true,
  revision integer not null default 1,
  actor uuid not null references auth.users(id),
  updated_at timestamptz not null default now(),
  primary key (organization_id,field,key)
);
alter table rastro_private.catalog_references enable row level security;
revoke all on rastro_private.catalog_references from public,anon,authenticated;

create function public.rastro_catalog_references(p_org uuid,p_field text,p_prefix text default '',p_after text default '',p_all boolean default false)
returns table (key text,label text,active boolean,revision integer)
language plpgsql stable security definer set search_path='' as $$
begin
  if rastro_private.role(p_org,false) is null or (p_all and rastro_private.role(p_org) not in ('admin','editor')) then
    raise exception 'Catálogo de empresa fuera de alcance.' using errcode='42501';
  end if;
  return query select r.key,r.label,r.active,r.revision from rastro_private.catalog_references r
    where r.organization_id=p_org and r.field=p_field and r.key>p_after
      and starts_with(r.key,left(public.rastro_normalize_key(p_prefix),120)) and (r.active or p_all)
    order by r.key limit 31;
end
$$;

create function public.rastro_catalog_reference_command(p_org uuid,p_field text,p_label text,p_active boolean,p_revision integer,p_event uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  normalized text:=case when p_field='color' then public.rastro_color_key(p_label) else public.rastro_normalize_key(p_label) end;
  intent jsonb:=jsonb_build_object('field',p_field,'label',p_label,'active',p_active,'revision',p_revision);
  row_ rastro_private.catalog_references;
  saved public.rastro_catalog_events;
  receipt jsonb;
begin
  if coalesce(rastro_private.role(p_org),'') not in ('admin','editor') then
    raise exception 'Se requiere edición de catálogo.' using errcode='42501';
  end if;
  if coalesce(length(normalized),0) not between 1 and 120 or p_active is null or p_revision is null or p_event is null or
    p_field not in ('marca','color','acabado','material','linea','sublinea','departamento','clasificacion','proveedor','temporada') or p_field is null then
    raise exception 'Completa una referencia válida.' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('CatalogReference:'||p_org||':'||p_field||':'||normalized,0));
  select * into saved from public.rastro_catalog_events e where e.organization_id=p_org and e.event_id=p_event;
  if found then
    if saved.actor_id is distinct from auth.uid() or saved.request is distinct from intent then
      raise exception 'El evento pertenece a otro cambio.' using errcode='23505';
    end if;
    return saved.receipt;
  end if;
  select * into row_ from rastro_private.catalog_references r where r.organization_id=p_org and r.field=p_field and r.key=normalized for update;
  if coalesce(row_.revision,0)<>p_revision then
    raise exception 'Ya existe una variante equivalente o cambió la revisión. Consulta la referencia actual.' using errcode='40001';
  end if;
  insert into rastro_private.catalog_references(organization_id,field,key,label,active,actor)
  values(p_org,p_field,normalized,btrim(p_label),p_active,auth.uid())
  on conflict(organization_id,field,key) do update set active=excluded.active,
    actor=excluded.actor,updated_at=now(),revision=rastro_private.catalog_references.revision+1;
  receipt:=jsonb_build_object('eventId',p_event,'event','CatalogReferenceChanged','updated',1);
  insert into public.rastro_catalog_events(organization_id,event_id,actor_id,event_type,request,previous,receipt)
  values(p_org,p_event,auth.uid(),'CatalogReferenceChanged',intent,coalesce(to_jsonb(row_),'{}'),receipt);
  return receipt;
end
$$;

create function public.rastro_catalog_batch_patch(p_org uuid,p_branch uuid,p_command jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
<<input>>
declare
  event uuid:=(p_command->>'eventId')::uuid;
  anchor_id uuid:=(p_command->>'productId')::uuid;
  operation text:=p_command->>'action';
  patch jsonb:=p_command->'patch';
  items jsonb:=p_command->'records';
  receipt jsonb;
  persisted public.rastro_catalog_events;
  anchor public.products;
  current_row public.products;
  expected uuid[];
  target uuid[];
  previous jsonb:='[]';
  proposed numeric;
  domain_event text;
begin
  perform rastro_private.lock_branch_write(p_org,p_branch,'review');
  if coalesce(rastro_private.role(p_org),'') not in ('admin','editor') then
    raise exception 'Se requiere edición de catálogo.' using errcode='42501';
  end if;
  if event is null or anchor_id is null or p_command->>'confirmed' is distinct from 'true' or
    operation not in ('patch','price') or operation is null or jsonb_typeof(items) is distinct from 'array'
    or jsonb_array_length(items) not between 1 and 120 or length(p_command::text)>80000
    or coalesce(length(btrim(p_command->>'reason')),0) not between 3 and 180 then
    raise exception 'Confirma una edición de catálogo válida.' using errcode='22023';
  end if;
  select array_agg((item->>'id')::uuid order by (item->>'id')::uuid) into expected from jsonb_array_elements(items) item;
  if cardinality(expected)<>(select count(distinct id) from unnest(expected) id) then
    raise exception 'Hay fichas repetidas en el lote.' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('CatalogManagement:'||p_org||':'||event,0));
  select * into persisted from public.rastro_catalog_events e where e.organization_id=p_org and e.event_id=event;
  if found then
    if persisted.actor_id is distinct from auth.uid() or persisted.request is distinct from jsonb_build_object('branch',p_branch,'command',p_command) then
      raise exception 'El identificador ya pertenece a otro cambio.' using errcode='23505';
    end if;
    return persisted.receipt;
  end if;

  if operation='price' then
    if coalesce(p_command->>'price','') !~ '^[0-9]{1,8}([.][0-9]{1,2})?$' then
      raise exception 'Indica un precio válido.' using errcode='22023';
    end if;
    proposed:=(p_command->>'price')::numeric;
    select * into anchor from public.products p where p.organization_id=p_org and p.id=anchor_id and p.activo;
    if not found then raise exception 'Ficha fuera del catálogo.' using errcode='42501'; end if;
    perform pg_advisory_xact_lock(hashtextextended('CatalogPresentation:'||p_org||':'||public.rastro_style_key(anchor.estilo),0));
    lock table public.products in share row exclusive mode;
    select array_agg(p.id order by p.id) into target from public.products p where p.organization_id=p_org and p.activo
      and public.rastro_style_key(p.estilo)=public.rastro_style_key(anchor.estilo)
      and p.product_type=anchor.product_type and p.size_run_id is not distinct from anchor.size_run_id
      and public.rastro_run_key(p.corrida)=public.rastro_run_key(anchor.corrida)
      and (anchor.product_type<>'calzado' or public.rastro_normalize_key(p.linea)=public.rastro_normalize_key(anchor.linea));
    if target is distinct from expected or not anchor_id=any(target) then
      raise exception 'El alcance de estilo y corrida cambió.' using errcode='40001';
    end if;
    domain_event:='PriceConfirmed';
  else
    if jsonb_typeof(patch) is distinct from 'object' or patch='{}'::jsonb or exists(
      select 1 from jsonb_each(patch) f where f.key not in ('marca','linea','sublinea','proveedor','temporada','acabado','material',
        'departamento','clasificacion','descripcion') or jsonb_typeof(f.value)<>'string'
        or length(btrim(patch->>f.key)) not between 1 and (case f.key when 'descripcion' then 2000 else 120 end)
    ) or (not anchor_id=any(expected)) then
      raise exception 'Elige campos permitidos y valores explícitos.' using errcode='22023';
    end if;
    domain_event:='CatalogProductUpdated';
  end if;

  for current_row in select p.* from public.products p where p.organization_id=p_org and p.activo and p.id=any(expected) order by p.id for update loop
    if not exists(select 1 from jsonb_array_elements(items) item where (item->>'id')::uuid=current_row.id
      and (item->>'revision')::timestamptz=current_row.updated_at) then
      raise exception 'Cambió una de las fichas. Vuelve a generar la vista previa.' using errcode='40001';
    end if;
    if operation='price' then
      if current_row.precio>0 and current_row.precio<>proposed and p_command->>'overwrite' is distinct from 'true' then
        raise exception 'Confirma el reemplazo de precios existentes.' using errcode='22023';
      end if;
    elsif (patch ? 'linea' and current_row.product_type='calzado' and current_row.corrida<>'' and
      public.rastro_normalize_key(current_row.linea)<>public.rastro_normalize_key(patch->>'linea'))
      or (patch ? 'marca' and current_row.size_run_id is not null and exists(select 1 from public.corridas c
        where c.id=current_row.size_run_id and c.organization_id=p_org and c.size_brand not in ('',public.rastro_normalize_key(patch->>'marca')))) then
      raise exception 'La línea o marca nueva requiere primero una corrida compatible.' using errcode='22023';
    end if;
    previous:=previous||jsonb_build_array(jsonb_build_object('id',current_row.id,'precio',current_row.precio,
      'fields',(select coalesce(jsonb_object_agg(key,to_jsonb(current_row)->key),'{}') from jsonb_object_keys(coalesce(patch,'{}')) key)));
  end loop;
  if jsonb_array_length(previous)<>cardinality(expected) then
    raise exception 'Una ficha salió del alcance autorizado.' using errcode='40001';
  end if;
  if operation='price' then
    update public.products set precio=proposed,updated_at=now() where organization_id=p_org and id=any(expected);
  else
    update public.products p set marca=coalesce(btrim(patch->>'marca'),p.marca),
      match_key=public.rastro_match_key(p.estilo,p.color,coalesce(btrim(patch->>'marca'),p.marca)),
      linea=coalesce(btrim(patch->>'linea'),p.linea),sublinea=coalesce(btrim(patch->>'sublinea'),p.sublinea),
      proveedor=coalesce(btrim(patch->>'proveedor'),p.proveedor),temporada=coalesce(btrim(patch->>'temporada'),p.temporada),
      acabado=coalesce(btrim(patch->>'acabado'),p.acabado),material=coalesce(btrim(patch->>'material'),p.material),
      departamento=coalesce(btrim(patch->>'departamento'),p.departamento),
      clasificacion=coalesce(btrim(patch->>'clasificacion'),p.clasificacion),
      descripcion=coalesce(btrim(patch->>'descripcion'),p.descripcion),updated_at=now()
    where p.organization_id=p_org and p.id=any(expected);
  end if;
  receipt:=jsonb_build_object('eventId',event,'event',domain_event,'updated',cardinality(expected),'product',anchor_id);
  insert into public.rastro_catalog_events(organization_id,event_id,actor_id,event_type,request,previous,receipt)
  values(p_org,event,auth.uid(),domain_event,jsonb_build_object('branch',p_branch,'command',p_command),previous,receipt);
  return receipt;
end
$$;

revoke all on function public.rastro_catalog_references(uuid,text,text,text,boolean),
  public.rastro_catalog_reference_command(uuid,text,text,boolean,integer,uuid),public.rastro_catalog_batch_patch(uuid,uuid,jsonb) from public,anon;
grant execute on function public.rastro_catalog_references(uuid,text,text,text,boolean),
  public.rastro_catalog_reference_command(uuid,text,text,boolean,integer,uuid),public.rastro_catalog_batch_patch(uuid,uuid,jsonb) to authenticated;
do $preserve_scan$
declare
  source text:=pg_get_functiondef('public.rastro_physical_command(uuid,jsonb)'::regprocedure);
  anchor constant text:='place:=rastro_private.physical_location(p_org,branch,p_command->''place'');';
begin
  if length(source)-length(replace(source,anchor,''))<>length(anchor) then
    raise exception 'El contrato de ubicaciones instalado no coincide.';
  end if;
  execute replace(source,anchor,anchor||'
      if exists(select 1 from rastro_private.locations l where l.id=place and not l.catalog_active) then
        raise exception ''La ubicación está desactivada.'' using errcode=''22023'';
      end if;');
end
$preserve_scan$;

create or replace function public.rastro_physical_choices(p_org uuid,p_branch uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) from (
    select l.room,l.zone,l.shelf from rastro_private.locations l
    where l.catalog_active and l.organization_id=p_org and l.branch_id=p_branch and rastro_private.branch_access(p_org,p_branch)
    order by l.room,l.zone,l.shelf limit 250
  ) x
$$;


create function public.rastro_catalog_native_references(p_org uuid,p_branch uuid,p_kind text,p_prefix text,p_after uuid)
returns table(id uuid,label text,active boolean,revision text) language plpgsql stable security definer set search_path='' as $$
begin
  if coalesce(rastro_private.role(p_org),'') not in ('admin','editor') or
    not rastro_private.branch_access(p_org,p_branch) then raise exception 'Referencia fuera de alcance.' using errcode='42501'; end if;
  if p_kind='runs' then
    return query select c.id,c.linea||' · '||c.nombre,c.activa,md5(c.updated_at::text||':'||c.activa)
      from public.corridas c where c.organization_id=p_org and (p_after is null or c.id>p_after)
      and strpos(public.rastro_normalize_key(c.linea||' '||c.nombre),public.rastro_normalize_key(p_prefix))>0
      order by c.id limit 31;
  elsif p_kind='locations' then
    return query select l.id,concat_ws(' · ',l.room,nullif(l.zone,''),l.shelf),l.catalog_active,md5(l.id::text||':'||l.catalog_active)
      from rastro_private.locations l where l.organization_id=p_org and l.branch_id=p_branch and (p_after is null or l.id>p_after)
      and strpos(public.rastro_normalize_key(concat_ws(' ',l.room,l.zone,l.shelf)),public.rastro_normalize_key(p_prefix))>0
      order by l.id limit 31;
  end if;
end
$$;

create function public.rastro_catalog_native_command(p_org uuid,p_branch uuid,p_command jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  kind text:=p_command->>'field';
  target uuid:=(p_command->>'productId')::uuid;
  event uuid:=(p_command->>'eventId')::uuid;
  active boolean:=(p_command->>'active')::boolean;
  revision text;
  run public.corridas;
  place rastro_private.locations;
  previous public.rastro_catalog_events;
  receipt jsonb;
begin
  perform rastro_private.lock_branch_write(p_org,p_branch,'review');
  if coalesce(rastro_private.role(p_org),'') not in ('admin','editor') then
    raise exception 'Se requiere edición de catálogo.' using errcode='42501';
  end if;
  if kind not in ('runs','locations') or kind is null or active is null or target is null or event is null then
    raise exception 'Confirma una referencia válida.' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('CatalogReference:'||p_org||':'||event,0));
  select * into previous from public.rastro_catalog_events e where e.organization_id=p_org and e.event_id=event;
  if found then
    if previous.actor_id is distinct from auth.uid() or previous.request is distinct from p_command then
      raise exception 'Evento de referencia distinto.' using errcode='23505';
    end if;
    return previous.receipt;
  end if;
  if kind='runs' then
    select * into run from public.corridas c where c.organization_id=p_org and c.id=target for update;
    revision:=md5(run.updated_at::text||':'||run.activa);
    if not found or revision is distinct from p_command->>'nativeRevision' then
      raise exception 'La corrida cambió o no está disponible.' using errcode='40001';
    end if;
    if not active and (exists(select 1 from public.estilo_corridas e where e.organization_id=p_org and e.corrida_id=target)
      or exists(select 1 from public.products p where p.organization_id=p_org and p.size_run_id=target and p.activo)) then
      raise exception 'La corrida sigue vinculada a fichas. Reasigna las presentaciones antes de desactivarla.' using errcode='22023';
    end if;
    update public.corridas set activa=active where id=target;
  else
    select * into place from rastro_private.locations l where l.organization_id=p_org and l.branch_id=p_branch and l.id=target;
    if not found then raise exception 'La ubicación no está disponible.' using errcode='40001'; end if;
    perform pg_advisory_xact_lock(hashtextextended('Location:'||p_branch||':'||
      jsonb_build_array(public.rastro_normalize_key(place.room),public.rastro_normalize_key(place.zone),public.rastro_normalize_key(place.shelf))::text,0));
    select * into place from rastro_private.locations l where l.id=target for update;
    revision:=md5(place.id::text||':'||place.catalog_active);
    if revision is distinct from p_command->>'nativeRevision' then
      raise exception 'La ubicación cambió.' using errcode='40001';
    end if;
    update rastro_private.locations set catalog_active=active where id=target;
  end if;
  receipt:=jsonb_build_object('event','CatalogReferenceChanged','eventId',event,'updated',1);
  insert into public.rastro_catalog_events(organization_id,event_id,actor_id,event_type,request,previous,receipt)
  values(p_org,event,auth.uid(),'CatalogReferenceChanged',p_command,jsonb_build_object('revision',revision),receipt);
  return receipt;
end
$$;

revoke all on function public.rastro_catalog_native_references(uuid,uuid,text,text,uuid),
  public.rastro_catalog_native_command(uuid,uuid,jsonb) from public,anon;
grant execute on function public.rastro_catalog_native_references(uuid,uuid,text,text,uuid),
  public.rastro_catalog_native_command(uuid,uuid,jsonb) to authenticated;

notify pgrst,'reload schema';
commit;
