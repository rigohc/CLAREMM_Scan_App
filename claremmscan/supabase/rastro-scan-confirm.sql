-- Rastro Fase 4. Instalar únicamente en Supabase local aislado.
-- Requiere rastro-catalog-commands.sql y relational-stock-increase.sql.
begin;

create table if not exists public.rastro_scan_receipts (
  organization_id uuid not null references public.organizations(id),
  actor uuid not null,
  event_id uuid not null,
  movement_id uuid not null references public.inventory_movements_relational(id),
  fingerprint text,
  ordinal integer not null,
  intent jsonb not null,
  receipt jsonb not null,
  primary key (organization_id, actor, event_id),
  unique (organization_id, fingerprint, ordinal)
);
alter table public.rastro_scan_receipts enable row level security;
revoke all on public.rastro_scan_receipts from public, anon, authenticated;

create or replace function public.rastro_confirm_scan_internal(p_intent jsonb, p_collaborative boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_organization uuid := (p_intent->>'organization')::uuid;
  v_event uuid := (p_intent->>'event')::uuid;
  v_branch uuid := (p_intent->>'branch')::uuid;
  v_product uuid := (p_intent->>'product')::uuid;
  v_size text := p_intent->>'size';
  v_quantity integer := (p_intent->>'quantity')::integer;
  v_fingerprint text := p_intent->>'fingerprint';
  v_ordinal integer := (p_intent->>'ordinal')::integer;
  v_movement public.inventory_movements_relational%rowtype;
  v_previous public.rastro_scan_receipts%rowtype;
  v_row public.products%rowtype;
  v_run text;
  v_min numeric;
  v_max numeric;
  v_step numeric;
  v_run_count integer;
  v_receipt jsonb;
begin
  if v_actor is null or v_organization is null or not public.claremm_can_edit_org(v_organization)
    or not exists (select 1 from public.branches where id = v_branch and organization_id = v_organization and active) then
    raise exception 'La empresa o la sucursal ya no permite registrar capturas.' using errcode = '42501';
  end if;
  if v_event is null or v_product is null or v_quantity is null or v_quantity not between 1 and 100
    or v_ordinal is null or v_ordinal not between 1 and 40
    or coalesce((p_intent->>'sequence')::integer, 0) < 1
    or (p_intent->>'capture')::uuid is null or (p_intent->>'session')::uuid is null
    or (p_intent->>'capturedAt')::timestamptz is null or (p_intent->>'receivedAt')::timestamptz is null
    or coalesce(v_size, '') !~ '^[0-9]{1,12}[.][05]$' or length(p_intent::text) > 10000
    or (v_fingerprint is not null and (v_fingerprint !~ '^[a-f0-9]{64}$' or v_quantity <> 1 or (p_intent->>'photo')::uuid is null))
    or (v_fingerprint is null and ((p_intent->>'photo') is not null or v_ordinal <> 1))
    then raise exception 'La captura está incompleta.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('RastroScan:' || v_organization::text || ':' || v_actor::text || ':' || v_event::text, 0));
  select * into v_previous from public.rastro_scan_receipts
  where organization_id = v_organization and actor = v_actor and event_id = v_event;
  if found then
    if v_previous.intent <> p_intent then
      raise exception 'El evento ya existe con otros datos.' using errcode = '22023';
    end if;
    return v_previous.receipt;
  end if;
  if v_fingerprint is not null then
    -- Subsequent boxes can only come from the original photo record and session.
    perform pg_advisory_xact_lock(hashtextextended('RastroPhoto:' || v_organization::text || ':' || v_fingerprint, 0));
    if exists (select 1 from public.rastro_scan_receipts r
      where r.organization_id = v_organization and r.fingerprint = v_fingerprint
        and (r.ordinal = v_ordinal or (not p_collaborative and r.actor <> v_actor) or r.intent->>'photo' <> p_intent->>'photo'
          or r.intent->>'session' <> p_intent->>'session' or r.intent->>'branch' <> p_intent->>'branch')) then
      raise exception 'La fotografía o esa caja ya quedó registrada.' using errcode = '23505';
    end if;
  end if;

  select * into v_row from public.products
  where organization_id = v_organization and id = v_product and activo for no key update;
  if not found or public.rastro_style_key(v_row.estilo) is distinct from p_intent->>'style'
    or public.rastro_color_key(v_row.color) is distinct from p_intent->>'color' then
    raise exception 'La ficha cambió. Verifica el catálogo antes de registrar la captura.' using errcode = '22023';
  end if;
  v_run := public.rastro_run_key(v_row.corrida);
  if v_run !~ '^[0-9]+([.]5)?-[0-9]+([.]5)?$' then
    raise exception 'La ficha requiere verificar la corrida.' using errcode = '22023';
  end if;
  v_min := split_part(v_run, '-', 1)::numeric;
  v_max := split_part(v_run, '-', 2)::numeric;
  select count(*), coalesce(min(c.incremento), 0.5) into v_run_count, v_step
  from public.estilo_corridas e join public.corridas c on c.id = e.corrida_id
  where e.organization_id = v_organization and c.organization_id = v_organization and c.activa
    and e.estilo_key = replace(public.rastro_style_key(v_row.estilo), '-', '')
    and regexp_replace(public.rastro_normalize_key(c.linea), '^(NINA|NINO)$', '\1S') =
        regexp_replace(public.rastro_normalize_key(v_row.linea), '^(NINA|NINO)$', '\1S')
    and c.talla_inicial = v_min and c.talla_final = v_max;
  if v_step not in (0.5, 1) or v_run_count > 1 or v_min <= 0 or v_max < v_min
    or v_size::numeric not between v_min and v_max or mod(v_size::numeric - v_min, v_step) <> 0 then
    raise exception 'La talla queda fuera de la corrida vigente.' using errcode = '22023';
  end if;
  perform public.claremm_increase_stock(v_product, v_branch, v_size, v_quantity,
    'Captura scanner · Rastro', v_event::text);

  select * into strict v_movement from public.inventory_movements_relational
  where organization_id = v_organization and import_key = 'StockIncreased:' || v_actor::text || ':' || v_event::text;
  v_receipt := jsonb_build_object('movement_id', v_movement.id, 'event', v_event, 'variant_id', v_movement.variant_id,
    'size', v_size, 'quantity', v_movement.quantity, 'new_quantity', v_movement.new_quantity, 'received_at', v_movement.created_at);
  insert into public.rastro_scan_receipts (organization_id, actor, event_id, movement_id, fingerprint, ordinal, intent, receipt)
    values (v_organization, v_actor, v_event, v_movement.id, v_fingerprint, v_ordinal, p_intent, v_receipt);
  return v_receipt;
end;
$$;
revoke all on function public.rastro_confirm_scan_internal(jsonb, boolean) from public, anon, authenticated;

create or replace function public.rastro_confirm_scan(p_intent jsonb)
returns jsonb language sql security definer set search_path = ''
as $$ select public.rastro_confirm_scan_internal(p_intent, false) $$;

revoke all on function public.rastro_confirm_scan(jsonb) from public, anon;
grant execute on function public.rastro_confirm_scan(jsonb) to authenticated;

commit;
