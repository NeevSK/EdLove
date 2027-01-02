---
title: "Learning · Assignments and submissions"
status: "admitted"
owner: Naveen
created: 2026-12-31
updated: 2026-12-31
scribe: "Claude"
tags: [architecture, domains, learning, assignments, card]
---

# Learning · Assignments and submissions

`learning.assignments` owns the work a teacher sets a classroom, and the work students hand in
for it. It is the first subdomain worked top down, on the working defaults in the
[API design doc](https://claude.ai/artifact/4Q16Wf7dUzaevQiuFG3ga5). Those defaults say
Learning goes first, and an agent may run queries but may only propose commands. The ontology
classes are `Assignment` and `Submission` in [`ontology/gurudevi.yaml`](../../../../ontology/gurudevi.yaml).
Each command below carries out the lifecycle step of the same name.

## Is this a new subdomain?

| Question | Answer |
| --- | --- |
| Owns facts no one else owns? | Yes. Assignments and submissions. Marks belong to `learning.grading`. |
| Its own lifecycle? | Yes. An assignment is open, closed or withdrawn. A submission is fixed once handed in. |
| Its own invariants? | Yes. One submission per student per assignment, judged at hand-in time. |
| A different authority? | Yes. The classroom's teacher sets work. Only its students hand work in. |
| A different privacy class? | Yes. A submission is visible to its student and the classroom's teachers only. |

## Facts it owns

- **Assignment** (`assignments`): classroom, optional lesson, title, due time with offset (`null` means no due time), the most marks possible as an exact decimal, and state.
- **Submission** (`submissions`): assignment, student, answer text and attachments, and the time it was handed in. The grade and feedback columns on that table belong to `learning.grading`.

## Invariants

1. A student hands in at most one submission per assignment (`one-submission-per-student`).
2. A submission is judged against the assignment as it was when it was handed in, not when it reached the server (`submission-at-hand-in-time`). Work handed in offline while the assignment was open is kept.
3. An assignment is open only while its classroom is (`assignment-within-classroom`).
4. The most marks possible never drops below a mark already given.

## Lifecycle

| Fact | States | Who moves it |
| --- | --- | --- |
| Assignment | `open` → `closed` → `open` again; `open` → `ended` (withdrawn) | The classroom's teacher |
| Submission | handed in, then fixed | The student |

## Authority

- Teachers of the classroom set, change, close, reopen and withdraw assignments.
- Students of the classroom read open and closed assignments and hand in work.
- A principal reads assignments for the school's classrooms and does not change them.
- Agents run the queries. They only propose commands, which the person then approves.

## Privacy and visibility class

- Assignments are classroom-visible.
- A submission is visible to its student and the classroom's teachers.
- Guardians see work only through Family.

## Mutation kind per fact

- **Assignment:** editable, with its history kept by the audit.
- **Submission:** append-only. There is no resubmission today.

## Retention class and horizon

Assignments and submissions are institution records. They are kept with the classroom
after it closes, under the records lifecycle in
[data governance](../../data-governance-and-records.md).

## Commands

- `learning.assignments.create`
- `learning.assignments.update`
- `learning.assignments.close`
- `learning.assignments.reopen`
- `learning.assignments.withdraw`
- `learning.assignments.submit`

| Command | Takes → gives | Errors beyond the shared ones | Offline | Rate |
| --- | --- | --- | --- | --- |
| `learning.assignments.create` | classroomId, title, dueAt?, maxScore, lessonId? → assignment; event *assignment published* | `NOT_FOUND`, `CLASSROOM_CLOSED`, `DUE_IN_PAST`, `MAX_SCORE_INVALID` | no | write |
| `learning.assignments.update` | assignmentId, and only the fields that change → assignment | `NOT_FOUND`, `ASSIGNMENT_WITHDRAWN`, `DUE_IN_PAST`, `MAX_SCORE_INVALID`, `MAX_BELOW_GIVEN_MARKS` | no | write |
| `learning.assignments.close` | assignmentId → assignment | `ASSIGNMENT_WITHDRAWN` | no | write |
| `learning.assignments.reopen` | assignmentId → assignment | `ASSIGNMENT_WITHDRAWN`, `CLASSROOM_CLOSED` | no | write |
| `learning.assignments.withdraw` | assignmentId → assignment; event *assignment withdrawn* | `ASSIGNMENT_WITHDRAWN` | no | write |
| `learning.assignments.submit` | assignmentId, answer (1 to 20,000 characters), handedInAt? → the submission, with its hand-in time and whether it was late; event *work submitted* | `NOT_FOUND`, `SUBMISSIONS_CLOSED`, `ALREADY_SUBMITTED` | yes, judged at hand-in time | write |

Every command also takes the `bondId` it acts through and an `idempotencyKey`. A retry with the
same key through the same bond returns the first answer, and every accepted call leaves an
audit row.

How they are built. The spec is
[`ontology/api/learning/assignments.tsp`](../../../../ontology/api/learning/assignments.tsp);
`node ontology/api/emit.mjs` generates the contract and manifest into
`packages/core/src/api/v1/generated/learning.assignments.ts`, and the handlers are in
`apps/sanctuary-api/src/learning/assignments.ts`. Who may is decided in one place, the
`Learning::"assignments.<verb>"` Cedar policies in
`packages/policies/src/modules/learning/assignments.cedar`:

- the classroom's teacher, for the commands, the lists and the submissions;
- an active student on the classroom's roll, for `submit`, `list` and `get`;
- a principal of the classroom's school, for `list` and `get`.

A school bond must be first-class and name the classroom's school. A personal bond (a tutor's
own classroom, with no school) is second-class and reaches only a classroom with no school.

Close, reopen and withdraw move the assignment along the ontology's lifecycle, read from
`packages/core/src/ontology/generated/lifecycles.ts`, so the code can't allow a move the
ontology doesn't. Asking for the state it is already in changes nothing. Something the caller
may not see reads as `FORBIDDEN`, so its existence doesn't leak.

### Working defaults (2026-12-31, changeable)

- **Whole-number maximum.** `assignments.max_points` is a whole number, so `maxScore` must be a
  whole number from 1 to 10000 (`MAX_SCORE_INVALID`) until the column holds decimals. The wire
  already carries a decimal string. Marks come back as a decimal string of at most four places.
- **Withdraw from closed too.** An assignment can be withdrawn whether it is open or closed. A
  withdrawn assignment is ended for good, and students no longer see it.
- **Hand-in time.** The device may say when the work was handed in (`handedInAt`). A time ahead
  of the server's clock counts as now, and one before the assignment was set counts as when it
  was set. Work handed in before a close is kept, judged against `state_changed_at`.
- **Late work** is taken while the assignment is open and marked `late`.
- **Principals** read assignments, never the work students hand in.
- **Leaving a field out of `update`** keeps it; `null` clears it.

### Before this is deployed

- Migration `20261231100000_assignment_state_and_hand_in_time.sql` adds `assignments.state`,
  `assignments.state_changed_at` and `submissions.handed_in_at`. It is not applied anywhere yet.
  It must be applied before an API that serves these commands is deployed.
- A principal's `list` and `get` also need migration
  `20270101090000_grading_marks_and_principal_reads.sql`, which lets a school's principal read
  its classrooms and assignments. Until it is applied, a principal's `list` comes back empty and
  `get` answers `NOT_FOUND`, although the policy says yes.
- The *assignment published*, *assignment withdrawn* and *work submitted* events are not sent
  yet: no notice subscriber exists. They go through the outbox (`external_effect_intents`) when
  one does.

## Queries

- `learning.assignments.list`
- `learning.assignments.get`
- `learning.assignments.submissions`
- `learning.assignments.upcoming`
- `learning.assignments.handedIn`

| Query | Takes → gives | Errors beyond the shared ones | Offline | Rate |
| --- | --- | --- | --- | --- |
| `learning.assignments.list` | classroomId, state?, cursor?, limit (1 to 100, default 50) → assignments, newest first, and the next cursor. A student sees their own submission and any published mark on each one, and never a withdrawn one. | `BAD_CURSOR` | read when online | read |
| `learning.assignments.get` | assignmentId → the assignment, and the caller's own work if they are a student | `NOT_FOUND` | read when online | read |
| `learning.assignments.submissions` | assignmentId, cursor?, limit → the work handed in, newest first, and who on the roll has not handed in (teachers only) | `NOT_FOUND`, `BAD_CURSOR` | read when online | read |
| `learning.assignments.upcoming` | bondId (a student bond: its school, or through a personal bond the classrooms outside any school), limit (1 to 50, default 6) → open assignments due from now across the classrooms the caller is active on the roll of, soonest first, each with its classroom's name and the caller's own work | none | read when online | read |
| `learning.assignments.handedIn` | bondId, classroomId?, cursor?, limit (1 to 100, default 50) → the work the caller handed in across those classrooms, or in one, newest first, with any published mark. Never a withdrawn assignment. | `BAD_CURSOR` | read when online | read |

## Events it publishes

`learning.assignment.published`, `learning.assignment.withdrawn` and `learning.work.submitted`.
They carry identifiers, never answer text.

## What it reads from other subdomains

- `learning.classrooms`: the classroom, its state and its members (through bonds).
- `learning.lessons`: the lesson an assignment goes with.
- `learning.grading`: published marks, for a student's own list.

## Standards it maps to

- **OneRoster 1.2.** This maps to its line items, and to results through grading.
- **LTI 1.3 AGS.** This applies only if a partner tool sets work.

## What this means for the current schema

Checked against `packages/schema/schema.zmodel` on 2026-12-31:

- `assignments` has no state column. Migration `20261231100000_assignment_state_and_hand_in_time.sql` adds it, with `state_changed_at` and `submissions.handed_in_at` (not applied yet).
- `max_points` is a whole number, where the design wants an exact decimal.
- `due_date` has no time zone.
- `submissions` holds `grade` and `feedback`, which belong to grading.

These gaps are counted in [`ontology/links/links.yaml`](../../../../ontology/links/links.yaml).

## Designed next, not admitted yet

- Teacher tasks (the app's `tasks.create`, `tasks.updateStatus`, `tasks.delete`): a teacher's own
  to-do list. They read a `tasks` table that no migration and no live database ever had, so they
  never worked. Left out on 1 Jan 2027 (the coordinator's call, not Neev's) until asked for; a
  teacher's to-do list is personal, so it would follow the personal-notes rule.

## Open questions

- **Resubmission.** May a student hand in again before the due time? _Default:_ no, as the table enforces today.
- **Late work.** Is work taken after the due time while the assignment is still open, and marked late? _Default:_ yes, it is taken and marked late, and the teacher closes the assignment to stop it.
