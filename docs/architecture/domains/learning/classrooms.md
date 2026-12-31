---
title: "Learning · Classrooms"
status: "admitted"
owner: "Naveen"
created: 2026-12-30
updated: 2026-12-30
author: "Naveen"
scribe: "Antigravity"
tags: [architecture, domains, learning, classrooms, card]
---

# Learning · Classrooms

`learning.classrooms` owns classroom spaces (`public.classrooms`).

## Facts it owns

- Classroom metadata, handle, subject, teacher, and school link (`public.classrooms`).

## Invariants

- Caller sees only classrooms where `teacher_id = accountId` (further scoped by `schoolId` when supplied).

## Commands

- _(none admitted in v1 yet)_

## Queries

- `learning.classrooms.list`

## Designed next, not admitted yet

These are designed top down on the working defaults (2026-12-31). They are not listed under
Commands or Queries until they are admitted, so the conformance report does not count them
as intended yet. The ontology steps of the same names are `classroom.create` and
`classroom.close` in [`ontology/gurudevi.yaml`](../../../../ontology/gurudevi.yaml).

| Capability | Kind | Who may | Takes → gives | Errors beyond the shared ones | Offline |
| --- | --- | --- | --- | --- | --- |
| `learning.classrooms.get` | query | Teachers and students of the classroom; the principal of its school | classroomId → the classroom, its subject, grade classes and grading settings | none | yes, synced |
| `learning.classrooms.members` | query | Teachers of the classroom; the principal | classroomId, cursor, limit → members (person, capacity, bond state, roll number) | none | yes, synced |
| `learning.classrooms.create` | command | Any person, who becomes its teacher; a principal for a school classroom | name, subject?, institutionId?, academicCycleId?, gradeClassIds? → classroom; event *classroom opened* | `GRADE_CLASS_NOT_IN_SCHOOL` | no |
| `learning.classrooms.update` | command | A teacher of it; the principal | classroomId, changed fields, grading settings → classroom | `CLASSROOM_CLOSED` | no |
| `learning.classrooms.close` | command | A teacher of it; the principal | classroomId → classroom; event *classroom closed* | `CLASSROOM_CLOSED` | no |
| `learning.classrooms.linkGradeClass` | command | The principal; a teacher who teaches that grade class | classroomId, gradeClassId, linked → classroom | `GRADE_CLASS_NOT_IN_SCHOOL`, `NOT_YOUR_GRADE_CLASS` | no |

Joining a classroom is not a capability here. It is an **Enrollment** with the classroom as
its circle. A student joins with a code (the screen calls this "claim"), by asking, or by being
placed by the school from a grade class. A student leaves through `bond.end`. Agents run the
queries, and only propose the commands.
