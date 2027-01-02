-- community.moderation (docs/architecture/domains/community/moderation.md): a person's blocks
-- and their reports. Not applied anywhere yet; safe to apply more than once. Uses
-- shares_school_with(), blocked_between() and conversation_people() from
-- 20270101310000_community_conversations.sql.
--
-- What the live policies left open:
--   * community_reports let the reporter write every column, so a report could arrive already
--     "resolved", or name its own handler.
--   * Nothing held a report to one thing (a post, a group or a person) or to a sensible length.
--   * The blocked list needs the names of the people kept away, which RLS hides.
--
-- group_reports stays as it is: nothing can insert into it under RLS, and the API writes every
-- report to community_reports.

-- The caller's blocks with the names of those kept away.
CREATE OR REPLACE FUNCTION public.my_blocked_people()
RETURNS TABLE (id uuid, person_id uuid, display_name text, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $f$
  SELECT b.id, b.blocked_id, coalesce(nullif(u.display_name, ''), 'Someone')::text, b.created_at
    FROM public.user_blocks b
    JOIN public.users u ON u.id = b.blocked_id
   WHERE b.blocker_id = public.get_my_id();
$f$;
REVOKE ALL ON FUNCTION public.my_blocked_people() FROM public;
GRANT EXECUTE ON FUNCTION public.my_blocked_people() TO authenticated;

-- Reports: the reporter writes only what they are reporting and why; status and handler are
-- for whoever handles it.
REVOKE INSERT, UPDATE, DELETE ON TABLE public.community_reports FROM authenticated;
GRANT INSERT (reporter_id, post_id, group_id, target_user_id, reason, report_target)
  ON TABLE public.community_reports TO authenticated;

DO $f$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'community_reports_one_target') THEN
    -- NOT VALID: rows already there are left as they are; every new one must name one thing.
    ALTER TABLE public.community_reports ADD CONSTRAINT community_reports_one_target
      CHECK (num_nonnulls(post_id, group_id, target_user_id) = 1) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'community_reports_reason_length') THEN
    ALTER TABLE public.community_reports ADD CONSTRAINT community_reports_reason_length
      CHECK (char_length(btrim(reason)) BETWEEN 10 AND 1000) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'community_reports_status_check') THEN
    ALTER TABLE public.community_reports ADD CONSTRAINT community_reports_status_check
      CHECK (status IN ('pending', 'reviewing', 'resolved', 'dismissed')) NOT VALID;
  END IF;
END
$f$;

CREATE INDEX IF NOT EXISTS community_reports_reporter_created_idx
  ON public.community_reports (reporter_id, created_at DESC);
CREATE INDEX IF NOT EXISTS user_blocks_blocked_idx ON public.user_blocks (blocked_id);
