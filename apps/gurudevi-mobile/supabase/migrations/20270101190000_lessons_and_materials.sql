-- learning.lessons (docs/architecture/domains/learning/lessons.md): a classroom's lessons and
-- materials. Written 2027-01-01 with the API operations that need it; not yet applied anywhere.
-- Apply it, after 20270101170000, before deploying an API that serves learning.lessons. Safe to
-- apply repeatedly.

-- A lesson ends when it is withdrawn, and a material when it is removed; both keep their rows.
ALTER TABLE public.lessons
  ADD COLUMN IF NOT EXISTS withdrawn_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS withdrawn_by UUID REFERENCES public.users(id) ON DELETE SET NULL;
ALTER TABLE public.lesson_materials
  ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS removed_by UUID REFERENCES public.users(id) ON DELETE SET NULL;

-- The live read policies join classrooms, which a student can't read, so a student saw no
-- lesson; and they showed drafts to anyone on the roll. They are replaced: the teacher keeps
-- the classroom's lessons and materials; a student with an active place, and the school's
-- principal, read published lessons that stand and the materials that go with them.
DROP POLICY IF EXISTS "Classroom members can view lessons" ON public.lessons;
DROP POLICY IF EXISTS "Teachers keep their classroom lessons" ON public.lessons;
CREATE POLICY "Teachers keep their classroom lessons"
  ON public.lessons FOR ALL TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.classrooms c
    WHERE c.id = lessons.classroom_id AND c.teacher_id = public.get_my_id()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.classrooms c
    WHERE c.id = lessons.classroom_id AND c.teacher_id = public.get_my_id()
  ));

DROP POLICY IF EXISTS "Students read published lessons" ON public.lessons;
CREATE POLICY "Students read published lessons"
  ON public.lessons FOR SELECT TO authenticated
  USING (published_at IS NOT NULL AND withdrawn_at IS NULL AND EXISTS (
    SELECT 1 FROM public.classroom_students cs
    WHERE cs.classroom_id = lessons.classroom_id
      AND cs.student_id = public.get_my_id() AND cs.status = 'active'
  ));

DROP POLICY IF EXISTS "School principals read published lessons" ON public.lessons;
CREATE POLICY "School principals read published lessons"
  ON public.lessons FOR SELECT TO authenticated
  USING (published_at IS NOT NULL AND withdrawn_at IS NULL AND EXISTS (
    SELECT 1 FROM public.classrooms c
    WHERE c.id = lessons.classroom_id
      AND c.school_id IS NOT NULL
      AND public.has_capacity_in_school('principal', c.school_id)
  ));

DROP POLICY IF EXISTS "Classroom members can view materials" ON public.lesson_materials;
DROP POLICY IF EXISTS "Teachers keep their classroom materials" ON public.lesson_materials;
CREATE POLICY "Teachers keep their classroom materials"
  ON public.lesson_materials FOR ALL TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.classrooms c
    WHERE c.id = lesson_materials.classroom_id AND c.teacher_id = public.get_my_id()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.classrooms c
    WHERE c.id = lesson_materials.classroom_id AND c.teacher_id = public.get_my_id()
  ));

-- A material is seen with its lesson (the lesson's own policy decides), or as the classroom's own.
DROP POLICY IF EXISTS "Students read standing materials" ON public.lesson_materials;
CREATE POLICY "Students read standing materials"
  ON public.lesson_materials FOR SELECT TO authenticated
  USING (removed_at IS NULL
    AND (lesson_id IS NULL OR EXISTS (SELECT 1 FROM public.lessons l WHERE l.id = lesson_materials.lesson_id))
    AND EXISTS (
      SELECT 1 FROM public.classroom_students cs
      WHERE cs.classroom_id = lesson_materials.classroom_id
        AND cs.student_id = public.get_my_id() AND cs.status = 'active'
    ));

DROP POLICY IF EXISTS "School principals read standing materials" ON public.lesson_materials;
CREATE POLICY "School principals read standing materials"
  ON public.lesson_materials FOR SELECT TO authenticated
  USING (removed_at IS NULL
    AND (lesson_id IS NULL OR EXISTS (SELECT 1 FROM public.lessons l WHERE l.id = lesson_materials.lesson_id))
    AND EXISTS (
      SELECT 1 FROM public.classrooms c
      WHERE c.id = lesson_materials.classroom_id
        AND c.school_id IS NOT NULL
        AND public.has_capacity_in_school('principal', c.school_id)
    ));
