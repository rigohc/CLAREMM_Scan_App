begin;

-- Las políticas de products impiden usar el índice de estilo normalizado en modo invoker.
-- Comprueba el permiso del editor antes de consultar el grupo exacto por índice.
create or replace function public.rastro_review_photo_scope(p_org uuid, p_product uuid)
returns table (id uuid, estilo text, color text, corrida text, imagen text, updated_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
declare
  target_style text;
  target_color text;
begin
  if auth.uid() is null or coalesce(rastro_private.role(p_org),'') not in ('admin','editor') then
    raise exception 'Se requiere permiso de catálogo para consultar el alcance de la fotografía.' using errcode='42501';
  end if;

  select public.rastro_style_key(p.estilo), public.rastro_color_key(p.color)
    into target_style, target_color
  from public.products p where p.organization_id=p_org and p.id=p_product and p.activo;
  if not found then return; end if;

  return query select p.id,p.estilo,p.color,p.corrida,p.imagen,p.updated_at
  from public.products p where p.organization_id=p_org and p.activo
    and public.rastro_style_key(p.estilo)=target_style and public.rastro_color_key(p.color)=target_color
  order by p.id limit 121;
end
$$;
revoke all on function public.rastro_review_photo_scope(uuid,uuid) from public,anon;
grant execute on function public.rastro_review_photo_scope(uuid,uuid) to authenticated;

notify pgrst,'reload schema';
commit;
