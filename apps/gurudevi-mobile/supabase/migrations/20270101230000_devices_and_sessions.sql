-- devices (docs/architecture/domains/platform/devices.md): a person's own devices and signed-in
-- sessions. Written 2027-01-01 with the API operations that need it; not yet applied anywhere.
-- Apply it, after 20270101220000, before deploying an API that serves devices. Safe to apply
-- repeatedly.
--
-- The May 2026 device-security migrations (20260501110000 to 20260501143000) are not in the
-- live database: of their functions only get_my_device_trust is there, and
-- account_security_sessions was never made. This builds on what is live: device_registry,
-- device_accounts, security_audit_logs, and Supabase's own auth.sessions.

-- Unlinking a device ends the link and keeps its history, rather than deleting the row.
ALTER TABLE public.device_accounts
  ADD COLUMN IF NOT EXISTS unlinked_at TIMESTAMPTZ;

-- The caller's sessions that have not ended. auth.sessions belongs to Supabase Auth, so only
-- this function reads it, for the caller's own credential.
CREATE OR REPLACE FUNCTION public.list_my_sessions()
RETURNS TABLE(id UUID, started_at TIMESTAMPTZ, last_active_at TIMESTAMPTZ, user_agent TEXT,
  ends_at TIMESTAMPTZ)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT s.id, s.created_at,
         greatest(s.created_at, s.updated_at, s.refreshed_at::timestamptz),
         s.user_agent, s.not_after
    FROM auth.sessions s
    JOIN public.auth_identities i
      ON i.provider = 'supabase' AND i.provider_user_id = s.user_id::text
   WHERE i.user_id = public.get_my_id()
     AND (s.not_after IS NULL OR s.not_after > pg_catalog.clock_timestamp())
   ORDER BY s.created_at DESC;
$$;
REVOKE ALL ON FUNCTION public.list_my_sessions() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_my_sessions() TO authenticated;

-- Signs out one of the caller's sessions (p_session_id), or every one but p_keep. Working
-- default (1 Jan 2027, the coordinator's call, not Neev's): this deletes the session's row in
-- Supabase's own table, as Supabase's sign-out does, so it stops working at once; the API
-- checks that row on every call. It relies on that table staying Supabase's session record.
-- Checked 1 Jan 2027: Supabase Auth's own sign-out is this same DELETE (LogoutSession and
-- LogoutAllExceptMe in supabase/auth internal/models/sessions.go), and its refresh tokens go with
-- the row. Supabase offers no revoke-by-session-id endpoint (discussion #52253, Oct 2026) and says
-- writing to the auth schema is not a supported surface (discussion #54983, Dec 2026); the
-- April 2025 restrictions forbid new tables, functions and indexes there, not row deletes. So
-- confirm on a branch database that this function's owner may delete from auth.sessions
-- before applying it to production.
-- Each sign-out is written to the caller's sign-in events as the server saw it.
CREATE OR REPLACE FUNCTION public.sign_out_my_sessions(p_session_id UUID, p_keep UUID)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  me UUID := public.get_my_id();
  ended UUID[];
BEGIN
  IF me IS NULL THEN
    RAISE EXCEPTION 'No account' USING ERRCODE = '42501';
  END IF;
  IF (p_session_id IS NULL) = (p_keep IS NULL) THEN
    RAISE EXCEPTION 'Name one session, or the one to keep' USING ERRCODE = '22023';
  END IF;
  WITH gone AS (
    DELETE FROM auth.sessions s
     USING public.auth_identities i
     WHERE i.provider = 'supabase' AND i.provider_user_id = s.user_id::text AND i.user_id = me
       AND ((p_session_id IS NOT NULL AND s.id = p_session_id)
         OR (p_keep IS NOT NULL AND s.id <> p_keep))
    RETURNING s.id
  )
  SELECT coalesce(pg_catalog.array_agg(id), '{}') INTO ended FROM gone;
  IF pg_catalog.cardinality(ended) > 0 THEN
    INSERT INTO public.security_audit_logs (account_id, action, event_source, metadata)
    VALUES (me, 'AUTH_SESSION_REVOCATION_CONFIRMED', 'server_observed',
      pg_catalog.jsonb_build_object(
        'provider', 'supabase', 'credential_class', 'session', 'surface', 'sanctuary_api',
        'result', 'confirmed', 'scope', CASE WHEN p_keep IS NULL THEN 'one' ELSE 'others' END,
        'sessions', pg_catalog.cardinality(ended)));
  END IF;
  RETURN pg_catalog.cardinality(ended);
END;
$$;
REVOKE ALL ON FUNCTION public.sign_out_my_sessions(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sign_out_my_sessions(UUID, UUID) TO authenticated;
