-- learning.assignments (docs/architecture/domains/learning/assignments.md): store an
-- assignment's lifecycle state, and when a student handed work in by their device.
-- Written 2026-12-31 with the API operations that need it; not yet applied anywhere.
-- Apply it before deploying an API that serves learning.assignments.close, reopen, withdraw
-- or submit. Safe to apply repeatedly.

-- open -> closed -> open again; open or closed -> ended (withdrawn). See ontology/gurudevi.yaml.
ALTER TABLE public.assignments
  ADD COLUMN IF NOT EXISTS state TEXT NOT NULL DEFAULT 'open',
  -- When the state last changed, so work handed in offline before a close is still judged
  -- against the assignment as it was then.
  ADD COLUMN IF NOT EXISTS state_changed_at TIMESTAMPTZ NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.assignments'::regclass AND conname = 'assignments_state_check'
  ) THEN
    ALTER TABLE public.assignments
      ADD CONSTRAINT assignments_state_check CHECK (state IN ('open', 'closed', 'ended'));
  END IF;
END $$;

-- The device's hand-in time. submitted_at stays the server's arrival time; the two differ
-- when work is handed in offline.
ALTER TABLE public.submissions
  ADD COLUMN IF NOT EXISTS handed_in_at TIMESTAMPTZ;
