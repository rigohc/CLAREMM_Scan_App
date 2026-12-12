begin;

alter table public.products add column material text not null default '';
alter table rastro_private.locations add column catalog_active boolean not null default true;

-- La columna nueva también existe en las consultas de la función histórica de ropa.
do $scanner_contract$
declare
  definition text:=pg_get_functiondef('public.rastro_scan_create_presentation(uuid,uuid,jsonb)'::regprocedure);
  before_ constant text:='public.rastro_normalize_key(p.acabado)=public.rastro_normalize_key(material)';
  after_ constant text:='public.rastro_normalize_key(p.acabado)=public.rastro_normalize_key(input.material)';
begin
  if length(definition)-length(replace(definition,before_,''))<>2*length(before_) then
    raise exception 'El contrato de alta del escáner no coincide.';
  end if;
  execute replace(definition,before_,after_);
end
$scanner_contract$;
alter table public.rastro_catalog_events drop constraint rastro_catalog_events_event_type_check;
alter table public.rastro_catalog_events add constraint rastro_catalog_events_event_type_check
  check (event_type in ('PriceConfirmed','ImageAttached','CatalogProductUpdated','CatalogProductUpserted',
    'CatalogProductDuplicated','CatalogProductDeactivated','CatalogProductReactivated','CatalogReferenceChanged'));

create table rastro_private.catalog_creation_costs (
  organization_id uuid not null references public.organizations(id),
  product_id uuid not null references public.products(id),
  event_id uuid not null,
  cost numeric(14,2) not null check(cost>=0),
  primary key(organization_id,product_id),
  unique(organization_id,event_id)
);
alter table rastro_private.catalog_creation_costs enable row level security;
revoke all on rastro_private.catalog_creation_costs from public,anon,authenticated;

create function public.rastro_catalog_costs(p_org uuid,p_ids uuid[])
returns table (id uuid,costo numeric) language sql stable security definer set search_path='' as $$
  select p.id,coalesce(c.cost,p.costo) from unnest(p_ids[1:120]) item(id)
  join public.products p on p.organization_id=p_org and p.id=item.id
  left join rastro_private.catalog_creation_costs c on c.organization_id=p.organization_id and c.product_id=p.id
  where rastro_private.role(p_org)='admin'
$$;

create function public.rastro_catalog_manage(p_org uuid,p_branch uuid,p_command jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
<<input>>
declare
  action text:=p_command->>'action';
  event_id uuid:=(p_command->>'eventId')::uuid;
  product_id uuid:=(p_command->>'productId')::uuid;
  source_id uuid:=nullif(p_command->>'sourceId','')::uuid;
  values_ jsonb:=p_command->'values';
  product public.products;
  origin public.products;
  run public.corridas;
  prior public.rastro_catalog_events;
  variant_sizes text[];
  raw_size text;
  size_key text;
  style text:=btrim(values_->>'estilo');
  style_key text:=public.rastro_style_key(style);
  color text:=public.rastro_color_key(values_->>'color');
  brand text:=btrim(values_->>'marca');
  barcode text:=btrim(coalesce(values_->>'codigo_barras',''));
  category text:=values_->>'product_type';
  price text:=coalesce(nullif(values_->>'precio',''),'0');
  cost text:=coalesce(nullif(values_->>'costo',''),'0');
  private_cost numeric;
  audited_command jsonb:=case when (p_command->'values') ? 'costo' then p_command #- '{values,costo}' else p_command end;
  reason text:=btrim(coalesce(p_command->>'reason',''));
  domain_event text;
  receipt jsonb;
  before_ jsonb:='{}';
  image_path text:='';
  small_path text:='';
  assignment text;
  branch_place uuid;
  defined_run uuid;
  place_data jsonb:=p_command->'place';
  run_definition jsonb:=p_command->'runDefinition';
begin
  perform rastro_private.lock_branch_write(p_org,p_branch,'review');
  if coalesce(rastro_private.role(p_org),'') not in ('admin','editor') then
    raise exception 'Se requiere permiso de edición de catálogo.' using errcode='42501';
  end if;
  if event_id is null or product_id is null or action is null or action not in ('create','duplicate','deactivate','reactivate')
    or length(p_command::text)>16000 or p_command->>'confirmed' is distinct from 'true' then
    raise exception 'Confirma una operación de catálogo válida.' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('CatalogManagement:'||p_org||':'||event_id,0));
  select * into prior from public.rastro_catalog_events e where e.organization_id=p_org and e.event_id=input.event_id;
  if found then
    select c.cost into private_cost from rastro_private.catalog_creation_costs c where c.organization_id=p_org and c.event_id=input.event_id;
    if prior.actor_id is distinct from auth.uid() or prior.request is distinct from
      jsonb_build_object('branch',p_branch,'command',audited_command) or
      private_cost is distinct from (case when values_ ? 'costo' then cost::numeric end) then
      raise exception 'El evento pertenece a otra operación.' using errcode='23505';
    end if;
    return prior.receipt;
  end if;

  if action in ('deactivate','reactivate') then
    select * into product from public.products p where p.organization_id=p_org and p.id=product_id for update;
    if not found then raise exception 'Ficha fuera de alcance.' using errcode='42501'; end if;
    if length(reason) not between 3 and 180 or product.activo is distinct from (action='deactivate')
      or product.updated_at is distinct from (p_command->>'revision')::timestamptz then
      raise exception 'La ficha cambió o falta el motivo. Consulta la versión actual.' using errcode='40001';
    end if;
    if action='deactivate' and exists(select 1 from public.rastro_scan_captures c where c.organization_id=p_org
      and c.product_id=input.product_id and c.body->>'state' in ('ready','pending')) then
      raise exception 'Hay lecturas pendientes de confirmación para esta ficha.' using errcode='22023';
    end if;
    perform 1 from public.product_variants v where v.product_id=input.product_id for update;
    if action='deactivate' and exists(select 1 from public.product_variants v
      join public.inventory_levels l on l.variant_id=v.id where v.product_id=input.product_id and l.quantity>0) then
      raise exception 'La ficha tiene existencias positivas. Resuélvelas antes de desactivarla.' using errcode='22023';
    end if;
    if action='reactivate' and exists(select 1 from public.products p where p.organization_id=p_org and p.activo and p.id<>product_id
      and public.rastro_style_key(p.estilo)=public.rastro_style_key(product.estilo)
      and public.rastro_color_key(p.color)=public.rastro_color_key(product.color)
      and public.rastro_run_key(p.corrida)=public.rastro_run_key(product.corrida)) then
      raise exception 'Ya existe una presentación activa con esa identidad.' using errcode='23505';
    end if;
    before_:=jsonb_build_object('active',product.activo,
      'variants',(select count(*) from public.product_variants v where v.product_id=input.product_id),
      'movements',(select count(*) from public.inventory_movements_relational m
        join public.product_variants v on v.id=m.variant_id where v.product_id=input.product_id),
      'photos',product.imagen<>'',
      'saz',exists(select 1 from public.saz_product_registry r where r.organization_id=p_org
        and r.lookup_key=public.rastro_saz_registry_key(product.estilo,product.color)));
    update public.products set activo=action='reactivate',updated_at=now() where id=input.product_id;
    domain_event:=case action when 'deactivate' then 'CatalogProductDeactivated' else 'CatalogProductReactivated' end;
  else
    if jsonb_typeof(values_) is distinct from 'object'
      or coalesce(length(style),0) not between 1 and 80 or style_key=''
      or coalesce(length(color),0) not between 1 and 80
      or coalesce(length(brand),0) not between 1 and 80
      or category not in ('calzado','ropa','accesorios','otros') or category is null
      or length(barcode)>100 or price !~ '^[0-9]{1,8}([.][0-9]{1,2})?$'
      or cost !~ '^[0-9]{1,8}([.][0-9]{1,2})?$'
      or (values_ ? 'costo' and rastro_private.role(p_org)<>'admin')
      or exists(select 1 from jsonb_each_text(values_) kv where length(kv.value)>case kv.key when 'descripcion' then 2000 else 120 end) then
      raise exception 'Revisa tipo, estilo, color, marca, permisos y campos comerciales.' using errcode='22023';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('CatalogPresentation:'||p_org||':'||style_key,0));
    if barcode<>'' then
      perform pg_advisory_xact_lock(hashtextextended('CatalogBarcode:'||p_org||':'||barcode,0));
      if exists(select 1 from public.products p where p.organization_id=p_org and p.activo and p.codigo_barras=barcode) then
        raise exception 'El código de barras ya pertenece a una ficha.' using errcode='23505';
      end if;
    end if;
    if action='duplicate' then
      select * into origin from public.products p where p.id=input.source_id and p.organization_id=p_org and p.activo for share;
      if not found then raise exception 'La ficha de origen no está disponible.' using errcode='42501'; end if;
      if origin.updated_at is distinct from (p_command->>'sourceRevision')::timestamptz then
        raise exception 'La ficha de origen cambió. Vuelve a abrirla.' using errcode='40001';
      end if;
      if style_key=public.rastro_style_key(origin.estilo) and color=public.rastro_color_key(origin.color) then
        raise exception 'Selecciona otro estilo o color.' using errcode='23505';
      end if;
      if barcode<>'' and barcode=origin.codigo_barras then
        raise exception 'El código de barras del origen debe ser único.' using errcode='23505';
      end if;
      if p_command->>'reusePhoto'='true' then
        if color<>public.rastro_color_key(origin.color) or origin.imagen='' then
          raise exception 'Elige la foto de la nueva presentación en su galería.' using errcode='22023';
        end if;
        image_path:=origin.imagen;
        small_path:=origin.imagen_thumbnail;
      end if;
    end if;

    if values_->>'run' is not null and values_->>'run'<>'' then
      select * into run from public.corridas c where c.organization_id=p_org and c.id=(values_->>'run')::uuid
        and c.activa and c.product_type=category for share;
      if not found or (category<>'calzado' and run.size_brand not in ('',public.rastro_normalize_key(brand))) or
        (category='calzado' and coalesce(values_->>'linea','')<>'' and public.rastro_normalize_key(values_->>'linea')<>public.rastro_normalize_key(run.linea)) then
        raise exception 'Selecciona una corrida compatible con el tipo, la línea y la marca.' using errcode='22023';
      end if;
    end if;
    if run.id is null and category<>'calzado' and jsonb_typeof(run_definition)='object' then
      defined_run:=(public.rastro_scan_define_run(p_org,p_branch,category,brand,run_definition->>'name',run_definition->>'system',
        array(select jsonb_array_elements_text(run_definition->'sizes')))->>'id')::uuid;
      select c.* into run from public.corridas c where c.organization_id=p_org and c.id=defined_run;
    end if;
    if run.id is null then
      raise exception 'Selecciona una corrida de catálogo para el producto.' using errcode='22023';
    end if;
    if jsonb_typeof(coalesce(p_command->'sizes','[]'))<>'array'
      or jsonb_array_length(coalesce(p_command->'sizes','[]'))>100 then
      raise exception 'Indica hasta 100 tallas distintas.' using errcode='22023';
    end if;
    variant_sizes:=array[]::text[];
    for raw_size in select jsonb_array_elements_text(coalesce(p_command->'sizes','[]')) loop
      size_key:=rastro_private.physical_size(category,raw_size);
      if coalesce(size_key,'')='' or size_key=any(variant_sizes) or run.id is null or
        not coalesce(rastro_private.physical_fits(run,size_key),false) then
        raise exception 'La talla % está repetida o fuera de la corrida.',raw_size using errcode='22023';
      end if;
      variant_sizes:=array_append(variant_sizes,size_key);
    end loop;

    if exists(select 1 from public.products p where p.organization_id=p_org
      and public.rastro_style_key(p.estilo)=style_key and public.rastro_color_key(p.color)=input.color) then
      raise exception 'Ya existe el estilo y color. Consulta la ficha o reactívala.' using errcode='23505';
    end if;
    if category='calzado' and exists(select 1 from public.estilo_corridas e join public.corridas c on c.id=e.corrida_id
      where e.organization_id=p_org and e.estilo_key=replace(style_key,'-','') and c.activa
      and c.linea=run.linea and c.talla_inicial=run.talla_inicial and c.talla_final=run.talla_final and c.id<>run.id) then
      raise exception 'El estilo ya tiene otro incremento en ese rango.' using errcode='22023';
    end if;
    insert into public.products(id,organization_id,source_system,source_id,match_key,estilo,color,marca,acabado,material,
      linea,sublinea,departamento,clasificacion,proveedor,temporada,precio,costo,descripcion,codigo_barras,corrida,
      product_type,size_run_id,imagen,imagen_thumbnail,estado)
    values(product_id,p_org,case when category='calzado' then 'rastro_catalog_management' else 'rastro_dynamic_catalog' end,product_id::text,public.rastro_match_key(style,color,brand),
      style,color,brand,coalesce(btrim(values_->>'acabado'),''),coalesce(btrim(values_->>'material'),''),
      coalesce(nullif(btrim(values_->>'linea'),''),run.linea,upper(category)),
      coalesce(btrim(values_->>'sublinea'),''),coalesce(btrim(values_->>'departamento'),upper(category)),
      coalesce(btrim(values_->>'clasificacion'),''),coalesce(btrim(values_->>'proveedor'),''),coalesce(btrim(values_->>'temporada'),''),
      price::numeric,0,coalesce(btrim(values_->>'descripcion'),''),barcode,
      case when category='calzado' then run.talla_inicial||'-'||run.talla_final else coalesce(run.nombre,'') end,
      category,case when category<>'calzado' then run.id end,image_path,small_path,'PENDIENTE EN SAZ');
    if values_ ? 'costo' then
      insert into rastro_private.catalog_creation_costs(organization_id,product_id,event_id,cost)
      values(p_org,input.product_id,input.event_id,cost::numeric);
    end if;
    if category='calzado' then
      insert into public.estilo_corridas(organization_id,estilo_key,corrida_id,orden,fuente,created_by)
      select p_org,replace(style_key,'-',''),run.id,coalesce(max(e.orden),0)+1,'rastro',auth.uid()
      from public.estilo_corridas e where e.organization_id=p_org and e.estilo_key=replace(style_key,'-','')
      on conflict do nothing;
      if found then
        insert into public.corrida_events(organization_id,event_type,corrida_id,estilo_key,motivo,created_by)
        values(p_org,'StyleSizeRunAssigned',run.id,replace(style_key,'-',''),'Alta de catálogo',auth.uid());
      end if;
    end if;
    insert into public.product_variants(product_id,size) select input.product_id,variant from unnest(variant_sizes) variant;
    if jsonb_typeof(place_data)='object' then
      if length(coalesce(place_data->>'position',''))>70 then
        raise exception 'La posición es demasiado larga.' using errcode='22023';
      end if;
      branch_place:=rastro_private.physical_location(p_org,p_branch,place_data);
      if exists(select 1 from rastro_private.locations l where l.id=branch_place and not l.catalog_active) then
        raise exception 'La ubicación está desactivada.' using errcode='22023';
      end if;
      insert into public.rastro_product_locations(organization_id,branch_id,product_id,location_id,position,source,created_by)
      values(p_org,p_branch,product_id,branch_place,btrim(coalesce(place_data->>'position','')),'manual',auth.uid());
      perform rastro_private.event(p_org,'ProductLocationAssigned',jsonb_build_object('product',product_id,'branch',p_branch,'location',branch_place));
    end if;
    for assignment in select jsonb_array_elements_text(case when action='duplicate' then coalesce(p_command->'locations','[]') else '[]'::jsonb end) loop
      insert into public.rastro_product_locations(organization_id,branch_id,product_id,location_id,position,source,created_by)
      select p_org,p_branch,input.product_id,a.location_id,a.position,'manual',auth.uid() from public.rastro_product_locations a
      where a.id=assignment::uuid and a.organization_id=p_org and a.branch_id=p_branch
        and a.product_id=input.source_id and a.retired_at is null and a.variant_id is null
        and exists(select 1 from rastro_private.locations l where l.id=a.location_id and l.catalog_active);
      if found then
        perform rastro_private.event(p_org,'ProductLocationAssigned',jsonb_build_object('product',product_id,'branch',p_branch,'sourceAssignment',assignment));
      else
        raise exception 'La ubicación de origen no está disponible.' using errcode='22023';
      end if;
    end loop;
    domain_event:=case when action='duplicate' then 'CatalogProductDuplicated' else 'CatalogProductUpserted' end;
  end if;
  receipt:=jsonb_build_object('eventId',event_id,'event',domain_event,'product',product_id,'run',run.id,'updated',1);
  insert into public.rastro_catalog_events(organization_id,event_id,actor_id,event_type,request,previous,receipt)
  values(p_org,event_id,auth.uid(),domain_event,jsonb_build_object('branch',p_branch,'command',audited_command),before_,receipt);
  return receipt;
end
$$;

revoke all on function public.rastro_catalog_manage(uuid,uuid,jsonb),public.rastro_catalog_costs(uuid,uuid[]) from public,anon;
grant execute on function public.rastro_catalog_manage(uuid,uuid,jsonb),public.rastro_catalog_costs(uuid,uuid[]) to authenticated;
notify pgrst,'reload schema';
commit;
