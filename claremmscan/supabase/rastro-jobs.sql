-- Fase 7. Instalar después de rastro-tenants.sql.
begin;
do $$ begin
  if not exists(select 1 from pg_roles where rolname='rastro_queue_worker') then create role rastro_queue_worker nologin; end if;
end $$;

create table if not exists rastro_private.jobs (
  id uuid primary key, organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id), actor uuid not null references auth.users(id),
  kind text not null check(kind in ('prepare','commit','stock_report')),
  payload jsonb not null, fingerprint bytea not null,
  state text not null default 'queued' check(state in ('queued','running','completed','failed','canceled','review')),
  attempts integer not null default 0, available_at timestamptz not null default now(),
  leased_until timestamptz, lease uuid, created_at timestamptz not null default clock_timestamp(),
  started_at timestamptz, ended_at timestamptz, result jsonb, error text,
  input_rows integer check(input_rows>=0)
);
create index if not exists rastro_jobs_claim on rastro_private.jobs(available_at,created_at,id) where state in ('queued','running');
create index if not exists rastro_jobs_owner on rastro_private.jobs(organization_id,actor,created_at desc,id);
create table if not exists rastro_private.report_rows (
  job_id uuid not null references rastro_private.jobs(id), position integer not null, row_data jsonb not null,
  primary key(job_id,position)
);

create or replace function rastro_private.job_visible(p_job rastro_private.jobs)
returns jsonb language sql stable set search_path='' as $$
  select to_jsonb(p_job)-array['payload','fingerprint','lease','actor']
$$;
create or replace function rastro_private.job_access(p_org uuid,p_branch uuid,p_kind text,p_payload jsonb)
returns void language plpgsql stable set search_path='' as $$
declare role text:=rastro_private.role(p_org);
  company rastro_private.tenants%rowtype;
  source public.rastro_operation_batches%rowtype;
begin
  if not rastro_private.branch_access(p_org,p_branch) then
    raise exception 'Sucursal fuera de alcance.' using errcode='42501';
  end if;
  if p_kind='stock_report' then return; end if;
  if coalesce(role,'') not in ('admin','editor','operator') then
    raise exception 'Se requiere permiso de operación empresarial.' using errcode='42501';
  end if;
  select * into company from rastro_private.tenants where organization_id=p_org;
  if p_kind='prepare' then
    if p_payload->'meta'->>'kind'='cut' then
      if company.organization_id is not null and not company.saz then
        raise exception 'La conciliación SAZ está desactivada para esta empresa.' using errcode='42501';
      end if;
    else
      if company.organization_id is not null and (not company.bulk or coalesce(p_payload->'meta'->>'mode','')<>'sum') then
        raise exception 'La política vigente admite cargas de incremento autorizadas.' using errcode='42501';
      end if;
      if exists(select 1 from public.branches where id=p_branch and code='JUAREZ') then
        raise exception 'JUÁREZ conserva su captura autorizada. La carga masiva está bloqueada.' using errcode='42501';
      end if;
    end if;
  elsif p_kind='commit' then
    select * into source from public.rastro_operation_batches
      where organization_id=p_org and branch_id=p_branch and id=(p_payload->>'batch')::uuid and actor=auth.uid() and kind='import';
    if source.id is null then raise exception 'Lote fuera de alcance.' using errcode='42501'; end if;
    if company.organization_id is not null and (not company.bulk or source.mode<>'sum') then
      raise exception 'La política vigente admite cargas de incremento autorizadas.' using errcode='42501';
    end if;
    if exists(select 1 from public.branches where id=p_branch and code='JUAREZ') then
      raise exception 'La carga masiva de JUÁREZ está bloqueada.' using errcode='42501';
    end if;
  end if;
end
$$;

create or replace function public.rastro_job_enqueue(p_id uuid,p_org uuid,p_branch uuid,p_kind text,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare job rastro_private.jobs%rowtype; digest bytea; row_count integer;
begin
  if p_id is null or coalesce(p_kind,'') not in ('prepare','commit','stock_report') or jsonb_typeof(p_payload) is distinct from 'object'
    or pg_column_size(p_payload)>18000000 or not rastro_private.branch_access(p_org,p_branch)
    or not rastro_private.managed(p_org) then
    raise exception 'El trabajo no está disponible para este alcance.' using errcode='42501';
  end if;
  if p_kind='prepare' then
    if jsonb_typeof(p_payload->'rows') is distinct from 'array' or jsonb_array_length(p_payload->'rows') not between 1 and 50000 then
      raise exception 'El trabajo debe incluir de 1 a 50 000 filas.' using errcode='22023';
    end if;
    row_count:=jsonb_array_length(p_payload->'rows');
  end if;
  digest:=sha256(convert_to(jsonb_build_array(p_org,p_branch,p_kind,p_payload)::text,'UTF8'));
  perform pg_advisory_xact_lock(hashtextextended('RastroJob:'||p_id,0));
  select * into job from rastro_private.jobs where id=p_id;
  if found then
    if job.organization_id<>p_org or job.actor<>auth.uid() or job.fingerprint<>digest then
      raise exception 'Identificador de trabajo en uso.' using errcode='22023';
    end if;
    return rastro_private.job_visible(job);
  end if;
  perform rastro_private.job_access(p_org,p_branch,p_kind,p_payload);
  if not rastro_private.charge(p_org,'job') then raise exception 'Se agotó el cupo de trabajos.' using errcode='P0001'; end if;
  insert into rastro_private.jobs(id,organization_id,branch_id,actor,kind,payload,fingerprint,input_rows)
    values(p_id,p_org,p_branch,auth.uid(),p_kind,p_payload,digest,row_count) returning * into job;
  perform rastro_private.event(p_org,'job.queued',jsonb_build_object('job',p_id,'kind',p_kind,'rows',row_count));
  return rastro_private.job_visible(job);
end
$$;

create or replace function public.rastro_job_state(p_org uuid,p_id uuid default null)
returns setof jsonb language sql stable security definer set search_path='' as $$
  select rastro_private.job_visible(j) from rastro_private.jobs j where j.organization_id=p_org and j.actor=auth.uid()
    and (p_id is null or j.id=p_id) and rastro_private.branch_access(j.organization_id,j.branch_id)
  order by created_at desc,id limit 80
$$;
create or replace function public.rastro_job_cancel(p_org uuid,p_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  update rastro_private.jobs j set state='canceled',ended_at=clock_timestamp(),payload='{}'
    where j.organization_id=p_org and j.id=p_id and j.actor=auth.uid() and j.state='queued'
      and rastro_private.branch_access(j.organization_id,j.branch_id);
  if not found then return false; end if;
  perform rastro_private.event(p_org,'job.canceled',jsonb_build_object('job',p_id));
  return true;
end
$$;

create or replace function public.rastro_job_claim()
returns jsonb language plpgsql security definer set search_path='' as $$
declare job rastro_private.jobs%rowtype;
begin
  select * into job from rastro_private.jobs j
  where (j.state='queued' and j.available_at<=clock_timestamp()) or (j.state='running' and j.leased_until<clock_timestamp())
  order by j.available_at,j.created_at,j.id for update skip locked limit 1;
  if not found then return null; end if;
  if job.attempts>=3 then
    update rastro_private.jobs set state='review',error='lease_expired',lease=null,leased_until=null,ended_at=clock_timestamp(),payload='{}' where id=job.id;
    insert into rastro_private.events(organization_id,actor,action,detail)
      values(job.organization_id,job.actor,'job.review',jsonb_build_object('job',job.id,'code','lease_expired','attempts',job.attempts));
    return null;
  end if;
  update rastro_private.jobs set state='running',attempts=attempts+1,started_at=clock_timestamp(),
    lease=gen_random_uuid(),leased_until=clock_timestamp()+interval '5 minutes' where id=job.id returning * into job;
  insert into rastro_private.events(organization_id,actor,action,detail)
    values(job.organization_id,job.actor,'job.claimed',jsonb_build_object('job',job.id,'attempt',job.attempts));
  return jsonb_build_object('id',job.id,'lease',job.lease,'kind',job.kind);
end
$$;

create or replace function public.rastro_job_execute(p_id uuid,p_lease uuid)
returns jsonb language plpgsql security definer set search_path='' set work_mem='32MB' as $$
<<vars>>
declare job rastro_private.jobs%rowtype; result jsonb; created integer; status text; problem text; retry boolean;
  old_sub text:=current_setting('request.jwt.claim.sub',true); old_claims text:=current_setting('request.jwt.claims',true);
begin
  select * into job from rastro_private.jobs where id=p_id and state='running' and lease=p_lease and leased_until>clock_timestamp() for update;
  if not found then return null; end if;
  perform set_config('request.jwt.claim.sub',job.actor::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',job.actor,'role','authenticated')::text,true);
  begin
    -- Mantener la decisión de acceso estable hasta que se escriba el recibo.
    perform pg_advisory_xact_lock_shared(hashtextextended('TenantAdmin:'||job.organization_id,0));
    perform rastro_private.job_access(job.organization_id,job.branch_id,job.kind,job.payload);
    case job.kind
      when 'prepare' then result:=rastro_private.rastro_ops_prepare(job.organization_id,job.branch_id,job.id,job.payload->'meta',job.payload->'rows');
      when 'commit' then result:=rastro_private.rastro_ops_commit(job.organization_id,job.branch_id,(job.payload->>'batch')::uuid,job.payload->>'reason');
      when 'stock_report' then
        insert into rastro_private.report_rows(job_id,position,row_data)
        select job.id,row_number() over(order by p.id,v.id),
          jsonb_build_object('product',p.id,'style',p.estilo,'color',p.color,'brand',p.marca,'variant',v.id,'size',v.size,'pairs',l.quantity)
        from public.inventory_levels l join public.product_variants v on v.id=l.variant_id
          join public.products p on p.id=v.product_id and p.organization_id=job.organization_id and p.activo
        where l.branch_id=job.branch_id and l.quantity>0 order by p.id,v.id limit 50001;
        get diagnostics created=row_count;
        if created>50000 then raise exception 'Report exceeds pilot bound' using errcode='54000'; end if;
        result:=jsonb_build_object('rows',created,'snapshotAt',statement_timestamp());
    end case;
    status:='completed';
  exception when query_canceled or others then
    problem:=sqlstate;
    retry:=problem in ('40P01','55P03','57014') and job.attempts<3;
    status:=case when retry then 'queued' when problem in ('40001','40P01','55P03','57014','54000') then 'review' else 'failed' end;
  end;
  update rastro_private.jobs set state=status,error=problem,lease=null,leased_until=null,result=vars.result,
    available_at=case when retry then clock_timestamp()+job.attempts*interval '10 seconds' else available_at end,
    ended_at=case when status<>'queued' then clock_timestamp() end,payload=case when status='queued' then payload else '{}'::jsonb end
    where id=job.id;
  perform rastro_private.event(job.organization_id,'job.'||status,jsonb_build_object('job',job.id,'code',problem,'attempt',job.attempts));
  perform set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
  perform set_config('request.jwt.claims',coalesce(old_claims,''),true);
  return jsonb_build_object('id',job.id,'state',status,'error',problem);
end
$$;

create or replace function public.rastro_job_report(p_org uuid,p_id uuid,p_after integer)
returns setof jsonb language sql stable security definer set search_path='' as $$
  select r.row_data||jsonb_build_object('position',r.position) from rastro_private.report_rows r
    join rastro_private.jobs j on j.id=r.job_id
    where j.organization_id=p_org and j.actor=auth.uid() and j.id=p_id and j.kind='stock_report' and j.state='completed'
      and rastro_private.branch_access(p_org,j.branch_id) and r.position>coalesce(p_after,0)
    order by r.position limit 400
$$;

create or replace function public.rastro_platform_overview(p_after uuid default null)
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select 1 from rastro_private.platform_members where actor=auth.uid()) then
    raise exception 'Se requiere acceso a la plataforma.' using errcode='42501';
  end if;
  return query select jsonb_build_object('id',t.organization_id,'name',o.name,'state',t.state,'subscription',t.subscription,'plan',t.plan,
    'users',(select count(*) from public.organization_members where organization_id=t.organization_id),
    'memberRoles',(select coalesce(jsonb_object_agg(s.role,s.total),'{}') from (select m.role,count(*) total
      from public.organization_members m where m.organization_id=t.organization_id group by m.role) s),
    'branches',(select count(*) from public.branches where organization_id=t.organization_id and active),
    'quotas',jsonb_build_object('seats',p.seats,'branches',p.branches,'jobs',p.jobs,'ocr',p.ocr,'captures',p.captures,
      'evidenceBytes',coalesce((select byte_limit from public.rastro_scan_storage_rules where organization_id=t.organization_id),p.storage_bytes)),
    'evidenceBytes',(select coalesce(sum(byte_count),0) from public.rastro_scan_photos
      where organization_id=t.organization_id and retired_at is null),
    'usage',(select coalesce(jsonb_object_agg(kind,amount),'{}') from rastro_private.usage where organization_id=t.organization_id
      and month=(date_trunc('month',statement_timestamp(),'UTC') at time zone 'UTC')::date),
    'jobs',(select coalesce(jsonb_object_agg(s.state,s.total),'{}') from (select j.state,count(*) total from rastro_private.jobs j
      where j.organization_id=t.organization_id group by j.state) s),
    'errors',(select coalesce(jsonb_object_agg(s.error,s.total),'{}') from (select j.error,count(*) total from rastro_private.jobs j
      where j.organization_id=t.organization_id and j.error is not null and j.ended_at>=statement_timestamp()-interval '24 hours'
      group by j.error) s),
    'oldestQueued',(select min(created_at) from rastro_private.jobs where organization_id=t.organization_id and state='queued'),
    'lastWork',(select max(started_at) from rastro_private.jobs where organization_id=t.organization_id),
    'audit',(select coalesce(jsonb_agg(e),'[]') from (select actor,action,recorded_at from rastro_private.events
      where organization_id=t.organization_id and action='platform.status' order by recorded_at desc limit 5) e))
  from rastro_private.tenants t join public.organizations o on o.id=t.organization_id join rastro_private.plans p on p.id=t.plan
  where p_after is null or t.organization_id>p_after order by t.organization_id limit 40;
end
$$;

do $$
declare signature text;
begin
  foreach signature in array array['rastro_job_enqueue(uuid,uuid,uuid,text,jsonb)','rastro_job_state(uuid,uuid)',
      'rastro_job_cancel(uuid,uuid)','rastro_job_report(uuid,uuid,integer)','rastro_platform_overview(uuid)',
      'rastro_job_claim()','rastro_job_execute(uuid,uuid)'] loop
    execute format('revoke all on function public.%s from public,anon,authenticated',signature);
    if signature like 'rastro_job_claim%' or signature like 'rastro_job_execute%' then
      execute format('grant execute on function public.%s to rastro_queue_worker',signature);
    else
      execute format('grant execute on function public.%s to authenticated',signature);
    end if;
  end loop;
end
$$;
revoke all on all tables in schema rastro_private from public,anon,authenticated,rastro_queue_worker;
revoke all on all functions in schema rastro_private from public,anon,authenticated,rastro_queue_worker;
notify pgrst,'reload schema';
commit;
