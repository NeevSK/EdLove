-- ops.enrolment, who is in which grade class (docs/architecture/domains/ops/enrolment.md).
-- Written 2027-01-01 with the API operations that need it; not yet applied anywhere. Apply it
-- after 20270101270000_attendance_roll.sql (it uses is_school_leader from there), before
-- deploying an API that serves ops.enrolment. Safe to apply repeatedly.
--
-- Live (14 Dec dump): nothing writes student_grade_class_enrollments or
-- grade_class_teacher_assignments. Their write policies go through has_capacity_in_school, which
-- counts a bond whether it is active or ended, and the placement policy also lets any teacher
-- assigned to a class write places in it. bonds rows are readable only by their own person, so
-- a principal cannot see who the school's students and teachers are.

-- The grade class's school, whatever the caller may read.
CREATE OR REPLACE FUNCTION public.grade_class_school(p_grade_class_id uuid)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT school_id FROM public.grade_classes WHERE id = p_grade_class_id;
$$;

-- The people who hold (or held) a capacity in a school, for its leaders only: their account,
-- the name they go by and whether a bond of theirs there is active now.
CREATE OR REPLACE FUNCTION public.school_people(p_school_id uuid, p_capacity text)
RETURNS TABLE (person_id uuid, display_name text, active boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.is_school_leader(p_school_id) THEN
    RAISE EXCEPTION 'not a leader of this school' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT u.id,
           coalesce(nullif(u.display_name, ''), initcap(p_capacity))::text,
           bool_or(b.status = 'active')
      FROM public.bonds b
      JOIN public.users u ON u.id = b.user_id
     WHERE b.entity_type = 'SCHOOL'
       AND b.entity_id = p_school_id::text
       AND b.capacity = p_capacity
       AND u.deleted_at IS NULL
     GROUP BY u.id, u.display_name;
END;
$$;
REVOKE ALL ON FUNCTION public.school_people(uuid, text) FROM public;
GRANT EXECUTE ON FUNCTION public.school_people(uuid, text) TO authenticated;

-- Places: the school's leaders (with an active bond) write them, in the school's own classes.
-- Reads stay as they are: the student, and the members of the school.
DROP POLICY IF EXISTS "student_grade_class_enrollments_authorized_write" ON public.student_grade_class_enrollments;
DROP POLICY IF EXISTS "School leaders place students" ON public.student_grade_class_enrollments;
CREATE POLICY "School leaders place students" ON public.student_grade_class_enrollments
  FOR ALL TO authenticated
  USING (public.is_school_leader(school_id))
  WITH CHECK (
    public.is_school_leader(school_id)
    AND public.grade_class_school(grade_class_id) = school_id
  );

-- Teachers' assignments: the same leaders write them.
DROP POLICY IF EXISTS "grade_class_teacher_assignments_leader_write" ON public.grade_class_teacher_assignments;
DROP POLICY IF EXISTS "School leaders assign teachers" ON public.grade_class_teacher_assignments;
CREATE POLICY "School leaders assign teachers" ON public.grade_class_teacher_assignments
  FOR ALL TO authenticated
  USING (public.is_school_leader(public.grade_class_school(grade_class_id)))
  WITH CHECK (public.is_school_leader(public.grade_class_school(grade_class_id)));

-- A student holds one place in each cycle; a class has one homeroom teacher at a time.
CREATE UNIQUE INDEX IF NOT EXISTS student_grade_class_enrollments_one_place
  ON public.student_grade_class_enrollments (student_id, academic_cycle_id)
  WHERE status = 'active' AND is_primary;
CREATE UNIQUE INDEX IF NOT EXISTS grade_class_teacher_assignments_one_homeroom
  ON public.grade_class_teacher_assignments (grade_class_id)
  WHERE status = 'active' AND role = 'homeroom';
CREATE INDEX IF NOT EXISTS grade_class_teacher_assignments_class_idx
  ON public.grade_class_teacher_assignments (grade_class_id, status);
CREATE INDEX IF NOT EXISTS student_grade_class_enrollments_class_idx
  ON public.student_grade_class_enrollments (grade_class_id, status);
