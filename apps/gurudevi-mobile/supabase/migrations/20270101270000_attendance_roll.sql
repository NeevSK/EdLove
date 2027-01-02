-- ops.attendance, the daily roll (docs/architecture/domains/ops/attendance.md).
-- Written 2027-01-01 with the API operations that need it; not yet applied anywhere. Apply it
-- before deploying an API that serves ops.attendance. Safe to apply repeatedly.
--
-- Live (14 Dec dump): daily_attendance lets any member of the school read every child's marks
-- (academic_lifecycle_is_school_member counts students), and its leader and teacher checks go
-- through has_capacity_in_school, which counts a bond whether it is active or ended. A changed
-- mark keeps no trace. Before 6 Nov the old handlers wrote a second table, public.attendance,
-- keyed by classroom, which nothing here reads.

-- A school leader (principal, section head, grade head) with an active bond in the school. The
-- heads keep the live rights they had; the API admits only the principal so far.
CREATE OR REPLACE FUNCTION public.is_school_leader(p_school_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.bonds
     WHERE user_id = public.get_my_id() AND entity_type = 'SCHOOL'
       AND entity_id = p_school_id::text
       AND capacity IN ('principal', 'section_head', 'grade_head')
       AND status = 'active'
  );
$$;

-- A teacher assigned to the grade class now, with an active teacher bond in its school.
CREATE OR REPLACE FUNCTION public.is_assigned_teacher_of(p_grade_class_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.grade_class_teacher_assignments a
      JOIN public.grade_classes c ON c.id = a.grade_class_id
      JOIN public.bonds b ON b.user_id = a.teacher_id AND b.entity_type = 'SCHOOL'
       AND b.entity_id = c.school_id::text AND b.capacity = 'teacher' AND b.status = 'active'
     WHERE a.grade_class_id = p_grade_class_id
       AND a.teacher_id = public.get_my_id()
       AND a.status = 'active'
       AND a.effective_from <= now()
       AND (a.effective_to IS NULL OR a.effective_to >= now())
  );
$$;

-- Marks: the child reads their own; the school's leaders and the class's teachers read and take
-- them. A mark is changed, never deleted.
DROP POLICY IF EXISTS "daily_attendance_self_or_school_read" ON public.daily_attendance;
DROP POLICY IF EXISTS "daily_attendance_authorized_write" ON public.daily_attendance;
DROP POLICY IF EXISTS "Marks are read by the child and the class" ON public.daily_attendance;
CREATE POLICY "Marks are read by the child and the class" ON public.daily_attendance
  FOR SELECT TO authenticated
  USING (
    student_id = public.get_my_id()
    OR public.is_school_leader(school_id)
    OR public.is_assigned_teacher_of(grade_class_id)
  );
DROP POLICY IF EXISTS "The class takes the roll" ON public.daily_attendance;
CREATE POLICY "The class takes the roll" ON public.daily_attendance
  FOR INSERT TO authenticated
  WITH CHECK (
    recorded_by = public.get_my_id()
    AND (public.is_school_leader(school_id) OR public.is_assigned_teacher_of(grade_class_id))
  );
DROP POLICY IF EXISTS "The class changes a mark" ON public.daily_attendance;
CREATE POLICY "The class changes a mark" ON public.daily_attendance
  FOR UPDATE TO authenticated
  USING (public.is_school_leader(school_id) OR public.is_assigned_teacher_of(grade_class_id))
  WITH CHECK (
    recorded_by = public.get_my_id()
    AND (public.is_school_leader(school_id) OR public.is_assigned_teacher_of(grade_class_id))
  );

-- Every change to a mark, kept: what it was, what it became, who and why.
CREATE TABLE IF NOT EXISTS public.daily_attendance_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  daily_attendance_id uuid NOT NULL REFERENCES public.daily_attendance (id),
  school_id uuid NOT NULL,
  grade_class_id uuid NOT NULL,
  from_status text NOT NULL
    CHECK (from_status IN ('present', 'absent', 'late', 'excused')),
  to_status text NOT NULL
    CHECK (to_status IN ('present', 'absent', 'late', 'excused')),
  reason text CHECK (reason IS NULL OR length(reason) <= 1000),
  changed_by uuid NOT NULL REFERENCES public.users (id),
  changed_at timestamptz NOT NULL DEFAULT now(),
  CHECK (from_status <> to_status)
);
CREATE INDEX IF NOT EXISTS idx_daily_attendance_changes_mark
  ON public.daily_attendance_changes (daily_attendance_id, changed_at);

ALTER TABLE public.daily_attendance_changes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Changes are read with their mark" ON public.daily_attendance_changes;
CREATE POLICY "Changes are read with their mark" ON public.daily_attendance_changes
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.daily_attendance d WHERE d.id = daily_attendance_id
  ));
DROP POLICY IF EXISTS "The class records a change" ON public.daily_attendance_changes;
CREATE POLICY "The class records a change" ON public.daily_attendance_changes
  FOR INSERT TO authenticated
  WITH CHECK (
    changed_by = public.get_my_id()
    AND (public.is_school_leader(school_id) OR public.is_assigned_teacher_of(grade_class_id))
  );
GRANT SELECT, INSERT ON public.daily_attendance_changes TO authenticated;

CREATE INDEX IF NOT EXISTS idx_daily_attendance_student_date
  ON public.daily_attendance (student_id, attendance_date DESC);
CREATE INDEX IF NOT EXISTS idx_daily_attendance_school_date
  ON public.daily_attendance (school_id, attendance_date);

-- The students on a grade class's roll at any time from p_from to p_to, in the school's own time
-- zone, with the name to show. One class for its teachers or the school's leaders; every class of
-- the school (p_grade_class_id null) for the school's leaders only. RLS does not show a teacher
-- the enrolments or the students' rows, so this is the one way in.
CREATE OR REPLACE FUNCTION public.roll_students(
  p_school_id uuid, p_grade_class_id uuid, p_from date, p_to date)
RETURNS TABLE (grade_class_id uuid, student_id uuid, display_name text, on_roll_from date,
  on_roll_to date)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_zone text;
BEGIN
  IF p_grade_class_id IS NULL THEN
    IF NOT public.is_school_leader(p_school_id) THEN
      RAISE EXCEPTION 'not a leader of this school' USING ERRCODE = '42501';
    END IF;
  ELSIF NOT (public.is_school_leader(p_school_id)
             OR public.is_assigned_teacher_of(p_grade_class_id)) THEN
    RAISE EXCEPTION 'not this class''s teacher' USING ERRCODE = '42501';
  END IF;
  SELECT coalesce(s.timezone, 'UTC') INTO v_zone FROM public.schools s WHERE s.id = p_school_id;
  RETURN QUERY
    SELECT e.grade_class_id, e.student_id,
           coalesce(nullif(u.display_name, ''), 'Student')::text,
           (e.effective_from AT TIME ZONE v_zone)::date,
           (e.effective_to AT TIME ZONE v_zone)::date
      FROM public.student_grade_class_enrollments e
      JOIN public.grade_classes c ON c.id = e.grade_class_id
      JOIN public.users u ON u.id = e.student_id
     WHERE c.school_id = p_school_id
       AND (p_grade_class_id IS NULL OR e.grade_class_id = p_grade_class_id)
       -- A finished or withdrawn place still counts for the days it covered.
       AND (e.status = 'active' OR e.effective_to IS NOT NULL)
       AND (e.effective_from AT TIME ZONE v_zone)::date <= p_to
       AND (e.effective_to IS NULL OR (e.effective_to AT TIME ZONE v_zone)::date >= p_from)
       AND u.deleted_at IS NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.roll_students(uuid, uuid, date, date) FROM public;
GRANT EXECUTE ON FUNCTION public.roll_students(uuid, uuid, date, date) TO authenticated;
