-- Fase 7.1. Las tablas históricas son opcionales. Nunca se recrean sus datos.
begin;
do $$
declare t text;
begin
  if to_regclass('public.inventory_items') is not null then
    execute 'revoke all on public.inventory_items from public,anon,authenticated';
  end if;
  foreach t in array array['branch_upload_batches','sqlite_local_products','sqlite_local_size_inventory','sqlite_local_movements'] loop
    if to_regclass('public.'||t) is not null then
      execute format('drop policy if exists rastro_archive_legacy_only on public.%I',t);
      execute format('create policy rastro_archive_legacy_only on public.%I as restrictive to authenticated using (public.rastro_legacy_writable(organization_id)) with check (public.rastro_legacy_writable(organization_id))',t);
    end if;
  end loop;
end
$$;

create table rastro_private.claremm_adoptions(
  organization_id uuid primary key references public.organizations(id),
  reason text not null,
  adopted_at timestamptz not null default clock_timestamp()
);
revoke all on rastro_private.claremm_adoptions from public,anon,authenticated,rastro_queue_worker;

-- Comando interno de migración. Ejecutar tras congelar escritores y conciliar el
-- inventario. Conserva los UUID y las relaciones existentes.
create function rastro_private.adopt_claremm(p_org uuid,p_reason text)
returns void language plpgsql security invoker set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('TenantAdmin:'||p_org,0));
  if coalesce(length(btrim(p_reason)),0) not between 8 and 300
    or not exists(select 1 from public.organizations o where o.id=p_org and upper(btrim(o.name))='CLAREMM')
    or not exists(select 1 from public.organization_members m where m.organization_id=p_org and m.role='admin')
    or not exists(select 1 from public.branches b where b.organization_id=p_org and b.code='JUAREZ' and b.active)
    or not exists(select 1 from public.branches b where b.organization_id=p_org and b.code='NUEVO_LEON' and b.active)
    or exists(select 1 from rastro_private.tenants t where t.organization_id=p_org) then
    raise exception 'La organización no satisface el contrato de adopción CLAREMM.' using errcode='22023';
  end if;
  insert into rastro_private.tenants(organization_id,currency,timezone,business,attributes,bulk,saz)
    values(p_org,'MXN','America/Mexico_City','calzado',array['marca','color','talla','acabado','ubicacion'],true,true);
  insert into rastro_private.claremm_adoptions(organization_id,reason) values(p_org,btrim(p_reason));
end
$$;

create function rastro_private.bulk_mode(p_org uuid,p_branch uuid,p_mode text)
returns boolean language sql stable set search_path='' as $$
  select coalesce(p_mode='sum' or (p_mode='set' and exists(
    select 1 from rastro_private.claremm_adoptions a join public.branches b on b.organization_id=a.organization_id
      where a.organization_id=p_org and b.id=p_branch and b.code='NUEVO_LEON' and b.active
  )),false)
$$;

do $$
declare body text:=pg_get_functiondef('rastro_private.job_access(uuid,uuid,text,jsonb)'::regprocedure);
begin
  if position('coalesce(p_payload->''meta''->>''mode'','''')<>''sum''' in body)=0
    or position('source.mode<>''sum''' in body)=0 then raise exception 'Contrato de cola incompatible.'; end if;
  execute replace(replace(body,'coalesce(p_payload->''meta''->>''mode'','''')<>''sum''',
    'not rastro_private.bulk_mode(p_org,p_branch,p_payload->''meta''->>''mode'')'),
    'source.mode<>''sum''','not rastro_private.bulk_mode(p_org,p_branch,source.mode)');
  body:=pg_get_functiondef('public.rastro_tenant_context()'::regprocedure);
  if position('''scoped'',exists' in body)=0 then raise exception 'Contrato de contexto incompatible.'; end if;
  execute replace(body,'''scoped'',exists','''legacySet'',exists(select 1 from rastro_private.claremm_adoptions a where a.organization_id=o.id),''scoped'',exists');
end
$$;
revoke all on function rastro_private.adopt_claremm(uuid,text),rastro_private.bulk_mode(uuid,uuid,text)
  from public,anon,authenticated,rastro_queue_worker;
notify pgrst,'reload schema';
commit;
