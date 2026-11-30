-- Piloto SaaS. Probar los planes de lectura antes de instalarlos en otra instancia.
begin;
create index if not exists rastro_products_active_brand_order
  on public.products(organization_id,marca,id) where activo;
create index if not exists rastro_tenant_scanner_branch
  on public.rastro_scan_photos(organization_id) where retired_at is null;

create or replace function public.rastro_tenant_summary(p_org uuid,p_branch uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' set statement_timeout='20s' as $$
declare output jsonb;
begin
  if not rastro_private.managed(p_org) or rastro_private.role(p_org,false) is null
    or (p_branch is not null and not rastro_private.branch_access(p_org,p_branch)) then
    raise exception 'Resumen fuera de alcance.' using errcode='42501';
  end if;
  with allowed as materialized (
    select b.id,b.name from public.branches b where b.organization_id=p_org and (p_branch is null or b.id=p_branch)
      and rastro_private.branch_access(p_org,b.id)
  ), stock as materialized (
    select l.branch_id,l.quantity,p.estilo,p.color,p.marca,v.id variant,v.size
    from allowed b join public.inventory_levels l on l.branch_id=b.id and l.quantity>0
      join public.product_variants v on v.id=l.variant_id join public.products p on p.id=v.product_id and p.organization_id=p_org and p.activo
  ), colors as materialized (
    select color,public.rastro_color_key(color) as key from (select distinct color from stock) c
  ), brands as materialized (
    select marca,public.rastro_normalize_key(coalesce(nullif(btrim(marca),''),'Sin marca')) key
    from (select distinct marca from stock) m
  ), brand_counts as (
    select min(coalesce(nullif(btrim(stock.marca),''),'Sin marca')) label,sum(quantity) value
    from stock join brands using(marca) group by brands.key
  ), brand_rank as (
    select *,row_number() over(order by value desc,label) number from brand_counts
  ), branch_counts as (
    select allowed.name label,coalesce(sum(quantity),0) value from allowed left join stock on stock.branch_id=allowed.id
    group by allowed.id,allowed.name
  ), counts as (
    select coalesce(sum(quantity),0) pairs,count(distinct nullif(public.rastro_ops_style(estilo),'')) styles,
      count(distinct case when public.rastro_ops_style(estilo)='' or colors.key='' or public.rastro_ops_size(size)=''
        then jsonb_build_array(variant) else jsonb_build_array(public.rastro_ops_style(estilo),colors.key,public.rastro_ops_size(size)) end) variants
    from stock join colors using(color)
  )
  select to_jsonb(counts)||jsonb_build_object('branches',coalesce((select jsonb_agg(to_jsonb(b) order by label) from branch_counts b),'[]'),
    'brands',coalesce((select jsonb_agg(jsonb_build_object('label',label,'value',value) order by pos) from (
      select label,value,number pos from brand_rank where number<=5
      union all select 'Otras marcas',sum(value),6 from brand_rank where number>5 having sum(value)>0
    ) q),'[]')) into output from counts;
  return output;
end
$$;

create or replace function public.rastro_tenant_branch_stock(p_org uuid,p_branch uuid,p_style text,p_after_product uuid,p_after_variant uuid)
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not rastro_private.managed(p_org) or not rastro_private.branch_access(p_org,p_branch) then
    raise exception 'Sucursal fuera de alcance.' using errcode='42501';
  end if;
  return query select jsonb_build_object('product',p.id,'variant',v.id,'style',p.estilo,'color',p.color,
    'size',v.size,'brand',p.marca,'pairs',l.quantity)
  from public.inventory_levels l join public.product_variants v on v.id=l.variant_id
    join public.products p on p.id=v.product_id and p.organization_id=p_org and p.activo
  where l.branch_id=p_branch and l.quantity>0
    and (p_style is null or public.rastro_style_key(p.estilo)=p_style)
    and (p_after_product is null or (p.id,v.id)>(p_after_product,p_after_variant))
  order by p.id,v.id limit 40;
end
$$;

revoke all on function public.rastro_tenant_summary(uuid,uuid),public.rastro_tenant_branch_stock(uuid,uuid,text,uuid,uuid) from public,anon;
grant execute on function public.rastro_tenant_summary(uuid,uuid),public.rastro_tenant_branch_stock(uuid,uuid,text,uuid,uuid) to authenticated;
grant usage on schema public to rastro_queue_worker;
notify pgrst,'reload schema';
commit;
