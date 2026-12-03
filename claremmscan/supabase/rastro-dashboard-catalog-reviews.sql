set local lock_timeout = '5s';

create index if not exists products_catalog_review_idx
  on public.products (organization_id, id)
  where activo and descripcion like '%CLAREMM_REVIEW:%';

create or replace function public.rastro_catalog_review_rows(p_org uuid)
returns table (id uuid, descripcion text)
language sql stable security invoker set search_path = ''
as $$
  select p.id, p.descripcion
  from public.products p
  where p.organization_id = p_org and p.activo and p.descripcion like '%CLAREMM_REVIEW:%'
$$;

revoke all on function public.rastro_catalog_review_rows(uuid) from public, anon;
grant execute on function public.rastro_catalog_review_rows(uuid) to authenticated;
notify pgrst, 'reload schema';
