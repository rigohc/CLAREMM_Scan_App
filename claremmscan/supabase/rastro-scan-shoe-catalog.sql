begin;

create or replace function public.rastro_scan_create_shoe(p_org uuid, p_branch uuid, p_value jsonb, p_definition jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
<<input>>
declare
  style text := btrim(p_value->>'style');
  color text := public.rastro_color_key(p_value->>'color');
  brand text := btrim(p_value->>'brand');
  material text := btrim(p_value->>'material');
  barcode text := coalesce(btrim(p_value->>'barcode'),'');
  price text := p_value->>'price';
  size text := public.rastro_size_key(p_value->>'size');
  style_key text := public.rastro_style_key(style);
  catalog_line text;
  first_size numeric;
  last_size numeric;
  step numeric;
  run public.corridas%rowtype;
  range_text text;
  product_id uuid;
  current_product public.products%rowtype;
begin
  perform rastro_private.lock_branch_write(p_org,p_branch,'review');
  if coalesce(rastro_private.role(p_org),'') not in ('admin','editor') then
    raise exception 'Se requiere permiso de catálogo para dar de alta calzado.' using errcode='42501';
  end if;
  if coalesce(length(style),0) not between 1 and 80 or style_key='' or length(color) not between 1 and 80
    or coalesce(length(brand),0) not between 1 and 80 or coalesce(length(material),0) not between 1 and 80
    or length(barcode)>100 or coalesce(size,'')='' or (price is not null and price !~ '^[0-9]{1,8}([.][0-9]{1,2})?$') then
    raise exception 'Completa estilo, color, marca, acabado, talla y precio válidos.' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('CatalogPresentation:'||p_org||':'||style_key,0));
  lock table public.products in share row exclusive mode;

  if coalesce(p_definition->>'id','')<>'' then
    select * into strict run from public.corridas c where c.id=(p_definition->>'id')::uuid
      and c.organization_id=p_org and c.product_type='calzado' and c.activa for share;
  else
    select c.linea into catalog_line from public.corridas c where c.organization_id=p_org
      and c.activa and c.product_type='calzado' and public.rastro_normalize_key(c.linea)=public.rastro_normalize_key(p_definition->>'line')
      order by c.linea limit 1;
    catalog_line := coalesce(catalog_line,case public.rastro_normalize_key(p_definition->>'line')
      when 'NINAS' then 'NIÑAS' when 'NINOS' then 'NIÑOS' when 'JOVEN' then 'JOVEN'
      when 'DAMA' then 'DAMA' when 'CABALLERO' then 'CABALLERO' end);
    first_size := nullif(public.rastro_size_key(p_definition->>'start'),'')::numeric;
    last_size := nullif(public.rastro_size_key(p_definition->>'end'),'')::numeric;
    step := case p_definition->>'step' when '0.5' then 0.5 when '1.0' then 1.0 end;
    if catalog_line is null or first_size is null or last_size is null or step is null
      or first_size>last_size or last_size>999.5 or mod(last_size-first_size,step)<>0
      or size::numeric not between first_size and last_size or mod(size::numeric-first_size,step)<>0 then
      raise exception 'Elige una línea del catálogo y un rango que incluya la talla.' using errcode='22023';
    end if;
    insert into public.corridas(organization_id,linea,nombre,talla_inicial,talla_final,incremento,fuente,created_by)
    values(p_org,catalog_line,first_size||' al '||last_size||' inc '||step,first_size,last_size,step,'rastro',auth.uid())
    on conflict (organization_id,linea,talla_inicial,talla_final,incremento) do nothing returning * into run;
    if found then
      insert into public.corrida_events(organization_id,event_type,corrida_id,motivo,payload,created_by)
      values(p_org,'SizeRunDefined',run.id,'Alta confirmada en Centro de revisión',p_definition,auth.uid());
    else
      select * into strict run from public.corridas c where c.organization_id=p_org and c.linea=catalog_line
        and c.talla_inicial=first_size and c.talla_final=last_size and c.incremento=step for share;
    end if;
  end if;
  if not run.activa or size::numeric not between run.talla_inicial and run.talla_final
    or mod(size::numeric-run.talla_inicial,run.incremento)<>0 then
    raise exception 'La talla queda fuera de la corrida.' using errcode='22023';
  end if;
  if exists(select 1 from public.estilo_corridas e join public.corridas c on c.id=e.corrida_id
    where e.organization_id=p_org and e.estilo_key=replace(style_key,'-','') and c.activa
      and c.linea=run.linea and c.talla_inicial=run.talla_inicial and c.talla_final=run.talla_final and c.id<>run.id) then
    raise exception 'El estilo ya tiene otro incremento para este rango.' using errcode='22023';
  end if;
  range_text := run.talla_inicial||'-'||run.talla_final;
  for current_product in select p.* from public.products p where p.organization_id=p_org and p.activo
    and p.product_type='calzado' and public.rastro_style_key(p.estilo)=style_key and public.rastro_color_key(p.color)=input.color
    and public.rastro_run_key(p.corrida)=public.rastro_run_key(range_text)
  loop
    if product_id is not null or public.rastro_normalize_key(current_product.linea)<>public.rastro_normalize_key(run.linea)
      or public.rastro_normalize_key(current_product.marca)<>public.rastro_normalize_key(brand)
      or public.rastro_normalize_key(current_product.acabado)<>public.rastro_normalize_key(material) then
      raise exception 'Ya hay una ficha de ese estilo, color y rango. Revisa el catálogo antes de continuar.' using errcode='23505';
    end if;
    product_id := current_product.id;
  end loop;
  if product_id is null then
    product_id := gen_random_uuid();
    insert into public.products(id,organization_id,source_system,source_id,match_key,estilo,color,corrida,marca,linea,departamento,acabado,codigo_barras,precio,estado)
    values(product_id,p_org,'rastro_scan_catalog',product_id::text,public.rastro_match_key(style,color,brand),
      style,color,range_text,brand,run.linea,'CALZADO',material,barcode,coalesce(price::numeric,0),'PENDIENTE EN SAZ');
    perform rastro_private.event(p_org,'catalog.created',jsonb_build_object('product',product_id,'run',run.id));
  end if;
  insert into public.estilo_corridas(organization_id,estilo_key,corrida_id,orden,fuente,created_by)
    select p_org,replace(style_key,'-',''),run.id,coalesce(max(orden),0)+1,'rastro',auth.uid()
    from public.estilo_corridas where organization_id=p_org and estilo_key=replace(style_key,'-','')
    on conflict do nothing;
  if found then
    insert into public.corrida_events(organization_id,event_type,corrida_id,estilo_key,motivo,created_by)
    values(p_org,'StyleSizeRunAssigned',run.id,replace(style_key,'-',''),'Alta confirmada en Centro de revisión',auth.uid());
  end if;
  return product_id;
exception when no_data_found then
  raise exception 'La corrida seleccionada dejó de estar disponible.' using errcode='22023';
end;
$$;

revoke all on function public.rastro_scan_create_shoe(uuid,uuid,jsonb,jsonb) from public,anon;
grant execute on function public.rastro_scan_create_shoe(uuid,uuid,jsonb,jsonb) to authenticated;

-- El comando de foto existente conserva la verificación de archivo, revisión y recibo.
do $$
declare
  definition text:=pg_get_functiondef('rastro_private.rastro_apply_catalog_command(uuid,jsonb)'::regprocedure);
  gate text:='if anchor.product_type<>''calzado'' then';
  scope text:='p.product_type=''calzado'' and public.rastro_style_key(p.estilo) = style and public.rastro_color_key(p.color) = color_key;';
begin
  if strpos(definition,gate)=0 or strpos(definition,scope)=0 then raise exception 'El contrato de catálogo instalado no coincide.'; end if;
  execute replace(replace(definition,gate,'if anchor.product_type<>''calzado'' and kind<>''image'' then'),scope,
    '((anchor.product_type<>''calzado'' and p.id=anchor.id) or (anchor.product_type=''calzado'' and '||
    rtrim(scope,';')||'));');
end $$;
notify pgrst,'reload schema';
commit;
