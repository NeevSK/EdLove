// notify, the caller's own notifications. Spec: ontology/api/platform/notify.tsp. Card:
// docs/architecture/domains/platform/notify.md. Before 6 Nov the screens called social.* and
// coreCommunity.* getNotifications, getUnreadNotificationCount, markNotificationRead and
// markAllNotificationsRead. Every operation acts on the caller's own rows, as the account, under
// RLS; a read mark is the only change anyone may make to a notification (migration
// 20270102010000).
import { ORPCError } from '@orpc/server';
import {
  NotificationView,
  Notifications,
  type NotifyListInput,
  type NotifyMarkReadInput,
  UnreadCount,
} from '@repo/core/api/v1/generated/notify';
import { decodeCursor, encodeCursor } from '../core/cursor';
import type { DbClient } from '../core/dbPort';

interface NotificationRow {
  id: string;
  user_id: string;
  type: string;
  title: string;
  body: string | null;
  reference_id: string | null;
  reference_type: string | null;
  is_read: boolean;
  read_at: Date | null;
  created_at: Date;
}

const COLUMNS = `id::text, user_id::text, type, title, body, reference_id::text, reference_type, is_read,
    read_at, created_at`;

const toView = (r: NotificationRow) =>
  NotificationView.parse({
    id: r.id,
    recipientId: r.user_id,
    title: r.title,
    content: r.body,
    validFrom: r.created_at.toISOString(),
    kind: r.type,
    referenceId: r.reference_id,
    referenceType: r.reference_type,
    // Rows marked read before read_at was kept read as read since they were sent.
    readAt: r.read_at ? r.read_at.toISOString() : r.is_read ? r.created_at.toISOString() : null,
  });

async function unread(db: DbClient) {
  const row = await db.query<{ n: number }>(
    'select count(*)::int as n from public.notifications where user_id = public.get_my_id() and not is_read',
  );
  return UnreadCount.parse({ count: row.rows[0]?.n ?? 0 });
}

/** notify.list: the caller's notifications, newest first. */
export async function listNotifications(db: DbClient, input: NotifyListInput) {
  const limit = input.limit ?? 30;
  const after = decodeCursor(input.cursor);
  // RLS shows only the caller's own rows; the filter says so too, for the index.
  const rows = await db.query<NotificationRow>(
    `select ${COLUMNS} from public.notifications
      where user_id = public.get_my_id()
        and ($1::boolean is not true or not is_read)
        and ($2::timestamptz is null or (created_at, id) < ($2::timestamptz, $3::uuid))
      order by created_at desc, id desc
      limit $4`,
    [input.unreadOnly ?? false, after?.[0] ?? null, after?.[1] ?? null, limit + 1],
  );
  const items = rows.rows.slice(0, limit);
  const last = items.at(-1);
  return Notifications.parse({
    items: items.map(toView),
    nextCursor: rows.rows.length > limit && last ? encodeCursor(last.created_at, last.id) : null,
  });
}

/** notify.unreadCount: how many of the caller's notifications are unread. */
export const unreadCount = unread;

/** notify.markRead: marks one of the caller's notifications read; again changes nothing. */
export async function markRead(db: DbClient, input: NotifyMarkReadInput) {
  await db.query(
    `update public.notifications set is_read = true, read_at = now()
      where id = $1::uuid and user_id = public.get_my_id() and not is_read`,
    [input.notificationId],
  );
  const row = (
    await db.query<NotificationRow>(`select ${COLUMNS} from public.notifications where id = $1::uuid`, [input.notificationId])
  ).rows[0];
  if (!row) throw new ORPCError('NOT_FOUND');
  return toView(row);
}

/** notify.markAllRead: marks every notification of the caller read. */
export async function markAllRead(db: DbClient) {
  await db.query(
    `update public.notifications set is_read = true, read_at = now()
      where user_id = public.get_my_id() and not is_read`,
  );
  return unread(db);
}
