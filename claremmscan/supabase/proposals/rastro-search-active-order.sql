CREATE INDEX CONCURRENTLY rastro_products_active_style_page_idx
  ON public.products (organization_id, estilo, id) WHERE activo;
