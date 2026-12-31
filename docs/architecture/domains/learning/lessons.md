---
title: "Learning · Lessons and materials"
status: draft
owner: Naveen
created: 2026-12-31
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
- **Material** (`materials`): files and links attached to a lesson.

## Invariants

1. Students see only published lessons.
2. A withdrawn lesson keeps its history, and assignments that refer to it keep working.

## Lifecycle

| Fact | States | Who moves it |
| --- | --- | --- |
| Lesson | `draft` → `published` → `ended`; `draft` → `ended` | The classroom's teacher |

## Authority

- The classroom's teachers write, publish and withdraw lessons.
- Its students read published lessons.
- Agents run the queries. They only propose commands.

## Privacy and visibility class

Lessons are classroom-visible once published. A draft is visible only to the teachers.

## Mutation kind per fact

Editable. Publishing is recorded.

## Commands

| Command | Takes → gives | Errors beyond the shared ones | Offline | Rate |
| --- | --- | --- | --- | --- |
| `learning.lessons.write` | classroomId, title, content? → a draft lesson | `CLASSROOM_CLOSED` | yes | write |
| `learning.lessons.update` | lessonId, changed fields, materials → lesson | `LESSON_WITHDRAWN` | yes | write |
| `learning.lessons.publish` | lessonId → lesson; event *lesson published* | `ALREADY_PUBLISHED`, `LESSON_WITHDRAWN` | yes | write |
| `learning.lessons.withdraw` | lessonId → lesson | `LESSON_WITHDRAWN` | yes | write |

## Queries

| Query | Takes → gives | Offline | Rate |
| --- | --- | --- | --- |
| `learning.lessons.list` | classroomId, cursor, limit → lessons (all for teachers, published only for students) | yes, synced | read |

## Events it publishes

`learning.lesson.published`.

## What it reads from other subdomains

- `learning.classrooms`: the classroom and its members.
- `library.resources`: resources, by reference.

## What this means for the current schema

`lessons` has no withdrawn state. A lesson is a draft until `published_at` is set.

## Open questions

- **Sharing a lesson with another classroom.** Is it a copy or a reference? _Default:_ a copy, which records the lesson it came from.
