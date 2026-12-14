BEGIN;
SET LOCAL lock_timeout = '3s';

CREATE FUNCTION public.rastro_inventory_size_page(
  p_org uuid, p_branch uuid, p_sizes text[], p_after_style text,
  p_after_id uuid, p_limit integer, p_offset integer
) RETURNS TABLE (id uuid, estilo text)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF NOT public.claremm_is_org_member(p_org) OR
    (p_branch IS NOT NULL AND NOT public.rastro_physical_readable(p_org,p_branch)) THEN
    RAISE EXCEPTION 'Inventario fuera del alcance de lectura.' USING ERRCODE = '42501';
  END IF;
  IF coalesce(cardinality(p_sizes),0) NOT BETWEEN 1 AND 12 OR
    EXISTS (SELECT 1 FROM unnest(p_sizes) AS u(value) WHERE value IS NULL OR length(value) NOT BETWEEN 1 AND 24) OR
    (p_after_style IS NULL) <> (p_after_id IS NULL) OR
    coalesce(p_limit,0) NOT BETWEEN 1 AND 101 OR coalesce(p_offset,-1) NOT BETWEEN 0 AND 1000000 THEN
    RAISE EXCEPTION 'Parámetros de búsqueda de talla inválidos.' USING ERRCODE = '22023';
  END IF;

  IF p_branch IS NULL THEN
    RETURN QUERY
      WITH matched AS MATERIALIZED (
        SELECT DISTINCT v.product_id FROM public.product_variants v WHERE v.size = ANY (p_sizes)
      )
      SELECT p.id,p.estilo FROM matched m JOIN public.products p ON p.id=m.product_id
      WHERE p.organization_id=p_org AND p.activo AND
        (p_after_style IS NULL OR (p.estilo,p.id) > (p_after_style,p_after_id))
      ORDER BY p.estilo,p.id OFFSET p_offset LIMIT p_limit;
  ELSE
    RETURN QUERY
      WITH stock AS MATERIALIZED (
        SELECT l.variant_id FROM public.inventory_levels l WHERE l.branch_id=p_branch AND l.quantity>0
      ), matched AS MATERIALIZED (
        SELECT DISTINCT v.product_id FROM stock s
        JOIN public.product_variants v ON v.id=s.variant_id WHERE v.size = ANY (p_sizes)
      )
      SELECT p.id,p.estilo FROM matched m JOIN public.products p ON p.id=m.product_id
      WHERE p.organization_id=p_org AND p.activo AND
        (p_after_style IS NULL OR (p.estilo,p.id) > (p_after_style,p_after_id))
      ORDER BY p.estilo,p.id OFFSET p_offset LIMIT p_limit;
  END IF;
END
$$;

REVOKE ALL ON FUNCTION public.rastro_inventory_size_page(uuid,uuid,text[],text,uuid,integer,integer)
  FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.rastro_inventory_size_page(uuid,uuid,text[],text,uuid,integer,integer)
  TO authenticated;

COMMIT;
