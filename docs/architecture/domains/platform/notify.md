---
title: "Platform · Notifications"
status: admitted
owner: Naveen
created: 2027-01-02
scribe: "Claude"
tags: [architecture, domains, platform, notify, card]
---

# Notifications

`notify` lets a person read what the system told them: a school notice for their child, a new
post in their group, a mark, a handed-in piece of work. They can see what is unread and mark it
read. It brings back the notification screens that worked before the 6 November move to the v1
API (`social.*` and `coreCommunity.*` getNotifications, getUnreadNotificationCount,
markNotificationRead, markAllNotificationsRead).

Spec: `ontology/api/platform/notify.tsp`. Handler: `apps/sanctuary-api/src/notify/notify.ts`.
Migration: `apps/gurudevi-mobile/supabase/migrations/20270102010000_notify_read_marks.sql`
(written, not applied anywhere).

## Facts it owns

- A notification (`public.notifications`): for whom, what kind, title, words, what it points at,
  when it was sent, and when it was read. Ontology class `Notification` (a Course: sent once).

## What it does not own

- Delivering. The system delivers (`notification.deliver`): the school-notice sweep
  (`release_school_notice`), and the live triggers on grades, group posts and submissions. Each
  area that tells people something keeps its own sending rule.
- Push delivery to a phone (the outbox and push providers are platform plumbing).

## Invariants (what must always be true)

- Every operation acts on the caller's own notifications only; none takes another account's id.
- A notification is fixed once sent. Its recipient may only mark it read; nobody deletes one or
  writes one through the API.
- Marking read again changes nothing.

## Lifecycle of each fact (states and who may move between them)

- Notification: delivered once by the system; unread until its recipient marks it read.

## Authority (which capacities, through which bonds, may do what)

- No bond: a person reads and marks their own notifications. Runs as the account under RLS.

## Privacy and visibility class (see data governance)

- Private to the account. No school, parent or staff reader.

## Mutation kind per fact: editable | versioned | corrected | append-only

- Notification: append-only, except its read mark.

## Retention class and horizon

- Not decided (open question).

## What the migration closes

The live policy "Users can update own notifications" let a person rewrite every column of their
own notifications: title, words, kind, what it points at, and even whose it is. The migration
lets them change only `is_read` and `read_at`. It also takes away insert and delete, which no
policy allowed anyway, so the old client `createNotification` was already refused.

## Commands

- `notify.markRead`
- `notify.markAllRead`
- `notify.updateSettings`: how notifications reach the caller (channels, kinds, quiet hours); what they leave out stays. Kept in `user_preferences.notification_settings`

## Queries

- `notify.list`
- `notify.unreadCount`
- `notify.settings`: the caller's delivery settings, the defaults until changed

## Events it publishes

- None yet.

## Standards it maps to (OneRoster, QTI, CLR …), if any

- None.

## Open questions

1. Retention horizon for notifications.
2. Notification preferences (which kinds a person wants, and quiet hours for them) are not
   stored anywhere yet.
