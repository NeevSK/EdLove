-- community.notices (docs/architecture/domains/community/notices.md): school notices and quiet
-- hours through the v1 API, which writes as the account under RLS. Not applied anywhere yet;
-- safe to apply more than once. Needs is_school_leader() and is_assigned_teacher_of() from
-- 20270101270000.
--
-- Before: announcements, school_mode_policies and school_notice_events had no write policies,
-- because the old server wrote them as the service (that server was removed on 6 Nov). The read
-- policy and release_school_notice() (the sweep that sends a notice at its time) stay as they
-- are.

-- Notices: written as yourself, waiting (scheduled), by a school leader for the whole school or
-- any open class of it, or by a teacher for a class they teach now.
DROP POLICY IF EXISTS "Leaders and class teachers write notices" ON public.announcements;
CREATE POLICY "Leaders and class teachers write notices" ON public.announcements
  FOR INSERT TO authenticated
  WITH CHECK (
    author_id = public.get_my_id()
    AND status = 'scheduled'
    AND sent_at IS NULL AND recipient_count IS NULL
    AND (overridden_by IS NULL OR overridden_by = public.get_my_id())
    AND (
      (audience_scope = 'school' AND public.is_school_leader(school_id))
      OR (audience_scope = 'grade_class'
          AND EXISTS (SELECT 1 FROM public.grade_classes c
                       WHERE c.id = grade_class_id AND c.school_id = announcements.school_id AND c.status = 'active')
          AND (public.is_school_leader(school_id) OR public.is_assigned_teacher_of(grade_class_id)))
    )
  );

-- A waiting notice is moved or called off by its author (a teacher while they still teach its
-- class) or a leader; once sent, cancelled or failed it stays as it was.
DROP POLICY IF EXISTS "Authors and leaders change waiting notices" ON public.announcements;
CREATE POLICY "Authors and leaders change waiting notices" ON public.announcements
  FOR UPDATE TO authenticated
  USING (
    status = 'scheduled'
    AND (public.is_school_leader(school_id)
         OR (author_id = public.get_my_id()
             AND (audience_scope = 'school' OR public.is_assigned_teacher_of(grade_class_id))))
  )
  WITH CHECK (
    status IN ('scheduled', 'cancelled')
    -- An override is always the changer's own; calling off keeps who overrode before.
    AND (overridden_by IS NULL OR overridden_by = public.get_my_id() OR status = 'cancelled')
  );

-- Who wrote a notice, where it goes, and what the sweep recorded are not the account's to change.
CREATE OR REPLACE FUNCTION public.notice_fixed_guard()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $f$
BEGIN
  IF current_user <> 'authenticated' THEN
    RETURN NEW;
  END IF;
  IF NEW.author_id IS DISTINCT FROM OLD.author_id OR NEW.school_id IS DISTINCT FROM OLD.school_id
     OR NEW.audience_scope IS DISTINCT FROM OLD.audience_scope OR NEW.grade_class_id IS DISTINCT FROM OLD.grade_class_id
     OR NEW.sent_at IS DISTINCT FROM OLD.sent_at OR NEW.recipient_count IS DISTINCT FROM OLD.recipient_count
     OR NEW.failure_code IS DISTINCT FROM OLD.failure_code OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'a notice keeps its author, audience and sending record' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$f$;
DROP TRIGGER IF EXISTS announcements_fixed ON public.announcements;
CREATE TRIGGER announcements_fixed BEFORE UPDATE ON public.announcements
  FOR EACH ROW EXECUTE FUNCTION public.notice_fixed_guard();

-- The notice log stays closed to accounts; the API records its own steps through this, as the
-- author or a leader of the notice's school.
CREATE OR REPLACE FUNCTION public.log_school_notice_event(p_notice_id uuid, p_event text, p_detail jsonb DEFAULT '{}'::jsonb)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $f$
DECLARE
  n public.announcements%ROWTYPE;
BEGIN
  IF p_event NOT IN ('created', 'scheduled', 'rescheduled', 'override', 'cancelled') THEN
    RAISE EXCEPTION 'not an event an account records' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO n FROM public.announcements WHERE id = p_notice_id;
  IF NOT FOUND OR NOT (n.author_id = public.get_my_id() OR public.is_school_leader(n.school_id)) THEN
    RAISE EXCEPTION 'not your notice' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.school_notice_events (notice_id, school_id, actor_id, event, detail)
  VALUES (n.id, n.school_id, public.get_my_id(), p_event, coalesce(p_detail, '{}'::jsonb));
END;
$f$;
REVOKE ALL ON FUNCTION public.log_school_notice_event(uuid, text, jsonb) FROM public;
GRANT EXECUTE ON FUNCTION public.log_school_notice_event(uuid, text, jsonb) TO authenticated;

-- How many times the caller sent during quiet hours since a moment (the school's daily limit).
CREATE OR REPLACE FUNCTION public.my_notice_overrides_since(p_school_id uuid, p_since timestamptz)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $f$
  SELECT count(*)::int FROM public.school_notice_events
   WHERE school_id = p_school_id AND actor_id = public.get_my_id()
     AND event = 'override' AND created_at >= p_since;
$f$;
REVOKE ALL ON FUNCTION public.my_notice_overrides_since(uuid, timestamptz) FROM public;
GRANT EXECUTE ON FUNCTION public.my_notice_overrides_since(uuid, timestamptz) TO authenticated;

-- The classes the caller may write to (a leader: every open class of the school; a teacher: the
-- ones they teach now), with how many students are in each and how many families a notice
-- reaches now (the same audience release_school_notice() uses).
CREATE OR REPLACE FUNCTION public.notice_audience(p_school_id uuid)
RETURNS TABLE (grade_class_id uuid, name text, enrolled integer, reaches integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $f$
  SELECT c.id, c.name,
         (SELECT count(DISTINCT e.student_id)::int FROM public.student_grade_class_enrollments e
           WHERE e.grade_class_id = c.id AND e.status = 'active' AND e.effective_from <= now()
             AND (e.effective_to IS NULL OR e.effective_to >= now())),
         (SELECT count(DISTINCT g.guardian_id)::int
            FROM public.student_grade_class_enrollments e
            JOIN public.student_guardian_relationships g ON g.student_id = e.student_id
            JOIN public.schools s ON s.id = c.school_id
           WHERE e.grade_class_id = c.id AND e.status = 'active' AND e.effective_from <= now()
             AND (e.effective_to IS NULL OR e.effective_to >= now())
             AND (g.verification_status = 'verified'
                  OR (g.verification_status <> 'revoked' AND NOT coalesce(s.guardian_verification_required, false))))
    FROM public.grade_classes c
   WHERE c.school_id = p_school_id AND c.status = 'active'
     AND (public.is_school_leader(p_school_id) OR public.is_assigned_teacher_of(c.id))
   ORDER BY c.name;
$f$;
REVOKE ALL ON FUNCTION public.notice_audience(uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.notice_audience(uuid) TO authenticated;

-- How many families a notice reaches now: the whole school, or one class (leaders, or a
-- teacher for a class they teach).
CREATE OR REPLACE FUNCTION public.notice_reach(p_school_id uuid, p_grade_class_id uuid)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $f$
  SELECT CASE WHEN NOT (public.is_school_leader(p_school_id)
                        OR (p_grade_class_id IS NOT NULL AND public.is_assigned_teacher_of(p_grade_class_id)))
              THEN 0
         ELSE (SELECT count(DISTINCT g.guardian_id)::int
                 FROM public.student_grade_class_enrollments e
                 JOIN public.grade_classes c ON c.id = e.grade_class_id AND c.school_id = p_school_id AND c.status = 'active'
                 JOIN public.schools s ON s.id = p_school_id
                 JOIN public.student_guardian_relationships g ON g.student_id = e.student_id
                WHERE e.status = 'active' AND e.effective_from <= now()
                  AND (e.effective_to IS NULL OR e.effective_to >= now())
                  AND (p_grade_class_id IS NULL OR e.grade_class_id = p_grade_class_id)
                  AND (g.verification_status = 'verified'
                       OR (g.verification_status <> 'revoked' AND NOT coalesce(s.guardian_verification_required, false))))
         END;
$f$;
REVOKE ALL ON FUNCTION public.notice_reach(uuid, uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.notice_reach(uuid, uuid) TO authenticated;

-- Leaders oversee every notice of their school, and a class's teachers see its notices, waiting
-- ones included (the live read policy shows others' notices only once sent).
DROP POLICY IF EXISTS "Leaders and class teachers see their notices" ON public.announcements;
CREATE POLICY "Leaders and class teachers see their notices" ON public.announcements
  FOR SELECT TO authenticated
  USING (public.is_school_leader(school_id)
         OR (audience_scope = 'grade_class' AND public.is_assigned_teacher_of(grade_class_id)));

-- The names of a school's grade classes, for anyone with an active bond there (a notice names
-- its class to its readers).
CREATE OR REPLACE FUNCTION public.school_grade_class_names(p_school_id uuid)
RETURNS TABLE (grade_class_id uuid, name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $f$
  SELECT c.id, c.name FROM public.grade_classes c
   WHERE c.school_id = p_school_id
     AND EXISTS (SELECT 1 FROM public.bonds b WHERE b.user_id = public.get_my_id() AND b.entity_type = 'SCHOOL'
                  AND b.entity_id = p_school_id::text AND b.status = 'active');
$f$;
REVOKE ALL ON FUNCTION public.school_grade_class_names(uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.school_grade_class_names(uuid) TO authenticated;

-- Quiet hours: set by the school's principal (one row a school and quiet time).
CREATE OR REPLACE FUNCTION public.is_school_principal(p_school_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $f$
  SELECT EXISTS (SELECT 1 FROM public.bonds WHERE user_id = public.get_my_id() AND entity_type = 'SCHOOL'
                  AND entity_id = p_school_id::text AND capacity = 'principal' AND status = 'active');
$f$;
REVOKE ALL ON FUNCTION public.is_school_principal(uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.is_school_principal(uuid) TO authenticated;

GRANT INSERT, UPDATE ON TABLE public.school_mode_policies TO authenticated;
DROP POLICY IF EXISTS "The principal sets quiet hours" ON public.school_mode_policies;
CREATE POLICY "The principal sets quiet hours" ON public.school_mode_policies
  FOR INSERT TO authenticated
  WITH CHECK (public.is_school_principal(school_id) AND created_by = public.get_my_id());
DROP POLICY IF EXISTS "The principal changes quiet hours" ON public.school_mode_policies;
CREATE POLICY "The principal changes quiet hours" ON public.school_mode_policies
  FOR UPDATE TO authenticated
  USING (public.is_school_principal(school_id))
  WITH CHECK (public.is_school_principal(school_id) AND updated_by = public.get_my_id());

-- The school's time zone, set by its principal (nothing else of the school row is theirs here).
CREATE OR REPLACE FUNCTION public.set_school_timezone(p_school_id uuid, p_timezone text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $f$
BEGIN
  IF NOT public.is_school_principal(p_school_id) THEN
    RAISE EXCEPTION 'only the principal sets the school''s time zone' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = p_timezone) THEN
    RAISE EXCEPTION 'unknown time zone' USING ERRCODE = '22023';
  END IF;
  UPDATE public.schools SET timezone = p_timezone WHERE id = p_school_id;
END;
$f$;
REVOKE ALL ON FUNCTION public.set_school_timezone(uuid, text) FROM public;
GRANT EXECUTE ON FUNCTION public.set_school_timezone(uuid, text) TO authenticated;
