-- learning.grading (docs/architecture/domains/learning/grading.md): marks on a classroom's
-- assignments, and what a principal may read. Written 2027-01-01 with the API operations that
-- need it; not yet applied anywhere. Apply it, after 20261231100000, before deploying an API that
-- serves learning.grading, or a principal's learning.assignments list and get. Safe to apply
-- repeatedly.

-- A letter grade and GPA are worked out from the school's scale when they are read (the card's
-- working default), so a new mark leaves them empty.
ALTER TABLE public.student_grades
  ALTER COLUMN grade DROP NOT NULL,
  ALTER COLUMN gpa DROP NOT NULL,
  -- A withdrawal keeps the row: deleted_at says when, these say who and why.
  ADD COLUMN IF NOT EXISTS withdrawn_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS withdrawal_reason TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.student_grades'::regclass
      AND conname = 'student_grades_publication_state_check'
  ) THEN
    ALTER TABLE public.student_grades
      ADD CONSTRAINT student_grades_publication_state_check
      CHECK (publication_state IN ('draft', 'published'));
  END IF;
END $$;

-- One standing mark per student per assignment; a correction withdraws the old one first.
CREATE UNIQUE INDEX IF NOT EXISTS student_grades_one_standing_mark
  ON public.student_grades (assignment_id, student_id)
  WHERE deleted_at IS NULL AND assignment_id IS NOT NULL;

-- A principal of the classroom's school reads its classrooms, rolls and assignments, and its published
-- marks, and may withdraw a published mark. Drafts stay with the classroom's teachers.
DROP POLICY IF EXISTS "School principals read classrooms" ON public.classrooms;
CREATE POLICY "School principals read classrooms"
  ON public.classrooms FOR SELECT TO authenticated
  USING (school_id IS NOT NULL AND public.has_capacity_in_school('principal', school_id));

DROP POLICY IF EXISTS "School principals read rolls" ON public.classroom_students;
CREATE POLICY "School principals read rolls"
  ON public.classroom_students FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.classrooms c
    WHERE c.id = classroom_students.classroom_id
      AND c.school_id IS NOT NULL
      AND public.has_capacity_in_school('principal', c.school_id)
  ));

DROP POLICY IF EXISTS "School principals read assignments" ON public.assignments;
CREATE POLICY "School principals read assignments"
  ON public.assignments FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.classrooms c
    WHERE c.id = assignments.classroom_id
      AND c.school_id IS NOT NULL
      AND public.has_capacity_in_school('principal', c.school_id)
  ));

DROP POLICY IF EXISTS "School principals read published marks" ON public.student_grades;
CREATE POLICY "School principals read published marks"
  ON public.student_grades FOR SELECT TO authenticated
  USING (publication_state = 'published' AND EXISTS (
    SELECT 1 FROM public.classrooms c
    WHERE c.id = student_grades.classroom_id
      AND c.school_id IS NOT NULL
      AND public.has_capacity_in_school('principal', c.school_id)
  ));

DROP POLICY IF EXISTS "School principals withdraw published marks" ON public.student_grades;
CREATE POLICY "School principals withdraw published marks"
  ON public.student_grades FOR UPDATE TO authenticated
  USING (publication_state = 'published' AND deleted_at IS NULL AND EXISTS (
    SELECT 1 FROM public.classrooms c
    WHERE c.id = student_grades.classroom_id
      AND c.school_id IS NOT NULL
      AND public.has_capacity_in_school('principal', c.school_id)
  ))
  WITH CHECK (publication_state = 'published' AND deleted_at IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.classrooms c
    WHERE c.id = student_grades.classroom_id
      AND c.school_id IS NOT NULL
      AND public.has_capacity_in_school('principal', c.school_id)
  ));
