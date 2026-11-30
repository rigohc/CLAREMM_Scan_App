-- Fase 7. Instalar después de rastro-operations.sql en una instancia aislada.
begin;
create schema if not exists rastro_private;
revoke all on schema rastro_private from public,anon,authenticated;

create table if not exists rastro_private.plans (
  id text primary key, name text not null,
  seats integer not null check(seats>0), branches integer not null check(branches>0),
  jobs integer not null check(jobs>0), ocr integer not null check(ocr>0), captures integer not null check(captures>0),
  storage_bytes bigint not null check(storage_bytes between 2000000 and 2147483648)
);
insert into rastro_private.plans values ('pilot','Piloto',10,4,100,1500,10000,268435456) on conflict do nothing;

create table if not exists rastro_private.tenants (
  organization_id uuid primary key references public.organizations(id),
  state text not null default 'active' check(state in ('active','suspended')),
  subscription text not null default 'trial' check(subscription in ('trial','active','paused')),
  plan text not null default 'pilot' references rastro_private.plans,
  currency text not null, timezone text not null, business text not null,
  attributes text[] not null default '{}',
  bulk boolean not null default true, saz boolean not null default false,
  policy_version integer not null default 1, created_at timestamptz not null default now()
);
create table if not exists rastro_private.platform_members (
  actor uuid primary key references auth.users(id), role text not null check(role in ('admin','observer'))
);
create table if not exists rastro_private.provisioning (
  actor uuid primary key references auth.users(id), remaining integer not null check(remaining>=0)
);
create table if not exists rastro_private.preferences (
  actor uuid primary key references auth.users(id), organization_id uuid not null references public.organizations(id)
);
create table if not exists rastro_private.scopes (
  organization_id uuid not null, actor uuid not null, branch_id uuid not null references public.branches(id),
  primary key(organization_id,actor,branch_id),
  foreign key(organization_id,actor) references public.organization_members(organization_id,user_id) on delete cascade
);
create table if not exists rastro_private.locations (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id), room text not null, zone text not null, shelf text not null,
  unique(branch_id,room,zone,shelf)
);
create table if not exists rastro_private.invites (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id),
  email text not null, role text not null check(role in ('admin','editor','operator','viewer')), branch_id uuid references public.branches(id),
  secret_hash bytea not null unique, created_by uuid not null references auth.users(id), expires_at timestamptz not null,
  accepted_by uuid references auth.users(id), revoked_at timestamptz, created_at timestamptz not null default now()
);
create index if not exists tenant_invites_org on rastro_private.invites(organization_id,created_at desc);
create table if not exists rastro_private.usage (
  organization_id uuid not null references public.organizations(id), month date not null, kind text not null,
  amount integer not null check(amount>0), primary key(organization_id,month,kind)
);
create table if not exists rastro_private.events (
  id uuid primary key default gen_random_uuid(), organization_id uuid references public.organizations(id),
  actor uuid not null, action text not null, detail jsonb not null default '{}', recorded_at timestamptz not null default clock_timestamp()
);
create index if not exists tenant_events_org on rastro_private.events(organization_id,recorded_at desc,id);

create or replace function rastro_private.managed(p_org uuid)
returns boolean language sql stable set search_path='' as $$
  select exists(select 1 from rastro_private.tenants where organization_id=p_org)
$$;
create or replace function rastro_private.active(p_org uuid)
returns boolean language sql stable set search_path='' as $$
  select not exists(select 1 from rastro_private.tenants where organization_id=p_org and (state<>'active' or subscription='paused'))
$$;
create or replace function rastro_private.role(p_org uuid,p_whole boolean default true)
returns text language sql stable set search_path='' as $$
  select m.role from public.organization_members m
  where m.organization_id=p_org and m.user_id=auth.uid() and rastro_private.active(p_org)
    and (not p_whole or not exists(select 1 from rastro_private.scopes s where s.organization_id=p_org and s.actor=m.user_id))
$$;
create or replace function rastro_private.branch_access(p_org uuid,p_branch uuid)
returns boolean language sql stable set search_path='' as $$
  select rastro_private.role(p_org,false) is not null and exists (
    select 1 from public.branches b where b.organization_id=p_org and b.id=p_branch and b.active
  ) and (rastro_private.role(p_org) is not null or exists (
    select 1 from rastro_private.scopes s where s.organization_id=p_org and s.actor=auth.uid() and s.branch_id=p_branch
  ))
$$;
create or replace function rastro_private.event(p_org uuid,p_action text,p_detail jsonb default '{}')
returns void language sql set search_path='' as $$
  insert into rastro_private.events(organization_id,actor,action,detail) values(p_org,auth.uid(),p_action,p_detail)
$$;
create or replace function rastro_private.require_admin(p_org uuid)
returns void language plpgsql set search_path='' as $$
begin
  if not rastro_private.managed(p_org) or rastro_private.role(p_org) is distinct from 'admin' then
    raise exception 'Se requiere administración de la empresa.' using errcode='42501';
  end if;
end
$$;


-- Los contratos anteriores de alcance empresarial quedan cerrados para alcance por sucursal.
create or replace function public.claremm_is_org_member(target_org uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select rastro_private.role(target_org) is not null
$$;
create or replace function public.claremm_can_edit_org(target_org uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(rastro_private.role(target_org) in ('admin','editor','operator'),false)
$$;
create or replace function public.rastro_legacy_writable(p_org uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select not rastro_private.managed(p_org)
$$;

-- Políticas restrictivas preservan lecturas existentes y bloquean DML bruto de empresas administradas.
do $$
declare t text; scope text; command text; predicate text;
begin
  for t,scope in select * from (values
    ('organizations','id'),('organization_members','organization_id'),('branches','organization_id'),
    ('products','organization_id'),('product_variants','(select p.organization_id from public.products p where p.id=product_id)'),
    ('inventory_levels','(select b.organization_id from public.branches b where b.id=branch_id)'),
    ('inventory_movements_relational','organization_id'),('inventory_migration_runs','organization_id'),
    ('saz_product_registry','organization_id'),('saz_registered_stock','organization_id'),('saz_registration_batches','organization_id'),
    ('corridas','organization_id'),('estilo_corridas','organization_id'),
    ('corrida_fuentes','organization_id'),('corrida_import_issues','organization_id'),('corrida_events','organization_id')
  ) scopes(t,scope) loop
    predicate := 'public.rastro_legacy_writable('||scope||')';
    -- Un ámbito oculto por RLS nunca autoriza la escritura de una fila subordinada.
    if t in ('product_variants','inventory_levels') then predicate := scope||' is not null and '||predicate; end if;
    foreach command in array array['insert','update','delete'] loop
      execute format('drop policy if exists %I on public.%I','tenant_raw_'||command,t);
      execute format('create policy %I on public.%I as restrictive for %s to authenticated %s %s',
        'tenant_raw_'||command,t,command,
        case when command<>'insert' then 'using ('||predicate||')' else '' end,
        case when command<>'delete' then 'with check ('||predicate||')' else '' end);
    end loop;
  end loop;
end
$$;

drop policy if exists tenant_raw_insert on public.organizations;
create policy tenant_raw_insert on public.organizations as restrictive for insert to authenticated with check (false);

create or replace function rastro_private.inventory_scope()
returns trigger language plpgsql security definer set search_path='' as $$
declare company uuid; variant_company uuid;
begin
  select b.organization_id into company from public.branches b where b.id=new.branch_id;
  select p.organization_id into variant_company from public.product_variants v join public.products p on p.id=v.product_id where v.id=new.variant_id;
  if company is null or variant_company is distinct from company
    or (tg_table_name='inventory_movements_relational' and (to_jsonb(new)->>'organization_id')::uuid is distinct from company) then
    raise exception 'La talla, sucursal y movimiento deben pertenecer a la misma empresa.' using errcode='23514';
  end if;
  return new;
end
$$;
drop trigger if exists rastro_inventory_company on public.inventory_levels;
create trigger rastro_inventory_company before insert or update of branch_id,variant_id on public.inventory_levels
for each row execute function rastro_private.inventory_scope();
drop trigger if exists rastro_inventory_company on public.inventory_movements_relational;
create trigger rastro_inventory_company before insert or update of organization_id,branch_id,variant_id on public.inventory_movements_relational
for each row execute function rastro_private.inventory_scope();

create or replace function public.rastro_tenant_context()
returns jsonb language sql stable security definer set search_path='' as $$
select jsonb_build_object(
  'organizations',coalesce((
    select jsonb_agg(jsonb_build_object('id',o.id,'name',o.name,'role',m.role,'default',coalesce(pref.organization_id=o.id,m.is_default),
      'managed',t.organization_id is not null,'active',rastro_private.active(o.id),'currency',t.currency,'timezone',t.timezone,'bulk',t.bulk,'saz',t.saz,
      'scoped',exists(select 1 from rastro_private.scopes s where s.organization_id=o.id and s.actor=m.user_id),
      'branches',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'code',b.code,'name',b.name) order by b.name,b.id)
        from public.branches b where b.organization_id=o.id and rastro_private.branch_access(o.id,b.id)),'[]'::jsonb))
      order by o.name,o.id)
    from public.organization_members m join public.organizations o on o.id=m.organization_id
      left join rastro_private.tenants t on t.organization_id=o.id left join rastro_private.preferences pref on pref.actor=m.user_id
    where m.user_id=auth.uid()
  ),'[]'::jsonb),
  'platform',(select role from rastro_private.platform_members where actor=auth.uid()),
  'mayCreate',exists(select 1 from rastro_private.provisioning where actor=auth.uid() and remaining>0)
)
$$;

create or replace function public.rastro_tenant_create(p_id uuid,p_profile jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
<<vars>>
declare actor uuid:=auth.uid(); name text:=btrim(p_profile->>'name'); currency text:=p_profile->>'currency';
  zone text:=p_profile->>'timezone'; business text:=p_profile->>'business'; branch text:=btrim(p_profile->>'branch');
begin
  if actor is null or p_id is null or coalesce(length(name),0) not between 2 and 120
    or coalesce(currency,'') not in ('MXN','USD','EUR','CAD','COP','ARS','CLP','PEN','BRL','GBP') or not exists(select 1 from pg_timezone_names z where z.name=zone)
    or coalesce(business,'') not in ('calzado','comercio','almacen') or coalesce(length(branch),0) not between 2 and 100 then
    raise exception 'Completa el perfil y la sucursal inicial.' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('TenantCreate:'||actor,0));
  if exists(select 1 from public.organizations o join rastro_private.tenants t on t.organization_id=o.id where o.id=p_id and o.created_by=actor) then return p_id; end if;
  update rastro_private.provisioning set remaining=remaining-1 where rastro_private.provisioning.actor=vars.actor and remaining>0;
  if not found then raise exception 'Esta cuenta requiere autorización de alta.' using errcode='42501'; end if;
  insert into public.organizations(id,name,created_by) values(p_id,name,actor);
  insert into public.organization_members(organization_id,user_id,role) values(p_id,actor,'admin');
  insert into rastro_private.tenants(organization_id,currency,timezone,business) values(p_id,currency,zone,business);
  insert into public.branches(organization_id,code,name) values(p_id,'PRINCIPAL',branch);
  insert into rastro_private.preferences values(actor,p_id) on conflict on constraint preferences_pkey do update set organization_id=excluded.organization_id;
  perform rastro_private.event(p_id,'tenant.created');
  return p_id;
end
$$;

create or replace function public.rastro_tenant_default(p_org uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  if rastro_private.role(p_org,false) is null then raise exception 'Empresa no disponible.' using errcode='42501'; end if;
  insert into rastro_private.preferences values(auth.uid(),p_org) on conflict on constraint preferences_pkey do update set organization_id=excluded.organization_id;
end
$$;

create or replace function rastro_private.charge(p_org uuid,p_kind text)
returns boolean language plpgsql set search_path='' as $$
declare ceiling integer; period date:=(date_trunc('month',statement_timestamp(),'UTC') at time zone 'UTC')::date;
begin
  if not rastro_private.managed(p_org) then return true; end if;
  select case p_kind when 'job' then p.jobs when 'ocr' then p.ocr when 'capture' then p.captures end into ceiling
    from rastro_private.tenants t join rastro_private.plans p on p.id=t.plan where t.organization_id=p_org;
  if ceiling is null then return false; end if;
  insert into rastro_private.usage as u values(p_org,period,p_kind,1)
    on conflict(organization_id,month,kind) do update set amount=u.amount+1 where u.amount<ceiling;
  return found;
end
$$;

create or replace function public.rastro_tenant_details(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor_role text:=rastro_private.role(p_org,false); whole boolean:=rastro_private.role(p_org) is not null;
begin
  if actor_role is null or not rastro_private.managed(p_org) then raise exception 'Empresa no disponible.' using errcode='42501'; end if;
  return (select jsonb_build_object('profile',to_jsonb(t)||jsonb_build_object('name',o.name),
    'plan',case when whole then to_jsonb(p) end,
    'usage',case when whole then coalesce((select jsonb_object_agg(u.kind,u.amount) from rastro_private.usage u
      where u.organization_id=p_org and u.month=(date_trunc('month',statement_timestamp(),'UTC') at time zone 'UTC')::date),'{}'::jsonb) end,
    'evidenceBytes',case when whole then (select coalesce(sum(byte_count),0) from public.rastro_scan_photos where organization_id=p_org and retired_at is null) end,
    'locations',(select coalesce(jsonb_agg(to_jsonb(l) order by l.room,l.zone,l.shelf),'[]') from rastro_private.locations l
      where l.organization_id=p_org and rastro_private.branch_access(p_org,l.branch_id)),
    'members',case when actor_role='admin' and whole then (select coalesce(jsonb_agg(jsonb_build_object('actor',m.user_id,'email',u.email,'role',m.role,
      'branch',(select s.branch_id from rastro_private.scopes s where s.organization_id=p_org and s.actor=m.user_id limit 1)) order by u.email),'[]')
      from public.organization_members m join auth.users u on u.id=m.user_id where m.organization_id=p_org) end,
    'invites',case when actor_role='admin' and whole then (select coalesce(jsonb_agg(to_jsonb(i)-'secret_hash'),'[]') from (
      select * from rastro_private.invites where organization_id=p_org order by created_at desc limit 100) i) end,
    'audit',case when actor_role='admin' and whole then (select coalesce(jsonb_agg(to_jsonb(a)),'[]') from (
      select * from rastro_private.events where organization_id=p_org order by recorded_at desc limit 40) a) end)
  from rastro_private.tenants t join public.organizations o on o.id=t.organization_id
  join rastro_private.plans p on p.id=t.plan where t.organization_id=p_org);
end
$$;

create or replace function public.rastro_tenant_change(p_org uuid,p_action text,p_value jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
<<vars>>
declare target uuid:=(p_value->>'actor')::uuid; branch uuid:=(p_value->>'branch')::uuid; chosen text:=p_value->>'role';
  company rastro_private.tenants%rowtype; plan rastro_private.plans%rowtype; generated uuid; email text; secret text;
  name text:=btrim(p_value->>'name'); zone text:=p_value->>'timezone'; currency text:=p_value->>'currency';
  business text:=p_value->>'business'; attrs text[]; action_detail jsonb:='{}';
begin
  perform pg_advisory_xact_lock(hashtextextended('TenantAdmin:'||p_org,0));
  perform rastro_private.require_admin(p_org);
  select * into company from rastro_private.tenants where organization_id=p_org;
  select * into plan from rastro_private.plans where id=company.plan;
  if branch is not null and not exists(select 1 from public.branches where id=branch and organization_id=p_org and active) then
    raise exception 'Sucursal fuera de alcance.' using errcode='42501';
  end if;

  case p_action
    when 'profile' then
      if coalesce(length(name),0) not between 2 and 120 or coalesce(currency,'') not in ('MXN','USD','EUR','CAD','COP','ARS','CLP','PEN','BRL','GBP')
        or not exists(select 1 from pg_timezone_names z where z.name=zone) or coalesce(business,'') not in ('calzado','comercio','almacen')
        or jsonb_typeof(p_value->'attributes') is distinct from 'array' then
        raise exception 'Perfil empresarial incompleto.' using errcode='22023';
      end if;
      attrs:=array(select distinct value from jsonb_array_elements_text(p_value->'attributes'));
      if not (attrs <@ array['marca','color','talla','acabado','ubicacion']::text[]) then
        raise exception 'El atributo no está disponible.' using errcode='22023';
      end if;
      if currency<>company.currency and exists(select 1 from public.products where organization_id=p_org and precio>0) then
        raise exception 'Cambiar moneda con precios vigentes requiere una conversión aprobada.' using errcode='22023';
      end if;
      if company.saz and currency<>'MXN' then raise exception 'El formato SAZ habilitado usa MXN.' using errcode='22023'; end if;
      update public.organizations set name=vars.name where id=p_org;
      update rastro_private.tenants set currency=vars.currency, timezone=zone, business=vars.business,
        attributes=attrs where organization_id=p_org;
    when 'branch' then
      if coalesce(length(name),0) not between 2 and 100 or coalesce(p_value->>'code','') !~ '^[A-Z][A-Z0-9_]{1,25}$' then
        raise exception 'Completa nombre y código de sucursal.' using errcode='22023';
      end if;
      if (select count(*) from public.branches where organization_id=p_org and active)>=plan.branches then
        raise exception 'El plan alcanzó su límite de sucursales.' using errcode='P0001';
      end if;
      insert into public.branches(organization_id,code,name) values(p_org,p_value->>'code',name) returning id into generated;
    when 'branch_name' then
      if branch is null or coalesce(length(name),0) not between 2 and 100 then
        raise exception 'Completa la sucursal y su nombre.' using errcode='22023';
      end if;
      update public.branches set name=vars.name where id=branch and organization_id=p_org;
      generated:=branch;
    when 'location' then
      if branch is null or coalesce(length(btrim(p_value->>'room')),0) not between 1 and 70
        or length(coalesce(p_value->>'zone',''))>70 or length(coalesce(p_value->>'shelf',''))>70 then
        raise exception 'Indica sucursal y cuarto.' using errcode='22023';
      end if;
      insert into rastro_private.locations(organization_id,branch_id,room,zone,shelf)
        values(p_org,branch,btrim(p_value->>'room'),btrim(coalesce(p_value->>'zone','')),btrim(coalesce(p_value->>'shelf',''))) returning id into generated;
    when 'policy' then
      if (p_value->>'version')::integer is distinct from company.policy_version or jsonb_typeof(p_value->'bulk') is distinct from 'boolean'
        or jsonb_typeof(p_value->'saz') is distinct from 'boolean' then
        raise exception 'Vuelve a consultar la versión vigente de la política.' using errcode='40001';
      end if;
      if coalesce(length(btrim(p_value->>'reason')),0) not between 3 and 240 then
        raise exception 'Registra el motivo del cambio de política.' using errcode='22023';
      end if;
      if (p_value->>'saz')::boolean and company.currency<>'MXN' then
        raise exception 'Valida un contrato SAZ en esta moneda antes de habilitarlo.' using errcode='22023';
      end if;
      action_detail:=jsonb_build_object('previous',jsonb_build_object('bulk',company.bulk,'saz',company.saz,'version',company.policy_version),
        'next',p_value,'version',company.policy_version+1);
      update rastro_private.tenants set bulk=(p_value->>'bulk')::boolean,saz=(p_value->>'saz')::boolean,
        policy_version=policy_version+1 where organization_id=p_org;
    when 'invite' then
      email:=lower(btrim(p_value->>'email'));
      if coalesce(length(email),0) not between 3 and 254 or email !~ '^[^[:space:]@]+@[^[:space:]@]+$'
        or coalesce(chosen,'') not in ('admin','editor','operator','viewer') or (chosen='admin' and branch is not null) then
        raise exception 'Completa correo, rol y alcance válidos.' using errcode='22023';
      end if;
      if (select count(*) from rastro_private.invites i where i.organization_id=p_org and expires_at>now() and accepted_by is null and revoked_at is null)>=plan.seats*2 then
        raise exception 'Hay demasiadas invitaciones activas.' using errcode='P0001';
      end if;
      secret:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
      insert into rastro_private.invites(organization_id,email,role,branch_id,secret_hash,created_by,expires_at)
      values(p_org,email,chosen,branch,sha256(convert_to(secret,'UTF8')),auth.uid(),now()+interval '48 hours') returning id into generated;
    when 'revoke_invite' then
      update rastro_private.invites set revoked_at=clock_timestamp() where id=(p_value->>'id')::uuid and organization_id=p_org and accepted_by is null
      returning id into generated;
      if not found then raise exception 'La invitación no está disponible.' using errcode='22023'; end if;
    when 'member', 'remove_member' then
      if target is null or target=auth.uid() or not exists(
        select 1 from public.organization_members m where m.organization_id=p_org and m.user_id=target) then
        raise exception 'La membresía no se puede modificar desde esta cuenta.' using errcode='42501';
      end if;
      if p_action='remove_member' then
        delete from public.organization_members where organization_id=p_org and user_id=target;
      else
        if coalesce(chosen,'') not in ('admin','editor','operator','viewer') or (chosen='admin' and branch is not null) then
          raise exception 'Rol o alcance inválido.' using errcode='22023';
        end if;
        update public.organization_members set role=chosen where organization_id=p_org and user_id=target;
        delete from rastro_private.scopes where organization_id=p_org and actor=target;
        if branch is not null then insert into rastro_private.scopes values(p_org,target,branch); end if;
      end if;
      action_detail:=jsonb_build_object('member',target,'role',chosen,'branch',branch);
    else raise exception 'Operación administrativa desconocida.' using errcode='22023';
  end case;
  perform rastro_private.event(p_org,'tenant.'||p_action,action_detail||jsonb_build_object('reference',generated));
  return jsonb_build_object('id',generated,'code',secret);
end
$$;

create or replace function public.rastro_tenant_accept(p_code text)
returns uuid language plpgsql security definer set search_path='' as $$
declare invitation rastro_private.invites%rowtype; limit_seats integer; actor_email text;
begin
  if auth.uid() is null or coalesce(p_code,'') !~ '^[a-f0-9]{64}$' then
    raise exception 'La invitación no está disponible para esta cuenta.' using errcode='42501';
  end if;
  select i.* into invitation from rastro_private.invites i where secret_hash=sha256(convert_to(p_code,'UTF8'));
  if invitation.id is null then raise exception 'La invitación no está disponible para esta cuenta.' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('TenantAdmin:'||invitation.organization_id,0));
  select i.* into invitation from rastro_private.invites i where i.id=invitation.id for update;
  select lower(u.email) into actor_email from auth.users u where u.id=auth.uid() and u.email_confirmed_at is not null;
  if not rastro_private.active(invitation.organization_id) or actor_email is distinct from invitation.email
    or invitation.revoked_at is not null or invitation.expires_at<=clock_timestamp()
    or (invitation.accepted_by is not null and invitation.accepted_by<>auth.uid()) then
    raise exception 'La invitación no está disponible para esta cuenta.' using errcode='42501';
  end if;
  if invitation.accepted_by=auth.uid() then
    if rastro_private.role(invitation.organization_id,false) is null then
      raise exception 'La membresía ya no está disponible.' using errcode='42501';
    end if;
    return invitation.organization_id;
  end if;
  select p.seats into limit_seats from rastro_private.tenants t join rastro_private.plans p on p.id=t.plan where t.organization_id=invitation.organization_id;
  if exists(select 1 from public.organization_members m where m.organization_id=invitation.organization_id and m.user_id=auth.uid()) then
    raise exception 'La cuenta ya tiene membresía. La administración puede editar su alcance.' using errcode='22023';
  end if;
  if (select count(*) from public.organization_members m where m.organization_id=invitation.organization_id)>=limit_seats then
    raise exception 'Se alcanzó el límite de usuarios.' using errcode='P0001';
  end if;
  if invitation.branch_id is not null and not exists(select 1 from public.branches b where b.id=invitation.branch_id
    and b.organization_id=invitation.organization_id and b.active) then
    raise exception 'La sucursal de la invitación ya no está disponible.' using errcode='42501';
  end if;
  insert into public.organization_members(organization_id,user_id,role) values(invitation.organization_id,auth.uid(),invitation.role);
  if invitation.branch_id is not null then insert into rastro_private.scopes values(invitation.organization_id,auth.uid(),invitation.branch_id); end if;
  update rastro_private.invites set accepted_by=auth.uid() where id=invitation.id;
  perform rastro_private.event(invitation.organization_id,'tenant.invitation_accepted',jsonb_build_object('invitation',invitation.id));
  return invitation.organization_id;
end
$$;

create or replace function public.rastro_platform_set(p_org uuid,p_state text,p_subscription text,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if (select role from rastro_private.platform_members where actor=auth.uid()) is distinct from 'admin' then
    raise exception 'Se requiere administración de plataforma.' using errcode='42501';
  end if;
  if coalesce(p_state,'') not in ('active','suspended') or coalesce(p_subscription,'') not in ('trial','active','paused')
    or coalesce(length(btrim(p_reason)),0) not between 3 and 240 then
    raise exception 'Indica estado, suscripción y motivo.' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('TenantAdmin:'||p_org,0));
  update rastro_private.tenants set state=p_state,subscription=p_subscription where organization_id=p_org;
  if not found then raise exception 'Empresa fuera de la plataforma administrada.' using errcode='42501'; end if;
  perform rastro_private.event(p_org,'platform.status',jsonb_build_object('state',p_state,'subscription',p_subscription,'reason',btrim(p_reason)));
end
$$;

-- Mover una sola vez los contratos anteriores, preservando sus implementaciones.
do $$
declare signature text; name text;
begin
  foreach signature in array array['rastro_apply_catalog_command(uuid,jsonb)','rastro_scan_save(text,integer,jsonb)','rastro_confirm_scan(jsonb)',
    'rastro_label_catalog(uuid,uuid,text)',
    'rastro_scan_ocr_admit(uuid,uuid)','rastro_ops_prepare(uuid,uuid,uuid,jsonb,jsonb)','rastro_ops_commit(uuid,uuid,uuid,text)'] loop
    if to_regprocedure('rastro_private.'||signature) is null then
      execute format('alter function public.%s set schema rastro_private',signature);
    end if;
  end loop;
end
$$;

create or replace function public.rastro_label_catalog(p_org uuid,p_product uuid,p_size text)
returns jsonb language sql stable set search_path='' as $$
  select rastro_private.rastro_label_catalog(p_org,p_product,p_size)||coalesce((
    select jsonb_build_object('currency',currency) from rastro_private.tenants where organization_id=p_org
  ),'{}'::jsonb)
$$;
revoke all on function public.rastro_label_catalog(uuid,uuid,text) from public,anon,authenticated;

create or replace function public.rastro_confirm_scan(p_intent jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if rastro_private.managed((p_intent->>'organization')::uuid) then
    raise exception 'La confirmación requiere el recibo de captura sincronizado.' using errcode='42501';
  end if;
  return rastro_private.rastro_confirm_scan(p_intent);
end
$$;

create or replace function public.rastro_tenant_create_product(p_org uuid,p_id uuid,p_value jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
<<vars>>
declare style text:=btrim(p_value->>'style'); color text:=public.rastro_color_key(p_value->>'color');
  run text:=public.rastro_run_key(p_value->>'run'); brand text:=btrim(coalesce(p_value->>'brand',''));
  line text:=btrim(coalesce(p_value->>'line','')); barcode text:=btrim(coalesce(p_value->>'barcode',''));
begin
  if not rastro_private.managed(p_org) or coalesce(rastro_private.role(p_org),'') not in ('admin','editor') then
    raise exception 'Se requiere permiso de edición de catálogo.' using errcode='42501';
  end if;
  if p_id is null or coalesce(length(style),0) not between 1 and 80 or length(color) not between 1 and 80
    or length(brand)>80 or length(line)>80 or length(barcode)>100 or run !~ '^[0-9]{1,3}([.]5)?-[0-9]{1,3}([.]5)?$' then
    raise exception 'Completa estilo, color y una corrida válida.' using errcode='22023';
  end if;
  if split_part(run,'-',1)::numeric<=0 or split_part(run,'-',1)::numeric>split_part(run,'-',2)::numeric then
    raise exception 'La corrida tiene límites inválidos.' using errcode='22023';
  end if;
  lock table public.products in share row exclusive mode;
  if exists(select 1 from public.products p where p.id=p_id and p.organization_id=p_org and p.source_system='rastro_saas'
    and p.estilo=vars.style and p.color=vars.color and p.corrida=run) then return p_id; end if;
  if exists(select 1 from public.products p where p.organization_id=p_org and public.rastro_style_key(p.estilo)=public.rastro_style_key(style)
    and public.rastro_color_key(p.color)=vars.color) then
    raise exception 'Ya existe la ficha de estilo y color.' using errcode='23505';
  end if;
  insert into public.products(id,organization_id,source_system,source_id,match_key,estilo,color,corrida,marca,linea,codigo_barras)
    values(p_id,p_org,'rastro_saas',p_id::text,public.rastro_match_key(style,color,brand),style,color,run,brand,line,barcode);
  perform rastro_private.event(p_org,'catalog.created',jsonb_build_object('product',p_id));
  return p_id;
end
$$;

create or replace function public.rastro_apply_catalog_command(p_organization uuid,p_intent jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if rastro_private.managed(p_organization) and coalesce(rastro_private.role(p_organization),'') not in ('admin','editor') then
    raise exception 'Se requiere permiso de edición de catálogo.' using errcode='42501';
  end if;
  return rastro_private.rastro_apply_catalog_command(p_organization,p_intent);
end
$$;
create or replace function public.rastro_scan_save(p_kind text,p_base integer,p_body jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare org uuid:=(p_body->>'organization')::uuid; capture uuid:=(p_body->>'id')::uuid;
begin
  if p_kind='captures' and rastro_private.managed(org) and public.rastro_scan_can_access(org,(p_body->>'branch')::uuid) then
    perform pg_advisory_xact_lock(hashtextextended('TenantCapture:'||org||':'||capture,0));
    if not exists(select 1 from public.rastro_scan_captures c where c.organization_id=org and c.id=capture)
      and not rastro_private.charge(org,'capture') then
      raise exception 'Se agotó el cupo mensual de capturas.' using errcode='P0001';
    end if;
  end if;
  return rastro_private.rastro_scan_save(p_kind,p_base,p_body);
end
$$;
create or replace function public.rastro_scan_ocr_admit(p_org uuid,p_branch uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not public.rastro_scan_can_access(p_org,p_branch) then return false; end if;
  -- Un subbloque revierte los dos cargos cuando algún límite rechaza la solicitud.
  begin
    if not rastro_private.charge(p_org,'ocr') or not rastro_private.rastro_scan_ocr_admit(p_org,p_branch) then
      raise exception 'OCR quota' using errcode='R7010';
    end if;
  exception when sqlstate 'R7010' then return false;
  end;
  return true;
end
$$;
create or replace function public.rastro_ops_prepare(p_org uuid,p_branch uuid,p_id uuid,p_meta jsonb,p_rows jsonb)
returns jsonb language plpgsql security definer set search_path='' set statement_timeout='180s' as $$
begin
  if rastro_private.managed(p_org) then raise exception 'Utiliza la cola durable de Operaciones.' using errcode='42501'; end if;
  return rastro_private.rastro_ops_prepare(p_org,p_branch,p_id,p_meta,p_rows);
end
$$;
create or replace function public.rastro_ops_commit(p_org uuid,p_branch uuid,p_id uuid,p_reason text)
returns jsonb language plpgsql security definer set search_path='' set statement_timeout='180s' as $$
begin
  if rastro_private.managed(p_org) then raise exception 'Utiliza la cola durable de Operaciones.' using errcode='42501'; end if;
  return rastro_private.rastro_ops_commit(p_org,p_branch,p_id,p_reason);
end
$$;
create or replace function public.rastro_catalog_image_write(p_org uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select case when rastro_private.managed(p_org) then coalesce(rastro_private.role(p_org) in ('admin','editor'),false)
    else true end
$$;
do $$
declare command text; predicate text := '(bucket_id<>''product-images'' or public.rastro_catalog_image_write(public.claremm_image_path_organization(name)))';
begin
  foreach command in array array['insert','update','delete'] loop
    execute format('drop policy if exists %I on storage.objects','tenant_image_'||command);
    execute format('create policy %I on storage.objects as restrictive for %s to authenticated %s %s','tenant_image_'||command,command,
      case when command<>'insert' then 'using ('||predicate||')' else '' end,
      case when command<>'delete' then 'with check ('||predicate||')' else '' end);
  end loop;
end
$$;
do $$
declare signature text;
begin
  foreach signature in array array['rastro_legacy_writable(uuid)','rastro_catalog_image_write(uuid)','rastro_tenant_context()',
    'rastro_tenant_create(uuid,jsonb)','rastro_tenant_default(uuid)','rastro_tenant_details(uuid)','rastro_tenant_change(uuid,text,jsonb)',
    'rastro_tenant_accept(text)','rastro_platform_set(uuid,text,text,text)','rastro_apply_catalog_command(uuid,jsonb)',
    'rastro_tenant_create_product(uuid,uuid,jsonb)','rastro_confirm_scan(jsonb)',
    'rastro_scan_save(text,integer,jsonb)','rastro_scan_ocr_admit(uuid,uuid)','rastro_ops_prepare(uuid,uuid,uuid,jsonb,jsonb)',
    'rastro_ops_commit(uuid,uuid,uuid,text)'] loop
    execute format('revoke all on function public.%s from public,anon,authenticated',signature);
    execute format('grant execute on function public.%s to authenticated',signature);
  end loop;
end
$$;
grant execute on function public.rastro_legacy_writable(uuid) to service_role;
revoke all on all tables in schema rastro_private from public,anon,authenticated;
revoke all on all functions in schema rastro_private from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
