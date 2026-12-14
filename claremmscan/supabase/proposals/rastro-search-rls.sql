BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER POLICY products_select ON public.products USING (
  organization_id IN (SELECT m.organization_id FROM public.organization_members m
    WHERE m.user_id = (SELECT auth.uid()) AND public.claremm_is_org_member(m.organization_id))
);
ALTER POLICY products_write ON public.products USING (
  organization_id IN (SELECT m.organization_id FROM public.organization_members m
    WHERE m.user_id = (SELECT auth.uid()) AND public.claremm_can_edit_org(m.organization_id))
);
ALTER POLICY variants_select ON public.product_variants USING (
  EXISTS (SELECT 1 FROM public.products p WHERE p.id = product_id AND
    p.organization_id IN (SELECT m.organization_id FROM public.organization_members m
      WHERE m.user_id = (SELECT auth.uid()) AND public.claremm_is_org_member(m.organization_id)))
);
ALTER POLICY variants_write ON public.product_variants USING (
  EXISTS (SELECT 1 FROM public.products p WHERE p.id = product_id AND
    p.organization_id IN (SELECT m.organization_id FROM public.organization_members m
      WHERE m.user_id = (SELECT auth.uid()) AND public.claremm_can_edit_org(m.organization_id)))
);
ALTER POLICY levels_select ON public.inventory_levels USING (
  branch_id IN (SELECT b.id FROM public.branches b
    WHERE public.claremm_is_org_member(b.organization_id))
);
ALTER POLICY levels_write ON public.inventory_levels USING (
  branch_id IN (SELECT b.id FROM public.branches b
    WHERE public.claremm_can_edit_org(b.organization_id))
);

COMMIT;
