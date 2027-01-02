-- family.verification (docs/architecture/domains/family/verification.md): a guardian claims a
-- student, and the principal of a school where the student holds an active student bond confirms
-- or turns it down. An ended link is kept (verification_status 'revoked', ended_at, ended_by).
-- Not applied anywhere yet; safe to apply more than once.
--
-- What the live policies left open or closed off:
--   * Nobody could confirm a guardian as an account: there was no update policy; the old
--     Plan & Bridge server did it as the service role.
--   * A guardian's withdrawal deleted the row, so what happened was lost (the ontology keeps an
--     ended link, with when it ended).
--   * The school could not see the claims it had to decide.

ALTER TABLE public.student_guardian_relationships
  ADD COLUMN IF NOT EXISTS ended_at timestamptz,
  ADD COLUMN IF NOT EXISTS ended_by uuid;

-- One open claim or link per guardian and student; after one ends, a new claim may be made and
-- the ended one is kept. (Live held one row per pair for ever, so an ended link blocked any new claim.)
-- guardian_assessment_permissions pointed at the pair key as well as the row; it now points at the
-- row and its pair together (id, student_id, guardian_id), which still pins the permission's pair
-- to its link, so the pair key can go.
DO $f$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'student_guardian_relationships_id_pair_key') THEN
    ALTER TABLE public.student_guardian_relationships
      ADD CONSTRAINT student_guardian_relationships_id_pair_key UNIQUE (id, student_id, guardian_id);
  END IF;
  IF to_regclass('public.guardian_assessment_permissions') IS NOT NULL THEN
    ALTER TABLE public.guardian_assessment_permissions
      DROP CONSTRAINT IF EXISTS guardian_assessment_permissions_relationship_key;
    ALTER TABLE public.guardian_assessment_permissions
      ADD CONSTRAINT guardian_assessment_permissions_relationship_key
      FOREIGN KEY (relationship_id, student_id, guardian_id)
      REFERENCES public.student_guardian_relationships (id, student_id, guardian_id) ON DELETE CASCADE;
  END IF;
END;
$f$;
ALTER TABLE public.student_guardian_relationships
  DROP CONSTRAINT IF EXISTS student_guardian_relationships_student_id_guardian_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS student_guardian_relationships_one_open
  ON public.student_guardian_relationships (student_id, guardian_id)
  WHERE verification_status IN ('pending', 'verified');

-- The caller is the principal of a school where the student holds an active student bond.
CREATE OR REPLACE FUNCTION public.principal_of_student(p_student uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $f$
  SELECT EXISTS (
    SELECT 1 FROM public.bonds lead
      JOIN public.bonds pupil ON pupil.entity_id = lead.entity_id AND pupil.entity_type = lead.entity_type
     WHERE lead.user_id = public.get_my_id() AND lead.entity_type = 'SCHOOL' AND lead.capacity = 'principal'
       AND lead.status = 'active' AND (lead.valid_until IS NULL OR lead.valid_until > now())
       AND pupil.user_id = p_student AND pupil.capacity = 'student'
       AND pupil.status = 'active' AND (pupil.valid_until IS NULL OR pupil.valid_until > now()));
$f$;
REVOKE ALL ON FUNCTION public.principal_of_student(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.principal_of_student(uuid) TO authenticated;

DROP POLICY IF EXISTS "sgr_read_own" ON public.student_guardian_relationships;
DROP POLICY IF EXISTS "Guardians, students and their principal read links" ON public.student_guardian_relationships;
CREATE POLICY "Guardians, students and their principal read links" ON public.student_guardian_relationships
  FOR SELECT TO authenticated
  USING (guardian_id = public.get_my_id() OR student_id = public.get_my_id() OR public.principal_of_student(student_id));

DROP POLICY IF EXISTS "sgr_request_link" ON public.student_guardian_relationships;
DROP POLICY IF EXISTS "Guardians claim students" ON public.student_guardian_relationships;
CREATE POLICY "Guardians claim students" ON public.student_guardian_relationships
  FOR INSERT TO authenticated
  WITH CHECK (guardian_id = public.get_my_id() AND student_id <> guardian_id AND verification_status = 'pending'
              AND verified_by IS NULL AND verified_at IS NULL AND ended_at IS NULL AND ended_by IS NULL);

DROP POLICY IF EXISTS "sgr_withdraw_own" ON public.student_guardian_relationships;
DROP POLICY IF EXISTS "Guardians and principals decide links" ON public.student_guardian_relationships;
CREATE POLICY "Guardians and principals decide links" ON public.student_guardian_relationships
  FOR UPDATE TO authenticated
  USING (guardian_id = public.get_my_id() OR public.principal_of_student(student_id))
  WITH CHECK (guardian_id = public.get_my_id() OR public.principal_of_student(student_id));

REVOKE UPDATE, DELETE ON TABLE public.student_guardian_relationships FROM authenticated;
GRANT UPDATE (verification_status, verified_by, verified_at, ended_at, ended_by)
  ON TABLE public.student_guardian_relationships TO authenticated;

-- The only moves: pending -> verified (the student's principal, not the guardian themselves),
-- pending or verified -> revoked (the guardian or the principal). Ended stays ended.
CREATE OR REPLACE FUNCTION public.guardian_link_guard()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $f$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;
  IF OLD.verification_status = 'revoked' THEN
    RAISE EXCEPTION 'this guardian link has ended' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.verification_status = 'verified' THEN
    IF OLD.verification_status <> 'pending' OR NEW.guardian_id = public.get_my_id()
       OR NOT public.principal_of_student(NEW.student_id)
       OR NEW.verified_by IS DISTINCT FROM public.get_my_id() THEN
      RAISE EXCEPTION 'only the student''s principal confirms a guardian' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF NEW.verification_status = 'revoked' THEN
    IF NEW.ended_by IS DISTINCT FROM public.get_my_id() OR NEW.ended_at IS NULL
       OR NEW.verified_by IS DISTINCT FROM OLD.verified_by OR NEW.verified_at IS DISTINCT FROM OLD.verified_at THEN
      RAISE EXCEPTION 'an ended link says who ended it and when' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    RAISE EXCEPTION 'a guardian link is confirmed or ended, nothing else' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$f$;
DROP TRIGGER IF EXISTS guardian_link_guard ON public.student_guardian_relationships;
CREATE TRIGGER guardian_link_guard BEFORE UPDATE ON public.student_guardian_relationships
  FOR EACH ROW EXECUTE FUNCTION public.guardian_link_guard();

-- Guardian links for students at the schools the caller leads as principal, with names.
CREATE OR REPLACE FUNCTION public.school_guardian_links(p_status text)
RETURNS TABLE (id uuid, student_id uuid, guardian_id uuid, relationship_type text, verification_status text,
               created_at timestamptz, verified_at timestamptz, ended_at timestamptz,
               student_name text, guardian_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $f$
  SELECT g.id, g.student_id, g.guardian_id, g.relationship_type, g.verification_status, g.created_at,
         g.verified_at, g.ended_at,
         coalesce(s.display_name, s.full_name, 'Student'), coalesce(u.display_name, u.full_name, 'Guardian')
    FROM public.student_guardian_relationships g
    LEFT JOIN public.users s ON s.id = g.student_id
    LEFT JOIN public.users u ON u.id = g.guardian_id
   WHERE public.principal_of_student(g.student_id)
     AND (p_status IS NULL OR g.verification_status = p_status)
   ORDER BY g.created_at DESC, g.id;
$f$;
REVOKE ALL ON FUNCTION public.school_guardian_links(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.school_guardian_links(text) TO authenticated;

-- When a link ends, what it let the guardian read ends with it (revoked_at, kept).
CREATE OR REPLACE FUNCTION public.guardian_link_ended()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $f$
BEGIN
  IF NEW.verification_status = 'revoked' AND OLD.verification_status <> 'revoked'
     AND to_regclass('public.guardian_assessment_permissions') IS NOT NULL THEN
    EXECUTE 'UPDATE public.guardian_assessment_permissions SET revoked_at = greatest(now(), granted_at)
              WHERE relationship_id = $1 AND revoked_at IS NULL' USING NEW.id;
  END IF;
  RETURN NULL;
END;
$f$;
REVOKE ALL ON FUNCTION public.guardian_link_ended() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guardian_link_ended ON public.student_guardian_relationships;
CREATE TRIGGER guardian_link_ended AFTER UPDATE OF verification_status ON public.student_guardian_relationships
  FOR EACH ROW EXECUTE FUNCTION public.guardian_link_ended();

-- The caller's own links (as guardian or as student), with the other person's shown name, which
-- the caller can't read from users directly. Nothing else of theirs.
CREATE OR REPLACE FUNCTION public.my_family_links()
RETURNS TABLE (id uuid, student_id uuid, guardian_id uuid, relationship_type text, verification_status text,
               created_at timestamptz, other_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $f$
  SELECT g.id, g.student_id, g.guardian_id, g.relationship_type, g.verification_status, g.created_at,
         coalesce(o.display_name, o.full_name)
    FROM public.student_guardian_relationships g
    LEFT JOIN public.users o ON o.id = CASE WHEN g.guardian_id = public.get_my_id() THEN g.student_id ELSE g.guardian_id END
   WHERE g.guardian_id = public.get_my_id() OR g.student_id = public.get_my_id();
$f$;
REVOKE ALL ON FUNCTION public.my_family_links() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_family_links() TO authenticated;
