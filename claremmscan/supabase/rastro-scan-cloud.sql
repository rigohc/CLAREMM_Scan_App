-- Fase 4.1. Exclusivamente para el piloto local. Aplicar tras rastro-scan-confirm.sql.
begin;

create table if not exists public.rastro_scan_sessions (
  organization_id uuid not null references public.organizations(id),
  id uuid not null,
  branch_id uuid not null references public.branches(id),
  actor uuid not null,
  body jsonb not null,
  version integer not null default 1,
  received_at timestamptz not null default clock_timestamp(),
  changed_at timestamptz not null default clock_timestamp(),
  primary key (organization_id, id)
);
create table if not exists public.rastro_scan_photos (
  organization_id uuid not null,
  id uuid not null,
  branch_id uuid not null references public.branches(id),
  session_id uuid not null,
  actor uuid not null,
  fingerprint text not null,
  object_path text not null unique,
  byte_count integer not null check (byte_count between 0 and 2000000),
  body jsonb not null,
  version integer not null default 1,
  backed_at timestamptz,
  retired_at timestamptz,
  received_at timestamptz not null default clock_timestamp(),
  changed_at timestamptz not null default clock_timestamp(),
  primary key (organization_id, id),
  foreign key (organization_id, session_id) references public.rastro_scan_sessions(organization_id, id),
  unique (organization_id, fingerprint)
);
create table if not exists public.rastro_scan_captures (
  organization_id uuid not null,
  id uuid not null,
  branch_id uuid not null references public.branches(id),
  session_id uuid not null,
  actor uuid not null,
  photo_id uuid,
  ordinal integer not null,
  event_id uuid not null,
  product_id uuid references public.products(id),
  movement_id uuid unique references public.inventory_movements_relational(id),
  confirmed_by uuid,
  receipt jsonb,
  body jsonb not null,
  version integer not null default 1,
  received_at timestamptz not null default clock_timestamp(),
  changed_at timestamptz not null default clock_timestamp(),
  primary key (organization_id, id),
  foreign key (organization_id, session_id) references public.rastro_scan_sessions(organization_id, id),
  foreign key (organization_id, photo_id) references public.rastro_scan_photos(organization_id, id),
  unique (organization_id, photo_id, ordinal),
  unique (organization_id, event_id)
);
create table if not exists public.rastro_scan_audit (
  organization_id uuid not null,
  capture_id uuid not null,
  version integer not null,
  branch_id uuid not null,
  actor uuid not null,
  action text not null,
  before_data jsonb,
  after_data jsonb not null,
  recorded_at timestamptz not null default clock_timestamp(),
  primary key (organization_id, capture_id, version),
  foreign key (organization_id, capture_id) references public.rastro_scan_captures(organization_id, id)
);
create table if not exists public.rastro_scan_ocr_limits (
  organization_id uuid not null,
  subject uuid not null,
  window_start timestamptz not null,
  requests integer not null,
  primary key (organization_id, subject, window_start)
);
create table if not exists public.rastro_scan_storage_rules (
  organization_id uuid primary key references public.organizations(id),
  retained_days integer not null default 30 check (retained_days between 1 and 3650),
  byte_limit bigint not null default 268435456 check (byte_limit between 2000000 and 2147483648)
);

create index if not exists rastro_cloud_session_changes on public.rastro_scan_sessions(organization_id, changed_at, id);
create index if not exists rastro_cloud_photo_changes on public.rastro_scan_photos(organization_id, changed_at, id);
create index if not exists rastro_cloud_capture_changes on public.rastro_scan_captures(organization_id, changed_at, id);
create index if not exists rastro_cloud_trace on public.rastro_scan_captures(organization_id, product_id, received_at desc);
create index if not exists rastro_cloud_labels on public.rastro_scan_captures(organization_id, session_id, id) where movement_id is not null;
create index if not exists rastro_cloud_clarifications on public.rastro_scan_captures using gin ((body->'clarification'));

create or replace function public.rastro_scan_can_access(p_org uuid, p_branch uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and public.claremm_can_edit_org(p_org)
    and exists (select 1 from public.branches where id = p_branch and organization_id = p_org and active)
$$;
revoke all on function public.rastro_scan_can_access(uuid, uuid) from public, anon;
grant execute on function public.rastro_scan_can_access(uuid, uuid) to authenticated;

do $$
declare v_table text;
begin
  foreach v_table in array array['rastro_scan_sessions','rastro_scan_photos','rastro_scan_captures','rastro_scan_audit','rastro_scan_ocr_limits','rastro_scan_storage_rules']
  loop
    execute format('alter table public.%I enable row level security', v_table);
    execute format('revoke all on public.%I from public, anon, authenticated', v_table);
    if v_table not in ('rastro_scan_ocr_limits', 'rastro_scan_storage_rules') then
      execute format('grant select on public.%I to authenticated', v_table);
      execute format('drop policy if exists scanner_scope on public.%I', v_table);
      execute format('create policy scanner_scope on public.%I for select to authenticated using (public.rastro_scan_can_access(organization_id,branch_id))', v_table);
    end if;
  end loop;
end;
$$;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('rastro-scan-evidence','rastro-scan-evidence',false,2000000,array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists rastro_evidence_read on storage.objects;
create policy rastro_evidence_read on storage.objects for select to authenticated
using (bucket_id = 'rastro-scan-evidence' and exists (
  select 1 from public.rastro_scan_photos p where p.object_path = name and p.retired_at is null
    and (p.backed_at is not null or p.actor = auth.uid())
));
drop policy if exists rastro_evidence_insert on storage.objects;
create policy rastro_evidence_insert on storage.objects for insert to authenticated
with check (bucket_id = 'rastro-scan-evidence' and exists (
  select 1 from public.rastro_scan_photos p where p.object_path = name and p.retired_at is null
    and p.backed_at is null and p.actor = auth.uid() and p.byte_count > 0
));

create or replace function public.rastro_scan_save(p_kind text, p_base integer, p_body jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_org uuid := (p_body->>'organization')::uuid;
  v_branch uuid := (p_body->>'branch')::uuid;
  v_id uuid := (p_body->>'id')::uuid;
  v_session uuid := (p_body->>'sessionId')::uuid;
  v_photo uuid := (p_body->>'photoId')::uuid;
  v_ordinal integer := (p_body->>'ordinal')::integer;
  v_event uuid := (p_body->>'eventId')::uuid;
  v_product uuid := nullif(p_body->>'candidate', '')::uuid;
  v_sequence integer := (p_body->>'sequence')::integer;
  v_bytes integer := (p_body->>'bytes')::integer;
  v_state text := p_body->>'state';
  v_old jsonb;
  v_immutable text[];
  v_fields text[];
  v_edits jsonb := p_body->'reviewEdits';
  v_payload jsonb;
  v_output jsonb;
  v_parent public.rastro_scan_sessions%rowtype;
  v_evidence public.rastro_scan_photos%rowtype;
  v_prior public.rastro_scan_receipts%rowtype;
  v_before jsonb;
begin
  if not public.rastro_scan_can_access(v_org, v_branch) then raise exception 'Acceso de escáner revocado.' using errcode = '42501'; end if;
  if coalesce(p_kind,'') not in ('sessions','photos','captures') or v_id is null or p_base is null or p_base < 0 or p_base > 10000000
    or p_body is null or jsonb_typeof(p_body) <> 'object' or length(p_body::text) > 45000
    or v_sequence is null or v_sequence < 0 or v_sequence > 10000000
    or jsonb_typeof(p_body->'location') is distinct from 'object' or length((p_body->'location')::text) > 400 then
    raise exception 'Registro de sincronización inválido.' using errcode = '22023';
  end if;

  v_fields := array['id','organization','branch','actor','location','sequence'] ||
    case p_kind
      when 'sessions' then array['startedAt','updatedAt','closedAt','status']
      when 'photos' then array['sessionId','capturedAt','receivedAt','source','fingerprint','evidenceHash','perceptual','similarTo','bytes',
        'name','state','clarificationOf','provider','raw','requests']
      else array['sessionId','capturedAt','receivedAt','source','fingerprint','state','eventId','photoId','ordinal',
        'original','reading','clarification','candidate','candidates','quantity','incident','physicalDistinct','duplicate',
        'escalated','resolution','reviewReason','lastEdit']
    end;
  select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) into p_body from jsonb_each(p_body) where key=any(v_fields);

  if p_kind = 'sessions' then
    if (p_body->>'startedAt')::timestamptz is null or coalesce(p_body->>'status','') not in ('active','paused','closed') then
      raise exception 'Sesión inválida.' using errcode = '22023';
    end if;
    select to_jsonb(s) into v_old from public.rastro_scan_sessions s where s.organization_id = v_org and s.id = v_id for update;
    v_immutable := array['id','organization','branch','actor','startedAt'];
    v_payload := p_body - 'actor' || jsonb_build_object('actor', coalesce(v_old->>'actor', v_actor::text));
  else
    select * into v_parent from public.rastro_scan_sessions s where s.organization_id = v_org and s.id = v_session and s.branch_id = v_branch;
    if not found or (p_body->>'capturedAt')::timestamptz is null or (p_body->>'receivedAt')::timestamptz is null or v_sequence < 1
      or coalesce(p_body->>'source','') not in ('manual','file','camera') then
      raise exception 'Procedencia de captura inválida.' using errcode = '22023';
    end if;
    v_immutable := array['id','organization','branch','sessionId','actor','location','source','capturedAt','receivedAt','sequence'];
    if p_kind = 'photos' then
      if coalesce(p_body->>'fingerprint','') !~ '^[0-9a-f]{64}$' or v_bytes is null or v_bytes not between 0 and 2000000
        or (v_bytes > 0 and coalesce(p_body->>'evidenceHash','') !~ '^[0-9a-f]{64}$')
        or (p_body->'similarTo' is not null and (jsonb_typeof(p_body->'similarTo') <> 'array' or jsonb_array_length(p_body->'similarTo') > 3))
        or (p_body->>'perceptual' is not null and p_body->>'perceptual' !~ '^[0-9a-f]{16}$')
        or coalesce(v_state,'') not in ('captured','queued','processing','review','error') then
        raise exception 'Metadatos de fotografía inválidos.' using errcode = '22023';
      end if;
      select to_jsonb(p) into v_old from public.rastro_scan_photos p where p.organization_id = v_org and p.id = v_id for update;
      -- Location, sequence and content belong to the original acquisition.
      v_immutable := v_immutable || array['fingerprint','evidenceHash','bytes','name','perceptual','similarTo'];
    else
      if v_event is null or v_ordinal is null or v_ordinal not between 1 and 40 or coalesce(v_state,'') not in ('review','ready','rejected','confirmed')
        or coalesce((p_body->>'quantity')::integer, 0) not between 1 and 100
        or jsonb_typeof(p_body->'reading') is distinct from 'object'
        or jsonb_typeof(p_body->'original') is distinct from 'object'
        or length((p_body->'reading')::text) > 4000 or length((p_body->'original')::text) > 4000
        or jsonb_typeof(p_body->'clarification') is distinct from 'array'
        or jsonb_array_length(p_body->'clarification') > 40
        or (v_edits is not null and (jsonb_typeof(v_edits) is distinct from 'array'
          or jsonb_array_length(v_edits) not between 1 and 40
          or (v_edits->-1->>'id') is distinct from p_body->>'lastEdit'))
        then
        raise exception 'Lectura de caja inválida.' using errcode = '22023';
      end if;
      if v_photo is not null then
        select * into v_evidence from public.rastro_scan_photos where organization_id = v_org and id = v_photo
          and session_id = v_session and branch_id = v_branch and retired_at is null for share;
        if not found or v_evidence.body->>'clarificationOf' is not null or v_evidence.fingerprint is distinct from p_body->>'fingerprint'
          or v_evidence.body->'sequence' <> p_body->'sequence' or v_evidence.body->'location' <> p_body->'location'
          or (p_body->>'quantity')::integer <> 1 then
          raise exception 'La caja no corresponde a la fotografía.' using errcode = '22023';
        end if;
      elsif v_ordinal <> 1 or p_body->>'fingerprint' is not null or p_body->>'source' <> 'manual' then
        raise exception 'Captura manual inválida.' using errcode = '22023';
      end if;
      -- Lock attached evidence so collection and linking cannot race.
      if (select count(*) from (
        select p.id from public.rastro_scan_photos p
        where p.organization_id = v_org and p.session_id = v_session and p.branch_id = v_branch
          and p.retired_at is null and p.id <> coalesce(v_photo,'00000000-0000-0000-0000-000000000000'::uuid)
          and p_body->'clarification' ? p.id::text order by p.id for share
      ) available) <> jsonb_array_length(p_body->'clarification') then
        raise exception 'La evidencia vinculada no está disponible.' using errcode = '22023';
      end if;
      if v_product is not null and not exists (select 1 from public.products where id = v_product and organization_id = v_org) then
        raise exception 'Ficha fuera de la empresa.' using errcode = '42501';
      end if;
      select to_jsonb(c) into v_old from public.rastro_scan_captures c where c.organization_id = v_org and c.id = v_id for update;
      v_immutable := v_immutable || array['photoId','ordinal','eventId','fingerprint','original'];
    end if;
    v_payload := p_body - 'actor' || jsonb_build_object('actor', coalesce(v_old->>'actor',
      case when p_kind = 'captures' then v_evidence.actor end::text, v_actor::text));
  end if;

  if v_old is not null and (v_old->>'branch_id')::uuid <> v_branch then
    raise exception 'Sucursal del registro no coincide.' using errcode = '42501';
  end if;
  if v_old->'body' = v_payload then return v_old; end if;
  if coalesce((v_old->>'version')::integer, 0) <> p_base then
    raise exception 'Hay una revisión más reciente en el servidor.' using errcode = '40001';
  end if;
  if v_old is not null and exists (select 1 from unnest(v_immutable) as k where v_old->'body'->k is distinct from v_payload->k) then
    raise exception 'Los datos originales de la captura son inmutables.' using errcode = '22023';
  end if;

  if p_kind = 'sessions' then
    if (v_old->>'actor' is not null and v_old->>'actor' <> v_actor::text)
      or (v_old->'body'->>'status' = 'closed' and v_payload->>'status' <> 'closed') then
      raise exception 'Solo el autor puede gestionar una sesión vigente.' using errcode = '42501';
    end if;
    if v_old is null then
      insert into public.rastro_scan_sessions as s(organization_id,id,branch_id,actor,body)
      values(v_org,v_id,v_branch,v_actor,v_payload) returning to_jsonb(s) into v_output;
    else
      update public.rastro_scan_sessions s set body = v_payload, version = s.version + 1, changed_at = clock_timestamp()
      where s.organization_id = v_org and s.id = v_id returning to_jsonb(s) into v_output;
    end if;
  elsif p_kind = 'photos' then
    if (v_old is not null and v_old->>'actor' <> v_actor::text) or (v_old is null and v_parent.actor <> v_actor and not exists (
        select 1 from public.rastro_scan_captures c where c.organization_id=v_org and c.branch_id=v_branch
          and c.session_id=v_session and c.id=(v_payload->>'clarificationOf')::uuid
          and c.movement_id is null and c.body->>'state' <> 'rejected'
      ))
      or v_old->>'retired_at' is not null then
      raise exception 'La evidencia pertenece a otro operador o ya expiró.' using errcode = '42501';
    end if;
    if v_payload->>'clarificationOf' is not null and not exists (
        select 1 from public.rastro_scan_captures where organization_id=v_org and session_id=v_session and id=(v_payload->>'clarificationOf')::uuid
      ) and v_parent.actor <> v_actor then
      raise exception 'La aclaración debe pertenecer a una captura de la sesión.' using errcode = '22023';
    end if;
    if v_old is null then
      perform pg_advisory_xact_lock(hashtextextended('RastroEvidenceQuota:' || v_org::text,0));
      if (select count(*) >= 5000 or coalesce(sum(case when backed_at is null and byte_count > 0 then 2000000 else byte_count end),0)
        + case when v_bytes > 0 then 2000000 else 0 end > coalesce(
        (select byte_limit from public.rastro_scan_storage_rules where organization_id = v_org),268435456)
        from public.rastro_scan_photos where organization_id = v_org and retired_at is null) then
        raise exception 'Cuota de evidencia alcanzada.' using errcode = '54000';
      end if;
      insert into public.rastro_scan_photos as p(organization_id,id,branch_id,session_id,actor,fingerprint,object_path,byte_count,body)
      values(v_org,v_id,v_branch,v_session,v_actor,v_payload->>'fingerprint',v_org::text||'/'||v_session::text||'/'||v_id::text||'.jpg',v_bytes,v_payload)
      returning to_jsonb(p) into v_output;
    else
      if v_payload->>'clarificationOf' is not null and v_old->'body'->>'clarificationOf' is null
        and exists (select 1 from public.rastro_scan_captures where organization_id = v_org and photo_id = v_id)
        then raise exception 'La foto principal ya tiene cajas.' using errcode = '22023';
      end if;
      update public.rastro_scan_photos p set body = v_payload, version = p.version + 1, changed_at = clock_timestamp()
      where p.organization_id = v_org and p.id = v_id returning to_jsonb(p) into v_output;
    end if;
  else
    if v_old is not null and not ((v_payload->'clarification') @> (v_old->'body'->'clarification')) then
      raise exception 'Las aclaraciones vinculadas se conservan para auditoría.' using errcode = '22023';
    end if;
    if v_old is not null and (v_old->>'movement_id' is not null or v_old->'body'->>'state' = 'rejected') then
      raise exception 'La decisión ya es definitiva.' using errcode = '40001';
    end if;
    if v_state = 'confirmed' then
      select * into v_prior from public.rastro_scan_receipts where organization_id = v_org and actor = v_actor and event_id = v_event;
      if not found or v_old is not null or v_prior.intent->>'capture' <> v_id::text or v_prior.intent->>'session' <> v_session::text
        or v_prior.intent->>'branch' <> v_branch::text or v_prior.intent->>'photo' is distinct from v_photo::text then
        raise exception 'Se requiere un recibo oficial de esa captura.' using errcode = '42501';
      end if;
      v_product := (v_prior.intent->>'product')::uuid;
      if nullif(v_payload->>'candidate','')::uuid is distinct from v_product
        or public.rastro_style_key(v_payload->'reading'->>'style') is distinct from v_prior.intent->>'style'
        or public.rastro_color_key(v_payload->'reading'->>'color') is distinct from v_prior.intent->>'color'
        or public.rastro_size_key(v_payload->'reading'->>'size') is distinct from v_prior.intent->>'size'
        or v_payload->'quantity' is distinct from v_prior.intent->'quantity' then
        raise exception 'La lectura restaurada no coincide con el recibo.' using errcode = '22023';
      end if;
    end if;
    if v_old is null then
      if v_parent.actor <> v_actor then raise exception 'Solo el autor agrega nuevas cajas a su sesión.' using errcode = '42501'; end if;
      insert into public.rastro_scan_captures as c(organization_id,id,branch_id,session_id,actor,photo_id,ordinal,event_id,product_id,body,receipt,movement_id,confirmed_by)
      values(v_org,v_id,v_branch,v_session,v_actor,v_photo,v_ordinal,v_event,v_product,v_payload,v_prior.receipt,v_prior.movement_id,
        case when v_prior.movement_id is not null then v_prior.actor end) returning to_jsonb(c) into v_output;
    else
      v_before := v_old->'body';
      update public.rastro_scan_captures c set body = v_payload, product_id = v_product, version = c.version + 1, changed_at = clock_timestamp()
      where c.organization_id = v_org and c.id = v_id returning to_jsonb(c) into v_output;
    end if;
    insert into public.rastro_scan_audit(organization_id,capture_id,version,branch_id,actor,action,before_data,after_data)
    values(v_org,v_id,(v_output->>'version')::integer,v_branch,v_actor,
      case when v_prior.movement_id is not null then 'import_confirmed' when v_old is null then 'capture'
        when v_state = 'rejected' then 'reject' when v_state = 'ready' then 'review' else 'correct' end,v_before,
        case when v_edits is null then v_payload else v_payload || jsonb_build_object('offlineEdits',v_edits) end);
  end if;
  return v_output;
end;
$$;

create or replace function public.rastro_scan_backed(p_org uuid, p_photo uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_photo public.rastro_scan_photos%rowtype; v_result jsonb;
begin
  select * into v_photo from public.rastro_scan_photos where organization_id=p_org and id=p_photo for update;
  if not found or not public.rastro_scan_can_access(p_org,v_photo.branch_id) or auth.uid() <> v_photo.actor or v_photo.retired_at is not null then
    raise exception 'Evidencia fuera del ámbito autorizado.' using errcode = '42501';
  end if;
  if v_photo.backed_at is not null then return to_jsonb(v_photo); end if;
  if not exists (select 1 from storage.objects where bucket_id='rastro-scan-evidence' and name=v_photo.object_path
    and metadata->>'mimetype' = 'image/jpeg' and metadata->>'size' = v_photo.byte_count::text) then
    raise exception 'El archivo de evidencia aún no está respaldado.' using errcode = 'P0001';
  end if;
  update public.rastro_scan_photos p set backed_at=clock_timestamp(), changed_at=clock_timestamp(), version=p.version+1
    where p.organization_id=p_org and p.id=p_photo returning to_jsonb(p) into v_result;
  return v_result;
end;
$$;

create or replace function public.rastro_scan_commit(p_org uuid, p_capture uuid, p_base integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_row public.rastro_scan_captures%rowtype; v_intent jsonb; v_receipt jsonb; v_result jsonb; v_body jsonb;
begin
  select * into v_row from public.rastro_scan_captures where organization_id=p_org and id=p_capture for update;
  if not found or not public.rastro_scan_can_access(p_org,v_row.branch_id) then
    raise exception 'Captura fuera del ámbito autorizado.' using errcode = '42501';
  end if;
  if v_row.receipt is not null then return to_jsonb(v_row); end if;
  if v_row.version is distinct from p_base or v_row.body->>'state' <> 'ready' or v_row.product_id is null then
    raise exception 'La captura requiere revisar su versión actual.' using errcode = '40001';
  end if;
  if (v_row.photo_id is not null and not exists (
      select 1 from public.rastro_scan_photos where organization_id=p_org and id=v_row.photo_id and backed_at is not null and retired_at is null
    )) or exists (
      select 1 from public.rastro_scan_photos p where p.organization_id=p_org and v_row.body->'clarification' ? p.id::text
        and (p.backed_at is null or p.retired_at is not null)
    ) then raise exception 'Respalda la evidencia pendiente antes de confirmar.' using errcode = 'P0001'; end if;
  if exists (select 1 from public.rastro_scan_photos p where p.organization_id=p_org and p.id=v_row.photo_id
    and coalesce(jsonb_array_length(p.body->'similarTo'),0) > 0)
    and btrim(coalesce(v_row.body->>'reviewReason','')) = '' then
    raise exception 'La evidencia similar requiere un motivo.' using errcode = '22023';
  end if;
  v_intent := jsonb_build_object('organization',p_org,'branch',v_row.branch_id,'product',v_row.product_id,
    'style',public.rastro_style_key(v_row.body->'reading'->>'style'),'color',public.rastro_color_key(v_row.body->'reading'->>'color'),
    'size',public.rastro_size_key(v_row.body->'reading'->>'size'),'quantity',v_row.body->'quantity',
    'session',v_row.session_id,'capture',v_row.id,'event',v_row.event_id,'photo',v_row.photo_id,
    'fingerprint',v_row.body->>'fingerprint','sequence',v_row.body->'sequence','ordinal',v_row.ordinal,
    'capturedAt',v_row.body->>'capturedAt','receivedAt',v_row.received_at,'source',v_row.body->>'source',
    'location',v_row.body->'location','clarification',v_row.body->'clarification');
  v_receipt := public.rastro_confirm_scan_internal(v_intent, true);
  v_body := v_row.body || jsonb_build_object('state','confirmed');
  update public.rastro_scan_captures c set body=v_body, receipt=v_receipt, movement_id=(v_receipt->>'movement_id')::uuid,
    confirmed_by=auth.uid(), version=c.version+1, changed_at=clock_timestamp()
    where c.organization_id=p_org and c.id=p_capture returning to_jsonb(c) into v_result;
  insert into public.rastro_scan_audit(organization_id,capture_id,version,branch_id,actor,action,before_data,after_data)
  values(p_org,p_capture,(v_result->>'version')::integer,v_row.branch_id,auth.uid(),'confirm',v_row.body,v_body);
  return v_result;
end;
$$;

create or replace function public.rastro_scan_orphans(p_org uuid, p_limit integer default 100)
returns table(object_path text) language plpgsql security definer set search_path = ''
as $$
declare v_days integer := coalesce((select retained_days from public.rastro_scan_storage_rules where organization_id=p_org),30);
begin
  if auth.role() is distinct from 'service_role' then raise exception 'La limpieza requiere un servicio autorizado.' using errcode = '42501'; end if;
  return query
    with candidates as (
      select p.id from public.rastro_scan_photos p join public.rastro_scan_sessions s
        on s.organization_id = p.organization_id and s.id = p.session_id
      where p.organization_id = p_org and s.body->>'status' = 'closed'
        and (p.changed_at < clock_timestamp() - make_interval(days=>v_days) or
          (p.retired_at is not null and exists(select 1 from storage.objects where bucket_id='rastro-scan-evidence' and name=p.object_path)))
        and (p.retired_at is null or exists(select 1 from storage.objects where bucket_id='rastro-scan-evidence' and name=p.object_path))
        and not exists (select 1 from public.rastro_scan_captures c where c.organization_id=p_org
          and (c.photo_id=p.id or c.body->'clarification' ? p.id::text))
      order by p.received_at limit least(greatest(coalesce(p_limit,100),1),500) for update of p skip locked
    )
    update public.rastro_scan_photos p set retired_at=coalesce(p.retired_at,clock_timestamp()),
      version=case when p.retired_at is null then p.version+1 else p.version end,
      changed_at=case when p.retired_at is null then clock_timestamp() else p.changed_at end
    from candidates where p.organization_id=p_org and p.id=candidates.id
      and (p.retired_at is null or exists(select 1 from storage.objects where bucket_id='rastro-scan-evidence' and name=p.object_path))
    returning p.object_path;
end;
$$;

create or replace function public.rastro_scan_ocr_admit(p_org uuid, p_branch uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare v_actor uuid := auth.uid(); v_now timestamptz := clock_timestamp(); v_orgrate integer; v_userrate integer;
begin
  if not public.rastro_scan_can_access(p_org,p_branch) then return false; end if;
  -- Serialize the whole tenant. All attempt counters are charged before a provider request.
  perform pg_advisory_xact_lock(hashtextextended('RastroOCR:'||p_org::text,0));
  delete from public.rastro_scan_ocr_limits where organization_id=p_org and window_start < date_trunc('day',v_now,'UTC') - interval '1 day';
  select coalesce(sum(requests),0), coalesce(sum(requests) filter(where subject=v_actor and window_start >= date_trunc('minute',v_now)),0)
    into v_orgrate,v_userrate from public.rastro_scan_ocr_limits where organization_id=p_org and window_start>=date_trunc('day',v_now,'UTC');
  if v_orgrate >= 1000 or v_userrate >= 8 then return false; end if;
  insert into public.rastro_scan_ocr_limits(organization_id,subject,window_start,requests)
    values(p_org,v_actor,date_trunc('minute',v_now),1)
    on conflict(organization_id,subject,window_start) do update set requests=public.rastro_scan_ocr_limits.requests+1;
  return true;
end;
$$;

revoke all on function public.rastro_scan_save(text,integer,jsonb) from public,anon;
revoke all on function public.rastro_scan_backed(uuid,uuid) from public,anon;
revoke all on function public.rastro_scan_commit(uuid,uuid,integer) from public,anon;
revoke all on function public.rastro_scan_ocr_admit(uuid,uuid) from public,anon;
revoke all on function public.rastro_scan_orphans(uuid,integer) from public,anon,authenticated;
grant execute on function public.rastro_scan_save(text,integer,jsonb),public.rastro_scan_backed(uuid,uuid),
  public.rastro_scan_commit(uuid,uuid,integer),public.rastro_scan_ocr_admit(uuid,uuid) to authenticated;
grant execute on function public.rastro_scan_orphans(uuid,integer) to service_role;
commit;
