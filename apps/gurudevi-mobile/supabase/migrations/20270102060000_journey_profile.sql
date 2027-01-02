-- journey.profile (docs/architecture/domains/journey/profile.md): a person's own profile, the
-- links on it, and the card others see. Not applied anywhere yet; safe to apply more than once.
--
-- What the live policies left open:
--   * "Users can update their own profile" and "user_update_own" were permissive with no check,
--     so they undid "Users can update safe profile fields": a person could set their own
--     capacity, school, pricing tier, citizenship, Thuthimal gift or deletion marks.
--   * Every signed-in account could read every public profile link of everyone, children
--     included, whether or not they could see the person.

DROP POLICY IF EXISTS "Users can update their own profile" ON public.users;
DROP POLICY IF EXISTS "user_update_own" ON public.users;

-- What a signed-in person may never change on their own row, whichever policy lets them write
-- it. Security-definer functions (account deletion, gifts, bonds) run as their owner, not as an
-- account, so they still may.
CREATE OR REPLACE FUNCTION public.users_protected_columns_guard()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $f$
BEGIN
  IF current_user IN ('authenticated', 'anon') AND (
       NEW.id IS DISTINCT FROM OLD.id
    OR NEW.email IS DISTINCT FROM OLD.email
    OR NEW.capacity IS DISTINCT FROM OLD.capacity
    OR NEW.school_id IS DISTINCT FROM OLD.school_id
    OR NEW.pricing_tier IS DISTINCT FROM OLD.pricing_tier
    OR NEW.citizenship IS DISTINCT FROM OLD.citizenship
    OR NEW.tenant_kind IS DISTINCT FROM OLD.tenant_kind
    OR NEW.is_thuthimal IS DISTINCT FROM OLD.is_thuthimal
    OR NEW.thuthimal_gifter IS DISTINCT FROM OLD.thuthimal_gifter
    OR NEW.thuthimal_gifted_at IS DISTINCT FROM OLD.thuthimal_gifted_at
    OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
    OR NEW.deleted_by IS DISTINCT FROM OLD.deleted_by
    OR NEW.deletion_reason IS DISTINCT FROM OLD.deletion_reason
    OR NEW.escrowed_recovery_key IS DISTINCT FROM OLD.escrowed_recovery_key) THEN
    RAISE EXCEPTION 'that part of an account is not the person''s to change' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$f$;
DROP TRIGGER IF EXISTS users_protected_columns_guard ON public.users;
CREATE TRIGGER users_protected_columns_guard BEFORE UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.users_protected_columns_guard();

-- Whether the caller may see someone's card: it is theirs, or the person keeps a public profile
-- and both hold an active bond with the same school.
CREATE OR REPLACE FUNCTION public.may_see_profile(p_person uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $f$
  SELECT p_person = public.get_my_id()
      OR EXISTS (
        SELECT 1 FROM public.users u
         WHERE u.id = p_person AND u.deleted_at IS NULL AND coalesce(u.public_profile, true)
           AND EXISTS (
             SELECT 1 FROM public.bonds mine
               JOIN public.bonds theirs ON theirs.entity_id = mine.entity_id AND theirs.entity_type = mine.entity_type
              WHERE mine.user_id = public.get_my_id() AND theirs.user_id = p_person
                AND mine.entity_type = 'SCHOOL'
                AND mine.status = 'active' AND theirs.status = 'active'
                AND (mine.valid_until IS NULL OR mine.valid_until > now())
                AND (theirs.valid_until IS NULL OR theirs.valid_until > now())));
$f$;

-- Someone's card, as far as they show it, or nothing.
CREATE OR REPLACE FUNCTION public.profile_card(p_person uuid)
RETURNS TABLE (id uuid, display_name text, username text, avatar_url text, bio text, capacity_label text,
               experience_years integer, subjects_taught text[], qualifications text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $f$
  SELECT u.id, coalesce(u.display_name, u.full_name), u.username, u.avatar_url, u.bio, u.capacity_label,
         u.experience_years, u.subjects_taught, u.qualifications
    FROM public.users u
   WHERE u.id = p_person AND u.deleted_at IS NULL AND public.may_see_profile(p_person);
$f$;

-- The links someone shows on their card, or nothing.
CREATE OR REPLACE FUNCTION public.profile_card_links(p_person uuid)
RETURNS TABLE (id uuid, user_id uuid, platform text, url text, is_public boolean, order_index integer,
               created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $f$
  SELECT l.id, l.user_id, l.platform, l.url, l.is_public, l.order_index, l.created_at
    FROM public.user_social_links l
   WHERE l.user_id = p_person AND (l.user_id = public.get_my_id() OR l.is_public)
     AND public.may_see_profile(p_person)
   ORDER BY l.order_index, l.created_at, l.id;
$f$;
REVOKE ALL ON FUNCTION public.may_see_profile(uuid), public.profile_card(uuid), public.profile_card_links(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.may_see_profile(uuid), public.profile_card(uuid), public.profile_card_links(uuid) TO authenticated;

-- Links: a person reads and keeps their own; others see them only through profile_card_links.
DROP POLICY IF EXISTS "Anyone can view public social links" ON public.user_social_links;
DROP POLICY IF EXISTS "People read their own profile links" ON public.user_social_links;
CREATE POLICY "People read their own profile links" ON public.user_social_links
  FOR SELECT TO authenticated
  USING (user_id = public.get_my_id());
