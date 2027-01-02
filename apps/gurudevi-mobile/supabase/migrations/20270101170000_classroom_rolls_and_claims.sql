-- learning.classrooms (docs/architecture/domains/learning/classrooms.md): a classroom's roll and
-- how a student claims a place on it. Written 2027-01-01 with the API operations that need it;
-- not yet applied anywhere. Apply it, after 20261028030000 and 20270101090000, before deploying an
-- API that serves learning.classrooms. Safe to apply repeatedly.

-- A closed classroom says when it closed (the ontology's rule for an ended Classroom).
ALTER TABLE public.classrooms ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ;
UPDATE public.classrooms SET closed_at = updated_at WHERE is_archived AND closed_at IS NULL;

-- A place on the roll ends (status 'left', as packages/core/src/types/Classroom.ts has it)
-- instead of being deleted, so its history stays.
ALTER TABLE public.classroom_students
  ADD COLUMN IF NOT EXISTS ended_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS ended_by UUID REFERENCES public.users(id) ON DELETE SET NULL;

-- One active place per student per classroom.
CREATE UNIQUE INDEX IF NOT EXISTS classroom_students_one_active_place
  ON public.classroom_students (classroom_id, student_id)
  WHERE status = 'active' AND student_id IS NOT NULL;

-- "Classroom members can view student list" reads classroom_students inside its own policy, so
-- Postgres refuses every read of the roll as an account ("infinite recursion detected in
-- policy"). It is replaced by two that don't recurse: the classroom's teacher reads its roll,
-- and a student reads their own places. (A school's principal reads it through
-- 20270101090000.) Seeing classmates' names needs a reader that doesn't recurse either; it is
-- not offered yet.
DROP POLICY IF EXISTS "Classroom members can view student list" ON public.classroom_students;
DROP POLICY IF EXISTS "Teachers read their classroom rolls" ON public.classroom_students;
CREATE POLICY "Teachers read their classroom rolls"
  ON public.classroom_students FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.classrooms c
    WHERE c.id = classroom_students.classroom_id AND c.teacher_id = public.get_my_id()
  ));
DROP POLICY IF EXISTS "Students read their own places" ON public.classroom_students;
CREATE POLICY "Students read their own places"
  ON public.classroom_students FOR SELECT TO authenticated
  USING (student_id = public.get_my_id());

-- The classroom's teacher keeps its roll. Removing a place is an update to status 'left',
-- never a delete.
DROP POLICY IF EXISTS "Teachers add to their classroom rolls" ON public.classroom_students;
CREATE POLICY "Teachers add to their classroom rolls"
  ON public.classroom_students FOR INSERT TO authenticated
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.classrooms c
    WHERE c.id = classroom_students.classroom_id AND c.teacher_id = public.get_my_id()
  ));

DROP POLICY IF EXISTS "Teachers keep their classroom rolls" ON public.classroom_students;
CREATE POLICY "Teachers keep their classroom rolls"
  ON public.classroom_students FOR UPDATE TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.classrooms c
    WHERE c.id = classroom_students.classroom_id AND c.teacher_id = public.get_my_id()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.classrooms c
    WHERE c.id = classroom_students.classroom_id AND c.teacher_id = public.get_my_id()
  ));

-- A principal runs the school's classrooms and their grading settings (20270101090000 already
-- lets them read the classrooms and rolls).
DROP POLICY IF EXISTS "School principals run classrooms" ON public.classrooms;
CREATE POLICY "School principals run classrooms"
  ON public.classrooms FOR UPDATE TO authenticated
  USING (school_id IS NOT NULL AND public.has_capacity_in_school('principal', school_id))
  WITH CHECK (school_id IS NOT NULL AND public.has_capacity_in_school('principal', school_id));

DROP POLICY IF EXISTS "School principals open classrooms" ON public.classrooms;
CREATE POLICY "School principals open classrooms"
  ON public.classrooms FOR INSERT TO authenticated
  WITH CHECK (school_id IS NOT NULL AND public.has_capacity_in_school('principal', school_id));

DROP POLICY IF EXISTS "School principals set grading" ON public.classroom_grading_settings;
CREATE POLICY "School principals set grading"
  ON public.classroom_grading_settings FOR ALL TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.classrooms c
    WHERE c.id = classroom_grading_settings.classroom_id
      AND c.school_id IS NOT NULL
      AND public.has_capacity_in_school('principal', c.school_id)
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.classrooms c
    WHERE c.id = classroom_grading_settings.classroom_id
      AND c.school_id IS NOT NULL
      AND public.has_capacity_in_school('principal', c.school_id)
  ));

-- The one way to claim a place: a desk pass, or the place's own invite code (the older claim,
-- which wrote classroom_students directly from the app, is folded in here). Before, the caller
-- could name any account to claim for; now a claim is only ever for the caller, it skips closed
-- classrooms and ended places, and it refuses a second active place in the same classroom.
CREATE OR REPLACE FUNCTION public.claim_student_profile(
  p_claim_code TEXT,
  p_claiming_user_id UUID DEFAULT public.get_my_id()
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pass RECORD;
  v_student RECORD;
  v_caller UUID := public.get_my_id();
  v_code TEXT := UPPER(TRIM(p_claim_code));
  v_place UUID;
  v_row JSONB;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_claiming_user_id IS DISTINCT FROM v_caller THEN
    RAISE EXCEPTION 'A place is claimed only for oneself' USING ERRCODE = '42501';
  END IF;

  SELECT p.* INTO v_pass
  FROM public.classroom_desk_passes p
  JOIN public.classrooms c ON c.id = p.classroom_id
  WHERE UPPER(p.pass_code) = v_code
    AND p.status = 'active'
    AND (p.expires_at IS NULL OR p.expires_at > NOW())
    AND c.is_archived = false AND c.deleted_at IS NULL
  FOR UPDATE OF p;

  IF FOUND THEN
    IF EXISTS (SELECT 1 FROM public.classroom_students
               WHERE classroom_id = v_pass.classroom_id AND student_id = v_caller
                 AND status = 'active') THEN
      RAISE EXCEPTION 'Already on this roll' USING ERRCODE = '23505';
    END IF;
    IF v_pass.classroom_student_id IS NOT NULL THEN
      UPDATE public.classroom_students
      SET student_id = v_caller, claimed_at = NOW()
      WHERE id = v_pass.classroom_student_id AND student_id IS NULL AND status = 'active'
      RETURNING id INTO v_place;
      IF v_place IS NULL THEN
        RAISE EXCEPTION 'Invalid or already claimed code' USING ERRCODE = 'P0002';
      END IF;
    ELSE
      INSERT INTO public.classroom_students (classroom_id, student_id, roll_number, claimed_at, status)
      VALUES (v_pass.classroom_id, v_caller, v_pass.roll_number, NOW(), 'active')
      RETURNING id INTO v_place;
    END IF;
    UPDATE public.classroom_desk_passes
    SET status = 'claimed', claimed_by = v_caller, claimed_at = NOW()
    WHERE id = v_pass.id;
    SELECT to_jsonb(cs) INTO v_row FROM public.classroom_students cs WHERE cs.id = v_place;
    RETURN jsonb_build_object('success', true, 'claim_type', 'DESK_PASS',
      'classroom_id', v_pass.classroom_id, 'place_id', v_place, 'claimed_at', NOW(),
      'place', v_row);
  END IF;

  SELECT cs.* INTO v_student
  FROM public.classroom_students cs
  JOIN public.classrooms c ON c.id = cs.classroom_id
  WHERE UPPER(cs.invite_code) = v_code
    AND cs.student_id IS NULL
    AND cs.status = 'active'
    AND c.is_archived = false AND c.deleted_at IS NULL
  FOR UPDATE OF cs;

  IF FOUND THEN
    IF EXISTS (SELECT 1 FROM public.classroom_students
               WHERE classroom_id = v_student.classroom_id AND student_id = v_caller
                 AND status = 'active') THEN
      RAISE EXCEPTION 'Already on this roll' USING ERRCODE = '23505';
    END IF;
    UPDATE public.classroom_students
    SET student_id = v_caller, claimed_at = NOW()
    WHERE id = v_student.id;
    SELECT to_jsonb(cs) INTO v_row FROM public.classroom_students cs WHERE cs.id = v_student.id;
    RETURN jsonb_build_object('success', true, 'claim_type', 'STUDENT_INVITE',
      'classroom_id', v_student.classroom_id, 'place_id', v_student.id, 'claimed_at', NOW(),
      'place', v_row);
  END IF;

  RAISE EXCEPTION 'Invalid or already claimed code' USING ERRCODE = 'P0002';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_student_profile(TEXT, UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.claim_student_profile(TEXT, UUID) TO authenticated, service_role;
