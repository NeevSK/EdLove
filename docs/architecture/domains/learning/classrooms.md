---
title: "Learning · Classrooms"
status: "admitted"
owner: "Naveen"
created: 2026-12-30
updated: 2027-01-01
author: "Naveen"
scribe: "Antigravity"
tags: [architecture, domains, learning, classrooms, card]
---

# Learning · Classrooms

`learning.classrooms` owns classroom spaces (`public.classrooms`) and their rolls
(`public.classroom_students`), with each classroom's grading settings
(`public.classroom_grading_settings`).

## Facts it owns

- Classroom metadata, subject, kind, school year, teacher and school link (`public.classrooms`).
- The roll: each place, its name, roll number, the code a student claims it with, and the
  teacher's note on it (`public.classroom_students`).
- How marks are shown in the classroom (`public.classroom_grading_settings`).

## Invariants

- `list` shows the caller only classrooms where `teacher_id = accountId` (further scoped by
  `schoolId` when supplied). It is the older, hand-written query.
- A closed classroom keeps its row, work, marks and roll (`is_archived`, `closed_at`), and
  takes no changes (`CLASSROOM_CLOSED`).
- A place that ends keeps its row (`status = 'left'`, `ended_at`, `ended_by`). There is at
  most one active place per student in a classroom (`ALREADY_ON_ROLL`).
- A place's code and the teacher's note on it are shown to the classroom's teacher only.
- A claim is only ever for the caller. The claim code is a secret: a receipt keeps a digest
  of it, never the code.

## Commands

- `learning.classrooms.create`
- `learning.classrooms.update`
- `learning.classrooms.close`
- `learning.classrooms.place`
- `learning.classrooms.updatePlace`
- `learning.classrooms.endPlace`
- `learning.classrooms.claim`

| Command | Takes → gives | Errors beyond the shared ones | Ontology step |
| --- | --- | --- | --- |
| `learning.classrooms.place` | classroomId, fullName, rollNumber?, personId?, notes? → the place, with its code | `NOT_FOUND`, `CLASSROOM_CLOSED`, `ALREADY_ON_ROLL` | `enrollment.start` |
| `learning.classrooms.updatePlace` | placeId, fullName?, rollNumber?, notes? → the place | `NOT_FOUND`, `PLACE_ENDED` | edits `Bond` |
| `learning.classrooms.endPlace` | placeId → the place, now ended | `NOT_FOUND` | `bond.end` |
| `learning.classrooms.claim` | code → the student's place | `CODE_INVALID`, `CLASSROOM_CLOSED`, `ALREADY_ON_ROLL` | `enrollment.complete` |

Every command also takes the `bondId` it acts through and an `idempotencyKey`, and leaves an
audit row. How they are built: the spec is
[`ontology/api/learning/classrooms.tsp`](../../../../ontology/api/learning/classrooms.tsp);
`node ontology/api/emit.mjs` generates the contract into
`packages/core/src/api/v1/generated/learning.classrooms.ts`, and the handlers are in
`apps/sanctuary-api/src/learning/classrooms.ts`. Who may is decided in one place, the
`Learning::"classrooms.<verb>"` Cedar policies in
`packages/policies/src/modules/learning/classrooms.cedar`:

- a teacher opens a classroom in their school, or their own through a personal bond;
- the classroom's teacher reads it and its roll, changes and closes it, and keeps its roll;
- a principal of the school opens, reads, changes and closes its classrooms and reads their
  rolls, but doesn't keep the rolls;
- a student on the roll reads the classroom, and a student claims a place with its code.

### Working defaults (2027-01-01, changeable)

- **One claim.** Before, a place was claimed three ways: the app wrote `classroom_students`
  directly with the place's `invite_code`, the `claim_student_profile` function took desk
  passes (`classroom_desk_passes`) and fell back to invite codes, and `claim_invite_code` does
  school invites under a similar name. `claim` goes through `claim_student_profile` only,
  rewritten so it claims for the caller alone, skips closed classrooms and ended places, and
  refuses a second active place.
- **Teachers place students.** The ontology's `enrollment.start` now lists the teacher (who
  puts a student on their own classroom's roll) and `bond.end` the teacher too (who takes a
  student off it). A student placed with an account must hold an active student bond in the
  classroom's school; a classroom outside a school takes only claims by code.
- **Removing a place ends it.** Before, the app deleted the row. The place now ends and keeps
  its history.
- **A principal runs classrooms, the teacher keeps the roll.** A principal may name a teacher
  of the school when opening a classroom.
- **An unknown code** answers `CODE_INVALID`; a code of a classroom in another school answers
  `FORBIDDEN`.
- **Classmates.** A student reads their own place, not their classmates'. Seeing classmates'
  names needs a reader that doesn't loop through the roll's own policy; it isn't offered yet.
- **Grading modes** are `marks`, `grade`, `gpa` and `both`, as the existing grading screens use.

### Before this is deployed

- Migration `20270101170000_classroom_rolls_and_claims.sql`, not applied anywhere yet, must be
  applied after `20261028030000` and `20270101090000`. It adds `classrooms.closed_at` and the
  place's end, allows one active place per student, lets the classroom's teacher write the
  roll and a principal run the school's classrooms and their grading, and rewrites the claim.
- It also replaces the live policy "Classroom members can view student list". That policy
  reads `classroom_students` inside its own policy, so Postgres refuses every read of the roll
  as an account ("infinite recursion detected in policy"). The roll reads that grading and
  assignments make fail on the live database until this is applied.
- The *classroom opened* and *classroom closed* events are not sent yet: no notice subscriber
  exists.

## Queries

- `learning.classrooms.list`
- `learning.classrooms.get`
- `learning.classrooms.roll`

| Query | Takes → gives | Errors beyond the shared ones |
| --- | --- | --- |
| `learning.classrooms.roll` | classroomId, withEnded?, cursor?, limit (1 to 200, default 50) → a page of places in roll order | `BAD_CURSOR` |

## Designed next, not admitted yet

These are designed top down on the working defaults. They are not listed under Commands or
Queries until they are admitted, so the conformance report does not count them as intended yet.

| Capability | Kind | Who may | Takes → gives | Errors beyond the shared ones | Offline |
| --- | --- | --- | --- | --- | --- |
| `learning.classrooms.linkGradeClass` | command | The principal; a teacher who teaches that grade class | classroomId, gradeClassId, linked → classroom | `GRADE_CLASS_NOT_IN_SCHOOL`, `NOT_YOUR_GRADE_CLASS` | no |
| Teaching groups | commands and a query | The classroom's teacher | groups inside a classroom. The app's `classroomGroups` functions read a `classroom_groups` table that no migration and no live database ever had, so they never worked; left out on 1 Jan 2027 (the coordinator's call, not Neev's) until asked for | | |
| Classrooms of a school | query | The principal | as `list`, for a school. (A student's work across their own classrooms is `learning.assignments.upcoming` and `handedIn`.) | | |
| Year history | query | The classroom's teacher and students; the school's members | a classroom's and a school's past years (`classroom_legacy_records`, `school_legacy_records`). The app read them before 6 November, but nothing has ever written either table and no migration makes them, so the timelines were always empty. Left out until something records a year | | |
| Desk passes | command | The classroom's teacher | a printable code for a place (`classroom_desk_passes`); `claim` already takes them | | |

Joining a classroom is an **Enrollment** with the classroom as its circle. A student joins with
a code (`claim`), by asking (`classroom_join_requests`, not built yet), or by being placed
(`place`). A student leaves through `endPlace` (`bond.end`). Agents run the queries, and only
propose the commands.
