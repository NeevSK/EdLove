-- Thuthimal gifts (a gift of Pro to a teacher or principal, claimed with a one-time token) were
-- never served: no server answered thuthimal.createGift or claimGift, and claim_thuthimal_gift()
-- writes users.is_pro, a column the live database lacks, so every claim failed. Until gifts are
-- designed with payments (docs/architecture/domains/rewards/ledger.md), this closes what the live
-- policies left open. Not applied anywhere yet; safe to apply more than once.
--
--   * Every signed-in account could read every unclaimed gift, token included, and so claim it.
--   * Any account could create a gift of Pro for itself, with no payment.
--   * claim_thuthimal_gift(token, recipient) let the caller name any recipient.

DROP POLICY IF EXISTS "anyone_reads_unclaimed" ON public.thuthimal_gifts;

-- Only platform staff make gifts for now (the alpha was manual), as the old client said.
CREATE OR REPLACE FUNCTION public.is_platform_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $f$
  SELECT EXISTS (
    SELECT 1 FROM public.bonds b
     WHERE b.user_id = public.get_my_id() AND b.entity_type = 'PLATFORM'
       AND lower(b.capacity) = 'admin' AND b.status = 'active'
       AND (b.valid_until IS NULL OR b.valid_until > now()));
$f$;
REVOKE ALL ON FUNCTION public.is_platform_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_platform_admin() TO authenticated;

DROP POLICY IF EXISTS "gifter_creates_gift" ON public.thuthimal_gifts;
DROP POLICY IF EXISTS "Platform staff make gifts" ON public.thuthimal_gifts;
CREATE POLICY "Platform staff make gifts" ON public.thuthimal_gifts
  FOR INSERT TO authenticated
  WITH CHECK (gifter_id = public.get_my_id() AND public.is_platform_admin() AND claimed = false
              AND recipient_id IS NULL AND claimed_at IS NULL);

-- Nobody claims through the old function: it named any recipient (and fails on a missing column).
DO $f$
BEGIN
  IF to_regprocedure('public.claim_thuthimal_gift(uuid, uuid)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.claim_thuthimal_gift(uuid, uuid) FROM PUBLIC, anon, authenticated;
  END IF;
END;
$f$;
