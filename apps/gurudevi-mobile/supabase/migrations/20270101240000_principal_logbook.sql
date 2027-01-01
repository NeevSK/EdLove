-- ops.staff (docs/architecture/domains/ops/staff.md): the principal's school logbook through the
-- API. Written 2027-01-01 with the operations that need it; not yet applied anywhere. Apply it,
-- after 20270101230000, before deploying an API that serves ops.staff. Safe to apply repeatedly.
--
-- The live table already keeps entries to their writer (principal_notes_* policies on
-- get_my_id()). This adds what the API keeps: a correction points at the entry it corrects, and
-- a withdrawn entry keeps its row. target_date is in migration 20260409113000, which the 14 Dec
-- schema dump does not show, so it is added again here if missing.

ALTER TABLE public.principal_notes
  ADD COLUMN IF NOT EXISTS target_date TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS corrects_note_id UUID REFERENCES public.principal_notes(id),
  ADD COLUMN IF NOT EXISTS withdrawn_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS withdrawn_by UUID REFERENCES public.users(id);

CREATE INDEX IF NOT EXISTS idx_principal_notes_author_school
  ON public.principal_notes (author_id, school_id, created_at DESC)
  WHERE withdrawn_at IS NULL;

-- The writer alone, as before, now with the check on the row they write too.
DROP POLICY IF EXISTS "principal_notes_update" ON public.principal_notes;
CREATE POLICY "principal_notes_update" ON public.principal_notes FOR UPDATE TO authenticated
  USING (author_id = public.get_my_id()) WITH CHECK (author_id = public.get_my_id());
