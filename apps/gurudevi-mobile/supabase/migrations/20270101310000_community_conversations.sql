-- community.conversations (docs/architecture/domains/community/conversations.md): direct
-- conversations and group chats. Not applied anywhere yet; safe to apply more than once.
--
-- What the live policies left open:
--   * "Users cannot message blocked users" on direct_messages was a PERMISSIVE insert policy for
--     every role. Permissive policies are OR'd, so it alone let anyone write into any
--     conversation, under anyone's name, as long as no block stood between the caller and the
--     conversation's people.
--   * get_or_create_direct_conversation() runs as the definer and opened a conversation between
--     the caller and anyone at all, in any school, blocked or not.
--   * Group messages could be deleted outright by their author (nothing else is deleted here;
--     taking back keeps the row).
--   * Nothing let a message be taken back, so the author's only way was to delete it.

-- Whether the caller and another person both hold an active bond with one school.
CREATE OR REPLACE FUNCTION public.shares_school_with(p_person uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $f$
  SELECT EXISTS (
    SELECT 1
      FROM public.bonds mine
      JOIN public.bonds theirs
        ON theirs.entity_type = 'SCHOOL' AND theirs.entity_id = mine.entity_id
       AND theirs.user_id = p_person AND theirs.status = 'active'
     WHERE mine.user_id = public.get_my_id() AND mine.entity_type = 'SCHOOL' AND mine.status = 'active'
  );
$f$;
REVOKE ALL ON FUNCTION public.shares_school_with(uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.shares_school_with(uuid) TO authenticated;

-- Whether either of the caller and another person has blocked the other.
CREATE OR REPLACE FUNCTION public.blocked_between(p_person uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $f$
  SELECT EXISTS (
    SELECT 1 FROM public.user_blocks b
     WHERE (b.blocker_id = public.get_my_id() AND b.blocked_id = p_person)
        OR (b.blocker_id = p_person AND b.blocked_id = public.get_my_id())
  );
$f$;
REVOKE ALL ON FUNCTION public.blocked_between(uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.blocked_between(uuid) TO authenticated;

-- The other person of one of the caller's conversations.
CREATE OR REPLACE FUNCTION public.conversation_partner(p_conversation uuid)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $f$
  SELECT CASE WHEN c.user1_id = public.get_my_id() THEN c.user2_id ELSE c.user1_id END
    FROM public.direct_conversations c
   WHERE c.id = p_conversation AND public.get_my_id() IN (c.user1_id, c.user2_id);
$f$;
REVOKE ALL ON FUNCTION public.conversation_partner(uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.conversation_partner(uuid) TO authenticated;

-- The names of both people of each of the caller's conversations (RLS shows no one else's
-- users row).
CREATE OR REPLACE FUNCTION public.conversation_people()
RETURNS TABLE (conversation_id uuid, person_id uuid, display_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $f$
  SELECT c.id, u.id, coalesce(nullif(u.display_name, ''), 'Someone')::text
    FROM public.direct_conversations c
    JOIN public.users u ON u.id IN (c.user1_id, c.user2_id)
   WHERE public.get_my_id() IN (c.user1_id, c.user2_id);
$f$;
REVOKE ALL ON FUNCTION public.conversation_people() FROM public;
GRANT EXECUTE ON FUNCTION public.conversation_people() TO authenticated;

-- Conversations: opened by one of its two people (the pair stored in order), only with someone
-- at a school the caller is at, and not across a block.
DROP POLICY IF EXISTS "People open conversations at their school" ON public.direct_conversations;
CREATE POLICY "People open conversations at their school" ON public.direct_conversations
  FOR INSERT TO authenticated
  WITH CHECK (
    public.get_my_id() IN (user1_id, user2_id)
    AND user1_id < user2_id
    AND public.shares_school_with(CASE WHEN user1_id = public.get_my_id() THEN user2_id ELSE user1_id END)
    AND NOT public.blocked_between(CASE WHEN user1_id = public.get_my_id() THEN user2_id ELSE user1_id END)
  );
-- The newest message's time is stamped by its trigger as the definer, so no account needs a
-- right to change a conversation (which would let it swap the other person).
DROP POLICY IF EXISTS "Sending stamps the conversation" ON public.direct_conversations;
CREATE OR REPLACE FUNCTION public.update_conversation_timestamp()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
BEGIN
  UPDATE public.direct_conversations SET updated_at = now() WHERE id = NEW.conversation_id;
  RETURN NEW;
END;
$f$;

-- The old definer function keeps its name for any caller, held to the same rule.
CREATE OR REPLACE FUNCTION public.get_or_create_direct_conversation(target_user_id uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
DECLARE
  me uuid := public.get_my_id();
  conv_id uuid;
BEGIN
  IF me IS NULL OR target_user_id IS NULL OR target_user_id = me
     OR NOT public.shares_school_with(target_user_id) OR public.blocked_between(target_user_id) THEN
    RAISE EXCEPTION 'no conversation with this person' USING ERRCODE = '42501';
  END IF;
  SELECT id INTO conv_id FROM public.direct_conversations
   WHERE user1_id = least(me, target_user_id) AND user2_id = greatest(me, target_user_id);
  IF conv_id IS NULL THEN
    INSERT INTO public.direct_conversations (user1_id, user2_id)
    VALUES (least(me, target_user_id), greatest(me, target_user_id))
    ON CONFLICT (user1_id, user2_id) DO NOTHING
    RETURNING id INTO conv_id;
    IF conv_id IS NULL THEN
      SELECT id INTO conv_id FROM public.direct_conversations
       WHERE user1_id = least(me, target_user_id) AND user2_id = greatest(me, target_user_id);
    END IF;
  END IF;
  RETURN conv_id;
END;
$f$;

-- Direct messages: written as yourself, by one of the two, not across a block; taken back by
-- their author.
DROP POLICY IF EXISTS "Users cannot message blocked users" ON public.direct_messages;
DROP POLICY IF EXISTS "Blocked people cannot write" ON public.direct_messages;
CREATE POLICY "Blocked people cannot write" ON public.direct_messages
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (NOT public.blocked_between(public.conversation_partner(conversation_id)));
DROP POLICY IF EXISTS "Authors take back their messages" ON public.direct_messages;
CREATE POLICY "Authors take back their messages" ON public.direct_messages
  FOR UPDATE TO authenticated
  USING (author_id = public.get_my_id()) WITH CHECK (author_id = public.get_my_id());

-- Group messages: kept, never deleted; taken back by their author or an admin of the group.
DROP POLICY IF EXISTS "group_messages_own_delete" ON public.group_messages;
DROP POLICY IF EXISTS "Authors and admins take back group messages" ON public.group_messages;
CREATE POLICY "Authors and admins take back group messages" ON public.group_messages
  FOR UPDATE TO authenticated
  USING (author_id = public.get_my_id() OR public.is_group_admin(group_id))
  WITH CHECK (author_id = public.get_my_id() OR public.is_group_admin(group_id));

-- A message is fixed once sent: the only change is taking it back, once. The service (not an
-- account) is not held to this.
CREATE OR REPLACE FUNCTION public.message_fixed_guard()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $f$
BEGIN
  IF current_user <> 'authenticated' THEN
    RETURN NEW;
  END IF;
  IF OLD.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'a message taken back is kept as it was' USING ERRCODE = '42501';
  END IF;
  IF to_jsonb(NEW) - 'deleted_at' - 'updated_at' IS DISTINCT FROM to_jsonb(OLD) - 'deleted_at' - 'updated_at' THEN
    RAISE EXCEPTION 'a message is kept as it was sent' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$f$;
DROP TRIGGER IF EXISTS direct_messages_fixed ON public.direct_messages;
CREATE TRIGGER direct_messages_fixed BEFORE UPDATE ON public.direct_messages
  FOR EACH ROW EXECUTE FUNCTION public.message_fixed_guard();
DROP TRIGGER IF EXISTS group_messages_fixed ON public.group_messages;
CREATE TRIGGER group_messages_fixed BEFORE UPDATE ON public.group_messages
  FOR EACH ROW EXECUTE FUNCTION public.message_fixed_guard();

CREATE INDEX IF NOT EXISTS direct_messages_conversation_time
  ON public.direct_messages (conversation_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS group_messages_group_time
  ON public.group_messages (group_id, created_at DESC, id DESC);
