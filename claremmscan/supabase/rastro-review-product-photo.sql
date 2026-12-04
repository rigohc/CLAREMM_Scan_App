begin;

-- Alcance de solo lectura para la vista previa. Respeta las políticas de products.
create function public.rastro_review_photo_scope(p_org uuid, p_product uuid)
returns table (id uuid, estilo text, color text, corrida text, imagen text, updated_at timestamptz)
language sql stable security invoker set search_path='' as $$
  select p.id,p.estilo,p.color,p.corrida,p.imagen,p.updated_at
  from public.products anchor
  join public.products p on p.organization_id=anchor.organization_id and p.activo
    and public.rastro_style_key(p.estilo)=public.rastro_style_key(anchor.estilo)
    and public.rastro_color_key(p.color)=public.rastro_color_key(anchor.color)
  where anchor.organization_id=p_org and anchor.id=p_product and anchor.activo
  order by p.id limit 121
$$;
revoke all on function public.rastro_review_photo_scope(uuid,uuid) from public,anon;
grant execute on function public.rastro_review_photo_scope(uuid,uuid) to authenticated;

-- El modo nuevo conserva Storage, permisos, confirmación, revisión de fichas y comprobante.
do $$
declare
  definition text := pg_get_functiondef('rastro_private.rastro_apply_catalog_command(uuid,jsonb)'::regprocedure);
  prior text := 'and ((anchor.product_type<>''calzado'' and p.id=anchor.id) or (anchor.product_type=''calzado'' and p.product_type=''calzado'' and public.rastro_style_key(p.estilo) = style and public.rastro_color_key(p.color) = color_key));';
  shared_scope text := $scope$and public.rastro_style_key(p.estilo) = style and public.rastro_color_key(p.color) = color_key
      and (p_intent->>'imageScope'='style-color' or (anchor.product_type<>'calzado' and p.id=anchor.id)
        or (anchor.product_type='calzado' and p.product_type='calzado'));$scope$;
begin
  if length(definition)-length(replace(definition,prior,'')) <> length(prior) then
    raise exception 'El contrato de fotografía no coincide con la versión esperada.';
  end if;
  execute replace(definition,prior,shared_scope);
end $$;

notify pgrst,'reload schema';
commit;
