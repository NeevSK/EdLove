---
title: "Learning · Classroom notes"
status: draft
owner: Naveen
created: 2026-12-31
scribe: "Claude"
tags: [architecture, domains, learning, notes, card]
---

# Learning · Classroom notes

`learning.notes` owns the notes a teacher writes about a classroom as a whole. A note about one
student is a different thing: it is a moment in their teaching relation
(`learning.relations.noteMoment`, see [relations](relations.md)), seen only by the two of them.
The ontology class is `ClassroomNote` in [`ontology/gurudevi.yaml`](../../../../ontology/gurudevi.yaml).

## Facts it owns

- **Classroom note** (`classroom_notes`): classroom, author, content, visibility (`teacher`, `internal` or `public`), and whether it is pinned.

## Invariants

1. A note is kept with its author (`teacher` visibility) unless the author widens it.
2. A note is never rewritten. A correction is a new note that names the note it corrects.

## Authority

- Teachers of the classroom write notes.
- Readers follow the visibility: `teacher` means the author and the classroom's other teachers, `internal` means the school's staff, and `public` means the classroom.
- Agents run the queries. They only propose commands.

## Mutation kind per fact

Append-only, with corrections.

## Commands

| Command | Takes → gives | Errors beyond the shared ones | Offline | Rate |
| --- | --- | --- | --- | --- |
| `learning.notes.write` | classroomId, content, visibility, corrects? → note | `CLASSROOM_CLOSED` | yes | write |

## Queries

| Query | Takes → gives | Offline | Rate |
| --- | --- | --- | --- |
| `learning.notes.list` | classroomId, cursor, limit → the notes the caller may read | yes, synced | read |

## What this means for the current schema

- Notes can be rewritten in place today.
- A note marked `internal` can be read by the whole school, as [relations](relations.md) also found.

## Open questions

None of its own. Who owns an observation about a child is settled by the relations card.
