-- ops.institutions.everySchool and ops.institutions.totals
-- (docs/architecture/domains/ops/institutions.md): platform staff, an active PLATFORM admin
-- bond, read every school and how big the platform is. Working default of 2 Jan 2027: schools
-- and counts only, no list of people. Before 6 Nov the founder screens read schools and users
-- straight from the app, and get_ecosystem_stats let any account holding any 'admin' bond in,
-- counting as the caller (so through its own RLS). Both functions here refuse anyone who is not
-- platform staff. Not applied to any database by this change.

-- The same helper as migration 20270102040000 (library), so either may come first.
CREATE OR REPLACE FUNCTION public.is_platform_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $f$
  SELECT EXISTS (
    SELECT 1 FROM public.bonds b
     WHERE b.user_id = public.get_my_id() AND b.entity_type = 'PLATFORM'
       AND lower(b.capacity) = 'admin' AND b.status = 'active'
       AND (b.valid_until IS NULL OR b.valid_until > now()));
$f$;
REVOKE ALL ON FUNCTION public.is_platform_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_platform_admin() TO authenticated;

CREATE OR REPLACE FUNCTION public.platform_schools(
  p_include_closed boolean, p_after_name text, p_after_id uuid, p_limit integer)
RETURNS TABLE (id uuid, name text, handle text, created_at timestamptz, deleted_at timestamptz,
  tenant_kind text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $f$
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'platform staff only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT s.id, s.name, s.handle, s.created_at, s.deleted_at, s.tenant_kind
      FROM public.schools s
     WHERE (p_include_closed OR s.deleted_at IS NULL)
       AND (p_after_name IS NULL OR (s.name, s.id) > (p_after_name, p_after_id))
     ORDER BY s.name, s.id
     LIMIT least(greatest(p_limit, 1), 101);
END;
$f$;
REVOKE ALL ON FUNCTION public.platform_schools(boolean, text, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_schools(boolean, text, uuid, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.platform_totals()
RETURNS TABLE (schools integer, people integer, students integer, teachers integer,
  principals integer, classrooms integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $f$
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'platform staff only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT
    (SELECT count(*)::int FROM public.schools WHERE deleted_at IS NULL),
    (SELECT count(*)::int FROM public.users WHERE deleted_at IS NULL),
    (SELECT count(DISTINCT user_id)::int FROM public.bonds WHERE capacity = 'student' AND status = 'active'),
    (SELECT count(DISTINCT user_id)::int FROM public.bonds WHERE capacity = 'teacher' AND status = 'active'),
    (SELECT count(DISTINCT user_id)::int FROM public.bonds WHERE capacity = 'principal' AND status = 'active'),
    (SELECT count(*)::int FROM public.classrooms WHERE deleted_at IS NULL AND NOT is_archived);
END;
$f$;
REVOKE ALL ON FUNCTION public.platform_totals() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_totals() TO authenticated;
