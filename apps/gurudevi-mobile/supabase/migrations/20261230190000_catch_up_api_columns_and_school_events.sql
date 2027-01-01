-- Catch-up: what the v1 API reads and the model (packages/schema/schema.zmodel) declares, but no
-- migration creates. Found 2026-12-30 by scripts/check-api-sql.mjs against a database replayed
-- from these migrations (scripts/build-migration-db.sh).
--
-- mood_logs.mood and community_groups.is_public already exist in the live database (schema dump
-- supabase/backups/remote_schema_backup.sql, 14 Dec 2026): they were added there outside any
-- migration. IF NOT EXISTS makes those two lines no-ops there and real on a fresh database.
-- school_events exists nowhere yet, so ops.events.list fails until this runs.
--
-- Written by hand to match the model, because migrations are not generated from it yet. Applying
-- it to production is a separate step.

ALTER TABLE public.mood_logs ADD COLUMN IF NOT EXISTS mood text;

ALTER TABLE public.community_groups ADD COLUMN IF NOT EXISTS is_public boolean DEFAULT true;

CREATE TABLE IF NOT EXISTS public.school_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid REFERENCES public.schools(id) ON DELETE CASCADE,
    title text NOT NULL,
    description text,
    date timestamptz NOT NULL,
    time text,
    location text,
    type text NOT NULL DEFAULT 'general',
    requires_rsvp boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS school_events_school_date_idx ON public.school_events (school_id, date);

ALTER TABLE public.school_events ENABLE ROW LEVEL SECURITY;

-- The model lets any signed-in person read events. Writes have no policy, so only the service role
-- (which bypasses RLS) can make them until an API command for events exists.
DROP POLICY IF EXISTS school_events_read ON public.school_events;
CREATE POLICY school_events_read ON public.school_events FOR SELECT TO authenticated USING (true);

GRANT SELECT ON public.school_events TO authenticated;
