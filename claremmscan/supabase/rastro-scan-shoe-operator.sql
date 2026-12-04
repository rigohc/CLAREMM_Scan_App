begin;

-- La recepción de calzado puede definir la corrida faltante dentro del mismo comando
-- auditado que crea/reutiliza la ficha. No concede edición general de catálogo.
do $$
declare
  definition text := pg_get_functiondef('public.rastro_scan_create_shoe(uuid,uuid,jsonb,jsonb)'::regprocedure);
  previous text := 'coalesce(rastro_private.role(p_org),'''') not in (''admin'',''editor'')';
  replacement text := 'coalesce(rastro_private.role(p_org,false),'''') not in (''admin'',''editor'',''operator'')';
begin
  if length(definition)-length(replace(definition,previous,'')) <> length(previous) then
    raise exception 'El contrato de alta de calzado no coincide con la versión esperada.';
  end if;
  execute replace(definition,previous,replacement);
end $$;

notify pgrst,'reload schema';
commit;
