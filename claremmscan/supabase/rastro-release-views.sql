-- Reducir grants del Data API para vistas de inventario y SAZ.
begin;
revoke all on public.product_stock_by_branch,public.saz_registration_summary,public.saz_product_catalog
  from public,anon,rastro_queue_worker;
grant select on public.product_stock_by_branch,public.saz_registration_summary,public.saz_product_catalog
  to authenticated,service_role;
notify pgrst,'reload schema';
commit;
