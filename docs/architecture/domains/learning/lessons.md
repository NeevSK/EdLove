---
title: "Learning · Lessons and materials"
status: "admitted"
owner: Naveen
created: 2026-12-31
updated: 2027-01-01
scribe: "Claude"
tags: [architecture, domains, learning, lessons, card]
---

# Learning · Lessons and materials

`learning.lessons` owns what a teacher prepares for a classroom to learn from: lessons and the
materials attached to them. The ontology class is `Lesson` in
[`ontology/gurudevi.yaml`](../../../../ontology/gurudevi.yaml). Library resources stay with
`library.resources`, and a lesson only refers to them.

## Facts it owns

- **Lesson** (`lessons`): classroom, title, content, order, and state (`draft`, `published` or `ended`).
- **Material** (`lesson_materials`): a PDF, link or note on a lesson, or on the classroom itself.

## Invariants

1. Students and principals see only published lessons that stand, and the materials that go
   with them. The database's row-level security enforces it, not only the handler.
2. A withdrawn lesson keeps its history, and assignments that refer to it keep working.
3. A removed material keeps its row, with who removed it.
4. A link or PDF has its address, and a note its words (`MATERIAL_INCOMPLETE`).

## Lifecycle

| Fact | States | Who moves it |
| --- | --- | --- |
| Lesson | `draft` → `published` → `ended`; `draft` → `ended` | The classroom's teacher |

## Authority

- The classroom's teacher writes, publishes and withdraws lessons and keeps the materials.
- Its students on the roll, and the school's principal, read published lessons and materials.
- Agents run the queries. They only propose commands.

## Privacy and visibility class

Lessons are classroom-visible once published. A draft is visible only to the teachers.

## Mutation kind per fact

Editable. Publishing is recorded.

## Commands

- `learning.lessons.write`
- `learning.lessons.update`
- `learning.lessons.publish`
- `learning.lessons.withdraw`
- `learning.lessons.addMaterial`
- `learning.lessons.updateMaterial`
- `learning.lessons.removeMaterial`

| Command | Takes → gives | Errors beyond the shared ones | Offline | Ontology step |
| --- | --- | --- | --- | --- |
| `learning.lessons.write` | classroomId, title, content?, position? → a draft lesson | `NOT_FOUND`, `CLASSROOM_CLOSED` | yes | `lesson.write` |
| `learning.lessons.update` | lessonId, title?, content?, position? → the lesson | `NOT_FOUND`, `LESSON_WITHDRAWN` | yes | edits `Lesson` |
| `learning.lessons.publish` | lessonId → the lesson; event *lesson published* | `NOT_FOUND`, `LESSON_WITHDRAWN` | yes | `lesson.publish` |
| `learning.lessons.withdraw` | lessonId → the lesson, now ended | `NOT_FOUND` | yes | `lesson.withdraw` |
| `learning.lessons.addMaterial` | classroomId, lessonId?, title, kind, url?, content?, pinned? → the material | `NOT_FOUND`, `CLASSROOM_CLOSED`, `LESSON_WITHDRAWN`, `MATERIAL_INCOMPLETE` | yes | edits `Lesson` |
| `learning.lessons.updateMaterial` | materialId, title?, url?, content?, pinned? → the material | `NOT_FOUND`, `MATERIAL_REMOVED`, `MATERIAL_INCOMPLETE` | no | edits `Lesson` |
| `learning.lessons.removeMaterial` | materialId → the material, now removed | `NOT_FOUND` | no | edits `Lesson` |

Every command also takes the `bondId` it acts through and an `idempotencyKey`, and leaves an
audit row. The spec is [`ontology/api/learning/lessons.tsp`](../../../../ontology/api/learning/lessons.tsp);
the handlers are in `apps/sanctuary-api/src/learning/lessons.ts`; who may is decided in
`packages/policies/src/modules/learning/lessons.cedar`.

### Working defaults (2027-01-01, changeable)

- **Publishing a published lesson changes nothing**, as with marks, rather than answering
  `ALREADY_PUBLISHED` as the first design said.
- **Principals** read published lessons only; drafts are the teacher's working space.
- **A classroom's own materials** (no lesson) are seen by its students at once, as the app
  showed them before.
- **Removing a material** keeps its row. Before, the app deleted it.

### Before this is deployed

- Migration `20270101190000_lessons_and_materials.sql`, not applied anywhere yet, must be
  applied after `20270101170000`. It adds when a lesson was withdrawn and a material removed,
  and replaces the live read policies. Those joined `classrooms`, which a student can't read,
  so a student saw no lesson at all, and they would have shown drafts. The live tables had no
  write policy, so a teacher couldn't write a lesson as their account either.
- The *lesson published* event is not sent yet: no notice subscriber exists.

## Queries

- `learning.lessons.list`
- `learning.lessons.get`
- `learning.lessons.materials`

| Query | Takes → gives | Errors beyond the shared ones |
| --- | --- | --- |
| `learning.lessons.list` | classroomId, withWithdrawn? (the teacher's only), cursor?, limit (1 to 100, default 50) → lessons in the classroom's order | `BAD_CURSOR` |
| `learning.lessons.get` | lessonId → the lesson and its materials | `NOT_FOUND` |
| `learning.lessons.materials` | classroomId → the classroom's own materials and those on lessons in sight, pinned first | none |

## Events it publishes

`learning.lesson.published`.

## What it reads from other subdomains

- `learning.classrooms`: the classroom and its members.
- `library.resources`: resources, by reference.

## What this means for the current schema

A lesson is a draft until `published_at` is set, and ended once `withdrawn_at` is (migration
`20270101190000`).

## Open questions

- **Sharing a lesson with another classroom.** Is it a copy or a reference? _Default:_ a copy, which records the lesson it came from.
