-- principal_governance_events held snapshots of a principal's observations (their words) and of
-- the invite codes they made, and its read policy let every account whose active school matched
-- read them, students included. Nothing can write it as an account (no insert policy), so it is
-- empty; the principal's notes now live in their logbook (ops.staff, principal_notes), readable
-- only by the writer (Neev's rule on personal notes, 31 Dec 2026). This keeps any row written
-- later to the principal it is about. Not applied anywhere yet; safe to apply more than once.
DROP POLICY IF EXISTS "Principal governance same-school read" ON public.principal_governance_events;
DROP POLICY IF EXISTS "Principals read their own governance history" ON public.principal_governance_events;
CREATE POLICY "Principals read their own governance history" ON public.principal_governance_events
  FOR SELECT TO authenticated USING (principal_id = public.get_my_id());
