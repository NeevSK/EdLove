-- community.posts missions (docs/architecture/domains/community/posts.md): a school's shared
-- intentions ("sacred missions", public.sanctuary_manifestos) and the endorsements of the people
-- who stand behind them (public.manifesto_endorsements). Not applied anywhere yet; safe to apply
-- more than once. Uses holds_school_bond() from 20270101290000_community_groups.sql and
-- is_school_principal() from 20270101320000_community_notices.sql.
--
-- What the live policies left open:
--   * "Users can endorse manifestos in their school" was FOR ALL with no WITH CHECK, so anyone
--     whose school matched could endorse under anyone's name, rewrite or delete anyone's
--     endorsement.
--   * Both read policies went through get_my_active_school_id(), which knows only teacher and
--     principal profiles: students saw no missions at all.
--   * Everyone at the school could read everyone's commitment words.
--   * Nothing let anyone start a mission (the old server wrote as the service).

-- Missions: read by anyone holding an active bond with the school; started by its principal.
DROP POLICY IF EXISTS "Users can view manifestos in their school" ON public.sanctuary_manifestos;
DROP POLICY IF EXISTS "People at the school read its missions" ON public.sanctuary_manifestos;
CREATE POLICY "People at the school read its missions" ON public.sanctuary_manifestos
  FOR SELECT TO authenticated
  USING (public.holds_school_bond(school_id));

DROP POLICY IF EXISTS "The principal starts missions" ON public.sanctuary_manifestos;
CREATE POLICY "The principal starts missions" ON public.sanctuary_manifestos
  FOR INSERT TO authenticated
  WITH CHECK (creator_id = public.get_my_id() AND public.is_school_principal(school_id));
REVOKE UPDATE, DELETE ON TABLE public.sanctuary_manifestos FROM authenticated;

-- Endorsements: each person's own. Counts come through mission_endorsement_counts(), so nobody
-- reads another person's words.
DROP POLICY IF EXISTS "Users can endorse manifestos in their school" ON public.manifesto_endorsements;
DROP POLICY IF EXISTS "Users can view endorsements in their school" ON public.manifesto_endorsements;
DROP POLICY IF EXISTS "People read their own endorsements" ON public.manifesto_endorsements;
CREATE POLICY "People read their own endorsements" ON public.manifesto_endorsements
  FOR SELECT TO authenticated
  USING (user_id = public.get_my_id());
DROP POLICY IF EXISTS "People endorse missions of their school" ON public.manifesto_endorsements;
CREATE POLICY "People endorse missions of their school" ON public.manifesto_endorsements
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = public.get_my_id()
    AND EXISTS (SELECT 1 FROM public.sanctuary_manifestos m
                 WHERE m.id = manifesto_endorsements.manifesto_id AND public.holds_school_bond(m.school_id))
  );
DROP POLICY IF EXISTS "People change their own endorsement" ON public.manifesto_endorsements;
CREATE POLICY "People change their own endorsement" ON public.manifesto_endorsements
  FOR UPDATE TO authenticated
  USING (user_id = public.get_my_id())
  WITH CHECK (user_id = public.get_my_id());
DROP POLICY IF EXISTS "People take back their own endorsement" ON public.manifesto_endorsements;
CREATE POLICY "People take back their own endorsement" ON public.manifesto_endorsements
  FOR DELETE TO authenticated
  USING (user_id = public.get_my_id());
REVOKE UPDATE ON TABLE public.manifesto_endorsements FROM authenticated;
GRANT UPDATE (commitment_text) ON TABLE public.manifesto_endorsements TO authenticated;

-- How many stand behind each mission of a school the caller is at.
CREATE OR REPLACE FUNCTION public.mission_endorsement_counts(p_school uuid)
RETURNS TABLE (mission_id uuid, endorsements integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $f$
  SELECT m.id, count(e.id)::int
    FROM public.sanctuary_manifestos m
    LEFT JOIN public.manifesto_endorsements e ON e.manifesto_id = m.id
   WHERE m.school_id = p_school AND public.holds_school_bond(p_school)
   GROUP BY m.id;
$f$;
REVOKE ALL ON FUNCTION public.mission_endorsement_counts(uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.mission_endorsement_counts(uuid) TO authenticated;

CREATE INDEX IF NOT EXISTS sanctuary_manifestos_school_created_idx
  ON public.sanctuary_manifestos (school_id, created_at DESC);
