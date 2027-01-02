// notify, written top down from its card (docs/architecture/domains/platform/notify.md): the
// caller's own notifications and their read marks. Every operation acts on the caller's own
// account only, so none needs a bond. Delivering a notification is the system's
// (notification.deliver, for example the school-notice sweep); nothing here sends one.
import "../lib/gurudevi.tsp";
import "../../generated/models.tsp";

using Gurudevi;
using Gurudevi.Ontology;

/** The caller's own notifications. */
namespace Notify;

/** A notification as its recipient sees it: the ontology's Notification, with its read mark. */
model NotificationView {
  ...Notification;

  /** What kind of thing happened, as the sender named it (e.g. school_notice). */
  kind: string;

  /** The thing it is about, when it names one. */
  referenceId: Id | null;
  referenceType: string | null;

  /** When the caller read it, or null while unread. */
  readAt: offsetDateTime | null;
}

/** The caller's notifications, newest first. */
model Notifications {
  items: NotificationView[];
  nextCursor: string | null;
}

/** How many of the caller's notifications are unread. */
model UnreadCount {
  count: int32;
}

/** The caller's notifications, newest first; only the unread ones when asked. */
@capability("notify.list")
@query
@offline
@rate("read")
op list(unreadOnly?: boolean, cursor?: string, @minValue(1) @maxValue(50) limit?: int32): Notifications | BadCursor;

/** How many notifications the caller has not read. */
@capability("notify.unreadCount")
@query
@rate("read")
op unreadCount(): UnreadCount;

/** The caller marks one notification read. Marking it again changes nothing. */
@capability("notify.markRead")
@edits("Notification")
@command
@rate("write")
op markRead(notificationId: Id): NotificationView | NotFound;

/** The caller marks every notification read. */
@capability("notify.markAllRead")
@edits("Notification")
@command
@rate("write")
op markAllRead(): UnreadCount;
