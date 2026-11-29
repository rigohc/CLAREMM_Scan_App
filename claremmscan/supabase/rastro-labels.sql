-- Fase 5. Solo para el piloto local aislado. Requiere rastro-scan-cloud.sql.
begin;

create sequence if not exists public.rastro_label_code_seq maxvalue 999999999999;
revoke all on sequence public.rastro_label_code_seq from public, anon, authenticated;

create table if not exists public.rastro_label_templates (
  organization_id uuid not null,
  id uuid not null,
  branch_id uuid not null references public.branches(id),
  actor uuid not null,
  version integer not null default 1,
  template jsonb not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  primary key(organization_id,id)
);
create table if not exists public.rastro_label_batches (
  organization_id uuid not null,
  id uuid not null,
  branch_id uuid not null references public.branches(id),
  session_id uuid not null,
  actor uuid not null,
  version integer not null default 1,
  kind text not null check (kind in ('initial','reprint')),
  reason text,
  note text not null default '',
  route_order text not null,
  template jsonb not null,
  item_count integer not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  primary key(organization_id,id),
  foreign key(organization_id,session_id) references public.rastro_scan_sessions(organization_id,id)
);
create table if not exists public.rastro_label_units (
  organization_id uuid not null,
  id text not null,
  branch_id uuid not null references public.branches(id),
  capture_id uuid not null,
  unit_no integer not null check (unit_no between 1 and 100),
  code text not null unique,
  state text not null,
  latest_batch uuid not null,
  placed_at timestamptz,
  primary key(organization_id,id),
  unique(organization_id,capture_id,unit_no),
  foreign key(organization_id,capture_id) references public.rastro_scan_captures(organization_id,id),
  foreign key(organization_id,latest_batch) references public.rastro_label_batches(organization_id,id)
);
create table if not exists public.rastro_label_items (
  organization_id uuid not null,
  batch_id uuid not null,
  branch_id uuid not null references public.branches(id),
  position integer not null,
  unit_id text not null,
  snapshot jsonb not null,
  state text not null check(state in ('generated','sent','printed','placed','failed','cancelled')),
  attempt integer not null default 0,
  note text not null default '',
  changed_at timestamptz not null default clock_timestamp(),
  primary key(organization_id,batch_id,unit_id),
  unique(organization_id,batch_id,position),
  foreign key(organization_id,batch_id) references public.rastro_label_batches(organization_id,id),
  foreign key(organization_id,unit_id) references public.rastro_label_units(organization_id,id)
);
create unique index if not exists rastro_label_one_request on public.rastro_label_items(organization_id,unit_id)
  where state in ('generated','sent','printed','failed');
create index if not exists rastro_label_batches_scope on public.rastro_label_batches(organization_id,branch_id,session_id,created_at desc);
create table if not exists public.rastro_label_events (
  organization_id uuid not null,
  id uuid not null,
  branch_id uuid not null references public.branches(id),
  batch_id uuid,
  actor uuid not null,
  action text not null,
  note text not null default '',
  result jsonb not null,
  request jsonb not null,
  recorded_at timestamptz not null default clock_timestamp(),
  primary key(organization_id,id)
);
create index if not exists rastro_label_events_batch on public.rastro_label_events(organization_id,batch_id,recorded_at desc);
do $$
declare tab text;
begin
  foreach tab in array array['rastro_label_templates','rastro_label_batches','rastro_label_units','rastro_label_items','rastro_label_events']
  loop
    execute format('alter table public.%I enable row level security',tab);
    execute format('revoke all on public.%I from public, anon, authenticated',tab);
    execute format('grant select on public.%I to authenticated',tab);
    execute format('drop policy if exists label_scope on public.%I',tab);
    execute format('create policy label_scope on public.%I for select to authenticated using (public.rastro_scan_can_access(organization_id,branch_id))',tab);
  end loop;
end;
$$;

create or replace function public.rastro_label_template_valid(t jsonb)
returns boolean language plpgsql immutable set search_path = ''
as $$
begin
  if jsonb_typeof(t) is distinct from 'object' or length(t::text)>72000 or length(btrim(coalesce(t->>'name',''))) not between 1 and 80
    or coalesce(t->>'font','') not in ('Helvetica','Courier','Times') or coalesce(t->>'barcode','') not in ('internal','commercial','none')
    or jsonb_typeof(t->'qr') is distinct from 'boolean' or jsonb_typeof(t->'fields') is distinct from 'array'
    or coalesce((t->>'width')::numeric,0) not between 30 and 120 or coalesce((t->>'height')::numeric,0) not between 18 and 100
    or coalesce((t->>'margin')::numeric,0) not between 1 and 8 or coalesce((t->>'fontSize')::numeric,0) not between 7 and 16
    or (t->>'width')::numeric - 2*(t->>'margin')::numeric < 20
    or jsonb_array_length(t->'fields') not between 1 and 7 then return false; end if;
  if exists (select 1 from jsonb_array_elements_text(t->'fields') f
    where f not in ('style','color','brand','size','sku','price','branch') group by f)
    or (select count(distinct f) from jsonb_array_elements_text(t->'fields') f) <> jsonb_array_length(t->'fields')
    then return false; end if;
  return t->>'logo' is null or coalesce((t->'logo'->>'authorized')::boolean,false)
    and coalesce(t->'logo'->>'data','') ~ '^[A-Za-z0-9+/]+={0,2}$'
    and length(t->'logo'->>'data') <= 68000
    and left(t->'logo'->>'data',4) = '/9j/'
    and coalesce((t->'logo'->>'width')::integer,0) between 1 and 300
    and coalesce((t->'logo'->>'height')::integer,0) between 1 and 300;
end;
$$;

create or replace function public.rastro_label_catalog(p_org uuid, p_product uuid, p_size text)
returns jsonb language plpgsql stable set search_path = ''
as $$
declare p public.products%rowtype; v_run text; lo numeric; hi numeric; step numeric; runs integer;
begin
  select * into p from public.products where organization_id=p_org and id=p_product and activo;
  if not found or public.rastro_size_key(p_size) = '' then return null; end if;
  v_run := public.rastro_run_key(p.corrida);
  if v_run !~ '^[0-9]+([.]5)?-[0-9]+([.]5)?$' then return null; end if;
  lo := split_part(v_run,'-',1)::numeric;
  hi := split_part(v_run,'-',2)::numeric;
  select count(*),coalesce(min(c.incremento),0.5) into runs,step from public.estilo_corridas e join public.corridas c on c.id=e.corrida_id
    where e.organization_id=p_org and c.organization_id=p_org and c.activa
    and e.estilo_key=replace(public.rastro_style_key(p.estilo),'-','')
    and regexp_replace(public.rastro_normalize_key(c.linea),'^(NINA|NINO)$','\1S')=
      regexp_replace(public.rastro_normalize_key(p.linea),'^(NINA|NINO)$','\1S')
    and c.talla_inicial=lo and c.talla_final=hi;
  if runs>1 or step not in (0.5,1) or lo<=0 or hi<lo or p_size::numeric not between lo and hi or mod(p_size::numeric-lo,step)<>0 then
    return null;
  end if;
  return jsonb_build_object('product',p.id,'style',p.estilo,'color',p.color,'brand',p.marca,'size',p_size,
    'barcode',p.codigo_barras,'sku',null,'price',p.precio,'run',p.corrida,'line',p.linea,'step',step);
end;
$$;

create or replace function public.rastro_label_origin(p_org uuid,p_branch uuid,p_session uuid,p_capture uuid)
returns jsonb language sql stable set search_path = ''
as $$
  select public.rastro_label_catalog(p_org,c.product_id,c.receipt->>'size') ||
    jsonb_build_object('capture',c.id,'session',c.session_id,'photo',c.photo_id,'movement',c.movement_id,'event',c.event_id,
      'capturedAt',c.body->>'capturedAt','receivedAt',c.received_at,'sequence',c.body->'sequence','boxOrdinal',c.ordinal,
      'location',c.body->'location','quantity',m.quantity,'receipt',c.receipt,'branch',b.id,'branchName',b.name)
  from public.rastro_scan_captures c
  join public.branches b on b.id=c.branch_id and b.organization_id=c.organization_id and b.active
  join public.inventory_movements_relational m on m.id=c.movement_id and m.organization_id=c.organization_id
    and m.branch_id=b.id and m.quantity=(c.receipt->>'quantity')::integer and m.quantity between 1 and 100 and m.operation='add'
  join public.product_variants v on v.id=m.variant_id and v.product_id=c.product_id
    and public.rastro_size_key(v.size)=public.rastro_size_key(c.receipt->>'size')
  where c.organization_id=p_org and c.branch_id=p_branch and c.session_id=p_session and c.id=p_capture
    and c.receipt->>'movement_id'=m.id::text and c.body->>'state'='confirmed'
$$;

create or replace function public.rastro_label_drift(p_org uuid,p_branch uuid,p_batch uuid)
returns table(unit_id text, previous jsonb, current_data jsonb)
language sql stable security definer set search_path = ''
as $$
  with scoped as materialized (
    select i.unit_id,i.snapshot,u.capture_id,b.session_id
    from public.rastro_label_items i
    join public.rastro_label_batches b on b.organization_id=i.organization_id and b.id=i.batch_id
    join public.rastro_label_units u on u.organization_id=i.organization_id and u.id=i.unit_id
    where i.organization_id=p_org and i.branch_id=p_branch and i.batch_id=p_batch
      and public.rastro_scan_can_access(p_org,p_branch)
  ), revisions as materialized (
    select c.capture_id,public.rastro_label_origin(p_org,p_branch,c.session_id,c.capture_id) latest
    from (select distinct capture_id,session_id from scoped) c
  )
  select i.unit_id,i.snapshot,f.latest
  from scoped i join revisions f on f.capture_id=i.capture_id
  where i.snapshot is distinct from f.latest
$$;

create or replace function public.rastro_label_batch_page(p_org uuid,p_branch uuid,p_batch uuid,p_after integer,p_limit integer)
returns table(unit_id text,code text,batch_id uuid,"position" integer,snapshot jsonb,state text,attempt integer,note text,changed_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.rastro_scan_can_access(p_org,p_branch) or not exists (
    select 1 from public.rastro_label_batches b where b.organization_id=p_org and b.branch_id=p_branch and b.id=p_batch
  ) then raise exception 'Lote fuera de alcance.' using errcode='42501'; end if;
  return query
    select i.unit_id,u.code,i.batch_id,i.position,i.snapshot,i.state,i.attempt,i.note,i.changed_at
    from public.rastro_label_items i join public.rastro_label_units u on u.organization_id=i.organization_id and u.id=i.unit_id
    where i.organization_id=p_org and i.batch_id=p_batch and i.branch_id=p_branch and i.position>greatest(coalesce(p_after,0),0)
    order by i.position limit least(greatest(coalesce(p_limit,800),1),1000);
end;
$$;

create or replace function public.rastro_label_route_page(p_org uuid,p_branch uuid,p_session uuid,p_skip integer,p_limit integer)
returns table(id text,code text,state text,latest_batch uuid,placed_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.rastro_scan_can_access(p_org,p_branch) or not exists (
    select 1 from public.rastro_scan_sessions s where s.organization_id=p_org and s.branch_id=p_branch and s.id=p_session
  ) then raise exception 'Sesión fuera de alcance.' using errcode='42501'; end if;
  return query
    select u.id,u.code,u.state,u.latest_batch,u.placed_at from public.rastro_scan_captures c
    join public.rastro_label_units u on u.organization_id=c.organization_id and u.capture_id=c.id and u.branch_id=c.branch_id
    where c.organization_id=p_org and c.branch_id=p_branch and c.session_id=p_session and c.movement_id is not null
    order by u.id offset greatest(coalesce(p_skip,0),0) limit least(greatest(coalesce(p_limit,800),1),1000);
end;
$$;

create or replace function public.rastro_label_command(p_org uuid,p_branch uuid,p_id uuid,p_command jsonb)
returns jsonb language plpgsql security definer set search_path = '' set statement_timeout = '25s'
as $$
declare
  actor_id uuid := auth.uid();
  action_name text := p_command->>'action';
  batch_id_input uuid := (p_command->>'batch')::uuid;
  session_id_input uuid := (p_command->>'session')::uuid;
  template_id uuid := (p_command->>'templateId')::uuid;
  note_input text := btrim(coalesce(p_command->>'note',''));
  kind_input text := p_command->>'kind';
  reason_input text := p_command->>'reason';
  route_input text := p_command->>'order';
  template_input jsonb := p_command->'template';
  expected integer := (p_command->>'version')::integer;
  requested text[];
  existing public.rastro_label_events%rowtype;
  batch public.rastro_label_batches%rowtype;
  affected integer;
  state_next text;
  result_output jsonb;
  changed_ids uuid[] := array[]::uuid[];
begin
  if not public.rastro_scan_can_access(p_org,p_branch) then
    raise exception 'Permiso de etiquetas revocado.' using errcode='42501';
  end if;
  if p_id is null or jsonb_typeof(p_command) is distinct from 'object' or length(p_command::text)>340000 or length(note_input)>500
    or coalesce(action_name,'') not in ('template','create','send','print','fail','cancel','place','incident') then
    raise exception 'Comando de etiquetas inválido.' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('RastroLabels:' || p_org::text,0));
  if not public.rastro_scan_can_access(p_org,p_branch) then
    raise exception 'Permiso de etiquetas revocado.' using errcode='42501';
  end if;
  select * into existing from public.rastro_label_events where organization_id=p_org and id=p_id;
  if found then
    if existing.actor<>actor_id or existing.branch_id<>p_branch or existing.request<>p_command then
      raise exception 'La referencia de operación ya está en uso.' using errcode='22023';
    end if;
    return existing.result;
  end if;
  if action_name='template' then
    if template_id is null or expected is null or expected<0 or not public.rastro_label_template_valid(template_input)
      then raise exception 'Plantilla inválida.' using errcode='22023'; end if;
    if expected=0 then
      insert into public.rastro_label_templates(organization_id,id,branch_id,actor,template)
        values(p_org,template_id,p_branch,actor_id,template_input) on conflict do nothing;
    else
      update public.rastro_label_templates set template=template_input, version=version+1, updated_at=clock_timestamp()
        where organization_id=p_org and branch_id=p_branch and id=template_id and version=expected;
    end if;
    if not found then raise exception 'La plantilla cambió en otro dispositivo.' using errcode='40001'; end if;
    result_output := jsonb_build_object('template',template_id,'version',expected+1);
  else
    if batch_id_input is null then raise exception 'Selecciona un lote.' using errcode='22023'; end if;
    if p_command ? 'units' then
      if jsonb_typeof(p_command->'units') is distinct from 'array' or jsonb_array_length(p_command->'units') not between 1 and 5000 then
        raise exception 'Selecciona entre 1 y 5 000 unidades.' using errcode='22023';
      end if;
      select array_agg(u.id order by u.position) into requested from jsonb_array_elements_text(p_command->'units') with ordinality u(id,position);
      if exists (select 1 from unnest(requested) id where id !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/([1-9][0-9]?|100)$')
        or (select count(distinct id) from unnest(requested) id) <> cardinality(requested) then
        raise exception 'Referencia de unidad inválida o repetida.' using errcode='22023';
      end if;
    end if;
    if action_name='create' then
      if requested is null or coalesce(kind_input,'') not in ('initial','reprint') or not public.rastro_label_template_valid(template_input)
        or coalesce(route_input,'') not in ('physical','time','room','manual')
        or not exists(select 1 from public.rastro_scan_sessions where organization_id=p_org and branch_id=p_branch and id=session_id_input)
        or (kind_input='reprint' and (coalesce(reason_input,'') not in ('damaged','fault','price','product','lost','other')
          or (reason_input='other' and note_input=''))) then
        raise exception 'Sesión, selección, plantilla o motivo inválido.' using errcode='22023';
      end if;
      perform p.id from public.products p
        where p.organization_id=p_org and p.id in (select c.product_id from public.rastro_scan_captures c
         where c.organization_id=p_org and c.id in (select split_part(id,'/',1)::uuid from unnest(requested) id))
        order by p.id for share;
      if exists (
        with captures as materialized (
          select id,public.rastro_label_origin(p_org,p_branch,session_id_input,id) snapshot from
            (select distinct split_part(unit,'/',1)::uuid id from unnest(requested) unit) refs
        )
        select 1 from unnest(requested) unit left join captures s on s.id=split_part(unit,'/',1)::uuid
        where s.snapshot is null or split_part(unit,'/',2)::integer > (s.snapshot->>'quantity')::integer
          or (template_input->>'barcode'='commercial' and coalesce(s.snapshot->>'barcode','') !~ '^[ -~]{1,40}$')
      ) then raise exception 'Una unidad carece de recibo, ficha activa, talla válida o código comercial.' using errcode='22023'; end if;
      if kind_input='initial' and exists(select 1 from public.rastro_label_units u where u.organization_id=p_org and u.id=any(requested)) then
        raise exception 'Una unidad ya tiene una solicitud. Usa reimpresión con motivo.' using errcode='23505';
      end if;
      if kind_input='reprint' and exists(select 1 from unnest(requested) ref(unit) where not exists(
        select 1 from public.rastro_label_units u where u.organization_id=p_org and u.branch_id=p_branch
          and u.id=ref.unit and u.state in ('generated','failed','cancelled','printed','placed')
      )) then raise exception 'Resuelve primero el envío anterior o elige una unidad que ya tenga solicitud.' using errcode='22023'; end if;
      if kind_input='reprint' then
        select coalesce(array_agg(distinct i.batch_id),array[]::uuid[]) into changed_ids
          from public.rastro_label_items i where i.organization_id=p_org and i.unit_id=any(requested)
            and i.state in ('generated','failed','printed');
        update public.rastro_label_items i set state='cancelled',note='Sustituida por reimpresión '||batch_id_input::text,changed_at=clock_timestamp()
          where i.organization_id=p_org and i.unit_id=any(requested) and i.state in ('generated','failed','printed');
        update public.rastro_label_batches b set version=b.version+1,updated_at=clock_timestamp()
          where b.organization_id=p_org and b.id=any(changed_ids);
      end if;
      insert into public.rastro_label_batches(organization_id,id,branch_id,session_id,actor,kind,reason,note,route_order,template,item_count)
        values(p_org,batch_id_input,p_branch,session_id_input,actor_id,kind_input,reason_input,note_input,route_input,template_input,cardinality(requested));
      if kind_input='initial' then
        insert into public.rastro_label_units(organization_id,id,branch_id,capture_id,unit_no,code,state,latest_batch)
        select p_org,id,p_branch,split_part(id,'/',1)::uuid,split_part(id,'/',2)::integer,
          'R'||lpad(serial::text,greatest(9,length(serial::text)),'0'),'generated',batch_id_input
        from (select id,nextval('public.rastro_label_code_seq') serial from unnest(requested) id) refs;
      else
        update public.rastro_label_units u set state='generated',latest_batch=batch_id_input where u.organization_id=p_org and u.id=any(requested);
      end if;
      with origins as materialized (
        select id,public.rastro_label_origin(p_org,p_branch,session_id_input,id) snapshot from
          (select distinct split_part(unit,'/',1)::uuid id from unnest(requested) unit) refs
      )
      insert into public.rastro_label_items(organization_id,batch_id,branch_id,position,unit_id,snapshot,state)
        select p_org,batch_id_input,p_branch,u.pos,u.id,o.snapshot,'generated'
        from unnest(requested) with ordinality u(id,pos) join origins o on o.id=split_part(u.id,'/',1)::uuid;
      result_output:=jsonb_build_object('batch',batch_id_input,'version',1,'count',cardinality(requested),'supersedes',changed_ids);
    else
      select * into batch from public.rastro_label_batches b where b.organization_id=p_org and b.branch_id=p_branch and b.id=batch_id_input for update;
      if not found then raise exception 'Lote fuera de alcance.' using errcode='42501'; end if;
      if batch.version is distinct from expected then raise exception 'El lote cambió. Carga la versión vigente.' using errcode='40001'; end if;
      if requested is null then select array_agg(i.unit_id order by i.position) into requested
        from public.rastro_label_items i where i.organization_id=p_org and i.batch_id=batch_id_input and
          case action_name when 'send' then i.state in ('generated','failed') when 'print' then i.state='sent'
            when 'fail' then i.state='sent' when 'place' then i.state='printed'
            when 'cancel' then i.state in ('generated','sent','failed','printed') else false end;
      end if;
      if requested is null or cardinality(requested)=0 or (action_name in ('cancel','fail','incident') and note_input='') then
        raise exception 'Selecciona unidades en el estado requerido y registra el motivo cuando corresponda.' using errcode='22023';
      end if;
      if action_name='send' then
        perform p.id from public.products p where p.organization_id=p_org and p.id in (select (i.snapshot->>'product')::uuid
          from public.rastro_label_items i where i.organization_id=p_org and i.batch_id=batch_id_input and i.unit_id=any(requested))
          order by p.id for share;
        if exists (select 1 from public.rastro_label_drift(p_org,p_branch,batch_id_input) d where d.unit_id=any(requested)) then
          raise exception 'Cambió el catálogo o el recibo. Revisa la discrepancia y regenera las etiquetas.' using errcode='40001';
        end if;
      end if;
      state_next := case action_name when 'send' then 'sent' when 'print' then 'printed' when 'fail' then 'failed'
        when 'cancel' then 'cancelled' when 'place' then 'placed' else null end;
      update public.rastro_label_items i set state=coalesce(state_next,i.state),attempt=i.attempt+case when action_name='send' then 1 else 0 end,
        note=case when note_input<>'' then note_input else i.note end,changed_at=clock_timestamp()
        where i.organization_id=p_org and i.batch_id=batch_id_input and i.unit_id=any(requested)
        and case action_name when 'send' then i.state in ('generated','failed') when 'print' then i.state='sent'
          when 'fail' then i.state='sent' when 'place' then i.state='printed' when 'cancel' then i.state in ('generated','sent','failed','printed')
          else i.state<>'cancelled' end;
      get diagnostics affected=row_count;
      if affected<>cardinality(requested) then raise exception 'Al menos una etiqueta cambió de estado.' using errcode='40001'; end if;
      if state_next is not null then
        update public.rastro_label_units u set state=state_next,placed_at=case when state_next='placed' then clock_timestamp() else u.placed_at end
          where u.organization_id=p_org and u.latest_batch=batch_id_input and u.id=any(requested);
      end if;
      update public.rastro_label_batches b set version=b.version+1,updated_at=clock_timestamp()
        where b.organization_id=p_org and b.id=batch_id_input;
      result_output:=jsonb_build_object('batch',batch_id_input,'version',expected+1,'count',affected,'state',state_next);
    end if;
  end if;
  insert into public.rastro_label_events(organization_id,id,branch_id,batch_id,actor,action,note,result,request)
    values(p_org,p_id,p_branch,batch_id_input,actor_id,action_name,note_input,result_output,p_command);
  return result_output;
end;
$$;

revoke all on function public.rastro_label_template_valid(jsonb),public.rastro_label_catalog(uuid,uuid,text),
  public.rastro_label_origin(uuid,uuid,uuid,uuid) from public,anon,authenticated;
revoke all on function public.rastro_label_batch_page(uuid,uuid,uuid,integer,integer),
  public.rastro_label_route_page(uuid,uuid,uuid,integer,integer) from public,anon;
grant execute on function public.rastro_label_batch_page(uuid,uuid,uuid,integer,integer),
  public.rastro_label_route_page(uuid,uuid,uuid,integer,integer) to authenticated;
revoke all on function public.rastro_label_command(uuid,uuid,uuid,jsonb),public.rastro_label_drift(uuid,uuid,uuid) from public,anon;
grant execute on function public.rastro_label_command(uuid,uuid,uuid,jsonb),public.rastro_label_drift(uuid,uuid,uuid) to authenticated;
commit;
