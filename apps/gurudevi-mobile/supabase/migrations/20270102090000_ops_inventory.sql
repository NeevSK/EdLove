-- ops.inventory (docs/architecture/domains/ops/inventory.md): what a school keeps and counts, and
-- what its teachers ask for. Not applied anywhere yet; safe to apply more than once.
--
-- What the live policies left open or closed off:
--   * Items: any bond with the school, ended ones too, read the stock, and any teacher or
--     principal bond (ended or not) could change or delete any row; every platform admin could
--     write every school's stock.
--   * Requests: a teacher could mark their own request approved or delivered, and the principal
--     could not see the requests at all.

-- The caller holds an active teacher or principal bond with the school.
CREATE OR REPLACE FUNCTION public.is_staff_of_school(p_school_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $f$
  SELECT EXISTS (
    SELECT 1 FROM public.bonds
     WHERE user_id = public.get_my_id() AND entity_type = 'SCHOOL'
       AND entity_id = p_school_id::text AND capacity IN ('teacher', 'principal')
       AND status = 'active'
  );
$f$;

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

-- Whether a classroom belongs to a school (RLS hides classrooms a caller doesn't teach in).
CREATE OR REPLACE FUNCTION public.classroom_in_school(p_classroom uuid, p_school uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $f$
  SELECT EXISTS (SELECT 1 FROM public.classrooms WHERE id = p_classroom AND school_id = p_school);
$f$;
REVOKE ALL ON FUNCTION public.classroom_in_school(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.classroom_in_school(uuid, uuid) TO authenticated;

-- Items: the school's active staff read and keep them; nobody deletes (retired = valid_to).
DROP POLICY IF EXISTS "inventory_items_school_manage" ON public.inventory_items;
DROP POLICY IF EXISTS "inventory_items_school_read" ON public.inventory_items;
DROP POLICY IF EXISTS "School staff read the stock" ON public.inventory_items;
DROP POLICY IF EXISTS "School staff add to the stock" ON public.inventory_items;
DROP POLICY IF EXISTS "School staff keep the stock" ON public.inventory_items;
CREATE POLICY "School staff read the stock" ON public.inventory_items
  FOR SELECT TO authenticated USING (public.is_staff_of_school(school_id));
CREATE POLICY "School staff add to the stock" ON public.inventory_items
  FOR INSERT TO authenticated WITH CHECK (public.is_staff_of_school(school_id) AND valid_to IS NULL);
CREATE POLICY "School staff keep the stock" ON public.inventory_items
  FOR UPDATE TO authenticated
  USING (public.is_staff_of_school(school_id) AND valid_to IS NULL)
  WITH CHECK (public.is_staff_of_school(school_id));
REVOKE DELETE ON TABLE public.inventory_items FROM authenticated;
REVOKE UPDATE ON TABLE public.inventory_items FROM authenticated;
GRANT UPDATE (name, category, quantity, unit, condition, location, last_audit_at, valid_to, updated_at)
  ON TABLE public.inventory_items TO authenticated;
DO $f$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inventory_items_condition_check') THEN
    -- NOT VALID: older rows may hold other words; new and changed rows may not.
    ALTER TABLE public.inventory_items ADD CONSTRAINT inventory_items_condition_check
      CHECK (condition IN ('good', 'fair', 'poor', 'broken')) NOT VALID;
  END IF;
END;
$f$;

-- Requests: who decided and when; a withdrawn request is kept.
ALTER TABLE public.inventory_requests
  ADD COLUMN IF NOT EXISTS decided_by uuid REFERENCES public.users(id),
  ADD COLUMN IF NOT EXISTS decided_at timestamptz;
ALTER TABLE public.inventory_requests DROP CONSTRAINT IF EXISTS inventory_requests_status_check;
ALTER TABLE public.inventory_requests ADD CONSTRAINT inventory_requests_status_check
  CHECK (status = ANY (ARRAY['pending', 'approved', 'delivered', 'rejected', 'withdrawn']));

DROP POLICY IF EXISTS "Teachers can manage their own requests" ON public.inventory_requests;
DROP POLICY IF EXISTS "Teachers and their principal read requests" ON public.inventory_requests;
DROP POLICY IF EXISTS "Teachers ask their school" ON public.inventory_requests;
DROP POLICY IF EXISTS "Teachers and their principal move requests" ON public.inventory_requests;
CREATE POLICY "Teachers and their principal read requests" ON public.inventory_requests
  FOR SELECT TO authenticated
  USING (teacher_id = public.get_my_id() OR public.is_principal_of_school(school_id));
CREATE POLICY "Teachers ask their school" ON public.inventory_requests
  FOR INSERT TO authenticated
  WITH CHECK (teacher_id = public.get_my_id() AND public.is_staff_of_school(school_id)
              AND status = 'pending' AND decided_by IS NULL AND decided_at IS NULL);
CREATE POLICY "Teachers and their principal move requests" ON public.inventory_requests
  FOR UPDATE TO authenticated
  USING (teacher_id = public.get_my_id() OR public.is_principal_of_school(school_id))
  WITH CHECK (teacher_id = public.get_my_id() OR public.is_principal_of_school(school_id));
REVOKE UPDATE, DELETE ON TABLE public.inventory_requests FROM authenticated;
GRANT UPDATE (status, decided_by, decided_at) ON TABLE public.inventory_requests TO authenticated;

-- The only moves: the teacher takes back a waiting request; the principal approves or refuses it,
-- then marks an approved one delivered, naming themselves.
CREATE OR REPLACE FUNCTION public.supply_request_guard()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $f$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;
  IF NEW.status = 'withdrawn' AND OLD.status = 'pending' AND OLD.teacher_id = public.get_my_id()
     AND NEW.decided_by IS NULL THEN
    RETURN NEW;
  END IF;
  IF public.is_principal_of_school(OLD.school_id) AND NEW.decided_by = public.get_my_id()
     AND ((OLD.status = 'pending' AND NEW.status IN ('approved', 'rejected'))
          OR (OLD.status = 'approved' AND NEW.status = 'delivered')) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a request is taken back by its teacher, or decided by the school''s principal'
    USING ERRCODE = 'insufficient_privilege';
END;
$f$;
DROP TRIGGER IF EXISTS supply_request_guard ON public.inventory_requests;
CREATE TRIGGER supply_request_guard BEFORE UPDATE ON public.inventory_requests
  FOR EACH ROW EXECUTE FUNCTION public.supply_request_guard();

-- Requests at a school with the asker's name, for the asker (their own) and the principal (all).
CREATE OR REPLACE FUNCTION public.school_supply_requests(p_school uuid)
RETURNS TABLE (id uuid, school_id uuid, teacher_id uuid, item_name text, quantity text, reason text,
               status text, priority text, classroom_id uuid, decided_by uuid, decided_at timestamptz,
               created_at timestamptz, asker_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $f$
  SELECT r.id, r.school_id, r.teacher_id, r.item_name, r.quantity, r.reason, r.status, r.priority,
         r.classroom_id, r.decided_by, r.decided_at, r.created_at,
         coalesce(u.display_name, u.full_name)
    FROM public.inventory_requests r
    LEFT JOIN public.users u ON u.id = r.teacher_id
   WHERE r.school_id = p_school
     AND (r.teacher_id = public.get_my_id() OR public.is_principal_of_school(p_school));
$f$;
REVOKE ALL ON FUNCTION public.school_supply_requests(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.school_supply_requests(uuid) TO authenticated;
