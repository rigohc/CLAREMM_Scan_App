CREATE INDEX CONCURRENTLY rastro_variants_size_product_idx
  ON public.product_variants (public.rastro_size_key(size), product_id);
