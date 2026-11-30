-- Cierre de grants implícitos que seguían heredados desde el esquema relacional.
begin;
revoke all on function public.claremm_is_org_member(uuid),public.claremm_can_edit_org(uuid),
  public.claremm_image_path_organization(text) from public,anon,rastro_queue_worker;
grant execute on function public.claremm_is_org_member(uuid),public.claremm_can_edit_org(uuid),
  public.claremm_image_path_organization(text) to authenticated,service_role;
alter function public.claremm_image_path_organization(text) set search_path='';
alter function public.claremm_image_path_organization(text) security invoker;
notify pgrst,'reload schema';
commit;
