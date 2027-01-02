-- identity.preferences (docs/architecture/domains/platform/preferences.md): a person saves and
-- forgets the arrangement of their own floors. Live, user_workspace_layouts had RLS with a read
-- policy only, so no save from the app ever landed; the live revision trigger
-- (bump_user_workspace_layout_revision) keeps counting saves. Only the person's own rows.
-- Not applied to any database by this change.

DROP POLICY IF EXISTS "Users save own workspace layouts" ON public.user_workspace_layouts;
CREATE POLICY "Users save own workspace layouts"
  ON public.user_workspace_layouts FOR INSERT TO authenticated
  WITH CHECK (user_id = public.get_my_id());

DROP POLICY IF EXISTS "Users change own workspace layouts" ON public.user_workspace_layouts;
CREATE POLICY "Users change own workspace layouts"
  ON public.user_workspace_layouts FOR UPDATE TO authenticated
  USING (user_id = public.get_my_id())
  WITH CHECK (user_id = public.get_my_id());

DROP POLICY IF EXISTS "Users forget own workspace layouts" ON public.user_workspace_layouts;
CREATE POLICY "Users forget own workspace layouts"
  ON public.user_workspace_layouts FOR DELETE TO authenticated
  USING (user_id = public.get_my_id());

GRANT SELECT, INSERT, DELETE ON TABLE public.user_workspace_layouts TO authenticated;

-- The revision is the trigger's, and the row's owner and key are fixed: a person's change
-- reaches only the arrangement itself.
REVOKE UPDATE ON TABLE public.user_workspace_layouts FROM authenticated;
GRANT UPDATE (order_json, hidden_json, pinned_json, zone_by_surface_jsonb, surface_metadata_jsonb,
  is_default, layout_version, last_operation_id) ON TABLE public.user_workspace_layouts TO authenticated;
