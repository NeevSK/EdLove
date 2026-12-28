-- 20261215010000_fix_bond_security_lifecycle_and_org_fk.sql
-- Remediate Section 0d (Bond lifecycle, active/validity guard in has_capacity, soft-end history preservation,
-- stopping new writes to deprecated users.citizenship) and Section 0e (School sector/kind & status columns).
-- Note: Zero new tables are created; existing RLS and function GRANTs remain intact.

BEGIN;

-- 1. Widen public.bonds lifecycle check to admit canonical states alongside legacy compatibility values.
ALTER TABLE public.bonds DROP CONSTRAINT IF EXISTS bonds_status_check;
ALTER TABLE public.bonds
  ADD CONSTRAINT bonds_status_check
  CHECK (status IN ('invited', 'active', 'suspended', 'ended', 'archived', 'revoked'));

-- 2. Enforce active status + validity window in ReBAC capacity helpers.
CREATE OR REPLACE FUNCTION public.has_capacity(p_capacity text, p_entity_id text DEFAULT 'GLOBAL')
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.bonds
    WHERE user_id = public.get_my_id()
      AND capacity = p_capacity
      AND entity_id = p_entity_id
      AND status = 'active'
      AND valid_from <= now()
      AND (valid_until IS NULL OR valid_until >= now())
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.has_capacity_in_school(p_capacity text, p_school_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.bonds
    WHERE user_id = public.get_my_id()
      AND capacity = p_capacity
      AND entity_id = p_school_id::text
      AND status = 'active'
      AND valid_from <= now()
      AND (valid_until IS NULL OR valid_until >= now())
  );
END;
$$;

-- 3. Preserve Bond & Entitlement audit history when ending a school bond (replace hard DELETE with status = 'ended').
CREATE OR REPLACE FUNCTION public.revoke_school_bond(p_user_id uuid, p_school_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  caller UUID := public.get_my_id();
  target_bond UUID;
  remaining_school UUID;
BEGIN
  IF caller IS NULL THEN
    RETURN jsonb_build_object('success', false, 'message', 'Authentication required');
  END IF;

  IF caller <> p_user_id AND NOT EXISTS (
    SELECT 1 FROM public.bonds
    WHERE user_id = caller
      AND entity_type = 'PLATFORM'
      AND lower(capacity) = 'admin'
      AND status = 'active'
      AND valid_from <= now()
      AND (valid_until IS NULL OR valid_until >= now())
  ) AND NOT EXISTS (
    SELECT 1 FROM public.bonds
    WHERE user_id = caller
      AND entity_id = p_school_id::text
      AND entity_type = 'SCHOOL'
      AND lower(capacity) IN ('principal', 'section_head')
      AND status = 'active'
      AND valid_from <= now()
      AND (valid_until IS NULL OR valid_until >= now())
  ) THEN
    RETURN jsonb_build_object('success', false, 'message', 'Not permitted to revoke this school bond');
  END IF;

  SELECT id INTO target_bond
  FROM public.bonds
  WHERE user_id = p_user_id
    AND entity_id = p_school_id::text
    AND entity_type = 'SCHOOL'
    AND status IN ('active', 'invited', 'suspended')
  LIMIT 1;

  IF target_bond IS NULL THEN
    RETURN jsonb_build_object('success', true, 'already_revoked', true);
  END IF;

  UPDATE public.user_entitlement_grants
  SET status = 'REVOKED',
      updated_at = now()
  WHERE bond_id = target_bond
    AND status <> 'REVOKED';

  -- Ended bonds retain audit history (persistsHistoryOnEnd) and advance valid_until > valid_from.
  UPDATE public.bonds
  SET status = 'ended',
      valid_until = GREATEST(now(), valid_from + interval '1 millisecond'),
      updated_at = now()
  WHERE id = target_bond;

  SELECT entity_id::uuid INTO remaining_school
  FROM public.bonds
  WHERE user_id = p_user_id
    AND entity_type = 'SCHOOL'
    AND status = 'active'
    AND valid_from <= now()
    AND (valid_until IS NULL OR valid_until >= now())
  ORDER BY created_at ASC
  LIMIT 1;

  -- Maintain school_id compatibility projection without writing deprecated users.citizenship.
  UPDATE public.users
  SET school_id = remaining_school::text,
      updated_at = now()
  WHERE id = p_user_id;

  RETURN jsonb_build_object(
    'success', true,
    'ended_bond_id', target_bond,
    'remaining_school_id', remaining_school
  );
END;
$$;

-- 4. Update school bond RPCs to stop writing users.citizenship and safely reactivate ended/invited bonds.
CREATE OR REPLACE FUNCTION public.claim_invite_code(
  p_invite_code TEXT,
  p_user_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  invite_row public.invite_codes%ROWTYPE;
  existing_bond public.bonds%ROWTYPE;
  created_bond public.bonds%ROWTYPE;
  requested_capacity TEXT;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_user_id THEN
    RETURN jsonb_build_object('success', false, 'message', 'Authenticated user does not match claim subject');
  END IF;

  SELECT * INTO invite_row
  FROM public.invite_codes
  WHERE code = p_invite_code
    AND is_active = true
    AND (max_uses IS NULL OR uses_count < max_uses)
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'message', 'Invite code is invalid or exhausted');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.users
    WHERE id = p_user_id AND is_anonymous = true
  ) THEN
    RETURN jsonb_build_object('success', false, 'message', 'Create or verify an account before joining an official school');
  END IF;

  requested_capacity := lower(invite_row.role);

  SELECT * INTO existing_bond
  FROM public.bonds
  WHERE user_id = p_user_id
    AND entity_id = invite_row.school_id::text
    AND entity_type = 'SCHOOL'
    AND lower(capacity) = requested_capacity
  LIMIT 1;

  IF existing_bond.id IS NOT NULL AND existing_bond.status = 'active' THEN
    RETURN jsonb_build_object(
      'success', true,
      'bond_id', existing_bond.id,
      'school_id', invite_row.school_id,
      'capacity', existing_bond.capacity,
      'already_claimed', true
    );
  END IF;

  UPDATE public.invite_codes
  SET uses_count = uses_count + 1,
      is_active = CASE WHEN max_uses IS NOT NULL AND uses_count + 1 >= max_uses THEN false ELSE is_active END
  WHERE id = invite_row.id;

  IF existing_bond.id IS NOT NULL THEN
    UPDATE public.bonds
    SET status = 'active',
        citizenship = 'FIRST_CLASS',
        valid_from = now(),
        valid_until = NULL,
        metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('source', 'official_invite_code', 'invite_code_id', invite_row.id),
        updated_at = now()
    WHERE id = existing_bond.id
    RETURNING * INTO created_bond;
  ELSE
    INSERT INTO public.bonds (user_id, entity_id, entity_type, capacity, metadata, citizenship, status)
    VALUES (
      p_user_id,
      invite_row.school_id::text,
      'SCHOOL',
      requested_capacity,
      jsonb_build_object('source', 'official_invite_code', 'invite_code_id', invite_row.id),
      'FIRST_CLASS',
      'active'
    ) RETURNING * INTO created_bond;
  END IF;

  UPDATE public.users
  SET school_id = invite_row.school_id::text,
      updated_at = now()
  WHERE id = p_user_id;

  INSERT INTO public.user_entitlement_grants (
    user_id, bond_id, scope_type, tier, modules, source
  )
  VALUES (
    p_user_id,
    created_bond.id,
    'BOND',
    'INSTITUTIONAL',
    ARRAY['school_workspace']::TEXT[],
    'official_school_invite'
  );

  RETURN jsonb_build_object(
    'success', true,
    'bond_id', created_bond.id,
    'school_id', invite_row.school_id,
    'capacity', created_bond.capacity,
    'citizenship', 'FIRST_CLASS'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.create_school_founder_bond(
  p_school_id UUID,
  p_user_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  school_creator UUID;
  existing_bond public.bonds%ROWTYPE;
  created_bond public.bonds%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_user_id THEN
    RETURN jsonb_build_object('success', false, 'message', 'Authenticated user does not match claim subject');
  END IF;

  SELECT created_by INTO school_creator FROM public.schools WHERE id = p_school_id;
  IF school_creator IS NULL OR school_creator <> p_user_id THEN
    RETURN jsonb_build_object('success', false, 'message', 'Only the official school creator may establish its founder bond');
  END IF;

  IF EXISTS (SELECT 1 FROM public.users WHERE id = p_user_id AND is_anonymous = true) THEN
    RETURN jsonb_build_object('success', false, 'message', 'Create or verify an account before establishing an official school');
  END IF;

  SELECT * INTO existing_bond FROM public.bonds
  WHERE user_id = p_user_id AND entity_id = p_school_id::text
    AND entity_type = 'SCHOOL' AND lower(capacity) = 'principal'
  LIMIT 1;
  IF existing_bond.id IS NOT NULL AND existing_bond.status = 'active' THEN
    RETURN jsonb_build_object('success', true, 'bond_id', existing_bond.id, 'already_exists', true);
  END IF;

  IF existing_bond.id IS NOT NULL THEN
    UPDATE public.bonds
    SET status = 'active',
        citizenship = 'FIRST_CLASS',
        valid_from = now(),
        valid_until = NULL,
        updated_at = now()
    WHERE id = existing_bond.id
    RETURNING * INTO created_bond;
  ELSE
    INSERT INTO public.bonds (user_id, entity_id, entity_type, capacity, metadata, citizenship, status)
    VALUES (
      p_user_id, p_school_id::text, 'SCHOOL', 'principal',
      jsonb_build_object('source', 'official_school_creation'),
      'FIRST_CLASS', 'active'
    ) RETURNING * INTO created_bond;
  END IF;

  UPDATE public.users
  SET school_id = p_school_id::text, updated_at = now()
  WHERE id = p_user_id;

  INSERT INTO public.user_entitlement_grants (user_id, bond_id, scope_type, tier, modules, source)
  VALUES (p_user_id, created_bond.id, 'BOND', 'INSTITUTIONAL', ARRAY['school_workspace']::TEXT[], 'official_school_creation');

  RETURN jsonb_build_object('success', true, 'bond_id', created_bond.id, 'citizenship', 'FIRST_CLASS');
END;
$$;

CREATE OR REPLACE FUNCTION public.approve_school_join_request(
  p_request_id UUID,
  p_reviewer_id UUID DEFAULT auth.uid()
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  caller UUID := auth.uid();
  request_row public.school_join_requests%ROWTYPE;
  existing_bond public.bonds%ROWTYPE;
  created_bond public.bonds%ROWTYPE;
  membership_id UUID;
  reviewer_is_admin BOOLEAN;
  reviewer_is_school_lead BOOLEAN;
BEGIN
  IF caller IS NULL OR p_reviewer_id IS NULL OR caller <> p_reviewer_id THEN
    RETURN jsonb_build_object('success', false, 'message', 'Authenticated reviewer does not match caller');
  END IF;

  SELECT * INTO request_row
  FROM public.school_join_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND OR request_row.user_id IS NULL OR request_row.school_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'message', 'Join request is incomplete or not found');
  END IF;

  IF request_row.status = 'approved' THEN
    SELECT * INTO existing_bond FROM public.bonds
    WHERE user_id = request_row.user_id
      AND entity_id = request_row.school_id::text
      AND entity_type = 'SCHOOL'
      AND lower(capacity) = lower(request_row.role)
    LIMIT 1;

    SELECT id INTO membership_id FROM public.school_memberships
    WHERE user_id = request_row.user_id
      AND school_id = request_row.school_id
      AND lower(role) = lower(request_row.role)
      AND status = 'active'
    LIMIT 1;

    RETURN jsonb_build_object(
      'success', true, 'already_approved', true,
      'request_id', request_row.id, 'user_id', request_row.user_id,
      'school_id', request_row.school_id, 'role', request_row.role,
      'bond_id', existing_bond.id, 'membership_id', membership_id
    );
  END IF;

  IF request_row.status <> 'pending' THEN
    RETURN jsonb_build_object('success', false, 'message', 'Only pending join requests can be approved');
  END IF;

  reviewer_is_admin := EXISTS (
    SELECT 1 FROM public.bonds b
    WHERE b.user_id = caller
      AND b.entity_type = 'PLATFORM'
      AND b.entity_id = 'GLOBAL'
      AND lower(b.capacity) = 'admin'
      AND b.status = 'active'
      AND b.valid_from <= now()
      AND (b.valid_until IS NULL OR b.valid_until >= now())
  );
  reviewer_is_school_lead := EXISTS (
    SELECT 1 FROM public.bonds b
    WHERE b.user_id = caller
      AND b.entity_type = 'SCHOOL'
      AND b.entity_id = request_row.school_id::text
      AND lower(b.capacity) IN ('principal', 'section_head')
      AND b.status = 'active'
      AND b.valid_from <= now()
      AND (b.valid_until IS NULL OR b.valid_until >= now())
  );

  IF NOT reviewer_is_admin AND NOT reviewer_is_school_lead THEN
    RETURN jsonb_build_object('success', false, 'message', 'School leadership or platform administration required');
  END IF;

  SELECT * INTO existing_bond FROM public.bonds
  WHERE user_id = request_row.user_id
    AND entity_id = request_row.school_id::text
    AND entity_type = 'SCHOOL'
    AND lower(capacity) = lower(request_row.role)
  LIMIT 1;

  IF existing_bond.id IS NOT NULL AND existing_bond.status = 'active' THEN
    created_bond := existing_bond;
  ELSIF existing_bond.id IS NOT NULL THEN
    UPDATE public.bonds
    SET status = 'active',
        citizenship = 'FIRST_CLASS',
        valid_from = now(),
        valid_until = NULL,
        metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('source', 'school_join_request', 'request_id', request_row.id),
        updated_at = now()
    WHERE id = existing_bond.id
    RETURNING * INTO created_bond;
  ELSE
    INSERT INTO public.bonds (user_id, entity_id, entity_type, capacity, metadata, citizenship, status)
    VALUES (
      request_row.user_id,
      request_row.school_id::text,
      'SCHOOL',
      lower(request_row.role),
      jsonb_build_object('source', 'school_join_request', 'request_id', request_row.id),
      'FIRST_CLASS',
      'active'
    ) RETURNING * INTO created_bond;
  END IF;

  membership_id := public.ensure_official_school_membership(
    request_row.user_id, request_row.school_id, request_row.role
  );

  INSERT INTO public.user_entitlement_grants (
    user_id, bond_id, scope_type, tier, modules, source
  )
  VALUES (
    request_row.user_id, created_bond.id, 'BOND', 'INSTITUTIONAL',
    ARRAY['school_workspace']::TEXT[], 'school_join_request'
  );

  UPDATE public.school_join_requests
  SET status = 'approved', updated_at = now()
  WHERE id = request_row.id;

  UPDATE public.users
  SET school_id = request_row.school_id::text, updated_at = now()
  WHERE id = request_row.user_id;

  RETURN jsonb_build_object(
    'success', true, 'request_id', request_row.id,
    'user_id', request_row.user_id, 'school_id', request_row.school_id,
    'role', request_row.role, 'bond_id', created_bond.id,
    'membership_id', membership_id, 'citizenship', 'FIRST_CLASS'
  );
END;
$$;

-- 5. Add explicit organizational kind/sector and status columns onto public.schools (non-breaking defaults).
ALTER TABLE public.schools
  ADD COLUMN IF NOT EXISTS school_kind TEXT NOT NULL DEFAULT 'institutional',
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';

ALTER TABLE public.schools DROP CONSTRAINT IF EXISTS schools_school_kind_check;
ALTER TABLE public.schools
  ADD CONSTRAINT schools_school_kind_check
  CHECK (school_kind IN ('governmental', 'social', 'business', 'hybrid', 'institutional', 'commercial', 'higher_ed', 'not_for_profit', 'sanctuary'));

ALTER TABLE public.schools DROP CONSTRAINT IF EXISTS schools_status_check;
ALTER TABLE public.schools
  ADD CONSTRAINT schools_status_check
  CHECK (status IN ('forming', 'active', 'dormant', 'dissolved', 'pending', 'rejected'));

COMMIT;
