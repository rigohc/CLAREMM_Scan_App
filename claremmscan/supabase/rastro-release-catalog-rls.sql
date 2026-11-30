-- Las políticas permisivas de pilotos anteriores no pueden ampliar el alcance administrado.
begin;
create policy rastro_catalog_read_scope on public.products as restrictive for select to authenticated
using (organization_id in (
  select m.organization_id from public.organization_members m
  where m.user_id=(select auth.uid()) and public.claremm_is_org_member(m.organization_id)
));
notify pgrst,'reload schema';
commit;
