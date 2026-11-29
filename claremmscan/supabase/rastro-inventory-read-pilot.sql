-- Piloto de lectura. Aplicar solo en el Supabase aislado de Rastro.
-- Requiere relational-schema.sql. Las escrituras conservan su predicado original.
begin;

alter policy products_select on public.products to authenticated using (
  organization_id in (
    select m.organization_id from public.organization_members m
    where m.user_id = (select auth.uid())
  )
);

drop policy if exists products_write on public.products;
drop policy if exists rastro_products_insert on public.products;
drop policy if exists rastro_products_update on public.products;
drop policy if exists rastro_products_delete on public.products;

create policy rastro_products_insert on public.products for insert to authenticated
with check (public.claremm_can_edit_org(organization_id));
create policy rastro_products_update on public.products for update to authenticated
using (public.claremm_can_edit_org(organization_id))
with check (public.claremm_can_edit_org(organization_id));
create policy rastro_products_delete on public.products for delete to authenticated
using (public.claremm_can_edit_org(organization_id));

commit;
