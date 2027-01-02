-- library.resources writes (docs/architecture/domains/library/resources.md): a person adds,
-- changes and withdraws their own resources; platform staff verify them and mark broken links.
-- Not applied anywhere yet; safe to apply more than once.
--
-- What the live policies left open:
--   * Anyone could add a resource already marked verified, ministry-official, or with any counts.
--   * No one could change or withdraw a resource once added (no update policy), so a mistake
--     stayed forever; before 6 Nov the server did it as the service role.
--   * Verifying and marking links had no path but the service role.

ALTER TABLE public.nodes ADD COLUMN IF NOT EXISTS withdrawn_at timestamptz;

-- Platform staff: an active admin bond on the platform.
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

DROP POLICY IF EXISTS "Public library nodes are viewable by everyone" ON public.nodes;
DROP POLICY IF EXISTS "Shared library resources are readable" ON public.nodes;
CREATE POLICY "Shared library resources are readable" ON public.nodes
  FOR SELECT TO anon, authenticated
  USING (withdrawn_at IS NULL AND (visibility = 'public' OR verified = true));

DROP POLICY IF EXISTS "nodes_community_insert" ON public.nodes;
DROP POLICY IF EXISTS "People add their own resources" ON public.nodes;
CREATE POLICY "People add their own resources" ON public.nodes
  FOR INSERT TO authenticated
  WITH CHECK (creator_id = public.get_my_id() AND NOT verified AND verified_by IS NULL
              AND NOT coalesce(is_ministry_official, false) AND NOT coalesce(curriculum_aligned, false)
              AND views = 0 AND uses_count = 0 AND endorsements = 0 AND bookmarks = 0
              AND coalesce(fail_count, 0) = 0 AND withdrawn_at IS NULL);

DROP POLICY IF EXISTS "Makers change their resources" ON public.nodes;
CREATE POLICY "Makers change their resources" ON public.nodes
  FOR UPDATE TO authenticated
  USING (creator_id = public.get_my_id())
  WITH CHECK (creator_id = public.get_my_id());

-- A maker changes only what a maker decides; checks, marks and counts are not theirs.
REVOKE UPDATE, DELETE ON TABLE public.nodes FROM authenticated;
GRANT UPDATE (title, description, url, thumbnail_url, type, format, subjects, topics, grades, difficulty,
              language, tags, visibility, is_community, license, copyright_notice, file_path,
              title_si, title_ta, title_en, description_si, description_ta, description_en,
              updated_at, withdrawn_at)
  ON TABLE public.nodes TO authenticated;

-- Once withdrawn, a resource stays as it was (platform staff may still mark its link).
CREATE OR REPLACE FUNCTION public.library_resource_withdrawn_guard()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $f$
BEGIN
  -- Platform staff's functions run as their owner, not as a signed-in account.
  IF OLD.withdrawn_at IS NOT NULL AND current_user IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION 'this resource was withdrawn' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$f$;
DROP TRIGGER IF EXISTS nodes_withdrawn_guard ON public.nodes;
CREATE TRIGGER nodes_withdrawn_guard BEFORE UPDATE ON public.nodes
  FOR EACH ROW EXECUTE FUNCTION public.library_resource_withdrawn_guard();

-- Platform staff verify a resource. Returns false when there is no such resource.
CREATE OR REPLACE FUNCTION public.verify_library_resource(p_resource uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $f$
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'only platform staff verify resources' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.nodes SET verified = true, verified_by = public.get_my_id(), updated_at = now()
   WHERE id = p_resource AND withdrawn_at IS NULL;
  RETURN FOUND;
END;
$f$;

-- Platform staff mark a resource's link broken and count the failure.
CREATE OR REPLACE FUNCTION public.mark_library_link_broken(p_resource uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $f$
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'only platform staff mark links' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.nodes SET link_status = 'broken', fail_count = coalesce(fail_count, 0) + 1,
         last_checked_at = now(), updated_at = now()
   WHERE id = p_resource;
  RETURN FOUND;
END;
$f$;
REVOKE ALL ON FUNCTION public.verify_library_resource(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mark_library_link_broken(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_library_resource(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_library_link_broken(uuid) TO authenticated;
