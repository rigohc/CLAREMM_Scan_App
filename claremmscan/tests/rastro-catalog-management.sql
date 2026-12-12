\set ON_ERROR_STOP on
begin;
do $test$
declare
  person uuid:=gen_random_uuid(); viewer uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); foreign_org uuid:=gen_random_uuid();
  branch uuid:=gen_random_uuid(); remote_branch uuid:=gen_random_uuid();
  shoe_run uuid:=gen_random_uuid(); top_run uuid:=gen_random_uuid(); shoe uuid:=gen_random_uuid(); top uuid:=gen_random_uuid();
  duplicate uuid:=gen_random_uuid(); event uuid; cmd jsonb; got jsonb; args jsonb; revision timestamptz; records jsonb;
  one_price jsonb; two_price jsonb; active_stock uuid; location_id uuid; state_revision text;
begin
  insert into auth.users(id,email) values(person,person||'@rastro.test'),(viewer,viewer||'@rastro.test');
  insert into public.organizations(id,name,created_by) values(org,'Catálogo sintético',person),(foreign_org,'Catálogo externo',viewer);
  insert into public.organization_members(organization_id,user_id,role)
    values(org,person,'admin'),(org,viewer,'viewer'),(foreign_org,viewer,'admin');
  insert into public.branches(id,organization_id,name,code) values(branch,org,'Corte sintético','JUAREZ'),(remote_branch,foreign_org,'Externa','NUEVO_LEON');
  insert into public.corridas(id,organization_id,linea,nombre,talla_inicial,talla_final,incremento)
    values(shoe_run,org,'DAMA','21.5 a 24.5',21.5,24.5,0.5);
  insert into public.corridas(id,organization_id,linea,nombre,incremento,product_type,size_system,size_brand,size_values)
    values(top_run,org,'ROPA','CH a 2XG',null,'ropa','MX','MUESTRA',array['CH','M','2XG']);
  perform set_config('request.jwt.claim.sub',person::text,true);
  args:=jsonb_build_object('estilo','000034','color','NEGRO','marca','MUESTRA','product_type','calzado','run',shoe_run,
    'precio','399','codigo_barras','0000147782011','material','PIEL','costo','210.50');
  cmd:=jsonb_build_object('action','create','eventId',gen_random_uuid(),'productId',shoe,'confirmed',true,'values',args,
    'sizes',jsonb_build_array('21.5','22.0'),'place',jsonb_build_object('room','Bodega','zone','A','shelf','A-01','position','3'));
  got:=public.rastro_catalog_manage(org,branch,cmd);
  if got->>'product'<>shoe::text or got is distinct from public.rastro_catalog_manage(org,branch,cmd) then
    raise exception 'Alta o recibo repetido incorrectos';
  end if;
  if not exists(select 1 from public.rastro_catalog_costs(org,array[shoe]) where costo=210.50) or exists(
    select 1 from public.rastro_catalog_events where organization_id=org and request->'command'->'values' ? 'costo') then
    raise exception 'El costo no se segregó del evento público';
  end if;
  if (select count(*) from public.product_variants where product_id=shoe)<>2 or not exists(
    select 1 from public.rastro_product_locations where product_id=shoe) then raise exception 'Faltan tallas o ubicación'; end if;
  begin
    perform public.rastro_catalog_manage(org,branch,cmd||jsonb_build_object('eventId',gen_random_uuid(),'productId',gen_random_uuid(),
      'values', args||jsonb_build_object('estilo','34','codigo_barras','')));
    raise exception 'Se aceptó una identidad duplicada';
  exception when unique_violation then null; end;
  select updated_at into revision from public.products where id=shoe;
  got:=public.rastro_catalog_manage(org,branch,cmd||jsonb_build_object('action','duplicate','eventId',gen_random_uuid(),
    'productId',duplicate,'sourceId',shoe,'sourceRevision',revision,'values', (args-'costo')||jsonb_build_object('color','BLANCO','codigo_barras','')));
  if not exists(select 1 from public.products where id=duplicate and codigo_barras='' and precio=399 and imagen='') then
    raise exception 'La duplicación no conservó las reglas';
  end if;
  got:=public.rastro_catalog_manage(org,branch,jsonb_build_object('action','create','eventId',gen_random_uuid(),'productId',top,'confirmed',true,
    'values',jsonb_build_object('estilo','R-210','color','MARINO','marca','MUESTRA','product_type','ropa','run',top_run),
    'sizes',jsonb_build_array('M','2XG')));
  if not exists(select 1 from public.product_variants where product_id=top and size='2XG') then raise exception 'Talla alfanumérica perdida'; end if;
  if public.rastro_scan_create_presentation(org,branch,jsonb_build_object(
    'style','R-ESCANER','color','GRIS','brand','MUESTRA','material','TEXTIL','type','ropa','size','M','run',top_run)) is null then
    raise exception 'El alta desde Escáner dejó de funcionar';
  end if;
  if exists(select 1 from public.inventory_levels where branch_id=branch) or exists(
    select 1 from public.inventory_movements_relational where branch_id=branch) then raise exception 'Alta de catálogo generó stock'; end if;
  begin
    perform public.rastro_catalog_manage(foreign_org,remote_branch,cmd);
    raise exception 'Se aceptó acceso a otra empresa';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',viewer::text,true);
  if exists(select 1 from public.rastro_catalog_costs(org,array[shoe])) then raise exception 'Consulta pudo ver un costo restringido'; end if;
  begin
    perform public.rastro_catalog_manage(org,branch,cmd);
    raise exception 'Se aceptó edición por usuario de consulta';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',person::text,true);
  select jsonb_agg(jsonb_build_object('id',id,'revision',updated_at)) into records from public.products where id in (shoe,duplicate);
  one_price:=jsonb_build_object('eventId',gen_random_uuid(),'productId',shoe,'action','price','reason','Precio de prueba','price','479',
    'confirmed',true,'overwrite',true,'records',records);
  got:=public.rastro_catalog_batch_patch(org,branch,one_price);
  if (got->>'updated')::integer<>2 or got is distinct from public.rastro_catalog_batch_patch(org,branch,one_price) then
    raise exception 'El precio o su recibo no abarcan el estilo y corrida';
  end if;
  if (select count(*) from public.products where id in (shoe,duplicate) and precio=479)<>2 then raise exception 'Precio incorrecto'; end if;
  two_price:=one_price||jsonb_build_object('eventId',gen_random_uuid(),'price','489',
    'records',(select jsonb_agg(item||jsonb_build_object('revision',(item->>'revision')::timestamptz - interval '1 second'))
      from jsonb_array_elements(records) item));
  begin
    perform public.rastro_catalog_batch_patch(org,branch,two_price);
    raise exception 'El precio aceptó revisiones obsoletas';
  exception when serialization_failure then null; end;
  select v.id into active_stock from public.product_variants v where v.product_id=shoe order by v.id limit 1;
  insert into public.inventory_levels(branch_id,variant_id,quantity) values(branch,active_stock,3);
  select updated_at into revision from public.products where id=shoe;
  cmd:=jsonb_build_object('action','deactivate','confirmed',true,'eventId',gen_random_uuid(),'productId',shoe,'revision',revision,'reason','Prueba de baja');
  begin
    perform public.rastro_catalog_manage(org,branch,cmd);
    raise exception 'Se aceptó una baja con saldo positivo';
  exception when invalid_parameter_value then null; end;
  select updated_at into revision from public.products where id=top;
  got:=public.rastro_catalog_manage(org,branch,cmd||jsonb_build_object('productId',top,'revision',revision));
  if (select activo from public.products where id=top) then raise exception 'No se desactivó el producto'; end if;
  select updated_at into revision from public.products where id=top;
  got:=public.rastro_catalog_manage(org,branch,cmd||jsonb_build_object('eventId',gen_random_uuid(),'action','reactivate','productId',top,'revision',revision));
  if not (select activo from public.products where id=top) then raise exception 'No se reactivó el producto'; end if;
  select n.id,n.revision into location_id,state_revision from public.rastro_catalog_native_references(org,branch,'locations','A-01',null) n;
  got:=public.rastro_catalog_native_command(org,branch,jsonb_build_object('field','locations','productId',location_id,
    'eventId',gen_random_uuid(),'nativeRevision',state_revision,'active',false));
  if got->>'updated'<>'1' or jsonb_array_length(public.rastro_physical_choices(org,branch))<>0 or not exists(
    select 1 from public.rastro_product_locations where product_id=shoe and retired_at is null
  ) then raise exception 'La baja de ubicación afectó la asignación histórica'; end if;
  select n.revision into state_revision from public.rastro_catalog_native_references(org,branch,'runs','21.5',null) n;
  begin
    perform public.rastro_catalog_native_command(org,branch,jsonb_build_object('field','runs','productId',shoe_run,
      'eventId',gen_random_uuid(),'nativeRevision',state_revision,'active',false));
    raise exception 'Se permitió apagar una corrida referenciada';
  exception when invalid_parameter_value then null; end;
  event:=gen_random_uuid();
  got:=public.rastro_catalog_reference_command(org,'marca','  MárCa QA ',true,0,event);
  if got is distinct from public.rastro_catalog_reference_command(org,'marca','  MárCa QA ',true,0,event) then
    raise exception 'Recibo de referencia no idempotente';
  end if;
  begin
    perform public.rastro_catalog_reference_command(org,'marca','MARCA QA',true,0,gen_random_uuid());
    raise exception 'Se aceptó una referencia duplicada';
  exception when serialization_failure then null; end;
  perform public.rastro_catalog_reference_command(org,'marca','marca qa',false,1,gen_random_uuid());
  if exists(select 1 from public.rastro_catalog_references(org,'marca','','',false)) then
    raise exception 'La referencia desactivada sigue en sugerencias';
  end if;
end
$test$;
rollback;
