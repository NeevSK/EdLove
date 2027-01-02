-- notify (docs/architecture/domains/platform/notify.md): the caller's own notifications. Not
-- applied anywhere yet; safe to apply more than once.
--
-- What the live policies left open: "Users can update own notifications" let a person rewrite
-- every column of their own notifications (its title, words, kind, what it points at, even
-- whose it is, since the policy has no WITH CHECK and so reuses USING on the old row only).
-- A notification is what was sent; its recipient may only mark it read.

REVOKE UPDATE ON TABLE public.notifications FROM authenticated;
GRANT UPDATE (is_read, read_at) ON TABLE public.notifications TO authenticated;

DROP POLICY IF EXISTS "Users can update own notifications" ON public.notifications;
DROP POLICY IF EXISTS "Recipients mark their notifications read" ON public.notifications;
CREATE POLICY "Recipients mark their notifications read" ON public.notifications
  FOR UPDATE TO authenticated
  USING (public.get_my_id() = user_id)
  WITH CHECK (public.get_my_id() = user_id);

-- Nobody but the system delivers or deletes a notification.
REVOKE INSERT, DELETE ON TABLE public.notifications FROM authenticated;
