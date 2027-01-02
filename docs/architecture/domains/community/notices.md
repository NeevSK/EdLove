---
title: "Community · Notices"
status: "admitted"
owner: "Naveen"
created: 2027-01-01
updated: 2027-01-01
author: "Naveen"
scribe: "Claude"
tags: [architecture, domains, community, notices, card]
---

# Community · Notices

`community.notices` owns what a school tells its families: a notice to the whole school or to one
grade class (`public.announcements`), sent at a time that respects the school's quiet hours
(`public.school_mode_policies`). Every step is logged (`public.school_notice_events`). In the
ontology a notice is a structure with a lifecycle (`notice.schedule`, `notice.reschedule`,
`notice.cancel`, and the system's `notice.release` and `notice.fail`). Quiet hours are a context
the principal draws (`quiet_hours.set`).

This is the before-pivot Plan & Bridge work (the old server was deleted in 472b6a0a; its design
lives in migration 20261017210000). Calendar events go to `ops.events` and guardian links to
`family.verification`.

## Facts it owns

- Notices: school, audience (school or one grade class), author, title, words, the calendar
  event it belongs to, when it should go, when it went, how many it reached, the quiet time that
  held it, and the reason when someone sent it through quiet hours.
- Quiet hours per school and mode (`good_night`, `rest_day`): weekly times, lock (locked,
  suggested, off), who may send anyway and how often a day, and the school's time zone. A school
  with no row gets the provisional defaults (`packages/core/src/logic/modes`).
- The log: created, scheduled, rescheduled, override, cancelled, released, failed.

## Invariants

- The principal writes to the whole school or any class. A teacher writes only to a class they
  teach, and moves or calls off only their own notices. Students read what was sent to them.
- Only a waiting notice changes. A sent, failed or called-off notice is fixed (`NOT_SCHEDULED`).
  A called-off notice is shown without its words. Nothing is deleted.
- Quiet hours move a notice to the next allowed time, or refuse it when the sender asked for an
  exact time (`QUIET_HOURS`). Sending through them needs a role the school allows
  (`OVERRIDE_NOT_ALLOWED`), a reason of 10 to 500 characters (`OVERRIDE_REASON_REQUIRED`), and
  stays within the daily limit (`OVERRIDE_RATE_LIMITED`).
- A notice for a calendar event must share its school and class (`BAD_EVENT`). A time in the past
  is refused (`IN_THE_PAST`).
- The school's sweep (`release_due_school_notices`, every minute, live) sends what is due and
  writes one notification per verified guardian. The API never sends directly, so "now" means
  the next minute.

## What is built (1 January 2027)

Nine operations from the spec `ontology/api/community/notices.tsp`, in
`apps/sanctuary-api/src/community/notices.ts`. The policy
(`packages/policies/src/modules/community/notices.cedar`) decides on the notice: its school, is it
school-wide, does the actor teach its class, is the actor its author. The service reads those
facts and the school's quiet hours; the write then runs as the account under RLS.

Migration `20270101320000_community_notices.sql` (not applied anywhere) gives the notices write
rules of their own. Live had none: the old server wrote as the service. It adds:

- Insert and update policies for leaders and class teachers, with a guard trigger that keeps the
  school, author and audience fixed and lets only a waiting notice change.
- A read policy so staff see the notices they oversee before they go.
- `log_school_notice_event()`, `my_notice_overrides_since()`, `notice_reach()`,
  `notice_audience()` and `school_grade_class_names()` as definers, so the log, the counts and
  class names are read without opening the tables.
- Principal-only writes to `school_mode_policies` and `set_school_timezone()`.

G2: four scenarios in `apps/sanctuary-api/src/learning/assignments.integration.ts` on
PostgreSQL 16 with the live columns, the live read policy and the live `release_school_notice()`,
the migration on top.

## Commands

- `community.notices.schedule`
- `community.notices.reschedule`
- `community.notices.cancel`
- `community.notices.setQuietHours`

## Queries

- `community.notices.classes`
- `community.notices.settings`
- `community.notices.preview`
- `community.notices.list`
- `community.notices.board`

## Designed next

- Drafts (the table allows status draft; nothing wrote one before the pivot).
- Pinning (`is_pinned` exists; no screen set it).
- The other school modes (school_day, office_hours, teaching, exam) beyond quiet hours.
