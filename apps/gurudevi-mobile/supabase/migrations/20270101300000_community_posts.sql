-- community.posts, what members say to a group (docs/architecture/domains/community/posts.md).
-- Written 2027-01-01 with the API operations that need it; not yet applied anywhere. Apply it
-- after 20270101290000_community_groups.sql. Safe to apply repeatedly.
--
-- Live (14 Dec dump):
-- - "Users cannot see posts from blocked users" is permissive, so it is OR'd with the members
--   rule: every account reads every post of every group, hidden ones too.
-- - "Anyone in school can read comments" is USING (true) for anon and authenticated: anyone,
--   signed in or not, reads every comment.
-- - Comments, reactions and poll votes can be written on any post, by someone not in its group;
--   "Users can vote" is WITH CHECK (true), so anyone can vote as anyone.
-- - Authors delete posts and comments outright; a group's admins cannot take anything down.
-- - community_entity_versions shows every comment snapshot to every account (comments carry no
--   school, so the school check falls to its "IS NULL" branch), removed ones included.

CREATE OR REPLACE FUNCTION public.post_group(p_post_id uuid)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT group_id FROM public.community_posts WHERE id = p_post_id;
$$;

-- Posts: the members rule stays; blocked people's posts are hidden on top of it.
DROP POLICY IF EXISTS "Users cannot see posts from blocked users" ON public.community_posts;
DROP POLICY IF EXISTS "Posts from blocked people stay hidden" ON public.community_posts;
CREATE POLICY "Posts from blocked people stay hidden" ON public.community_posts
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT EXISTS (
    SELECT 1 FROM public.user_blocks b
     WHERE (b.blocker_id = public.get_my_id() AND b.blocked_id = community_posts.author_id)
        OR (b.blocker_id = community_posts.author_id AND b.blocked_id = public.get_my_id())
  ));
DROP POLICY IF EXISTS "Authors can update/delete posts" ON public.community_posts;
DROP POLICY IF EXISTS "Authors change their posts" ON public.community_posts;
CREATE POLICY "Authors change their posts" ON public.community_posts
  FOR UPDATE TO authenticated
  USING (author_id = public.get_my_id()) WITH CHECK (author_id = public.get_my_id());
DROP POLICY IF EXISTS "Group admins take posts down" ON public.community_posts;
CREATE POLICY "Group admins take posts down" ON public.community_posts
  FOR UPDATE TO authenticated
  USING (public.is_group_admin(group_id)) WITH CHECK (public.is_group_admin(group_id));

-- Comments: read by whoever can see the post, written by members of its group.
DROP POLICY IF EXISTS "Anyone in school can read comments" ON public.community_comments;
DROP POLICY IF EXISTS "Users can manage own comments" ON public.community_comments;
DROP POLICY IF EXISTS "Comments are read with their post" ON public.community_comments;
CREATE POLICY "Comments are read with their post" ON public.community_comments
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.community_posts p WHERE p.id = community_comments.post_id));
DROP POLICY IF EXISTS "Members answer posts" ON public.community_comments;
CREATE POLICY "Members answer posts" ON public.community_comments
  FOR INSERT TO authenticated
  WITH CHECK (author_id = public.get_my_id() AND public.is_group_member(public.post_group(post_id)));
DROP POLICY IF EXISTS "Authors and admins change comments" ON public.community_comments;
CREATE POLICY "Authors and admins change comments" ON public.community_comments
  FOR UPDATE TO authenticated
  USING (author_id = public.get_my_id() OR public.is_group_admin(public.post_group(post_id)))
  WITH CHECK (author_id = public.get_my_id() OR public.is_group_admin(public.post_group(post_id)));

-- What someone wrote is changed only by them, and something taken down stays as it was. The
-- service (not an account) is not held to this.
CREATE OR REPLACE FUNCTION public.community_words_guard()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF current_user <> 'authenticated' THEN
    RETURN NEW;
  END IF;
  IF OLD.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'something taken down is kept as it was' USING ERRCODE = '42501';
  END IF;
  IF NEW.author_id IS DISTINCT FROM OLD.author_id
     OR (NEW.content IS DISTINCT FROM OLD.content AND OLD.author_id IS DISTINCT FROM public.get_my_id()) THEN
    RAISE EXCEPTION 'only its author changes what they wrote' USING ERRCODE = '42501';
  END IF;
  -- A comment has no group, picture or poll; a nested IF keeps those fields unread for it.
  IF TG_TABLE_NAME = 'community_posts' THEN
    IF NEW.group_id IS DISTINCT FROM OLD.group_id
       OR ((NEW.media_url IS DISTINCT FROM OLD.media_url OR NEW.poll_data IS DISTINCT FROM OLD.poll_data)
           AND OLD.author_id IS DISTINCT FROM public.get_my_id()) THEN
      RAISE EXCEPTION 'only its author changes what they wrote' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS community_posts_words_guard ON public.community_posts;
CREATE TRIGGER community_posts_words_guard BEFORE UPDATE ON public.community_posts
  FOR EACH ROW EXECUTE FUNCTION public.community_words_guard();
DROP TRIGGER IF EXISTS community_comments_words_guard ON public.community_comments;
CREATE TRIGGER community_comments_words_guard BEFORE UPDATE ON public.community_comments
  FOR EACH ROW EXECUTE FUNCTION public.community_words_guard();

-- Reactions: one per person and post, by members of the post's group.
DROP POLICY IF EXISTS "Users can manage their own reactions" ON public.community_reactions;
DROP POLICY IF EXISTS "Members react to posts" ON public.community_reactions;
CREATE POLICY "Members react to posts" ON public.community_reactions
  FOR INSERT TO authenticated
  WITH CHECK (user_id = public.get_my_id() AND public.is_group_member(public.post_group(post_id)));
DROP POLICY IF EXISTS "People change their own reaction" ON public.community_reactions;
CREATE POLICY "People change their own reaction" ON public.community_reactions
  FOR UPDATE TO authenticated
  USING (user_id = public.get_my_id()) WITH CHECK (user_id = public.get_my_id());
DROP POLICY IF EXISTS "People take back their own reaction" ON public.community_reactions;
CREATE POLICY "People take back their own reaction" ON public.community_reactions
  FOR DELETE TO authenticated
  USING (user_id = public.get_my_id());
CREATE UNIQUE INDEX IF NOT EXISTS community_reactions_one_per_person
  ON public.community_reactions (post_id, user_id);

-- Poll votes: read and cast by members of the post's group, one each (the live unique key),
-- changed but not taken away.
DROP POLICY IF EXISTS "Users can view poll votes" ON public.community_poll_votes;
DROP POLICY IF EXISTS "Users can vote" ON public.community_poll_votes;
DROP POLICY IF EXISTS "Members see a poll's votes" ON public.community_poll_votes;
CREATE POLICY "Members see a poll's votes" ON public.community_poll_votes
  FOR SELECT TO authenticated
  USING (public.is_group_member(public.post_group(post_id)));
DROP POLICY IF EXISTS "Members vote as themselves" ON public.community_poll_votes;
CREATE POLICY "Members vote as themselves" ON public.community_poll_votes
  FOR INSERT TO authenticated
  WITH CHECK (user_id = public.get_my_id() AND public.is_group_member(public.post_group(post_id)));
DROP POLICY IF EXISTS "Members change their vote" ON public.community_poll_votes;
CREATE POLICY "Members change their vote" ON public.community_poll_votes
  FOR UPDATE TO authenticated
  USING (user_id = public.get_my_id())
  WITH CHECK (user_id = public.get_my_id() AND public.is_group_member(public.post_group(post_id)));

-- Earlier versions of posts and comments: seen only by the group's active members.
DROP POLICY IF EXISTS "community_entity_versions_select_own_scope" ON public.community_entity_versions;
DROP POLICY IF EXISTS "Versions are seen by the group" ON public.community_entity_versions;
CREATE POLICY "Versions are seen by the group" ON public.community_entity_versions
  FOR SELECT TO authenticated
  USING (
    (entity_type IN ('community_post', 'group_message')
      AND public.is_group_member(coalesce(snapshot -> 'after' ->> 'group_id', snapshot -> 'before' ->> 'group_id',
                                          snapshot ->> 'group_id')::uuid))
    OR (entity_type = 'community_comment'
      AND public.is_group_member(public.post_group(coalesce(snapshot -> 'after' ->> 'post_id',
                                          snapshot -> 'before' ->> 'post_id', snapshot ->> 'post_id')::uuid)))
  );
