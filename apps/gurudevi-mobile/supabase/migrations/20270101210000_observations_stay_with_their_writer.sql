-- learning.relations, its moments (docs/architecture/domains/learning/relations.md): what a
-- teacher noticed about one student, stored in student_observations. Written 2027-01-01 with the API operations that need it; not yet
-- applied anywhere. Apply it, after 20270101200000, before deploying an API that serves
-- learning.relations. Safe to apply repeatedly.
--
-- Neev's rule (31 Dec 2026): a personal note is readable only by its writer unless they
-- explicitly share it; anything the school officially needs is asked for, never read from
-- notes. The live policies broke it: any teacher who had the student in any classroom read
-- every observation about them, private ones too, and the school's principal read them all.

-- The writer may withdraw an observation; its row is kept and nobody else reads it.
ALTER TABLE public.student_observations
  ADD COLUMN IF NOT EXISTS withdrawn_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS withdrawn_by UUID REFERENCES public.users(id) ON DELETE SET NULL;

DROP POLICY IF EXISTS "Current teachers can view historical observations" ON public.student_observations;
DROP POLICY IF EXISTS "Principals can view all observations in their school" ON public.student_observations;

-- A teacher with the student on an active place reads what other teachers handed over.
DROP POLICY IF EXISTS "Teachers read handed-over observations" ON public.student_observations;
CREATE POLICY "Teachers read handed-over observations"
  ON public.student_observations FOR SELECT TO authenticated
  USING (
    visibility = 'handover_visible' AND withdrawn_at IS NULL AND student_id IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.classroom_students cs
        JOIN public.classrooms c ON c.id = cs.classroom_id
       WHERE cs.student_id = student_observations.student_id AND cs.status = 'active'
         AND c.teacher_id = public.get_my_id()
    )
  );

-- The student reads what was shown to them, while it stands.
DROP POLICY IF EXISTS "Students can view their own visible observations" ON public.student_observations;
CREATE POLICY "Students can view their own visible observations"
  ON public.student_observations FOR SELECT TO authenticated
  USING (
    public.get_my_id() = student_id AND visibility = 'student_visible' AND withdrawn_at IS NULL
  );
