-- Fase 7.1. Contratos de sucursal sobre la Fase 7 instalada.
begin;

create or replace function rastro_private.branch_allows(p_org uuid,p_branch uuid,p_operation text)
returns boolean language sql stable set search_path='' as $$
  select rastro_private.branch_access(p_org,p_branch) and case
    when p_operation in ('stock','movements','report') then true
    when p_operation in ('capture','review','confirm','evidence','ocr','labels','import','reconcile') then
      coalesce(rastro_private.role(p_org,false) in ('admin','editor','operator'),false)
    else false end
$$;

create or replace function public.rastro_scan_can_access(p_org uuid,p_branch uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select rastro_private.branch_allows(p_org,p_branch,'capture')
$$;

create or replace function public.rastro_ops_access(p_org uuid,p_branch uuid,p_write boolean)
returns void language plpgsql stable security definer set search_path='' as $$
begin
  if p_branch is null then
    if p_write or rastro_private.role(p_org) is null then
      raise exception 'Selecciona una sucursal autorizada.' using errcode='42501';
    end if;
  elsif not rastro_private.branch_allows(p_org,p_branch,case when p_write then 'import' else 'stock' end) then
    raise exception 'Sucursal fuera de alcance.' using errcode='42501';
  end if;
end
$$;

create or replace function rastro_private.lock_branch_write(p_org uuid,p_branch uuid,p_operation text)
returns void language plpgsql set search_path='' as $$
begin
  if not rastro_private.branch_allows(p_org,p_branch,p_operation) then
    raise exception 'Operación fuera de la sucursal autorizada.' using errcode='42501';
  end if;
  if rastro_private.managed(p_org) then
    perform pg_advisory_xact_lock_shared(hashtextextended('TenantAdmin:'||p_org,0));
    if not rastro_private.branch_allows(p_org,p_branch,p_operation) then
      raise exception 'El permiso de la sucursal cambió.' using errcode='42501';
    end if;
  end if;
end
$$;

-- Preservar la lógica de dominio y exigir la versión exacta de cada contrato.
create function pg_temp.rastro_replace(signature regprocedure, previous text, replacement text)
returns void language plpgsql set search_path='' as $$
declare body text:=pg_get_functiondef(signature);
begin
  if previous='' or length(body)-length(replace(body,previous,''))<>length(previous) then
    raise exception 'Contrato incompatible: %',signature;
  end if;
  execute replace(body,previous,replacement);
end
$$;

alter function public.claremm_increase_stock(uuid,uuid,text,integer,text,text) set schema rastro_private;
select pg_temp.rastro_replace('rastro_private.claremm_increase_stock(uuid,uuid,text,integer,text,text)',
  'not public.claremm_can_edit_org(v_org)','not rastro_private.branch_allows(v_org,p_branch,''confirm'')');

-- Las empresas administradas solo incrementan por confirmación cloud y su recibo.
create or replace function public.claremm_increase_stock(
  p_product uuid,p_branch uuid,p_size text,p_quantity integer,p_reason text,p_event_key text
) returns table(variant_id uuid,size text,quantity integer)
language plpgsql security definer set search_path='' as $$
declare org uuid;
begin
  select b.organization_id into org from public.branches b where b.id=p_branch and b.active;
  if org is null or rastro_private.managed(org) or not public.claremm_can_edit_org(org) then
    raise exception 'Se requiere el flujo de confirmación vigente.' using errcode='42501';
  end if;
  return query select * from rastro_private.claremm_increase_stock(p_product,p_branch,p_size,p_quantity,p_reason,p_event_key);
end
$$;

select pg_temp.rastro_replace('public.rastro_confirm_scan_internal(jsonb,boolean)',
  'not public.claremm_can_edit_org(v_organization)',
  'not rastro_private.branch_allows(v_organization,v_branch,''confirm'')');
select pg_temp.rastro_replace('public.rastro_confirm_scan_internal(jsonb,boolean)',
  'perform public.claremm_increase_stock(v_product','perform rastro_private.claremm_increase_stock(v_product');
select pg_temp.rastro_replace('public.rastro_scan_save(text,integer,jsonb)',
  E'begin\n  if p_kind=',
  E'begin\n  perform rastro_private.lock_branch_write(org,(p_body->>''branch'')::uuid,''capture'');\n  if p_kind=');
select pg_temp.rastro_replace('public.rastro_scan_backed(uuid,uuid)',
  'if v_photo.backed_at is not null then return',
  E'perform rastro_private.lock_branch_write(p_org,v_photo.branch_id,''evidence'');\n  if v_photo.backed_at is not null then return');
select pg_temp.rastro_replace('public.rastro_scan_commit(uuid,uuid,integer)',
  'if v_row.receipt is not null then return',
  E'perform rastro_private.lock_branch_write(p_org,v_row.branch_id,''confirm'');\n  if v_row.receipt is not null then return');
select pg_temp.rastro_replace('public.rastro_scan_ocr_admit(uuid,uuid)',
  'if not public.rastro_scan_can_access(p_org,p_branch) then return false; end if;',
  E'if not public.rastro_scan_can_access(p_org,p_branch) then return false; end if;\n  perform rastro_private.lock_branch_write(p_org,p_branch,''ocr'');');

select pg_temp.rastro_replace('rastro_private.job_access(uuid,uuid,text,jsonb)',
  'role text:=rastro_private.role(p_org);','role text:=rastro_private.role(p_org,false);');
select pg_temp.rastro_replace('public.rastro_label_command(uuid,uuid,uuid,jsonb)',
  'if p_id is null or jsonb_typeof(p_command)',
  E'perform rastro_private.lock_branch_write(p_org,p_branch,''labels'');\n  if p_id is null or jsonb_typeof(p_command)');
select pg_temp.rastro_replace('public.rastro_ops_review(uuid,uuid,uuid,text)',
  'if coalesce(length(btrim(p_note)),0)',
  E'perform rastro_private.lock_branch_write(p_org,p_branch,''reconcile'');\n  if exists(select 1 from rastro_private.tenants t where t.organization_id=p_org and not t.saz) then\n    raise exception ''SAZ está desactivado.'' using errcode=''42501'';\n  end if;\n  if coalesce(length(btrim(p_note)),0)');
select pg_temp.rastro_replace('public.rastro_ops_movements(uuid,uuid,jsonb,timestamptz,uuid,integer)',
  'v_read_evidence := public.claremm_can_edit_org(p_org);',
  'v_read_evidence := case when p_branch is null then public.claremm_can_edit_org(p_org)
    else rastro_private.branch_allows(p_org,p_branch,''evidence'') end;');

-- Proyección empresarial para reconocer y etiquetar. Excluye notas y existencias.
create or replace function public.rastro_branch_catalog(p_org uuid,p_style text,p_ids uuid[] default null)
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not rastro_private.managed(p_org) or rastro_private.role(p_org,false) is null
    or not exists(select 1 from public.branches b where b.organization_id=p_org and rastro_private.branch_access(p_org,b.id)) then
    raise exception 'Catálogo fuera de alcance.' using errcode='42501';
  end if;
  if (p_style is null)=(p_ids is null) or length(p_style)>120 or cardinality(p_ids)>40 then
    raise exception 'Indica un estilo exacto o hasta 40 fichas.' using errcode='22023';
  end if;
  return query select jsonb_build_object('product',jsonb_build_object('id',p.id,'estilo',p.estilo,'color',p.color,
      'marca',p.marca,'linea',p.linea,'corrida',p.corrida,'precio',p.precio,'codigo_barras',p.codigo_barras),
    'runs',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'linea',c.linea,'talla_inicial',c.talla_inicial,
        'talla_final',c.talla_final,'incremento',c.incremento) order by e.orden,c.id)
      from public.estilo_corridas e join public.corridas c on c.id=e.corrida_id and c.organization_id=p_org and c.activa
      where e.organization_id=p_org and e.estilo_key=replace(public.rastro_style_key(p.estilo),'-','')),'[]'))
  from public.products p where p.organization_id=p_org and p.activo and
    ((p_style is not null and public.rastro_style_key(p.estilo)=p_style) or (p_ids is not null and p.id=any(p_ids)))
  order by p.id limit 41;
end
$$;

create or replace function public.rastro_tenant_member_branches(p_org uuid,p_actor uuid,p_role text,p_branches uuid[],p_whole boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('TenantAdmin:'||p_org,0));
  perform rastro_private.require_admin(p_org);
  if p_actor is null or p_actor=auth.uid() or p_whole is null or p_branches is null
    or coalesce(p_role,'') not in ('admin','editor','operator','viewer')
    or (p_whole and cardinality(p_branches)>0)
    or (not p_whole and (p_role='admin' or cardinality(p_branches)=0))
    or exists(select 1 from unnest(p_branches) item(id) where not exists(
      select 1 from public.branches b where b.organization_id=p_org and b.id=item.id and b.active
    )) then raise exception 'Membresía o alcance inválido.' using errcode='42501'; end if;
  update public.organization_members m set role=p_role where m.organization_id=p_org and m.user_id=p_actor;
  if not found then raise exception 'Membresía fuera de alcance.' using errcode='42501'; end if;
  delete from rastro_private.scopes s where s.organization_id=p_org and s.actor=p_actor;
  insert into rastro_private.scopes(organization_id,actor,branch_id)
    select distinct p_org,p_actor,id from unnest(p_branches) item(id);
  perform rastro_private.event(p_org,'tenant.member',jsonb_build_object('member',p_actor,'role',p_role,'branches',p_branches,'whole',p_whole));
end
$$;

select pg_temp.rastro_replace('public.rastro_tenant_details(uuid)',
  '''branch'',(select s.branch_id from rastro_private.scopes s where s.organization_id=p_org and s.actor=m.user_id limit 1)',
  '''branches'',array(select s.branch_id from rastro_private.scopes s where s.organization_id=p_org and s.actor=m.user_id order by s.branch_id)');

revoke all on function public.claremm_increase_stock(uuid,uuid,text,integer,text,text),
  public.rastro_branch_catalog(uuid,text,uuid[]),public.rastro_tenant_member_branches(uuid,uuid,text,uuid[],boolean)
  from public,anon,authenticated;
grant execute on function public.claremm_increase_stock(uuid,uuid,text,integer,text,text),
  public.rastro_branch_catalog(uuid,text,uuid[]),public.rastro_tenant_member_branches(uuid,uuid,text,uuid[],boolean) to authenticated;
revoke all on all functions in schema rastro_private from public,anon,authenticated,rastro_queue_worker;
notify pgrst,'reload schema';
commit;
