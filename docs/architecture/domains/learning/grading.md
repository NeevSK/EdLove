---
title: "Learning · Grading"
status: draft
owner: Naveen
created: 2026-12-31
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

| Command | Takes → gives | Errors beyond the shared ones | Offline | Rate |
| --- | --- | --- | --- | --- |
| `learning.grading.give` | classroomId, studentId, assignmentId (or termId and subjectId), marksEarned, feedback? → a draft mark | `MARKS_ABOVE_MAX`, `STUDENT_NOT_IN_CLASSROOM`, `ALREADY_MARKED` | yes, checked at act time | write |
| `learning.grading.publish` | markIds (at most 200) → marks; event *marks published* | `ALREADY_PUBLISHED` | yes | bulk |
| `learning.grading.withdraw` | markId, reason → mark; event *mark withdrawn* | none | no | write |

## Queries

| Query | Takes → gives | Offline | Rate |
| --- | --- | --- | --- |
| `learning.grading.gradebook` | classroomId, termId?, cursor, limit → students against assignments, with marks and drafts | yes, synced | read |
| `learning.grading.mine` | classroomId?, termId? → the caller's own published marks | yes, synced | read |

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
