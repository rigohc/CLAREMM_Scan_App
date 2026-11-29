-- Rastro · instalar únicamente en una base aislada para validar el editor.
-- Requiere esquema relacional, corridas, registro SAZ y Storage de imágenes.
begin;

create or replace function public.rastro_style_key(value text)
returns text language sql immutable set search_path = ''
as $$
  select regexp_replace(regexp_replace(translate(upper(btrim(value)), 'ÁÉÍÓÚÜÑ', 'AEIOUUN'), '[[:space:]]+', '', 'g'), '^0+([0-9])', '\1')
$$;

create or replace function public.rastro_color_key(value text)
returns text language sql immutable set search_path = ''
as $$
  select case canonical when 'NB' then 'NEGRO BLANCO' when 'N/B' then 'NEGRO BLANCO'
    when 'BN' then 'BLANCO NEGRO' when 'B/N' then 'BLANCO NEGRO'
    when 'FUCSIA' then 'FIUSHA' when 'FUCHSIA' then 'FIUSHA' else canonical end
  from (select regexp_replace(translate(upper(btrim(value)), 'ÁÉÍÓÚÜÑ', 'AEIOUUN'), '[[:space:]]+', ' ', 'g') as canonical) normalized
$$;

create or replace function public.rastro_run_key(value text)
returns text language sql immutable set search_path = ''
as $$
  select regexp_replace(regexp_replace(translate(upper(btrim(value)), '–—', '--'), '[[:space:]]+', '', 'g'), '([0-9]+)[.]0(?![0-9])', '\1', 'g')
$$;

create index if not exists products_org_rastro_style_idx
  on public.products (organization_id, public.rastro_style_key(estilo));

-- Audita cambios de catálogo. El saldo y sus eventos siguen en las tablas vigentes.
create table if not exists public.rastro_catalog_events (
  organization_id uuid not null references public.organizations(id),
  event_id uuid not null,
  actor_id uuid not null references auth.users(id),
  event_type text not null check (event_type in ('PriceConfirmed', 'ImageAttached', 'CatalogProductUpdated')),
  request jsonb not null,
  previous jsonb not null,
  receipt jsonb not null,
  created_at timestamptz not null default now(),
  primary key (organization_id, event_id)
);
alter table public.rastro_catalog_events enable row level security;
revoke all on public.rastro_catalog_events from public, anon, authenticated;
grant select on public.rastro_catalog_events to authenticated;
drop policy if exists rastro_catalog_events_select on public.rastro_catalog_events;
create policy rastro_catalog_events_select on public.rastro_catalog_events for select to authenticated
using (public.claremm_is_org_member(organization_id));

create or replace function public.rastro_apply_catalog_command(p_organization uuid, p_intent jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  command_id uuid := (p_intent->>'eventId')::uuid;
  product_id uuid := (p_intent->>'productId')::uuid;
  kind text := p_intent->>'kind';
  reason text := btrim(p_intent->>'reason');
  anchor public.products%rowtype;
  style text;
  color_key text;
  run text;
  ids uuid[];
  new_style text;
  new_key text;
  next_run_key text;
  path text;
  asset_prefix text;
  asset_name text;
  new_price numeric;
  edits jsonb;
  prior jsonb;
  receipt jsonb;
  operation text;
  stored public.rastro_catalog_events%rowtype;
begin
  if actor is null or not public.claremm_can_edit_org(p_organization) then
    raise exception 'La cuenta no puede editar esta empresa.' using errcode = '42501';
  end if;
  if command_id is null or product_id is null or kind is null or reason is null or char_length(reason) not between 1 and 240
    or p_intent->'confirmed' is distinct from 'true'::jsonb
    or jsonb_typeof(p_intent->'records') is distinct from 'array'
    or jsonb_array_length(p_intent->'records') not between 1 and 120 then
    raise exception 'Completa y confirma una operación válida.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_organization::text || ':' || command_id::text, 0));
  select e.* into stored from public.rastro_catalog_events e
  where e.organization_id = p_organization and e.event_id = command_id;
  if found then
    if stored.actor_id is distinct from actor or stored.request is distinct from p_intent then
      raise exception 'Ese identificador ya se usó para otra operación.' using errcode = '22023';
    end if;
    return stored.receipt;
  end if;

  -- Protege contra fichas nuevas o cambios simultáneos desde clientes anteriores.
  if kind <> 'fields' then
    lock table public.products in share row exclusive mode;
  end if;
  select p.* into anchor from public.products p
  where p.organization_id = p_organization and p.id = product_id and p.activo for update;
  if not found then
    raise exception 'La ficha ya no está disponible.' using errcode = '40001';
  end if;
  style := public.rastro_style_key(anchor.estilo);
  color_key := public.rastro_color_key(anchor.color);
  run := public.rastro_run_key(anchor.corrida);

  if kind = 'price' then
    operation := 'PriceConfirmed';
    if (p_intent->>'value') is null or (p_intent->>'value') !~ '^[0-9]{1,12}([.][0-9]{1,2})?$' then
      raise exception 'Precio inválido.' using errcode = '22023';
    end if;
    new_price := (p_intent->>'value')::numeric;
    if run = '' and exists (select 1 from public.products p where p.organization_id = p_organization and p.activo
      and public.rastro_style_key(p.estilo) = style and public.rastro_run_key(p.corrida) <> '') then
      raise exception 'Elige una ficha con corrida explícita.' using errcode = '22023';
    end if;
    select array_agg(p.id) into ids from public.products p where p.organization_id = p_organization and p.activo
      and public.rastro_style_key(p.estilo) = style and public.rastro_run_key(p.corrida) = run;
  elsif kind = 'image' then
    operation := 'ImageAttached';
    path := p_intent->>'value';
    asset_prefix := p_organization::text || '/products/rastro/' || command_id::text || '/';
    asset_name := btrim(regexp_replace(public.rastro_color_key(anchor.color), '[^A-Z0-9]+', '-', 'g'), '-');
    asset_name := btrim(regexp_replace(translate(upper(anchor.estilo), 'ÁÉÍÓÚÜÑ', 'AEIOUUN'), '[^A-Z0-9]+', '-', 'g'), '-') || '-' || asset_name || '.png';
    if path is null or left(path, length(asset_prefix)) <> asset_prefix or split_part(path, '/', 5) !~ '^[a-f0-9]{64}$'
      or split_part(path, '/', 6) <> asset_name or split_part(path, '/', 7) <> '' or right(path, 1) = '/'
      or not exists (select 1 from storage.objects o where o.bucket_id = 'product-images' and o.name = path
        and o.metadata->>'mimetype' = 'image/png'
        and case when (o.metadata->>'size') ~ '^[0-9]{1,6}$' then (o.metadata->>'size')::integer between 8 and 102400 else false end) then
      raise exception 'La fotografía de producto no está disponible o no cumple el formato.' using errcode = '22023';
    end if;
    select array_agg(p.id) into ids from public.products p where p.organization_id = p_organization and p.activo
      and public.rastro_style_key(p.estilo) = style and public.rastro_color_key(p.color) = color_key;
  elsif kind = 'style' then
    operation := 'CatalogProductUpdated';
    new_style := p_intent->>'value';
    new_key := public.rastro_style_key(new_style);
    next_run_key := replace(new_key, '-', '');
    if new_style is null or new_style !~ '^[A-Z0-9][A-Z0-9 -]{0,39}$' or new_key = style then
      raise exception 'Código de estilo inválido.' using errcode = '22023';
    end if;
    lock table public.estilo_corridas, public.saz_product_registry in share row exclusive mode;
    if exists (select 1 from public.products p where p.organization_id = p_organization and public.rastro_style_key(p.estilo) = new_key)
      or (next_run_key <> replace(style, '-', '') and exists (
        select 1 from public.estilo_corridas r where r.organization_id = p_organization and r.estilo_key = next_run_key)) then
      raise exception 'El estilo de destino ya existe.' using errcode = '23505';
    end if;
    if exists (select 1 from public.products p left join public.saz_product_registry r
      on r.organization_id = p_organization and r.product_id = p.id
      where p.organization_id = p_organization and public.rastro_style_key(p.estilo) = style
        and (p.source_system = 'saz_precargado' or r.id is not null or not p.activo)) then
      raise exception 'El estilo contiene fichas inactivas o vinculadas a SAZ. Requiere revisión.' using errcode = '22023';
    end if;
    select array_agg(p.id) into ids from public.products p where p.organization_id = p_organization and p.activo
      and public.rastro_style_key(p.estilo) = style;
  elsif kind = 'fields' then
    operation := 'CatalogProductUpdated';
    ids := array[anchor.id];
    edits := p_intent->'value';
    if jsonb_typeof(edits) is distinct from 'object' or edits = '{}'::jsonb then
      raise exception 'No hay campos válidos para actualizar.' using errcode = '22023';
    end if;
    if exists (select 1 from jsonb_each(edits) as field(key, value) where
      field.key not in ('marca', 'proveedor', 'temporada', 'sublinea', 'departamento', 'clasificacion', 'acabado')
      or jsonb_typeof(field.value) <> 'string' or char_length(field.value #>> '{}') > 160) then
      raise exception 'El editor recibió un campo no permitido.' using errcode = '22023';
    end if;
  else
    raise exception 'Operación desconocida.' using errcode = '22023';
  end if;

  if coalesce(cardinality(ids), 0) <> jsonb_array_length(p_intent->'records')
    or exists (
      select 1 from public.products p where p.id = any(ids) and not exists (
        select 1 from jsonb_to_recordset(p_intent->'records') as expected(id uuid, revision timestamptz)
        where expected.id = p.id and expected.revision = p.updated_at
      )
    ) then raise exception 'La ficha o el alcance cambió. Vuelve a abrirla antes de guardar.' using errcode = '40001'; end if;

  select jsonb_agg(jsonb_build_object('id', p.id, 'estilo', p.estilo, 'color', p.color, 'corrida', p.corrida,
    'precio', p.precio, 'imagen', p.imagen, 'marca', p.marca, 'proveedor', p.proveedor, 'temporada', p.temporada,
    'sublinea', p.sublinea, 'departamento', p.departamento, 'clasificacion', p.clasificacion, 'acabado', p.acabado))
    into prior from public.products p where p.id = any(ids);
  if kind = 'price' then
    update public.products p set precio = new_price where p.id = any(ids);
  elsif kind = 'image' then
    update public.products p set imagen = path where p.id = any(ids);
  elsif kind = 'style' then
    update public.products p set estilo = new_style,
      match_key = new_style || case when strpos(p.match_key, '|') > 0 then substr(p.match_key, strpos(p.match_key, '|')) else '' end
      where p.id = any(ids);
    update public.estilo_corridas r set estilo_key = next_run_key
      where r.organization_id = p_organization and r.estilo_key = replace(style, '-', '');
  else
    update public.products p set
      marca = coalesce(edits->>'marca', p.marca), proveedor = coalesce(edits->>'proveedor', p.proveedor),
      temporada = coalesce(edits->>'temporada', p.temporada), sublinea = coalesce(edits->>'sublinea', p.sublinea),
      departamento = coalesce(edits->>'departamento', p.departamento),
      clasificacion = coalesce(edits->>'clasificacion', p.clasificacion), acabado = coalesce(edits->>'acabado', p.acabado)
      where p.id = anchor.id;
  end if;

  receipt := jsonb_build_object('eventId', command_id, 'event', operation, 'updated', cardinality(ids));
  insert into public.rastro_catalog_events values (p_organization, command_id, actor, operation, p_intent, prior, receipt, now());
  return receipt;
end;
$$;

revoke all on function public.rastro_apply_catalog_command(uuid, jsonb) from public, anon;
grant execute on function public.rastro_apply_catalog_command(uuid, jsonb) to authenticated;
commit;
