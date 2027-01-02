-- learning.notes (docs/architecture/domains/learning/notes.md): a teacher's classroom notes, and
-- the shares that let others read them. Written 2027-01-01 with the API operations that need
-- it; not yet applied anywhere. Apply it, after 20270101190000, before deploying an API that
-- serves learning.notes. Safe to apply repeatedly.
--
-- Neev's rule (31 Dec 2026): a personal note is readable only by its writer unless they
-- explicitly share it; anything the school officially needs is asked for, never read from notes.

-- A note is never rewritten: a correction is a new note naming the one it corrects. The writer
-- may withdraw a note; its row is kept and nobody reads it any more.
ALTER TABLE public.classroom_notes
  ADD COLUMN IF NOT EXISTS corrects_note_id UUID REFERENCES public.classroom_notes(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS withdrawn_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS withdrawn_by UUID REFERENCES public.users(id) ON DELETE SET NULL;

-- A share is the writer's own choice, recorded on its own so it can be taken back. `public` is
-- the classroom (its teacher and the students with an active place), `internal` the school's
-- staff (its principal and teachers).
CREATE TABLE IF NOT EXISTS public.classroom_note_shares (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  note_id UUID NOT NULL REFERENCES public.classroom_notes(id) ON DELETE CASCADE,
  audience TEXT NOT NULL CHECK (audience IN ('internal', 'public')),
  shared_by UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  shared_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  withdrawn_at TIMESTAMPTZ,
  withdrawn_by UUID REFERENCES public.users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS classroom_note_shares_one_standing
  ON public.classroom_note_shares (note_id, audience) WHERE withdrawn_at IS NULL;

-- The live column stood for one share: a note its writer set to `class` was read by the
-- classroom. Each becomes a `public` share the writer gave when they last changed the note.
INSERT INTO public.classroom_note_shares (note_id, audience, shared_by, shared_at)
SELECT n.id, 'public', n.author_id, n.updated_at
  FROM public.classroom_notes n
 WHERE n.visibility = 'class'
ON CONFLICT DO NOTHING;

ALTER TABLE public.classroom_note_shares ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON public.classroom_note_shares TO authenticated;

-- Only the note's writer sees and changes its shares.
DROP POLICY IF EXISTS "Writers keep their note shares" ON public.classroom_note_shares;
CREATE POLICY "Writers keep their note shares"
  ON public.classroom_note_shares FOR ALL TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.classroom_notes n
    WHERE n.id = classroom_note_shares.note_id AND n.author_id = public.get_my_id()
  ))
  WITH CHECK (shared_by = public.get_my_id() AND EXISTS (
    SELECT 1 FROM public.classroom_notes n
    WHERE n.id = classroom_note_shares.note_id AND n.author_id = public.get_my_id()
  ));

-- Whether a standing share lets the caller read a note. Readers can't see share rows, so this
-- reads them as its owner; it answers only yes or no, for the caller alone.
CREATE OR REPLACE FUNCTION public.classroom_note_shared_with_me(p_note_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.classroom_note_shares s
      JOIN public.classroom_notes n ON n.id = s.note_id
      JOIN public.classrooms c ON c.id = n.classroom_id
     WHERE s.note_id = p_note_id
       AND s.withdrawn_at IS NULL
       AND n.withdrawn_at IS NULL
       AND (
         (s.audience = 'public' AND (
            c.teacher_id = public.get_my_id()
            OR EXISTS (
              SELECT 1 FROM public.classroom_students cs
               WHERE cs.classroom_id = c.id AND cs.student_id = public.get_my_id()
                 AND cs.status = 'active')))
         OR (s.audience = 'internal' AND c.school_id IS NOT NULL AND (
            public.has_capacity_in_school('principal', c.school_id)
            OR public.has_capacity_in_school('teacher', c.school_id)))
       )
  );
$$;
REVOKE ALL ON FUNCTION public.classroom_note_shared_with_me(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.classroom_note_shared_with_me(UUID) TO authenticated;

-- The live policy let the classroom read any note whose column said `class`, withdrawn or not.
-- Readers now follow the note's standing shares; the writer still reads their own
-- (classroom_notes_own_read).
DROP POLICY IF EXISTS "classroom_notes_class_read" ON public.classroom_notes;
DROP POLICY IF EXISTS "Readers follow a note's shares" ON public.classroom_notes;
CREATE POLICY "Readers follow a note's shares"
  ON public.classroom_notes FOR SELECT TO authenticated
  USING (public.classroom_note_shared_with_me(id));
