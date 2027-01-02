---
title: "Ops · Staff and workforce"
status: admitted
owner: Naveen
created: 2027-01-01
scribe: "Claude"
tags: [architecture, domains, ops, staff, card]
---

# Ops · Staff and workforce

`ops.staff` owns the school's working life with its staff. Admitted: the principal's
school logbook (`public.principal_notes`), the principal's own to-dos, observations, decisions,
reminders and notes about running the school, perhaps about one teacher or classroom. It brings
back `principalNotes.*` from before the 6 November move, which the app called through an API
route no server answered after the legacy procedures were retired. Also admitted (see
[Presence and leave](#presence-and-leave)): each member of staff's day at school and their leave,
with the principal's view of today.

Spec: `ontology/api/ops/staff.tsp`. Handlers: `apps/sanctuary-api/src/ops/staff.ts` (logbook),
`apps/sanctuary-api/src/ops/presence.ts` (presence and leave), both through
`apps/sanctuary-api/src/ops/school.ts`. Migrations:
`apps/gurudevi-mobile/supabase/migrations/20270101240000_principal_logbook.sql` and
`20270101260000_staff_presence_and_leave.sql` (written, not applied anywhere).

Before 6 Nov the principal's workspace also wrote observations (walkthrough, note, concern,
praise) to `principal_observations` and snapshots of them to `principal_governance_events`; those
are the same notes, so `principalWorkspace.createObservation`, `listRecentObservations` and
`listObservationsByDate` are this logbook, and a follow-up is a new entry that names the one it
follows. The snapshots' read policy let everyone at the school read them (nothing could write the
table as an account, so it is empty); migration `20270102100000_principal_governance_private.sql`
(not applied) keeps any row to its principal.

Placed here, not in `learning.notes`, because the [notes card](../learning/notes.md) says what a
principal writes about a teacher belongs to Institution operations.

## Facts it owns

- A logbook entry (`principal_notes`), ontology class `PrincipalNote` (a Course: fixed once
  written). Its kind, pin, to-do check, the teacher or classroom it is about, and when it is for.
- A day at school (`staff_attendance`), class `StaffPresence` (a Course): when the person said
  they arrived and left, on the school's date in its own time zone. One per person, school, day.
- A leave request (`staff_leaves`), class `StaffLeave` (a Recognition): kind, days, reason, and
  who decided it. Stored statuses `pending`, `approved`, `rejected`, `withdrawn`.

## Invariants

- Only an entry's writer reads it or changes it (Neev, 31 Dec 2026: a personal note is readable
  only by its writer unless they explicitly share it). The logbook has no share, no principal
  above it and no platform reader. Anything the school officially needs is asked for.
- The words of an entry never change. A correction is a new entry that names the one it corrects.
- A withdrawn entry keeps its row and leaves the logbook. A checked-off to-do is kept.
- A teacher or classroom an entry names is of the bond's school.
- Presence is the school's working record, read by the person and the school's principal. It is
  never a measure of the person: no lateness is worked out (no school keeps a start time), and
  nothing ranks or scores staff by it.
- Leave ends on or after the day it starts, and a person has at most one standing request or
  grant on any day. Only the asker takes a request back, and only while it waits. A principal
  decides other people's leave, never their own (who decides a principal's leave is open).

## Lifecycle

- `logbook.write` (the principal). Pin, check and withdraw edit an entry without a step.
- `presence.arrive` (a member of staff). Check-out edits the day without a step.
- `leave.request` (a member of staff) → requested; `leave.grant` (the principal) → granted;
  `leave.refuse` (the principal) or `leave.withdraw` (the asker) → ended, kept.

## Authority

- The school's principal, through their first-class school bond, for that school only. Cedar:
  `packages/policies/src/modules/ops/staff.cedar`. Writer-only is kept by the data and RLS.
- Presence and own leave: a teacher or the principal, through their first-class school bond.
  Deciding leave, everyone's leave and today: the school's principal only.

## Privacy and visibility class

- Logbook: personal to the writer.
- Presence and leave: the person and the school's principal (a leave reason is read by the
  principal who decides it).

## Mutation kind per fact

- Entry: corrected by a new entry; pin and done are editable; withdrawn, never deleted.
- Day: check-out is editable (the latest counts); never deleted.
- Leave: state moves forward only; refused and withdrawn requests are kept.

## Retention class and horizon

- Not decided (open question).

## Commands

- `ops.staff.writeNote`
- `ops.staff.pinNote`
- `ops.staff.checkNote`
- `ops.staff.withdrawNote`
- `ops.staff.checkIn`
- `ops.staff.checkOut`
- `ops.staff.requestLeave`
- `ops.staff.withdrawLeave`
- `ops.staff.grantLeave`
- `ops.staff.refuseLeave`

## Queries

- `ops.staff.notes`
- `ops.staff.myPresence`
- `ops.staff.myLeaves`
- `ops.staff.schoolLeaves`
- `ops.staff.today`

| Capability | Takes → gives | Errors beyond the shared ones |
| --- | --- | --- |
| `ops.staff.writeNote` | bondId, content, kind?, pinned?, aboutTeacherId?, aboutClassroomId?, targetAt?, corrects?, idempotencyKey → the entry | `NOT_FOUND` (corrects), `NOT_IN_SCHOOL` |
| `ops.staff.pinNote` | bondId, noteId, pinned, idempotencyKey → the entry | `NOT_FOUND`, `NOT_THE_WRITER`, `ENTRY_WITHDRAWN` |
| `ops.staff.checkNote` | bondId, noteId, done, idempotencyKey → the entry | `NOT_FOUND`, `NOT_THE_WRITER`, `ENTRY_WITHDRAWN` |
| `ops.staff.withdrawNote` | bondId, noteId, idempotencyKey → the entry | `NOT_FOUND`, `NOT_THE_WRITER` |
| `ops.staff.notes` | bondId, kind?, openOnly?, cursor?, limit (1 to 100, default 50) → the caller's standing entries, newest first | `BAD_CURSOR` |
| `ops.staff.checkIn` | bondId, idempotencyKey → today's day (again: the same day) | none |
| `ops.staff.checkOut` | bondId, idempotencyKey → today's day with its check-out | `NOT_CHECKED_IN` |
| `ops.staff.myPresence` | bondId, cursor?, limit → the caller's days, newest first | `BAD_CURSOR` |
| `ops.staff.requestLeave` | bondId, kind, startsOn, endsOn, reason?, idempotencyKey → the request | `LEAVE_DATES`, `LEAVE_OVERLAPS` |
| `ops.staff.withdrawLeave` | bondId, leaveId, idempotencyKey → the request, ended | `NOT_FOUND`, `NOT_THE_ASKER`, `LEAVE_DECIDED` |
| `ops.staff.grantLeave` | bondId, leaveId, idempotencyKey → the request, granted | `NOT_FOUND`, `LEAVE_DECIDED`, `OWN_REQUEST` |
| `ops.staff.refuseLeave` | bondId, leaveId, idempotencyKey → the request, ended | `NOT_FOUND`, `LEAVE_DECIDED`, `OWN_REQUEST` |
| `ops.staff.myLeaves` | bondId, state?, cursor?, limit → the caller's leave, newest first | `BAD_CURSOR` |
| `ops.staff.schoolLeaves` | bondId, state?, cursor?, limit → the school's leave, newest first | `BAD_CURSOR` |
| `ops.staff.today` | bondId → the school's date, each teacher and principal with their day, leave and classroom count, and counts present, on leave, not in and waiting requests | none |

## Presence and leave

Before 6 November these were `getStaffPresence`, `getTeacherCarousel`, `submitLeave`,
`getPendingLeaves` and `approveLeave` on the legacy admin handlers (a service connection), and
two copies of a staff client: `packages/people/src/staff.ts` kept check-ins on the device only, so
none reached the server, and `packages/admin/src/api/staff.ts` inserted into `staff_attendance`,
which the live policies (own read only) refuse. Live `staff_leaves` let a person do anything to
their own rows, so a teacher could approve their own leave and no principal saw any. Migration
`20270101260000` replaces those policies; `school_staff_on` gives the principal the staff list,
which RLS on bonds and users hides.

## Events it publishes

- None.

## What it reads from other subdomains

- `ops.institutions`: the school, through the bond. `learning.classrooms`: that a named classroom
  is the school's. Authority: that a named teacher holds a teacher bond in the school.

## Open questions

1. Retention horizon for logbook entries.
2. Who decides a principal's own leave (no one above the school exists yet).
3. Whether a school keeps a start time; until then presence has no "late".
4. The rest of the staff subdomain (timetables of duty, substitutions).
