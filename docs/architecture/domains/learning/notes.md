---
title: "Learning · Classroom notes"
status: draft
owner: Naveen
created: 2026-12-31
scribe: "Claude"
tags: [architecture, domains, learning, notes, card]
---

# Learning · Classroom notes

`learning.notes` owns the notes a teacher writes in a classroom, the shares that let others read them, and the official records a teacher writes about a student. It keeps the two kinds of note apart, as the [personal-notes decision](../../../decisions/2026-12-31-personal-notes-stay-personal.md) (PR #163) proposes.

**A note is personal.** Neev's rule, 31 Dec 2026, has two parts:

- A personal note, whether a student, a teacher or a principal writes it, is readable only by its writer unless the writer explicitly shares it.
- Anything the school officially needs has to be asked for. It is never read from notes.

What a teacher notices about one student is not a classroom note. It is a moment in their teaching relation (`learning.relations.noteMoment`, see [relations](relations.md)), and it is private to the teacher in the same way until they reveal it to the student.

**Two kinds of note.** A *personal note* is the writer's own and is readable only by them. An *official record* is written openly about a person, for a reason the school needs: the person it is about can always read it, is told when one is written, and can answer it. Only the writer can share a personal note or make it official. Nothing moves from personal to official without the writer acting. The split is a working default from that decision record, not a decision of Neev's.

The ontology classes are `ClassroomNote`, `NoteShare`, `OfficialRecord` and `RecordResponse`, in [`ontology/gurudevi.yaml`](../../../../ontology/gurudevi.yaml).

## Facts it owns

- **Classroom note** (`classroom_notes`): the classroom, the author, the content, and whether the note is pinned.
- **Note share:** the writer's choice to let someone read one note. It names one of three audiences: `teacher` (the classroom's other teachers), `internal` (the school's staff) or `public` (the classroom). The writer can take it back.
- **Official record** about a student: who wrote it, who it is about, the text, the reason the school needs it, and the note it was made from or the record it corrects, if any.
- **Response:** what the student, or their guardian as consent allows, says back to a record.

Records a principal writes about a teacher (walkthroughs, concerns, praise) have the same shape and the same rules. They belong to Institution operations, not Learning, and will get their own card there.

## Invariants

1. Without a share, only the writer reads a note. No capacity can read it: not principal, not platform admin, not an agent acting for someone else.
2. Only the writer shares a note (`share-within-note`), and only the writer takes a share back.
3. A note is never rewritten. A correction is a new note that names the note it corrects.
4. Nothing official is taken from notes. When the school needs a record (marks, attendance, a welfare concern), that record is its own fact, made for that purpose. The school asks for it, and the person sees the request.
5. Notes are never counted, averaged or summarised across people.
6. The person an official record is about can always read it, and is told when one is written about them. No setting hides a record from them.
7. An official record is never edited. Only its writer corrects it, by writing a new record that names it; the old one stays readable, marked corrected, with its responses.
8. A response stays beside its record. The school cannot edit or remove it.
9. Making a note official copies it. The personal note stays the writer's own and unshared.

## Authority

- A teacher of the classroom writes notes.
- The writer, and only the writer, shares a note and takes a share back.
- Readers follow the shares that are in force.
- Agents may read a note only for its writer, and only through the writer's delegation. They may only propose a share.
- A teacher of the classroom, or the principal, writes an official record about a student there. Only a note's writer makes it official, and only a record's writer corrects it.
- The person a record is about reads it and responds. A guardian does so as the child's consent and the school's rules allow (Family).
- Agents never write, correct or make official a record. They may draft one for the writer to send.

## Privacy and visibility class

Notes: person-private until shared, which is the same class as the writer's own Self records.

Official records: Institution, visible to the institution and always to the person they are about (governance owner kind Institution).

## Mutation kind per fact

- **Note:** append-only, with corrections.
- **Share:** given, then withdrawn.
- **Official record:** append-only, corrected by a newer record (governance kind Corrected).
- **Response:** append-only.

## Commands

| Command | Takes → gives | Errors beyond the shared ones | Offline | Rate |
| --- | --- | --- | --- | --- |
| `learning.notes.write` | classroomId, content, corrects? → note (only the writer can read it) | `CLASSROOM_CLOSED` | yes | write |
| `learning.notes.share` | noteId, audience → share | `NOT_THE_WRITER` | yes | write |
| `learning.notes.unshare` | shareId → share (ended) | `NOT_THE_WRITER` | yes | write |
| `learning.notes.makeOfficial` | noteId, aboutPersonId, reason → record. Event `record.written`; the person it is about is told | `NOT_THE_WRITER`, `NOT_IN_CLASSROOM` | no | write |
| `learning.records.write` | classroomId, aboutPersonId, content, reason → record. Event `record.written`; the person it is about is told | `NOT_IN_CLASSROOM` | no | write |
| `learning.records.correct` | recordId, content, reason → new record; the old one is marked corrected. Event `record.corrected`; the person is told | `NOT_THE_WRITER` | no | write |
| `learning.records.respond` | recordId, content → response. Event `record.answered`; the writer is told | `NOT_ABOUT_YOU` | yes | write |

**The notice.** `record.written`, `record.corrected` and `record.answered` are written in the same transaction as the record, through the outbox the API already has (`operation_receipts` and `external_effect_intents`). The notice to the person is an effect of that event, so it cannot be skipped. The person also sees records they have not opened in `learning.records.aboutMe`. Making a record does not work offline, because the notice must go out with it.

## Queries

| Query | Takes → gives | Offline | Rate |
| --- | --- | --- | --- |
| `learning.notes.list` | classroomId, cursor, limit → the caller's own notes, and the notes shared with them | yes, synced | read |
| `learning.records.aboutMe` | cursor, limit → every official record about the caller, with its responses and whether they have opened it | yes, synced | read |
| `learning.records.list` | classroomId, cursor, limit → records the caller wrote in that classroom, with responses | yes, synced | read |

## What this means for the current schema

These gaps are counted in [`ontology/links/links.yaml`](../../../../ontology/links/links.yaml).

- `classroom_notes.visibility` defaults to `teacher`, so a note is shared when it is written without its writer choosing it.
- A note marked `internal` can be read by the whole school.
- No share is recorded on its own, and none can be taken back.
- A note can be rewritten in place.
- Students' personal notes were copied into `student_longitudinal_events` by a database trigger. PR #163 stops that, deletes the copies, and gives `principal_observations` a rule that lets the teacher read records about them.
- Official records have no table in `schema.zmodel`. The nearest are `student_observations` and `principal_observations`, which migrations create but the model lacks. Nothing stores a response or whether the person has opened a record.

## Open questions

- **How the school asks.** What does an official request look like (who asks, what for, and how the person answers)? _Default:_ the school asks the person in words, and the person chooses to share or makes a note official. Nothing is built for it yet.
- **A principal's note that names a teacher.** `principal_notes.context_teacher_id` lets a personal note point at a person. _Default (from PR #163, Neev's call):_ keep it as a private reminder that is never shown or reported; a judgement of the teacher goes in an official record.
