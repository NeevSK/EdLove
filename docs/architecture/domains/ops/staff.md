---
title: "Ops · Staff and workforce"
status: admitted
owner: Naveen
created: 2027-01-01
scribe: "Claude"
tags: [architecture, domains, ops, staff, card]
---

# Ops · Staff and workforce

`ops.staff` will own the school's working life with its staff. Admitted so far: the principal's
school logbook (`public.principal_notes`), the principal's own to-dos, observations, decisions,
reminders and notes about running the school, perhaps about one teacher or classroom. It brings
back `principalNotes.*` from before the 6 November move, which the app called through an API
route no server answered after the legacy procedures were retired.

Spec: `ontology/api/ops/staff.tsp`. Handler: `apps/sanctuary-api/src/ops/staff.ts`. Migration:
`apps/gurudevi-mobile/supabase/migrations/20270101240000_principal_logbook.sql` (written, not
applied anywhere).

Placed here, not in `learning.notes`, because the [notes card](../learning/notes.md) says what a
principal writes about a teacher belongs to Institution operations. Staff leave (`StaffLeave`) is
the other fact the landscape puts here; it is not built.

## Facts it owns

- A logbook entry (`principal_notes`), ontology class `PrincipalNote` (a Course: fixed once
  written). Its kind, pin, to-do check, the teacher or classroom it is about, and when it is for.

## Invariants

- Only an entry's writer reads it or changes it (Neev, 31 Dec 2026: a personal note is readable
  only by its writer unless they explicitly share it). The logbook has no share, no principal
  above it and no platform reader. Anything the school officially needs is asked for.
- The words of an entry never change. A correction is a new entry that names the one it corrects.
- A withdrawn entry keeps its row and leaves the logbook. A checked-off to-do is kept.
- A teacher or classroom an entry names is of the bond's school.

## Lifecycle

- `logbook.write` (the principal). Pin, check and withdraw edit an entry without a step.

## Authority

- The school's principal, through their first-class school bond, for that school only. Cedar:
  `packages/policies/src/modules/ops/staff.cedar`. Writer-only is kept by the data and RLS.

## Privacy and visibility class

- Personal to the writer.

## Mutation kind per fact

- Entry: corrected by a new entry; pin and done are editable; withdrawn, never deleted.

## Retention class and horizon

- Not decided (open question).

## Commands

- `ops.staff.writeNote`
- `ops.staff.pinNote`
- `ops.staff.checkNote`
- `ops.staff.withdrawNote`

## Queries

- `ops.staff.notes`

| Capability | Takes → gives | Errors beyond the shared ones |
| --- | --- | --- |
| `ops.staff.writeNote` | bondId, content, kind?, pinned?, aboutTeacherId?, aboutClassroomId?, targetAt?, corrects?, idempotencyKey → the entry | `NOT_FOUND` (corrects), `NOT_IN_SCHOOL` |
| `ops.staff.pinNote` | bondId, noteId, pinned, idempotencyKey → the entry | `NOT_FOUND`, `NOT_THE_WRITER`, `ENTRY_WITHDRAWN` |
| `ops.staff.checkNote` | bondId, noteId, done, idempotencyKey → the entry | `NOT_FOUND`, `NOT_THE_WRITER`, `ENTRY_WITHDRAWN` |
| `ops.staff.withdrawNote` | bondId, noteId, idempotencyKey → the entry | `NOT_FOUND`, `NOT_THE_WRITER` |
| `ops.staff.notes` | bondId, kind?, openOnly?, cursor?, limit (1 to 100, default 50) → the caller's standing entries, newest first | `BAD_CURSOR` |

## Events it publishes

- None.

## What it reads from other subdomains

- `ops.institutions`: the school, through the bond. `learning.classrooms`: that a named classroom
  is the school's. Authority: that a named teacher holds a teacher bond in the school.

## Open questions

1. Retention horizon for logbook entries.
2. Staff leave and the rest of the staff subdomain.
