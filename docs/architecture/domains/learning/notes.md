---
title: "Learning · Classroom notes"
status: draft
owner: Naveen
created: 2026-12-31
scribe: "Claude"
tags: [architecture, domains, learning, notes, card]
---

# Learning · Classroom notes

`learning.notes` owns the notes a teacher writes in a classroom, and the shares that let others read them.

**A note is personal.** Neev's rule, 31 Dec 2026, has two parts:

- A personal note, whether a student, a teacher or a principal writes it, is readable only by its writer unless the writer explicitly shares it.
- Anything the school officially needs has to be asked for. It is never read from notes.

What a teacher notices about one student is not a classroom note. It is a moment in their teaching relation (`learning.relations.noteMoment`, see [relations](relations.md)), and it is private to the teacher in the same way until they reveal it to the student.

The ontology classes are `ClassroomNote` and `NoteShare`, in [`ontology/gurudevi.yaml`](../../../../ontology/gurudevi.yaml).

## Facts it owns

- **Classroom note** (`classroom_notes`): the classroom, the author, the content, and whether the note is pinned.
- **Note share:** the writer's choice to let someone read one note. It names one of three audiences: `teacher` (the classroom's other teachers), `internal` (the school's staff) or `public` (the classroom). The writer can take it back.

## Invariants

1. Without a share, only the writer reads a note. No capacity can read it: not principal, not platform admin, not an agent acting for someone else.
2. Only the writer shares a note (`share-within-note`), and only the writer takes a share back.
3. A note is never rewritten. A correction is a new note that names the note it corrects.
4. Nothing official is taken from notes. When the school needs a record (marks, attendance, a welfare concern), that record is its own fact, made for that purpose. The school asks for it, and the person sees the request.
5. Notes are never counted, averaged or summarised across people.

## Authority

- A teacher of the classroom writes notes.
- The writer, and only the writer, shares a note and takes a share back.
- Readers follow the shares that are in force.
- Agents may read a note only for its writer, and only through the writer's delegation. They may only propose a share.

## Privacy and visibility class

Person-private until shared, which is the same class as the writer's own Self records.

## Mutation kind per fact

- **Note:** append-only, with corrections.
- **Share:** given, then withdrawn.

## Commands

| Command | Takes → gives | Errors beyond the shared ones | Offline | Rate |
| --- | --- | --- | --- | --- |
| `learning.notes.write` | classroomId, content, corrects? → note (only the writer can read it) | `CLASSROOM_CLOSED` | yes | write |
| `learning.notes.share` | noteId, audience → share | `NOT_THE_WRITER` | yes | write |
| `learning.notes.unshare` | shareId → share (ended) | `NOT_THE_WRITER` | yes | write |

## Queries

| Query | Takes → gives | Offline | Rate |
| --- | --- | --- | --- |
| `learning.notes.list` | classroomId, cursor, limit → the caller's own notes, and the notes shared with them | yes, synced | read |

## What this means for the current schema

These gaps are counted in [`ontology/links/links.yaml`](../../../../ontology/links/links.yaml).

- `classroom_notes.visibility` defaults to `teacher`, so a note is shared when it is written without its writer choosing it.
- A note marked `internal` can be read by the whole school.
- No share is recorded on its own, and none can be taken back.
- A note can be rewritten in place.
- Students' personal notes are copied into `student_longitudinal_events` by a database trigger. The thread "Keep personal notes truly personal" is fixing that trigger.

## Open questions

- **How the school asks.** What does an official request look like (who asks, what for, and how the person answers)? _Default:_ the school asks the person in words, and the person chooses to share. Nothing is built for it yet.
