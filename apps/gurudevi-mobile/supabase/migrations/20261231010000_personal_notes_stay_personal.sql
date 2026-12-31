-- 20261231010000_personal_notes_stay_personal.sql
--
-- Owner rule (Neev, 31 Dec 2026): a personal note is readable only by the person who
-- wrote it, unless that person explicitly shares it. Something a school officially needs
-- is asked for openly, never taken silently. docs/architecture/data-governance-and-records.md
-- already classes personal notes as owner kind "Person": private by default, shared by grant.
--
-- What this changes, and what it deliberately leaves alone:
--   1. Stops copying a student's personal classroom note (classroom_notes.note_type =
--      'personal') into student_longitudinal_events, the school record. That trigger only
--      ever copied personal notes, so the trigger and its function go.
--   2. Stops the classroom_notes row audit (audit.logs) from keeping the full text of
--      personal notes. Other note types keep their audit exactly as before.
--   3. Restores row level security on student_longitudinal_events. Rebuilding it as a
--      partitioned table (20260825000000) dropped RLS and its read policy, and the
--      14 Dec 2026 remote schema backup shows the live table without them too. The read
--      policy comes back as last written (20260504000000), with two changes: only active,
--      in-date bonds count (as has_capacity does since 20261215010000), and study notes
--      are readable by their writer only.
--   4. Closes direct access to the monthly partitions, now and for future months, the
--      way 20261025017000 already does for security_audit_logs.
--   5. get_student_longitudinal_history no longer returns another person's study notes.
--
--   6. Deletes the study-note copies and personal-note audit rows made before now.
--   7. Lets a teacher read the principal's observations about them (official record);
--      the principal's own diary (principal_notes) stays private.

BEGIN;

-- 1. Personal notes no longer enter the school record.
DROP TRIGGER IF EXISTS trg_capture_student_longitudinal_study_note ON public.classroom_notes;
DROP FUNCTION IF EXISTS public.capture_student_longitudinal_study_note_event();

-- 2. The row audit keeps who/when for shared notes only. The live database may not carry
--    this trigger (the remote backup has none), so it is replaced only where it exists.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'audit_classroom_notes' AND tgrelid = 'public.classroom_notes'::regclass
  ) THEN
    DROP TRIGGER audit_classroom_notes ON public.classroom_notes;
    CREATE TRIGGER audit_classroom_notes_insert
      AFTER INSERT ON public.classroom_notes
      FOR EACH ROW WHEN (NEW.note_type <> 'personal')
      EXECUTE FUNCTION audit.process_audit_log();
    CREATE TRIGGER audit_classroom_notes_update
      AFTER UPDATE ON public.classroom_notes
      FOR EACH ROW WHEN (OLD.note_type <> 'personal' AND NEW.note_type <> 'personal')
      EXECUTE FUNCTION audit.process_audit_log();
    CREATE TRIGGER audit_classroom_notes_delete
      AFTER DELETE ON public.classroom_notes
      FOR EACH ROW WHEN (OLD.note_type <> 'personal')
      EXECUTE FUNCTION audit.process_audit_log();
  END IF;
END $$;

-- 3. Row level security on the school record, back as intended.
ALTER TABLE public.student_longitudinal_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Student longitudinal self or elevated read" ON public.student_longitudinal_events;
CREATE POLICY "Student longitudinal self or elevated read" ON public.student_longitudinal_events
FOR SELECT TO authenticated
USING (
  student_id = public.get_my_id()
  OR (
    entity_type <> 'study_note'
    AND (
      EXISTS (
        SELECT 1 FROM public.student_guardian_relationships sgr
        WHERE sgr.student_id = student_longitudinal_events.student_id
          AND sgr.guardian_id = public.get_my_id()
      )
      OR EXISTS (
        SELECT 1 FROM public.bonds b
        WHERE b.user_id = public.get_my_id()
          AND b.entity_id = student_longitudinal_events.school_id::text
          AND b.capacity IN ('principal', 'section_head', 'grade_head', 'teacher')
          AND b.status = 'active'
          AND b.valid_from <= now()
          AND (b.valid_until IS NULL OR b.valid_until >= now())
      )
      OR public.has_capacity('admin')
    )
  )
);

-- Rows are written only by the SECURITY DEFINER capture triggers; clients only read.
REVOKE ALL ON TABLE public.student_longitudinal_events FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON TABLE public.student_longitudinal_events FROM authenticated;

-- 4. Partitions are reached only through the parent, where the policy applies.
DO $$
DECLARE partition_row record;
BEGIN
  FOR partition_row IN
    SELECT relid FROM pg_catalog.pg_partition_tree('public.student_longitudinal_events') WHERE level > 0
  LOOP
    EXECUTE pg_catalog.format('REVOKE ALL ON TABLE %s FROM PUBLIC, anon, authenticated', partition_row.relid);
  END LOOP;
END $$;

-- Same as 20261025017000, plus the REVOKE on each new student_longitudinal_events month.
CREATE OR REPLACE FUNCTION public.create_next_month_partitions()
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
 next_month_start date := date_trunc('month',now()+interval '1 month');
 next_month_end date := next_month_start+interval '1 month';
 partition_name text;
BEGIN
 partition_name := 'sentinel_audit_logs_'||to_char(next_month_start,'YYYY_"m"MM');
 EXECUTE format('CREATE TABLE %I PARTITION OF sentinel_audit_logs FOR VALUES FROM (%L) TO (%L)',
  partition_name,next_month_start,next_month_end);
 EXECUTE format('CREATE INDEX %I ON %I (actor_id,created_at)',partition_name||'_actor_created_idx',partition_name);
 EXECUTE format('CREATE INDEX %I ON %I (action,created_at)',partition_name||'_action_created_idx',partition_name);

 partition_name := 'security_audit_logs_'||to_char(next_month_start,'YYYY_"m"MM');
 EXECUTE format('CREATE TABLE %I PARTITION OF security_audit_logs FOR VALUES FROM (%L) TO (%L)',
  partition_name,next_month_start,next_month_end);
 EXECUTE format('REVOKE ALL ON TABLE %I FROM PUBLIC,anon,authenticated',partition_name);
 EXECUTE format('CREATE INDEX %I ON %I (account_id,created_at)',partition_name||'_account_created_idx',partition_name);
 EXECUTE format('CREATE INDEX %I ON %I (action,created_at)',partition_name||'_action_created_idx',partition_name);

 partition_name := 'privacy_ledger_entries_'||to_char(next_month_start,'YYYY_"m"MM');
 EXECUTE format('CREATE TABLE %I PARTITION OF privacy_ledger_entries FOR VALUES FROM (%L) TO (%L)',
  partition_name,next_month_start,next_month_end);
 EXECUTE format('CREATE INDEX %I ON %I (user_id,created_at)',partition_name||'_user_created_idx',partition_name);

 partition_name := 'student_longitudinal_events_'||to_char(next_month_start,'YYYY_"m"MM');
 EXECUTE format('CREATE TABLE %I PARTITION OF student_longitudinal_events FOR VALUES FROM (%L) TO (%L)',
  partition_name,next_month_start,next_month_end);
 EXECUTE format('REVOKE ALL ON TABLE %I FROM PUBLIC,anon,authenticated',partition_name);
 EXECUTE format('CREATE INDEX %I ON %I (student_id,occurred_at DESC,recorded_at DESC)',partition_name||'_student_occurred_idx',partition_name);
END $$;

-- 5. The audited history reader returns study notes to their writer only. The body is
--    unchanged apart from that filter (including its pre-existing read of users.role,
--    a column the database no longer has; fixing that is separate work).
CREATE OR REPLACE FUNCTION public.get_student_longitudinal_history(target_student_id uuid, access_purpose text DEFAULT 'Educational review for classroom support'::text)
 RETURNS TABLE(event_id uuid, student_id uuid, school_id uuid, grade_id uuid, classroom_id uuid, entity_type text, entity_id text, operation text, snapshot jsonb, occurred_at timestamp with time zone, recorded_at timestamp with time zone, effective_from timestamp with time zone, effective_to timestamp with time zone, recorded_by uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'audit'
AS $function$
declare
    current_accessor_id uuid := public.get_my_id();
    accessor_school_id uuid;
    is_authorized boolean := false;
begin
    -- Identify the Accessor
    select u.school_id into accessor_school_id
    from public.users u
    where u.id = current_accessor_id;

    -- Authorization Check
    if exists (
        select 1 from public.users s
        where s.id = target_student_id
          and s.school_id = accessor_school_id
          and (select role from public.users where id = current_accessor_id) in ('principal', 'admin', 'section_head', 'grade_head', 'teacher')
    ) then
        is_authorized := true;
    elsif exists (
        select 1 from public.student_guardian_relationships sgr
        where sgr.student_id = target_student_id
          and sgr.guardian_id = current_accessor_id
    ) then
        is_authorized := true;
    elsif target_student_id = current_accessor_id then
        is_authorized := true;
    elsif exists (
        select 1 from public.student_record_access_grants sag
        where sag.student_id = target_student_id
          and sag.grantee_school_id = accessor_school_id
          and sag.status = 'granted'
          and (sag.expiry_at is null or sag.expiry_at > now())
    ) then
        is_authorized := true;
    end if;

    if is_authorized then
        insert into audit.student_record_access_logs (accessor_id, student_id, purpose)
        values (current_accessor_id, target_student_id, access_purpose);

        return query
        select
            sle.id, sle.student_id, sle.school_id, sle.grade_id, sle.classroom_id,
            sle.entity_type, sle.entity_id, sle.operation, sle.snapshot,
            sle.occurred_at, sle.recorded_at, sle.effective_from, sle.effective_to,
            sle.recorded_by
        from public.student_longitudinal_events sle
        where sle.student_id = target_student_id
          and (sle.entity_type <> 'study_note' or sle.student_id = current_accessor_id)
        order by sle.occurred_at desc, sle.recorded_at desc;
    else
        raise exception 'Insufficient permissions to access Student Record. No active grant found for requested school.';
    end if;
end;
$function$;

-- 6. Copies made before this migration are deleted (owner, 31 Dec 2026: no production
--    data yet; option B in docs/decisions/2026-12-31-personal-notes-stay-personal.md).
--    Each personal note that still exists stays in classroom_notes; copies of notes the
--    writer deleted go, as the writer asked when they deleted them.
DELETE FROM public.student_longitudinal_events WHERE entity_type = 'study_note';
DELETE FROM audit.logs
WHERE table_name = 'classroom_notes'
  AND ('personal' IN (old_data ->> 'note_type', new_data ->> 'note_type'));

-- 7. A principal's observation of a teacher (walkthrough, concern, praise) is an official
--    record about that teacher, so the teacher can read it. The principal's own policy is
--    recreated as the live database has it (the migrations had lost it: dropping
--    users.school_id with CASCADE in 20260504000000 took the old one). principal_notes,
--    the principal's own diary, stays readable by its writer only.
DROP POLICY IF EXISTS "observations_principal_own" ON public.principal_observations;
CREATE POLICY "observations_principal_own" ON public.principal_observations
  FOR ALL TO authenticated
  USING (public.get_my_id() = principal_id AND public.get_my_active_school_id() = school_id);
DROP POLICY IF EXISTS "observations_teacher_reads_own" ON public.principal_observations;
CREATE POLICY "observations_teacher_reads_own" ON public.principal_observations
  FOR SELECT TO authenticated
  USING (teacher_id = public.get_my_id());

COMMIT;
