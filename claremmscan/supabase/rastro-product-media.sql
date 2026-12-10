begin;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('product-media','product-media',false,30000000,
  array['image/jpeg','image/png','image/webp','image/gif','image/avif','image/heic','image/heif','image/bmp','image/tiff','image/x-icon']);

create table rastro_private.media_galleries (
  organization_id uuid not null references public.organizations(id),
  product_id uuid not null references public.products(id),
  revision integer not null default 0,
  legacy_image text not null,
  managed_export text,
  primary key(organization_id,product_id)
);

create table rastro_private.product_media (
  organization_id uuid not null,
  product_id uuid not null,
  id uuid not null,
  name text not null check(length(name) between 1 and 120),
  alt text not null check(length(alt)<=240),
  position integer not null check(position between 1 and 24),
  state text not null check(state in ('active','retired')),
  author uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null,
  fingerprint text not null check(fingerprint ~ '^[0-9a-f]{64}$'),
  roles text[] not null check(roles <@ array['base','small','thumbnail','export','swatch']),
  variants jsonb not null,
  primary key(organization_id, product_id, id),
  foreign key(organization_id,product_id) references rastro_private.media_galleries(organization_id,product_id)
);
create unique index product_media_base on rastro_private.product_media(organization_id,product_id)
  where state='active' and roles @> array['base'];
create unique index product_media_position on rastro_private.product_media(organization_id,product_id,position)
  where state='active';

create table rastro_private.media_receipts (
  organization_id uuid not null references public.organizations(id),
  event_id uuid not null,
  actor uuid not null references auth.users(id),
  command jsonb not null,
  receipt jsonb not null,
  created_at timestamptz not null default now(),
  primary key(organization_id,event_id)
);
alter table rastro_private.media_galleries enable row level security;
alter table rastro_private.product_media enable row level security;
alter table rastro_private.media_receipts enable row level security;

-- Igual que las lecturas directas del catálogo: un acceso por sucursal no da acceso al catálogo de empresa.
create function rastro_private.media_write(p_org uuid)
returns boolean language sql stable set search_path='' as $$
  select coalesce(rastro_private.role(p_org) in ('admin','editor'),false)
$$;

create function rastro_private.media_filename(p_style text,p_color text)
returns text language sql immutable set search_path='' as $$
  select btrim(regexp_replace(public.rastro_normalize_key(p_style),'[^A-Z0-9]+','-','g'),'-')
    || '-' || btrim(regexp_replace(public.rastro_color_key(p_color),'[^A-Z0-9]+','-','g'),'-') || '.png'
$$;

create function public.rastro_media_object(p_bucket text,p_path text,p_write boolean)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare
  parts text[] := string_to_array(p_path,'/');
  org uuid; product uuid; photo uuid; digest text; filename text;
  target public.products%rowtype;
begin
  if p_bucket not in ('product-media','product-images') or auth.uid() is null then return false; end if;
  if p_bucket='product-media' then
    if cardinality(parts)<>7 or parts[2]<>'media' or parts[4]<>'photos' then return false; end if;
    product:=parts[3]::uuid; photo:=parts[5]::uuid; digest:=parts[6]; filename:=parts[7];
    if filename !~ '^(original\.(jpg|png|webp|gif|avif|heic|heif|bmp|tiff|ico)|(detail|small|thumbnail)\.(jpg|webp))$' then return false; end if;
  else
    if cardinality(parts)<>7 or parts[2]<>'products' or parts[3]<>'media' then return false; end if;
    product:=parts[4]::uuid; photo:=parts[5]::uuid; digest:=parts[6]; filename:=parts[7];
  end if;
  org:=parts[1]::uuid;
  if digest !~ '^[0-9a-f]{64}$' or rastro_private.role(org) is null then return false; end if;
  if p_write or filename like 'original.%' then
    if not rastro_private.media_write(org) then return false; end if;
  end if;
  select * into target from public.products p where p.organization_id=org and p.id=product and p.activo;
  if not found then return false; end if;
  if p_write then
    return p_bucket='product-media' or filename=rastro_private.media_filename(target.estilo,target.color);
  end if;
  return exists(select 1 from rastro_private.product_media m
    where m.organization_id=org and m.product_id=product and m.id=photo and m.state='active'
      and exists(select 1 from jsonb_each(m.variants) v where v.value->>'path'=p_path));
exception when invalid_text_representation then return false;
end
$$;
revoke all on function public.rastro_media_object(text,text,boolean) from public,anon;
grant execute on function public.rastro_media_object(text,text,boolean) to authenticated;

create policy rastro_media_read on storage.objects for select to authenticated
  using (bucket_id='product-media' and public.rastro_media_object(bucket_id,name,false));
create policy rastro_media_create on storage.objects for insert to authenticated
  with check (bucket_id='product-media' and public.rastro_media_object(bucket_id,name,true));
-- La rama histórica sigue intacta. Sus permisos de escritura no permiten alterar los PNG inmutables nuevos.
create policy rastro_media_saz_insert on storage.objects as restrictive for insert to authenticated
  with check (bucket_id<>'product-images' or split_part(name,'/',3)<>'media' or public.rastro_media_object(bucket_id,name,true));
create policy rastro_media_saz_update on storage.objects as restrictive for update to authenticated
  using (bucket_id<>'product-images' or split_part(name,'/',3)<>'media')
  with check (bucket_id<>'product-images' or split_part(name,'/',3)<>'media');
create policy rastro_media_saz_delete on storage.objects as restrictive for delete to authenticated
  using (bucket_id<>'product-images' or split_part(name,'/',3)<>'media');

create function public.rastro_product_media_gallery(p_org uuid,p_product uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare target public.products%rowtype; gallery rastro_private.media_galleries%rowtype;
begin
  if rastro_private.role(p_org) is null then
    raise exception 'Esta sesión no puede consultar las fotografías.' using errcode='42501';
  end if;
  select * into strict target from public.products p where p.organization_id=p_org and p.id=p_product and p.activo;
  select * into gallery from rastro_private.media_galleries g where g.organization_id=p_org and g.product_id=p_product;
  return jsonb_build_object('revision',coalesce(gallery.revision,0),'image',target.imagen,
    'legacy',case when gallery.managed_export is not distinct from target.imagen then gallery.legacy_image else target.imagen end,
    'editable',rastro_private.media_write(p_org), 'fileName',rastro_private.media_filename(target.estilo,target.color),
    'identity',jsonb_build_object('id',target.id,'style',target.estilo,'color',target.color,'brand',target.marca,
      'finish',target.acabado,'type',target.product_type,'run',target.corrida,'sizeRun',target.size_run_id),
    'photos',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'alt',m.alt,'position',m.position,
      'author',m.author,'createdAt',m.created_at,'updatedAt',m.updated_at,'revision',m.revision,'roles',m.roles,
      'variants',case when rastro_private.media_write(p_org) then m.variants else m.variants-'original' end)
      order by m.position) from rastro_private.product_media m
      where m.organization_id=p_org and m.product_id=p_product and m.state='active'),'[]'::jsonb));
exception when no_data_found then
  raise exception 'Ficha fuera de alcance.' using errcode='42501';
end
$$;

create function public.rastro_product_media_cards(p_org uuid,p_products uuid[])
returns table(id uuid,thumbnail text,small text,detail text)
language sql stable security definer set search_path='' as $$
  select p.id,
    coalesce(t.variants->'thumbnail'->>'path',b.variants->'thumbnail'->>'path'),
    coalesce(s.variants->'small'->>'path',b.variants->'small'->>'path'),
    b.variants->'detail'->>'path'
  from unnest(p_products[1:100]) keys(id)
  join public.products p on p.id=keys.id and p.organization_id=p_org and p.activo
  join rastro_private.product_media b on b.organization_id=p_org and b.product_id=p.id and b.state='active' and b.roles @> array['base']
  left join rastro_private.product_media t on t.organization_id=p_org and t.product_id=p.id and t.state='active' and t.roles @> array['thumbnail']
  left join rastro_private.product_media s on s.organization_id=p_org and s.product_id=p.id and s.state='active' and s.roles @> array['small']
  where rastro_private.role(p_org) is not null
$$;

create function public.rastro_product_media_receipt(p_org uuid,p_event uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select r.receipt from rastro_private.media_receipts r
  where r.organization_id=p_org and r.event_id=p_event and r.actor=auth.uid() and rastro_private.role(p_org) is not null
$$;

-- Solo acepta variantes con rutas derivadas, pesos/formato concordantes y objetos del autor.
create function rastro_private.verify_media_variants(p_target public.products,p_photo uuid,p_variants jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare entry record; variant jsonb; mime text; suffix text; file_hash text; expected text; bucket text;
  byte_count bigint; w integer; h integer; max_side integer; max_bytes integer; verified jsonb:='{}';
begin
  if jsonb_typeof(p_variants) is distinct from 'object' or
     not (p_variants ?& array['original','detail','small','thumbnail','export']) or
     p_variants-array['original','detail','small','thumbnail','export']<>'{}' then
    raise exception 'Faltan variantes de la fotografía.' using errcode='22023';
  end if;
  for entry in select * from jsonb_each(p_variants) loop
    variant:=entry.value; mime:=variant->>'mime'; file_hash:=variant->>'sha256';
    w:=(variant->>'width')::integer; h:=(variant->>'height')::integer; byte_count:=(variant->>'bytes')::bigint;
    suffix:=case mime when 'image/jpeg' then 'jpg' when 'image/png' then 'png' when 'image/webp' then 'webp'
      when 'image/gif' then 'gif' when 'image/avif' then 'avif' when 'image/heic' then 'heic' when 'image/heif' then 'heif'
      when 'image/bmp' then 'bmp' when 'image/tiff' then 'tiff' when 'image/x-icon' then 'ico' end;
    max_side:=case entry.key when 'detail' then 1600 when 'small' then 640 when 'thumbnail' then 256 when 'export' then 1024 else 50000000 end;
    max_bytes:=case entry.key when 'original' then 30000000 when 'detail' then 2000000 when 'small' then 400000 else 102400 end;
    if coalesce(file_hash,'') !~ '^[0-9a-f]{64}$' or suffix is null or
      not coalesce(w>0 and h>0 and greatest(w,h)<=max_side and w::bigint*h<=50000000 and byte_count between 1 and max_bytes,false) or
      (entry.key not in ('original','export') and mime not in ('image/webp','image/jpeg')) or
      (entry.key='export' and mime<>'image/png') then
      raise exception 'Formato, dimensión o peso de la variante inválido.' using errcode='22023';
    end if;
    if entry.key='export' then
      bucket:='product-images';
      expected:=format('%s/products/media/%s/%s/%s/%s',p_target.organization_id,p_target.id,p_photo,file_hash,
        rastro_private.media_filename(p_target.estilo,p_target.color));
    else
      bucket:='product-media';
      expected:=format('%s/media/%s/photos/%s/%s/%s.%s',p_target.organization_id,p_target.id,p_photo,file_hash,entry.key,suffix);
    end if;
    if (variant->>'path') is distinct from expected then
      raise exception 'Ruta de fotografía fuera de alcance.' using errcode='22023';
    end if;
    if not exists(select 1 from storage.objects o where o.bucket_id=bucket and o.name=expected
      and o.owner_id=auth.uid()::text and o.metadata->>'size'=byte_count::text and o.metadata->>'mimetype'=mime) then
      raise exception 'Una variante aún no está disponible en Storage.' using errcode='55000';
    end if;
    verified:=verified || jsonb_build_object(entry.key,jsonb_build_object('path',expected,'mime',mime,
      'sha256',file_hash,'width',w,'height',h,'bytes',byte_count,'createdAt',now()));
  end loop;
  return verified;
end
$$;

create function public.rastro_apply_media_command(p_org uuid,p_actor uuid,p_command jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  target public.products%rowtype; gallery rastro_private.media_galleries%rowtype; saved rastro_private.media_receipts%rowtype;
  event uuid:=(p_command->>'eventId')::uuid; product uuid:=(p_command->>'productId')::uuid;
  origin uuid:=nullif(p_command->>'branch','all')::uuid; command_revision integer:=(p_command->>'revision')::integer;
  photos jsonb:=p_command->'photos'; item jsonb; role_list text[]; seen_roles text[]:='{}'; ids uuid[]:='{}';
  media_id uuid; pos integer:=0; current_photo rastro_private.product_media%rowtype; variants jsonb;
  next_image text; old_image text; base_path text; export_path text; receipt jsonb;
begin
  perform set_config('request.jwt.claim.sub',p_actor::text,true);
  if not rastro_private.media_write(p_org) or (origin is not null and not rastro_private.branch_access(p_org,origin)) then
    raise exception 'Se requiere permiso de edición de catálogo.' using errcode='42501';
  end if;
  if event is null or product is null or command_revision is null or jsonb_typeof(photos) is distinct from 'array' or
     jsonb_array_length(photos)>24 or p_command->>'confirmed' is distinct from 'true' then
    raise exception 'Confirma un cambio válido de fotografías.' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_org::text||':'||event::text,0));
  select * into saved from rastro_private.media_receipts r where r.organization_id=p_org and r.event_id=event;
  if found then
    if saved.actor is distinct from auth.uid() or saved.command is distinct from p_command then
      raise exception 'El identificador ya corresponde a otro cambio.' using errcode='23505';
    end if;
    return saved.receipt;
  end if;
  select * into target from public.products p where p.organization_id=p_org and p.id=product and p.activo for update;
  if not found then raise exception 'Ficha fuera de alcance.' using errcode='42501'; end if;
  insert into rastro_private.media_galleries(organization_id,product_id,legacy_image)
    values(p_org,product,target.imagen) on conflict do nothing;
  select * into gallery from rastro_private.media_galleries g where g.organization_id=p_org and g.product_id=product;
  if gallery.revision<>command_revision or target.imagen is distinct from p_command->>'image' or
    (p_command->'identity') is distinct from jsonb_build_object('id',target.id,'style',target.estilo,'color',target.color,
      'brand',target.marca,'finish',target.acabado,'type',target.product_type,'run',target.corrida,'sizeRun',target.size_run_id) then
    raise exception 'La ficha o la galería cambió. Vuelve a abrirla.' using errcode='40001';
  end if;
  old_image:=case when gallery.managed_export is not distinct from target.imagen then gallery.legacy_image else target.imagen end;

  -- Desactiva el índice parcial durante el intercambio de Base y posiciones. Todo revierte ante error.
  update rastro_private.product_media m set state='retired', revision=gallery.revision+1,updated_at=now()
    where m.organization_id=p_org and m.product_id=product and m.state='active';
  for item in select value from jsonb_array_elements(photos) loop
    media_id:=(item->>'id')::uuid; pos:=pos+1;
    if media_id is null or media_id=any(ids) then raise exception 'Identificador de foto repetido.' using errcode='22023'; end if;
    ids:=array_append(ids,media_id);
    select coalesce(array_agg(value order by value),'{}') into role_list from jsonb_array_elements_text(item->'roles');
    if not role_list <@ array['base','small','thumbnail','export','swatch'] or seen_roles && role_list or
      cardinality(role_list)<>(select count(distinct r) from unnest(role_list) r) then
      raise exception 'Solo una fotografía puede usar cada rol.' using errcode='22023';
    end if;
    seen_roles:=seen_roles||role_list;
    select * into current_photo from rastro_private.product_media m where m.organization_id=p_org and m.product_id=product and m.id=media_id;
    if found then
      if current_photo.revision<>gallery.revision+1 or item ? 'variants' then
        raise exception 'La fotografía fue retirada o cambió.' using errcode='40001';
      end if;
      variants:=current_photo.variants;
      update rastro_private.product_media m set state='active',position=pos,roles=role_list,
        name=item->>'name',alt=item->>'alt' where m.organization_id=p_org and m.product_id=product and m.id=media_id;
    else
      variants:=rastro_private.verify_media_variants(target,media_id,item->'variants');
      insert into rastro_private.product_media(organization_id,product_id,id,name,alt,position,state,author,revision,fingerprint,roles,variants)
      values(p_org,product,media_id,item->>'name',item->>'alt',pos,'active',auth.uid(),gallery.revision+1,
        variants->'original'->>'sha256',role_list,variants);
    end if;
    if 'base'=any(role_list) then base_path:=variants->'export'->>'path'; end if;
    if 'export'=any(role_list) then export_path:=variants->'export'->>'path'; end if;
  end loop;
  if pos>0 and base_path is null then raise exception 'Elige una imagen principal.' using errcode='22023'; end if;
  next_image:=coalesce(export_path,base_path,old_image);
  if target.imagen<>'' and target.imagen is distinct from next_image and p_command->>'confirmExport' is distinct from 'true' then
    raise exception 'Confirma el cambio de imagen para SAZ.' using errcode='22023';
  end if;
  if next_image is distinct from target.imagen then
    if next_image<>'' and not exists(select 1 from storage.objects o where o.bucket_id='product-images' and o.name=next_image
      and o.metadata->>'mimetype'='image/png' and (o.metadata->>'size')::bigint between 1 and 102400) then
      raise exception 'El PNG para SAZ aún no está disponible.' using errcode='55000';
    end if;
    update public.products p set imagen=next_image where p.id=product and p.organization_id=p_org;
  end if;
  if next_image is distinct from target.imagen then
    insert into public.rastro_catalog_events(organization_id,event_id,actor_id,event_type,request,previous,receipt)
    values(p_org,event,auth.uid(),'ImageAttached',
      jsonb_build_object('kind','image','productId',product,'imageScope','presentation','value',next_image),
      jsonb_build_array(jsonb_build_object('id',product,'imagen',target.imagen)),
      jsonb_build_object('eventId',event,'event','ImageAttached','updated',1));
  end if;
  update rastro_private.media_galleries g set revision=gallery.revision+1,legacy_image=old_image,
    managed_export=coalesce(export_path,base_path) where g.organization_id=p_org and g.product_id=product;
  receipt:=jsonb_build_object('eventId',event,'event','ProductMediaChanged','updated',1,'revision',gallery.revision+1);
  insert into rastro_private.media_receipts(organization_id,event_id,actor,command,receipt)
    values(p_org,event,auth.uid(),p_command,receipt);
  perform rastro_private.event(p_org,'ProductMediaChanged',jsonb_build_object('product',product,'eventId',event,
    'previousExport',target.imagen,'export',next_image,'photos',ids));
  return receipt;
exception when invalid_text_representation or numeric_value_out_of_range or not_null_violation or check_violation then
  raise exception 'Los datos de la fotografía son inválidos.' using errcode='22023';
end
$$;

revoke all on function rastro_private.media_write(uuid),rastro_private.media_filename(text,text),
  rastro_private.verify_media_variants(public.products,uuid,jsonb) from public,anon,authenticated;
revoke all on function public.rastro_product_media_gallery(uuid,uuid),public.rastro_product_media_cards(uuid,uuid[]),
  public.rastro_product_media_receipt(uuid,uuid) from public,anon;
revoke all on function public.rastro_apply_media_command(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.rastro_apply_media_command(uuid,uuid,jsonb) to service_role;
grant execute on function public.rastro_product_media_gallery(uuid,uuid),public.rastro_product_media_cards(uuid,uuid[]),
  public.rastro_product_media_receipt(uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
