---
title: "Learning · Grading"
status: "admitted"
owner: Naveen
created: 2026-12-31
updated: 2027-01-01
scribe: "Claude"
tags: [architecture, domains, learning, grading, card]
---

# Learning · Grading

`learning.grading` owns the marks a teacher gives a student, for an assignment or for a term's
work in a subject, and whether students can see them yet. The ontology class is `GradeMark` in
[`ontology/gurudevi.yaml`](../../../../ontology/gurudevi.yaml).
[Assessments](assessments.md) feeds it exam results, and it never stores attempts.

## Facts it owns

- **Mark:** student, classroom, and either an assignment and its submission, or a term and a subject. It also holds the marks given and the most possible, both as exact decimals, plus feedback, who gave it, and its state (`draft`, `published` or `ended`).
- **Grading settings** for a classroom: the grading mode, and whether ranks are shown.

## Invariants

1. The marks given are never more than the most possible.
2. A mark is checked against the teacher's bond and `mark` power as they were when the mark was given (`mark-at-act-time`). A mark given offline while the bond was active is kept.
3. Students and guardians see only published marks.
4. Nothing stores a ranking or a label about the person. Ranks, where a classroom shows them, are worked out when they are read.

## Lifecycle

| Fact | States | Who moves it |
| --- | --- | --- |
| Mark | `draft` → `published`; either one → `ended` (withdrawn, with history kept) | A teacher holding `mark`. A principal may withdraw a published mark. |

## Authority

- A teacher holding the `mark` power gives and publishes marks, through their bond with the classroom.
- The principal, section head and grade head of the school read the gradebook.
- A guardian reads marks only through `family.access`, as the guardian link and the school's consent allow.
- Agents run the queries. They only propose commands.

## Privacy and visibility class

These are institution records. A student sees their own published marks, and the school's
staff see marks by their capacity.

## Mutation kind per fact

Corrected. A change is a withdrawal followed by a new mark, so the first mark stays in the history.

## Commands

- `learning.grading.give`
- `learning.grading.publish`
- `learning.grading.withdraw`

| Command | Takes → gives | Errors beyond the shared ones | Offline | Rate |
| --- | --- | --- | --- | --- |
| `learning.grading.give` | assignmentId, studentId, marksEarned, feedback? (at most 5,000 characters), givenAt? → a draft mark | `NOT_FOUND`, `MARKS_INVALID`, `MARKS_ABOVE_MAX`, `STUDENT_NOT_IN_CLASSROOM`, `ALREADY_MARKED`, `ASSIGNMENT_WITHDRAWN` | yes, checked at givenAt | write |
| `learning.grading.publish` | classroomId, markIds (1 to 200) → the marks; event *marks published* | `NOT_FOUND`, `MARK_WITHDRAWN` | yes | bulk |
| `learning.grading.withdraw` | markId, reason (1 to 500 characters) → the mark, now ended; event *mark withdrawn* | `NOT_FOUND` | no | write |

Every command also takes the `bondId` it acts through and an `idempotencyKey`. A retry with the
same key through the same bond returns the first answer, and every accepted call leaves an
audit row.

How they are built. The spec is
[`ontology/api/learning/grading.tsp`](../../../../ontology/api/learning/grading.tsp);
`node ontology/api/emit.mjs` generates the contract into
`packages/core/src/api/v1/generated/learning.grading.ts`, and the handlers are in
`apps/sanctuary-api/src/learning/grading.ts`, sharing the classroom authority in
`apps/sanctuary-api/src/learning/classroom.ts` with assignments. Who may is decided in one
place, the `Learning::"grading.<verb>"` Cedar policies in
`packages/policies/src/modules/learning/grading.cedar`:

- the classroom's teacher gives, publishes and withdraws marks, and reads the gradebook;
- a principal of the classroom's school reads the gradebook and withdraws a published mark;
- an active student on the roll reads their own published marks.

Publish and withdraw follow the ontology's `GradeMark` lifecycle through the generated
`canMove`. Publishing a mark that is already published changes nothing, and so does
withdrawing one that is already withdrawn. Something the caller may not see reads as
`FORBIDDEN`, so its existence doesn't leak.

### Working defaults (2027-01-01, changeable)

- **This pass builds marks on a classroom's assignments** (`student_grades`). Marks on a grade
  class, term and subject (`grade_marks`) are designed below and not built yet.
- **The `mark` power is the classroom's own teacher** until powers reach the policies.
- **A correction is a withdrawal and a new mark.** There is one standing mark per student per
  assignment (`ALREADY_MARKED`), and a withdrawn mark keeps its row, who withdrew it and why.
- **Given at.** The device may say when a mark was given (`givenAt`). A time ahead of the
  server's clock counts as now, and one before the assignment was set counts as when it was set.
  The teacher's bond and the roll are checked as they are when the mark reaches the server, not
  as they were at givenAt; checking them at act time needs the bond's history.
- **Letter grade and GPA** are worked out from the school's scale when they are read. A new
  mark leaves them empty.
- **A mark in an archived classroom** can still be given, since marks often follow the end of
  a term.
- **Principals** see published marks only. Drafts stay with the classroom's teachers.

### Before this is deployed

- Migration `20270101090000_grading_marks_and_principal_reads.sql` lets `grade` and `gpa` be
  empty, adds who withdrew a mark and why, allows one standing mark per student per assignment,
  and gives a school's principal read access to its classrooms, rolls, assignments and published
  marks, and the right to withdraw a published mark. It is not applied anywhere yet. It must be
  applied, after `20261231100000`, before an API that serves these operations is deployed.
- The *marks published* and *mark withdrawn* events are not sent yet: no notice subscriber
  exists. They go through the outbox (`external_effect_intents`) when one does.

## Queries

- `learning.grading.gradebook`
- `learning.grading.mine`

| Query | Takes → gives | Errors beyond the shared ones | Offline | Rate |
| --- | --- | --- | --- | --- |
| `learning.grading.gradebook` | classroomId, cursor?, limit (1 to 100, default 50) → the assignments as columns, a page of the roll in roll order with the marks that stand, and the next cursor | `BAD_CURSOR` | read when online | read |
| `learning.grading.mine` | classroomId → the caller's own published marks, newest first | none | read when online | read |

## Designed next, not admitted yet

| Capability | Kind | Takes → gives | Notes |
| --- | --- | --- | --- |
| Term and subject marks | command | gradeClassId, termId, subjectId, studentId, marksEarned → mark | Written to `grade_marks`, once a classroom is linked to a grade class. |
| Gradebook for school leaders beyond the principal | query | as `gradebook` | Section and grade heads, once their bonds reach the policies. |

## Events it publishes

`learning.marks.published` and `learning.mark.withdrawn`. Family reacts to them, to tell
guardians at a calm hour.

## What it reads from other subdomains

- `learning.classrooms`: members.
- `learning.assignments`: submissions.
- `ops`: terms and subjects.
- The authority snapshot, for the `mark` power.

## Standards it maps to

OneRoster 1.2 results.

## What this means for the current schema

Marks are stored in two tables:

- `student_grades` holds marks on a classroom.
- `grade_marks` holds marks on a grade class, a term and a subject.

Both store marks as floating point, and `student_grades` also stores the letter grade and GPA.
_Default:_ write to `grade_marks` once a classroom is linked to a grade class, and to
`student_grades` otherwise. Move the marks to exact decimals when the model is regenerated.

## Open questions

- **Letter grade and GPA.** Are they stored, or worked out from the school's scale when they are read? _Default:_ worked out when read, from a scale the school sets.
