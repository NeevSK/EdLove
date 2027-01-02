-- Found 1 Jan 2027 while bringing back the pre-6 November teacher functions: the app copied a
-- full snapshot of each teacher's private note and observation into teacher_insight_events,
-- and the live read policy "Teacher insight lifecycle private-aware read" lets every teacher and
-- principal whose active school matches read those snapshots. That breaks Neev's rule of
-- 31 Dec 2026: a personal note is readable only by its writer unless they explicitly share it.
-- Not yet applied anywhere. Safe to apply repeatedly.
--
-- The writer keeps their own history; nobody else reads it. Rows are not changed or deleted.

DROP POLICY IF EXISTS "Teacher insight lifecycle private-aware read" ON public.teacher_insight_events;
DROP POLICY IF EXISTS "Writers read their own insight history" ON public.teacher_insight_events;
CREATE POLICY "Writers read their own insight history" ON public.teacher_insight_events
  FOR SELECT TO authenticated
  USING (owner_id = public.get_my_id());
