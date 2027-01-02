-- ops.events (docs/architecture/domains/ops/events.md): what a school plans for a day, for the whole
-- school or one grade class, on public.calendar_events (the Plan & Bridge calendar). Not applied
-- anywhere yet; safe to apply more than once. Needs is_assigned_teacher_of() and
-- is_principal_of_school() from 20270101270000 and 20270101260000.
--
-- What the live policies left closed off: only platform admins could write events; the old Plan &
-- Bridge server wrote them as the service role after checking the teacher or principal itself.
-- Nothing recorded a cancellation (an event could only be deleted).

ALTER TABLE public.calendar_events
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_by uuid REFERENCES public.users(id),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- The school's active principal.
CREATE OR REPLACE FUNCTION public.is_principal_of_school(p_school_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $f$
  SELECT EXISTS (
    SELECT 1 FROM public.bonds
     WHERE user_id = public.get_my_id() AND entity_type = 'SCHOOL'
       AND entity_id = p_school_id::text AND capacity = 'principal' AND status = 'active'
  );
$f$;

-- Whether a grade class is one of a school's (RLS may hide it from the caller).
CREATE OR REPLACE FUNCTION public.grade_class_in_school(p_grade_class uuid, p_school uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $f$
  SELECT EXISTS (SELECT 1 FROM public.grade_classes WHERE id = p_grade_class AND school_id = p_school);
$f$;
REVOKE ALL ON FUNCTION public.grade_class_in_school(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.grade_class_in_school(uuid, uuid) TO authenticated;

-- Who may plan for an event's audience: the principal for anything at the school, a teacher for a
-- grade class they are assigned to now.
CREATE OR REPLACE FUNCTION public.may_plan_school_event(p_school uuid, p_grade_class uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $f$
  SELECT public.is_principal_of_school(p_school)
      OR (p_grade_class IS NOT NULL AND public.grade_class_in_school(p_grade_class, p_school)
          AND public.is_assigned_teacher_of(p_grade_class));
$f$;
REVOKE ALL ON FUNCTION public.may_plan_school_event(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.may_plan_school_event(uuid, uuid) TO authenticated;

DROP POLICY IF EXISTS "School staff plan events" ON public.calendar_events;
DROP POLICY IF EXISTS "School staff change events" ON public.calendar_events;
CREATE POLICY "School staff plan events" ON public.calendar_events
  FOR INSERT TO authenticated
  WITH CHECK (created_by = public.get_my_id() AND cancelled_at IS NULL AND cancelled_by IS NULL
              AND public.may_plan_school_event(school_id, grade_class_id));
CREATE POLICY "School staff change events" ON public.calendar_events
  FOR UPDATE TO authenticated
  USING (cancelled_at IS NULL AND public.may_plan_school_event(school_id, grade_class_id))
  WITH CHECK (public.may_plan_school_event(school_id, grade_class_id)
              AND (cancelled_at IS NULL OR cancelled_by = public.get_my_id()));

-- The audience, school and planner never change; nobody deletes (a cancelled event is kept).
REVOKE UPDATE, DELETE ON TABLE public.calendar_events FROM authenticated;
GRANT UPDATE (title, type, description, start_date, end_date, notice_lead_days, cancelled_at, cancelled_by, updated_at)
  ON TABLE public.calendar_events TO authenticated;
