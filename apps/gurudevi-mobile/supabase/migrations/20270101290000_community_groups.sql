-- community.groups, a school's groups and who is in them
-- (docs/architecture/domains/community/groups.md). Written 2027-01-01 with the API operations
-- that need it; not yet applied anywhere. Apply it before deploying an API that serves the new
-- community.groups operations. Safe to apply repeatedly.
--
-- Live (14 Dec dump):
-- - "Users can join groups" lets anyone insert their own membership with any role and status,
--   so anyone can make themselves an active admin of any group. group_members_management_v3
--   lets a member update their own row any way, including their role.
-- - "Anyone can view groups" shows every group, hidden ones too, to every account.
-- - "Creators and admins can manage groups" lets anyone create a group in any school, and
--   delete groups.
-- - The member count trigger runs as the caller, so a member's join cannot update the group's
--   row and the count goes stale.
-- - Nothing keeps a person to one membership row per group (the model says @@unique).
-- - School provisioning makes the founder's role 'owner', which is_group_admin does not count.

-- A person with an active bond of any capacity in the school.
CREATE OR REPLACE FUNCTION public.holds_school_bond(p_school_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.bonds
     WHERE user_id = public.get_my_id() AND entity_type = 'SCHOOL'
       AND entity_id = p_school_id::text AND status = 'active'
  );
$$;

-- An admin of the group; provisioning's 'owner' counts as one (one naming policy comes later).
CREATE OR REPLACE FUNCTION public.is_group_admin(p_group_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.community_group_members
     WHERE group_id = p_group_id AND user_id = public.get_my_id()
       AND role IN ('admin', 'owner') AND status = 'active'
  );
$$;

-- A membership can end (left, or declined) and keeps when; one row per person and group.
ALTER TABLE public.community_group_members ADD COLUMN IF NOT EXISTS ended_at timestamptz;
ALTER TABLE public.community_group_members DROP CONSTRAINT IF EXISTS community_group_members_status_check;
ALTER TABLE public.community_group_members ADD CONSTRAINT community_group_members_status_check
  CHECK (status IN ('pending', 'active', 'rejected', 'left'));
CREATE UNIQUE INDEX IF NOT EXISTS community_group_members_one_per_person
  ON public.community_group_members (group_id, user_id);

-- The count is kept by the group, whoever joins.
ALTER FUNCTION public.update_group_member_count() SECURITY DEFINER;

-- Groups: a public group is seen by everyone, a hidden one by its creator and the people in it
-- or asking. A group is started by someone with an active bond in its school, and run by its
-- creator and admins. Groups are not deleted.
DROP POLICY IF EXISTS "Anyone can view groups" ON public.community_groups;
DROP POLICY IF EXISTS "Groups are seen by the school or their members" ON public.community_groups;
CREATE POLICY "Groups are seen by the school or their members" ON public.community_groups
  FOR SELECT TO authenticated
  USING (
    coalesce(is_public, true)
    OR created_by = public.get_my_id()
    OR EXISTS (SELECT 1 FROM public.community_group_members m
                WHERE m.group_id = community_groups.id AND m.user_id = public.get_my_id()
                  AND m.status IN ('pending', 'active'))
  );
DROP POLICY IF EXISTS "Creators and admins can manage groups" ON public.community_groups;
DROP POLICY IF EXISTS "People start groups in their school" ON public.community_groups;
CREATE POLICY "People start groups in their school" ON public.community_groups
  FOR INSERT TO authenticated
  WITH CHECK (created_by = public.get_my_id() AND public.holds_school_bond(school_id));
DROP POLICY IF EXISTS "Creators and admins run groups" ON public.community_groups;
CREATE POLICY "Creators and admins run groups" ON public.community_groups
  FOR UPDATE TO authenticated
  USING (created_by = public.get_my_id() OR public.is_group_admin(id))
  WITH CHECK (created_by = public.get_my_id() OR public.is_group_admin(id));

-- Members: joining stays as group_members_join says (role member, active only in an open
-- group). The creator makes themselves the first admin. A person leaves, or asks again, on
-- their own row as a plain member. Admins manage everyone's rows.
DROP POLICY IF EXISTS "Users can join groups" ON public.community_group_members;
DROP POLICY IF EXISTS "group_members_management_v3" ON public.community_group_members;
DROP POLICY IF EXISTS "Creators become the first admin" ON public.community_group_members;
CREATE POLICY "Creators become the first admin" ON public.community_group_members
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = public.get_my_id() AND role IN ('admin', 'owner') AND status = 'active'
    AND EXISTS (SELECT 1 FROM public.community_groups g
                 WHERE g.id = community_group_members.group_id AND g.created_by = public.get_my_id())
  );
DROP POLICY IF EXISTS "Members leave or ask again" ON public.community_group_members;
CREATE POLICY "Members leave or ask again" ON public.community_group_members
  FOR UPDATE TO authenticated
  USING (user_id = public.get_my_id())
  WITH CHECK (
    user_id = public.get_my_id() AND role = 'member'
    AND (
      status = 'left'
      OR EXISTS (SELECT 1 FROM public.community_groups g
                  WHERE g.id = community_group_members.group_id
                    AND ((g.join_policy = 'open' AND community_group_members.status = 'active')
                      OR (g.join_policy IN ('approval_required', 'invite_only')
                          AND community_group_members.status = 'pending')))
    )
  );
DROP POLICY IF EXISTS "Group admins manage members" ON public.community_group_members;
CREATE POLICY "Group admins manage members" ON public.community_group_members
  FOR ALL TO authenticated
  USING (public.is_group_admin(group_id))
  WITH CHECK (public.is_group_admin(group_id));

-- The names a group shows: its active members to its members, and the requests waiting to its
-- admins. RLS shows no one else's users row.
CREATE OR REPLACE FUNCTION public.group_member_names(p_group_id uuid)
RETURNS TABLE (person_id uuid, display_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $f$
  SELECT u.id, coalesce(nullif(u.display_name, ''), 'Member')::text
    FROM public.community_group_members m
    JOIN public.users u ON u.id = m.user_id
   WHERE m.group_id = p_group_id
     AND ((m.status = 'active' AND public.is_group_member(p_group_id))
       OR public.is_group_admin(p_group_id));
$f$;
REVOKE ALL ON FUNCTION public.group_member_names(uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.group_member_names(uuid) TO authenticated;
