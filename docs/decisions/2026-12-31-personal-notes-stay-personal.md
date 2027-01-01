---
title: "Personal notes stay personal"
status: "accepted 31 Dec 2026; API side of the split goes to the API design"
created: 2026-12-31
author: "Neev"
scribe: "Claude"
tags: [decision, privacy, notes, student-record, rls]
---

## The rule (Neev, 31 Dec 2026)

A personal note, whether a student's, a teacher's or a principal's, is readable only by
the person who wrote it, unless they explicitly share it. Something the school officially
needs is asked for openly, never taken silently.

This is already how [data governance](../architecture/data-governance-and-records.md)
classes personal notes: owner kind **Person**, private by default, shared by grant.
The code did not follow it.

## What was wrong (checked on `feat/expo-59-rn-89-test`, 31 Dec 2026)

Evidence: every migration replayed in order on plain Postgres 16 (0 errors), plus
`apps/gurudevi-mobile/supabase/backups/remote_schema_backup.sql`, a dump of the live
schema taken 14 Dec 2026.

1. **A student's personal classroom note was copied into the school record.**
   `trg_capture_student_longitudinal_study_note` on `classroom_notes`
   (`20260328183000_student_longitudinal_learning_flow.sql`) wrote a full snapshot of every
   `note_type = 'personal'` note into `student_longitudinal_events` as `study_note`, and
   again on each edit and delete. The same migration backfilled every existing personal
   note. The trigger is in the live backup.
2. **The school record lost its access rules.** `20260825000000_partition_audit_logs.sql`
   rebuilt `student_longitudinal_events` as a partitioned table and did not re-enable row
   level security or recreate its read policy. Both the replayed database and the live
   backup show the table and its 61 monthly partitions with RLS off and no policy. On the
   replayed database, Supabase's default grants let the `anon` and `authenticated` roles
   read, write and truncate it: a test row with `entity_type = 'study_note'` was readable
   as `anon`. The backup has no grants in it, so whether the live database has the same
   grants is not confirmed. To check, run this read-only query in the Supabase SQL editor:
   `select grantee, privilege_type from information_schema.role_table_grants where table_name = 'student_longitudinal_events' and grantee in ('anon','authenticated');`
   If it returns rows, every student's record (attendance, grades, enrolment and the copied
   notes) can be read by anyone who has the app's public key.
3. **The row audit kept personal notes' text.** `audit_classroom_notes`
   (`20260316000001`) wrote the whole row, before and after each change, into `audit.logs`.
   Only the platform (service role) can read `audit.logs`. This trigger is in the
   migrations but not in the live backup.
4. **The audited history reader returned study notes** to staff, guardians and other
   schools with a grant (`get_student_longitudinal_history`). That function errors for every
   caller today, because it reads `users.role`, which no longer exists. It would have leaked
   as soon as someone fixed that.

Paths checked and found fine: `classroom_notes` itself (writer only, or the class when
`visibility = 'class'`, which is the writer's own choice); `classroom_note_events` (same
rule); PowerSync sync config (no notes or record tables); the v1 API (reads none of
these tables).

## What the migration does

`20261231010000_personal_notes_stay_personal.sql`, proven by
`supabase/tests/migrations/personal_notes_stay_personal.test.sql` (14/14 on a database
built from every migration; the first 3 fail without the migration and the rest cannot
run):

1. Drops the study-note trigger and its function. That trigger copied only personal
   notes, so nothing else changes.
2. Where `audit_classroom_notes` exists, replaces it with three triggers that skip
   personal notes. Shared notes are audited exactly as before.
3. Turns RLS on `student_longitudinal_events` back on, with the last written read policy
   (`20260504000000`) and two changes: study notes are readable by their writer only,
   and only active, in-date bonds count (as `has_capacity` already requires).
4. Revokes direct access to every partition, and makes `create_next_month_partitions`
   revoke it on each new month, as `20261025017000` already does for
   `security_audit_logs`. It also removes `anon` from the parent and stops clients writing
   to it. Rows are written only by the `SECURITY DEFINER` capture triggers.
5. Makes `get_student_longitudinal_history` return study notes to their writer only.
6. Deletes the copies made before now (option B below).
7. Lets a teacher read the principal's observations about them, and recreates the
   principal's own policy as the live database has it (the migrations had lost it when
   `users.school_id` was dropped with `CASCADE`). `principal_notes` stays writer-only.

Not applied to any live database. Neev said on 31 Dec that production holds no real
data yet, and asked for the suggested way to be implemented.

## Notes already copied: option B chosen

The options were:

| Option | What happens | Can it be undone? |
| --- | --- | --- |
| A. Keep them, hidden | Nothing more changes. The copies stay, readable by the writer only | Yes |
| B. Delete the copies | Delete `study_note` rows from `student_longitudinal_events` and personal-note rows from `audit.logs`. Notes that still exist stay in `classroom_notes`. Notes the student already deleted disappear for good, which is what they asked for when they deleted them | No |
| C. Give them back, then delete | For notes the student deleted, offer the last text back to them once (for example as a restorable draft), then do B | No, after the delete |

Chosen: **B** (in step 6). Each live note still exists in `classroom_notes`, so B loses
nothing the student wanted to keep, and it ends the copies of notes they chose to delete.
Take a backup first and check for a legal hold, as the governance page requires.

## Teachers' and principals' notes: the split

Before this change, `principal_notes` (with an optional `context_teacher_id`) and `principal_observations`
(walkthrough, note, concern or praise, tied to a `teacher_id`) are both readable only by
the principal who wrote them. That fits Neev's rule for a personal note. It clashes with
the review's rule 2 (nothing is written about a teacher that the teacher cannot read)
whenever the note is really a judgement of a named teacher.

The governance page already has the split: **Person** records are private until shared, and
**Institution** records are "visible to the institution by default, and to the person they
are about". The proposal is to make that choice explicit for each note:

- **Personal note** (Person): the writer's own diary. Writer only. It cannot be tied to
  a named person, so it cannot become a hidden file on someone. For a principal, that means
  `principal_notes` loses `context_teacher_id`, or keeps it as a private reminder that is
  never shown or reported. That is Neev's call.
- **Official record** (Institution): written openly, about someone, for a reason the
  school needs. The person it is about can always read it and add their response, and is
  told when one is written. It is never edited, only corrected (governance mutation kind
  "Corrected"). For teachers, `principal_observations` becomes this: walkthroughs, concerns
  and praise are visible to the teacher. The read rule is in this migration; the
  teacher's reply and the notice when one is written need the API. The student equivalent is the existing
  `observation` entity type in the student record, readable by the student.
- **Sharing** turns a personal note into something others can read, and only the writer
  can do it. Sharing with a person or a group is a grant (owner kind Shared: given,
  revoked, audited). Making it official copies it into an official record that the
  subject can see. Nothing moves from personal to official without the writer acting.

The same split applies to a teacher's notes about students: a private reminder stays
personal, and a concern meant for the school becomes an official record the student (or
their guardian) can see.

The API's notes design is owned by the "Finish Gurudevi's API design" work (draft PR #162),
which should carry this split into its capabilities.

## Model drift to fix with the API design

`packages/schema/schema.zmodel` says something different from the database, and is
looser in places. Nothing enforces it today (the API does not use the policy plugin), but
the model is meant to be the source:

- `StudentLongitudinalEvent`: `read` for any user with any `teacher` bond, in any school.
- `ClassroomNote`: `read` for anyone in the same school when `visibility != 'private'`.
  Its comments list other note types and visibility values (`general`, `teacher`) than the
  database has.
- `ClassroomNote`, `MoodLog`, `ThoughtRecord`, `FireJournalEntry`, `SleepLog`: platform
  admin can do everything. In the database, `mood_logs` is owner-only.

## Other review items seen along the way (not changed here)

- C, teacher attendance per lesson: confirmed. `teacher_attendance_sessions.session_kind`
  is `lesson`, `arrival` or `departure`, and school leaders can read and write it.
- D, platform admin reading wellbeing data: confirmed in the model only. In the database,
  `mood_logs` is owner-only.
- B, principal files on teachers: confirmed, owner-only before this change. On this branch I found no screen
  that renders `PrincipalObservationsSection` (it is exported from `@repo/admin`).
- E, F, G, H: not checked.

## Found while testing, separate work

- `uuid_generate_v7()`, which gives `audit.logs` its ids, fails on a database built from
  the migrations ("cannot cast type bit varying to integer"), so every audited insert
  fails there. The live database has its own definition of the function.
- `get_student_longitudinal_history` reads `users.role`, which no longer exists.
