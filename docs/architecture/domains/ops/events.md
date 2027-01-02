---
title: "Ops · Events"
status: "admitted"
owner: "Naveen"
created: 2026-12-30
updated: 2027-01-02
author: "Naveen"
scribe: "Antigravity"
tags: [architecture, domains, ops, events, card]
---

# Ops · Events

`ops.events` owns what a school plans for a day, for the whole school or one grade class
(`public.calendar_events`, the Plan & Bridge calendar; ontology `SchoolEvent`).

Spec: `ontology/api/ops/events.tsp`. Before 6 Nov teachers and principals planned events through
the Plan & Bridge server (`planBridge.createEvent`, `listEvents`), which checked the teacher or
principal itself and wrote as the service role. A notice about an event goes out through
`community.notices`.

## Facts it owns

- **Event**: the school, the grade class it is for (or none: the whole school), its title, kind and
  words, when it starts and ends, how many days before it its notice should go out, who planned
  it, and when it was cancelled and by whom.

## Invariants

1. **Members read; staff plan.** Anyone with an active bond reads the school's calendar; which
   class events each one sees is the live read policy (class staff, placed students, verified
   guardians). The principal plans for any class or the whole school; a teacher only for a grade
   class they are assigned to now (`NOT_YOUR_CLASS`).
2. **Kept when cancelled.** A cancelled event keeps its row, marked cancelled; nobody deletes. Its
   school, class and planner never change.
3. An event ends on or after it starts (`EVENT_DATES`).

`ops.events.list` (hand-written, from before) read `public.school_events`, a table no live
database has; it now reads `calendar_events` for a school given, and lists nothing without one
(platform-wide events are kept nowhere).

Migration `20270102110000_ops_events.sql` (not applied yet): live let only platform admins write
events and kept no cancellation.

## Commands

- `ops.events.plan`
- `ops.events.change`
- `ops.events.cancel`

## Queries

- `ops.events.list`
- `ops.events.calendar`

## Not built

- `staffManagement.createCalendarEvent` called a route nothing served; `plan` does what it meant.
- `institutional_calendar` and `institutional_events` are two more calendars beside this one;
  nothing new uses them.
