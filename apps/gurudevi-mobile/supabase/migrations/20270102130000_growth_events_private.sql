-- growth_events keeps what a person did in the app for their own growth moments (Tutii's
-- whispers, the fire, decisions). Live (14 Dec schema dump) the partitioned table had no row
-- level security at all: any signed-in account could read, and write as, anyone's events.
-- Before 6 Nov growthSignals.emitSilent wrote here from the app and swallowed every error.
-- A person now reads and adds only their own events; nothing is changed or removed by a
-- person, and the monthly partitions are reached only through the table itself.
-- Not applied to any database by this change.

ALTER TABLE public.growth_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "People read their own growth events" ON public.growth_events;
CREATE POLICY "People read their own growth events"
  ON public.growth_events FOR SELECT TO authenticated
  USING (user_id = public.get_my_id());

DROP POLICY IF EXISTS "People add their own growth events" ON public.growth_events;
CREATE POLICY "People add their own growth events"
  ON public.growth_events FOR INSERT TO authenticated
  WITH CHECK (user_id = public.get_my_id());

REVOKE ALL ON TABLE public.growth_events FROM anon;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.growth_events FROM authenticated;
GRANT SELECT, INSERT ON TABLE public.growth_events TO authenticated;

-- Every partition there is today: no direct reads or writes, and RLS on in case of a grant.
DO $$
DECLARE
  part regclass;
BEGIN
  FOR part IN
    WITH RECURSIVE tree AS (
      SELECT inhrelid FROM pg_inherits WHERE inhparent = 'public.growth_events'::regclass
      UNION ALL
      SELECT i.inhrelid FROM pg_inherits i JOIN tree t ON i.inhparent = t.inhrelid
    )
    SELECT inhrelid::regclass FROM tree
  LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', part);
    EXECUTE format('REVOKE ALL ON TABLE %s FROM anon, authenticated', part);
  END LOOP;
END $$;
