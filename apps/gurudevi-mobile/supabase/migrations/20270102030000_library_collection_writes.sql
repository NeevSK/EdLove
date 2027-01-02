-- library.collections writes (docs/architecture/domains/library/collections.md): a maker's own
-- collections, made, changed, filled and withdrawn. Not applied anywhere yet; safe to apply more
-- than once.
--
-- What the live policies left open:
--   * "Users can manage their own collections" was FOR ALL, so a maker could mark their own
--     collection verified or official, and set its fork, use and endorsement counts.
--   * The read policy went by is_public or verified, while the API and the screens go by
--     visibility, so a collection shared as visibility 'public' stayed hidden under RLS.
--   * A collection could only be deleted, not withdrawn, so forks lost what they came from.
--   * Its resources were kept twice (resource_ids and collection_nodes); the API now reads and
--     writes collection_nodes only, and keeps resource_ids in step for older readers.

ALTER TABLE public.collections ADD COLUMN IF NOT EXISTS withdrawn_at timestamptz;

DROP POLICY IF EXISTS "Public collections are viewable by everyone" ON public.collections;
DROP POLICY IF EXISTS "Users can manage their own collections" ON public.collections;
DROP POLICY IF EXISTS "Shared collections are readable" ON public.collections;
CREATE POLICY "Shared collections are readable" ON public.collections
  FOR SELECT TO anon, authenticated
  USING (creator_id = public.get_my_id()
         OR (withdrawn_at IS NULL AND (visibility = 'public' OR is_public = true OR verified = true)));
DROP POLICY IF EXISTS "People make their own collections" ON public.collections;
CREATE POLICY "People make their own collections" ON public.collections
  FOR INSERT TO authenticated
  WITH CHECK (creator_id = public.get_my_id() AND NOT coalesce(verified, false) AND NOT is_official
              AND forks = 0 AND used_by_count = 0 AND endorsements = 0 AND withdrawn_at IS NULL);
DROP POLICY IF EXISTS "Makers change their collections" ON public.collections;
CREATE POLICY "Makers change their collections" ON public.collections
  FOR UPDATE TO authenticated
  USING (creator_id = public.get_my_id())
  WITH CHECK (creator_id = public.get_my_id());

-- A maker changes only what a maker decides; marks and counts are not theirs.
REVOKE UPDATE, DELETE ON TABLE public.collections FROM authenticated;
GRANT UPDATE (name, description, icon_emoji, visibility, is_public, subjects, grades, topics, thumbnail_url,
              resource_ids, updated_at, withdrawn_at)
  ON TABLE public.collections TO authenticated;

-- Once withdrawn, a collection stays as it was.
CREATE OR REPLACE FUNCTION public.collection_withdrawn_guard()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $f$
BEGIN
  IF OLD.withdrawn_at IS NOT NULL THEN
    RAISE EXCEPTION 'this collection was withdrawn' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$f$;
DROP TRIGGER IF EXISTS collections_withdrawn_guard ON public.collections;
CREATE TRIGGER collections_withdrawn_guard BEFORE UPDATE ON public.collections
  FOR EACH ROW EXECUTE FUNCTION public.collection_withdrawn_guard();

-- Membership: the maker of a collection that is not withdrawn adds, moves and takes out.
DROP POLICY IF EXISTS "Makers move resources in their collections" ON public.collection_nodes;
CREATE POLICY "Makers move resources in their collections" ON public.collection_nodes
  FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.collections c
                  WHERE c.id = collection_nodes.collection_id AND c.creator_id = public.get_my_id()
                    AND c.withdrawn_at IS NULL))
  WITH CHECK (EXISTS (SELECT 1 FROM public.collections c
                       WHERE c.id = collection_nodes.collection_id AND c.creator_id = public.get_my_id()
                         AND c.withdrawn_at IS NULL));
REVOKE UPDATE ON TABLE public.collection_nodes FROM authenticated;
GRANT UPDATE (position) ON TABLE public.collection_nodes TO authenticated;

-- One place per resource: the live constraint collection_nodes_collection_id_node_id_key holds it.
