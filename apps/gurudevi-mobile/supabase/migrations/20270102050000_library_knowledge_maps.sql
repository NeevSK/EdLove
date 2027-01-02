-- Knowledge maps (library.collections maps, openMap, saveMap, shareMap, stopSharingMap): a map
-- someone draws is theirs alone unless they make it public or give out a link that stops working.
-- Not applied anywhere yet; safe to apply more than once.
--
-- What the live policies left open:
--   * share_token had a random default and share_token_expires_at none, and the read policy let
--     anyone (signed in or not) read any map with a token that never expires: every map anyone
--     had drawn was readable by everyone.
--   * A share link was read by listing the table, so anyone could read every shared map and its
--     token without knowing the link.

ALTER TABLE public.mapping_topologies ALTER COLUMN share_token DROP DEFAULT;
-- Tokens nobody asked for (the default, never expiring) are withdrawn.
UPDATE public.mapping_topologies SET share_token = NULL
 WHERE share_token IS NOT NULL AND share_token_expires_at IS NULL;

DROP POLICY IF EXISTS "Public can view public or shared topologies" ON public.mapping_topologies;
DROP POLICY IF EXISTS "Public maps are readable" ON public.mapping_topologies;
CREATE POLICY "Public maps are readable" ON public.mapping_topologies
  FOR SELECT TO anon, authenticated
  USING (is_public = true);

DROP POLICY IF EXISTS "Owners can manage their own topologies" ON public.mapping_topologies;
DROP POLICY IF EXISTS "People keep their own maps" ON public.mapping_topologies;
CREATE POLICY "People keep their own maps" ON public.mapping_topologies
  FOR ALL TO authenticated
  USING (owner_id = public.get_my_id())
  WITH CHECK (owner_id = public.get_my_id());
REVOKE ALL ON TABLE public.mapping_topologies FROM anon;

-- A share link opens one map while it works, and shows neither its token nor any other map.
CREATE OR REPLACE FUNCTION public.open_shared_map(p_token text)
RETURNS TABLE (id uuid, owner_id uuid, name text, description text, nodes jsonb, links jsonb,
               supported_perspectives text[], context jsonb, is_public boolean,
               created_at timestamptz, updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $f$
  SELECT m.id, m.owner_id, m.name, m.description, m.nodes, m.links, m.supported_perspectives, m.context,
         m.is_public, m.created_at, m.updated_at
    FROM public.mapping_topologies m
   WHERE length(p_token) >= 32 AND m.share_token = p_token
     AND m.share_token_expires_at IS NOT NULL AND m.share_token_expires_at > now();
$f$;
REVOKE ALL ON FUNCTION public.open_shared_map(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.open_shared_map(text) TO anon, authenticated;
