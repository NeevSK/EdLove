---
title: "Learning area, top down"
status: "draft, on working defaults"
created: 2026-12-31
updated: 2026-12-31
author: "Neev"
scribe: "Claude"
tags: [api, learning, capabilities, ontology]
---

# Learning area, top down

Learning is the first area designed top down, as level 6 of
[04-api-from-zero-top-down.md](04-api-from-zero-top-down.md) asks. This step produced three things:

- 5 subdomain cards, with 36 capabilities on them.
- 11 classes in the ontology.
- The links from those classes to today's tables.

One capability already runs (`learning.classrooms.list`). None of the others is built.

**This rests on working defaults, not on Neev's decisions.** The defaults are listed in the live
doc, https://claude.ai/artifact/4Q16Wf7dUzaevQiuFG3ga5, under "Working defaults until Neev decides".
If Neev changes a default, the cards that follow from it change too.

## Where each part lives

| Part | File |
| --- | --- |
| Capability cards (the nine questions per capability) | [classrooms](../domains/learning/classrooms.md) (designed section), [lessons](../domains/learning/lessons.md), [assignments and submissions](../domains/learning/assignments.md), [grading](../domains/learning/grading.md), [notes](../domains/learning/notes.md) |
| Cards written earlier, unchanged | [teaching relations](../domains/learning/relations.md), [assessments](../domains/learning/assessments.md) |
| What exists and how it changes | [`ontology/gurudevi.yaml`](../../../ontology/gurudevi.yaml), Learning section: Classroom, Subject, Term, Lesson, Assignment, Submission, GradeMark, ClassroomNote, NoteShare, OfficialRecord, RecordResponse |
| Ontology to tables | [`ontology/links/links.yaml`](../../../ontology/links/links.yaml) |

Each command on a card has the same name as a lifecycle step in the ontology. For example,
`learning.assignments.submit` carries out `submission.hand_in`.

## The card

A card answers the seven questions from level 3, plus the two that working default 3 adds:

1. **Purpose**: one sentence.
2. **Kind**: query or command.
3. **Who may**: capacity, through a bond on what, and what an agent may do. Working default 4b: an agent may run queries, and may only propose commands.
4. **Takes and gives**: the input and the result.
5. **What changes**: the ontology step and the event.
6. **What can go wrong**: named errors beyond the shared ones. The shared ones are `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `INVALID_INPUT`, `RATE_LIMITED` and `UNAVAILABLE`.
7. **Offline**: whether the phone may do it first and sync later.
8. **What the person is told**: only an error code, never a sentence. The phone words each code in Sinhala, Tamil or English.
9. **Rate class**: `read`, `write` or `bulk`.

The level 4 rules hold for every card, so the cards do not repeat them:

- Commands that create something take an idempotency key.
- Marks and scores are exact decimals carried as strings.
- Times carry an offset.
- Lists page by cursor and limit.
- In a change, an omitted field is kept and `null` clears it.

## What Learning owns, and what it only reads

| Owned here | Read from elsewhere |
| --- | --- |
| Classroom, Lesson, Assignment, Submission, GradeMark, ClassroomNote, official records about students, teaching relations, assessment attempts | Person, Bond, Enrollment (platform layer); Institution, GradeClass, AcademicCycle, Subject, Term, attendance, timetables (Institution operations) |

Three rules shape the area:

- **Joining a classroom is an Enrollment**, with the classroom as its circle, like joining any circle. Learning sees only the bond that the enrollment forms.
- **A note is personal** (Neev, 31 Dec 2026). A note by a student, a teacher or a principal is readable only by its writer unless they explicitly share it. Anything the school officially needs is asked for, never read from notes. A teacher's observation about one student is a moment in their teaching relation, private to the teacher until they reveal it to the student ([relations card](../domains/learning/relations.md), [notes card](../domains/learning/notes.md)). What the school needs is an **official record**: written openly, always readable by the person it is about, who is told and can answer. Only a note's writer can make it official (working default from the [personal-notes decision](../../decisions/2026-12-31-personal-notes-stay-personal.md), PR #163).
- **Offline acts are judged at the time they were done.** Two rules say this: `submission-at-hand-in-time` and `mark-at-act-time`.

## Which screens these serve

| Screen feature (AppCatalog) | Capabilities |
| --- | --- |
| classroom/teacher (Teacher Studio) | classrooms.list, .get, .members; lessons.\*; assignments.\* |
| classroom/student (Student Journey) | classrooms.list; assignments.list, .get, .submit; grading.mine |
| classroom/gradebook | grading.gradebook, .give, .publish |
| classroom/submissions | assignments.submissions |
| classroom/editorial | lessons.\* |
| classroom/claim | an enrollment of way `invite_code`, not Learning |
| classroom/attendance, qr_scanner, timetable | Institution operations (working default 2a) |
| classroom/plan | Institution operations events and notices (plan-and-bridge) |
| classroom/climate | not placed yet. It may read a classroom's mood from Wellbeing, which raises a consent question. |

## What the stored model does differently

Each card ends with what its schema lacks, and `ontology/check.sh` counts the gaps.
Across the area:

- **Two generations hold the same facts.** One is `classrooms`, `classroom_students`, `attendance` and `student_grades`. The other is the October layer: grade classes, teaching assignments, `daily_attendance` and `grade_marks`. The ontology has one class for each fact. The relations card proposes retiring the old layer as its callers move. That retirement needs Neev's yes (the Deletion Veto).
- **The classroom names one teacher** in `teacher_id`, not through a teacher bond. Co-teachers would need a bond.
- **Marks are floating point.** The API carries them as exact decimals.

## Counts after this step

These are the counts from `python -I ontology/scripts/links.py check`. They include the seven
classes added for the capabilities that already run outside Learning: MoodLog, LibraryResource,
LibraryCollection, ResourceEngagement, SchoolEvent, GuardianLink and AiMessage. The new gaps
are designed steps that are not built yet. The build closes them, and the ceilings in
`tooling/ratchet.json` move with them.

| Gap | Before | After |
| --- | --- | --- |
| Capabilities not anchored (`CAPABILITY_UNANCHORED`) | 17 | 0 |
| Tables with no class (`TABLE_NO_CLASS`) | 92 | 71 |
| Values that differ (`VALUES_DIFFER`) | 30 | 27 |
| Steps no capability carries out (`TRANSITION_NOT_BUILT`) | 20 | 43 (51 before `learning.assignments` was built: 50 after create, 46 after the rest, 43 after `learning.grading`, 40 after `learning.classrooms`, 37 after `learning.lessons`, 34 after `learning.notes`, 30 after official records) |
| Classes with no table (`CLASS_NOT_STORED`) | 0 | 2 (OfficialRecord, RecordResponse) |
| Slots with no column (`SLOT_NOT_STORED`) | 34 | 69 (71 before the assignment state and hand-in time columns) |
| Slots stored differently (`SLOT_DIFFERS`) | 3 | 10 |
| Writes to tables no class models (`CAPABILITY_TOUCHES_UNMODELLED`) | 12 | 4 |

`operation_receipts` is named in `links.yaml` under `platform_tables` as platform plumbing outside
the ontology, with its reason (a reversible default, not Neev's decision). It is still missing from
`schema.zmodel`, so `TABLE_NOT_IN_SCHEMA` still reports it.

`journey.record.read` and `rewards.ledger.balance` read summaries worked out from other facts
(per-person counts, a balance). They are anchored as outside the ontology rather than given classes.

## What is built, and what is next

Neev asked on 31 December to carry the design through (no real data is on production yet), so
the first two steps are built on the working defaults:

1. The generator (`ontology/scripts/generate.py`) and our own TypeSpec emitter
   (`ontology/api/emit.mjs`), both checked in `ontology/check.sh`.
2. `learning.assignments.create` end to end: the spec in `ontology/api/learning/assignments.tsp`,
   the generated contract and manifest, the handler, the `Learning::"assignments.create"` Cedar
   policy, the catalog entry and the admitted card. It runs through the platform's command path
   (receipts, audit, RLS). G1 unit tests and a G2 test over a real socket on PostgreSQL 16 with
   the real assignments RLS cover it.
3. The rest of `learning.assignments`, the same way: `update`, `close`, `reopen`, `withdraw` and
   `submit`, and the queries `list`, `get` and `submissions`. Close, reopen and withdraw follow
   the ontology's lifecycle through the generated `canMove`. A student hands in work judged at
   hand-in time, so work done offline before a close is kept. The Cedar policies give the
   teacher, the student on the roll and the school's principal their own verbs. The emitter
   gained `@edits` for a command that changes fields without a lifecycle step. The new columns
   it needs (`assignments.state`, `state_changed_at`, `submissions.handed_in_at`) are in
   migration `20261231100000_assignment_state_and_hand_in_time.sql`, not applied anywhere yet.
   G2 tests cover all nine on PostgreSQL 16 with the real assignments and submissions RLS.

4. `learning.grading`, the same way, on 1 January 2027: the commands `give`, `publish` and
   `withdraw`, and the queries `gradebook` and `mine`, on marks for a classroom's assignments
   (`student_grades`). Publish and withdraw follow the `GradeMark` lifecycle through `canMove`.
   The classroom authority both areas share moved into `apps/sanctuary-api/src/learning/classroom.ts`.
   Migration `20270101090000_grading_marks_and_principal_reads.sql`, not applied anywhere yet,
   lets grade and GPA be empty, keeps who withdrew a mark and why, allows one standing mark per
   student per assignment, and gives a school's principal read access to its classrooms, rolls,
   assignments and published marks. That also closes the principal-read gap assignments had.
   G2 tests cover all five on PostgreSQL 16 with the live marks RLS and the new migration.

5. `learning.classrooms`, the same way, on 1 January 2027, toward Neev's ask to bring the API
   back to everything that worked before the 6 November pivot: `get`, `roll`, `create`,
   `update`, `close`, `place`, `updatePlace`, `endPlace` and `claim`, beside the older `list`.
   Three claims of a place (the app's direct write with the place's invite code, desk passes
   through `claim_student_profile`, and the similarly named school `claim_invite_code`) become
   one: `claim` through `claim_student_profile`, rewritten to claim only for the caller.
   Migration `20270101170000_classroom_rolls_and_claims.sql`, not applied anywhere yet, also
   replaces the live roll policy that reads its own table: Postgres refuses every roll read
   through it. G2 tests cover all nine on PostgreSQL 16, with the live policies reproduced.

6. `learning.lessons`, the same way: `write`, `update`, `publish`, `withdraw`, `list`, `get`,
   `materials`, `addMaterial`, `updateMaterial` and `removeMaterial`. Migration
   `20270101190000_lessons_and_materials.sql`, not applied anywhere yet, replaces the live read
   policies, which joined `classrooms` (which a student can't read) and so showed students no
   lesson, and gives the teacher the write policies the tables never had.

7. `learning.notes`, the same way: `write`, `pin`, `withdraw`, `share`, `unshare` and `list`,
   following Neev's rule that a personal note is read only by its writer until they share it.
   Migration `20270101200000_classroom_note_shares.sql`, not applied anywhere yet, records each
   share on its own so it can be taken back, and makes readers follow standing shares. Official
   records, the other half of the card, come next.

8. The first part of `learning.relations`: the moments a teacher notes about a student
   (`noteMoment`, `reveal`, `withdraw`, `moments`), on the table the old observations used.
   Migration `20270101210000_observations_stay_with_their_writer.sql`, not applied anywhere
   yet, removes the live rules that let the principal, and any teacher who ever had the
   student, read every observation. The new `Observation` class adds two honest gaps (no
   end time, no recorded time), so the `SLOT_NOT_STORED` ceiling goes from 65 to 67.

9. Official records, the other half of `learning.notes`: `writeRecord`, `makeOfficial`,
   `correctRecord`, `respond` and `records`. Migration `20270101220000_official_records.sql`,
   not applied anywhere yet, creates the two append-only tables. Each record stages its notice
   (`record.written` and the rest) in the outbox in the same transaction. Both classes are now
   stored, so `CLASS_NOT_STORED` falls from 2 to 0 and `SLOT_NOT_STORED` rises by their two
   honest gaps (no end time), from 67 to 69.

The events (*assignment published*, *marks published* and the rest) are not sent until a notice
subscriber exists. Marks on a grade class, term and subject (`grade_marks`) are designed and not
built yet.

Next: the other Learning subdomains (lessons, notes), admitting each card as it is built.
