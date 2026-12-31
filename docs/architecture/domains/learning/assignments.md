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

| Command | Takes → gives | Errors beyond the shared ones | Offline | Rate |
| --- | --- | --- | --- | --- |
| `learning.assignments.create` | bondId, classroomId, title, dueAt?, maxScore, lessonId?, idempotencyKey → assignment; event *assignment published* | `NOT_FOUND`, `CLASSROOM_CLOSED`, `DUE_IN_PAST`, `MAX_SCORE_INVALID` | no | write |

This is the first operation written top down and carried all the way through. Its spec is
[`ontology/api/learning/assignments.tsp`](../../../../ontology/api/learning/assignments.tsp);
`node ontology/api/emit.mjs` generates its contract and manifest into
`packages/core/src/api/v1/generated/learning.assignments.ts`, and the handler is
`apps/sanctuary-api/src/learning/assignments.ts`. Who may is decided in one place, the
`Learning::"assignments.create"` Cedar policy in
`packages/policies/src/modules/learning/assignments.cedar`: the teacher of the classroom,
acting through a first-class bond to the classroom's school. The command runs through the
platform's command path, so a retry with the same idempotency key returns the first answer,
and every accepted call leaves an audit row.

Two limits come from today's table, not from the design (working defaults, 2026-12-31):

- The column `assignments.max_points` is a whole number, so `maxScore` must be a whole number from 1 to
  10000 (`MAX_SCORE_INVALID`) until the column holds decimals.
- The `assignments` table has no state column, so a new assignment is reported as `open` and `validFrom`
  is its `created_at`.

The *assignment published* event is not sent yet: no notice subscriber exists. It goes through
the outbox (`external_effect_intents`) when one does.

## Queries

- _(none admitted yet)_

## Designed next, not admitted yet

These are designed top down on the working defaults (2026-12-31). They are not listed under
Commands or Queries until they are admitted, so the conformance report does not count them
as intended yet.

| Capability | Kind | Takes → gives | Errors beyond the shared ones | Offline | Rate |
| --- | --- | --- | --- | --- | --- |
| `learning.assignments.update` | command | assignmentId, changed fields → assignment | `ASSIGNMENT_WITHDRAWN`, `DUE_IN_PAST`, `MAX_BELOW_GIVEN_MARKS` | no | write |
| `learning.assignments.close` | command | assignmentId → assignment | `SUBMISSIONS_CLOSED` | yes | write |
| `learning.assignments.reopen` | command | assignmentId → assignment | `ASSIGNMENT_WITHDRAWN` | yes | write |
| `learning.assignments.withdraw` | command | assignmentId → assignment; event *assignment withdrawn* | `ASSIGNMENT_WITHDRAWN` | no | write |
| `learning.assignments.submit` | command | assignmentId, answer (at most 20,000 characters), attachments? → submissionId, submittedAt; event *work submitted* | `SUBMISSIONS_CLOSED`, `ALREADY_SUBMITTED` | yes, checked at hand-in time | write |
| `learning.assignments.list` | query | classroomId, state?, cursor, limit → assignments, newest first. A student sees their own submission and any published mark on each one. | none | yes, synced | read |
| `learning.assignments.get` | query | assignmentId → the assignment, and the caller's own submission if they are a student | none | yes, synced | read |
| `learning.assignments.submissions` | query | assignmentId, cursor, limit → the submissions, and who has not handed in (teachers only) | none | yes, synced | read |

Every command that creates something takes an idempotency key.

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

- `assignments` has no state column.
- `max_points` is a whole number, where the design wants an exact decimal.
- `due_date` has no time zone.
- `submissions` holds `grade` and `feedback`, which belong to grading.

These gaps are counted in [`ontology/links/links.yaml`](../../../../ontology/links/links.yaml).

## Open questions

- **Resubmission.** May a student hand in again before the due time? _Default:_ no, as the table enforces today.
- **Late work.** Is work taken after the due time while the assignment is still open, and marked late? _Default:_ yes, it is taken and marked late, and the teacher closes the assignment to stop it.
