-- ops.staff presence and leave (docs/architecture/domains/ops/staff.md#presence-and-leave).
-- Written 2027-01-01 with the API operations that need it; not yet applied anywhere. Apply it,
-- after 20270101250000, before deploying an API that serves these ops.staff operations. Safe to
-- apply repeatedly.
--
-- Live (14 Dec dump): staff_attendance lets a person only read their own rows, so no check-in
-- could ever be written, and staff_leaves lets a person do anything to their own rows, so a
-- teacher could approve their own leave and no principal could see any. Before 6 Nov the old
-- admin handlers worked round both with a service connection. Neither table has the checks of
-- migration 20260302094129, which the dump does not show.

-- One day per person per school.
CREATE UNIQUE INDEX IF NOT EXISTS staff_attendance_one_day
  ON public.staff_attendance (school_id, user_id, date);

-- A request taken back by its asker is kept, ended, apart from a refused one.
ALTER TABLE public.staff_leaves
  ADD COLUMN IF NOT EXISTS withdrawn_at TIMESTAMPTZ;

ALTER TABLE public.staff_leaves DROP CONSTRAINT IF EXISTS staff_leaves_status_check;
ALTER TABLE public.staff_leaves ADD CONSTRAINT staff_leaves_status_check
  CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')) NOT VALID;
ALTER TABLE public.staff_leaves DROP CONSTRAINT IF EXISTS staff_leaves_dates_check;
ALTER TABLE public.staff_leaves ADD CONSTRAINT staff_leaves_dates_check
  CHECK (end_date >= start_date) NOT VALID;
ALTER TABLE public.staff_leaves DROP CONSTRAINT IF EXISTS staff_leaves_type_check;
ALTER TABLE public.staff_leaves ADD CONSTRAINT staff_leaves_type_check
  CHECK (leave_type IN ('sick', 'casual', 'annual', 'maternity', 'paternity', 'other')) NOT VALID;

CREATE INDEX IF NOT EXISTS idx_staff_leaves_school_status
  ON public.staff_leaves (school_id, status, created_at DESC);

-- A person with an active teacher or principal bond in the school.
CREATE OR REPLACE FUNCTION public.is_staff_of_school(p_school_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.bonds
     WHERE user_id = public.get_my_id() AND entity_type = 'SCHOOL'
       AND entity_id = p_school_id::text AND capacity IN ('teacher', 'principal')
       AND status = 'active'
  );
$$;

-- The school's active principal.
CREATE OR REPLACE FUNCTION public.is_principal_of_school(p_school_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.bonds
     WHERE user_id = public.get_my_id() AND entity_type = 'SCHOOL'
       AND entity_id = p_school_id::text AND capacity = 'principal' AND status = 'active'
  );
$$;

-- Presence: a member of staff writes their own days; the school's principal reads them.
DROP POLICY IF EXISTS "Staff check themselves in" ON public.staff_attendance;
CREATE POLICY "Staff check themselves in" ON public.staff_attendance FOR INSERT TO authenticated
  WITH CHECK (user_id = public.get_my_id() AND public.is_staff_of_school(school_id));
DROP POLICY IF EXISTS "Staff check themselves out" ON public.staff_attendance;
CREATE POLICY "Staff check themselves out" ON public.staff_attendance FOR UPDATE TO authenticated
  USING (user_id = public.get_my_id())
  WITH CHECK (user_id = public.get_my_id() AND public.is_staff_of_school(school_id));
DROP POLICY IF EXISTS "School principals read staff presence" ON public.staff_attendance;
CREATE POLICY "School principals read staff presence" ON public.staff_attendance
  FOR SELECT TO authenticated USING (public.is_principal_of_school(school_id));

-- Leave: the asker reads, asks and takes back their own; only the principal decides.
DROP POLICY IF EXISTS "Users can manage their own leave requests" ON public.staff_leaves;
DROP POLICY IF EXISTS "Staff read their own leave" ON public.staff_leaves;
CREATE POLICY "Staff read their own leave" ON public.staff_leaves FOR SELECT TO authenticated
  USING (user_id = public.get_my_id());
DROP POLICY IF EXISTS "Staff ask for leave" ON public.staff_leaves;
CREATE POLICY "Staff ask for leave" ON public.staff_leaves FOR INSERT TO authenticated
  WITH CHECK (
    user_id = public.get_my_id() AND status = 'pending' AND reviewed_by IS NULL
    AND public.is_staff_of_school(school_id)
  );
DROP POLICY IF EXISTS "Staff take back their waiting leave" ON public.staff_leaves;
CREATE POLICY "Staff take back their waiting leave" ON public.staff_leaves
  FOR UPDATE TO authenticated
  USING (user_id = public.get_my_id() AND status = 'pending')
  WITH CHECK (user_id = public.get_my_id() AND status = 'withdrawn' AND reviewed_by IS NULL);
DROP POLICY IF EXISTS "School principals read leave" ON public.staff_leaves;
CREATE POLICY "School principals read leave" ON public.staff_leaves FOR SELECT TO authenticated
  USING (public.is_principal_of_school(school_id));
DROP POLICY IF EXISTS "School principals decide leave" ON public.staff_leaves;
CREATE POLICY "School principals decide leave" ON public.staff_leaves FOR UPDATE TO authenticated
  USING (
    public.is_principal_of_school(school_id) AND status = 'pending'
    AND user_id <> public.get_my_id()
  )
  WITH CHECK (
    public.is_principal_of_school(school_id) AND status IN ('approved', 'rejected')
    AND reviewed_by = public.get_my_id() AND user_id <> public.get_my_id()
  );

-- The school's staff today, for its principal alone: each teacher and principal with their
-- day, whether granted leave covers it, and how many of the school's classrooms they teach.
-- A principal cannot read other people's bonds or names under RLS, so this reads them as the
-- definer after checking the caller.
CREATE OR REPLACE FUNCTION public.school_staff_on(p_school_id uuid, p_day date)
RETURNS TABLE (
  person_id uuid, display_name text, capacity text, arrived_at timestamptz,
  left_at timestamptz, on_leave boolean, classrooms integer
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.is_principal_of_school(p_school_id) THEN
    RAISE EXCEPTION 'not the school''s principal' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT u.id, coalesce(nullif(u.display_name, ''), u.full_name), staff.capacity,
         a.check_in, a.check_out,
         EXISTS (
           SELECT 1 FROM public.staff_leaves l
            WHERE l.school_id = p_school_id AND l.user_id = u.id AND l.status = 'approved'
              AND p_day BETWEEN l.start_date AND l.end_date
         ),
         (SELECT count(*)::integer FROM public.classrooms c
           WHERE c.school_id = p_school_id AND c.teacher_id = u.id AND c.deleted_at IS NULL)
    FROM (
      SELECT DISTINCT ON (b.user_id) b.user_id, b.capacity
        FROM public.bonds b
       WHERE b.entity_type = 'SCHOOL' AND b.entity_id = p_school_id::text
         AND b.capacity IN ('teacher', 'principal') AND b.status = 'active'
       ORDER BY b.user_id, (b.capacity = 'principal') DESC
    ) staff
    JOIN public.users u ON u.id = staff.user_id
    LEFT JOIN public.staff_attendance a
      ON a.school_id = p_school_id AND a.user_id = u.id AND a.date = p_day
   ORDER BY 2;
END;
$$;
REVOKE ALL ON FUNCTION public.school_staff_on(uuid, date) FROM public;
GRANT EXECUTE ON FUNCTION public.school_staff_on(uuid, date) TO authenticated;
