---
title: "Operations · Enrolment"
status: admitted
owner: Naveen
created: 2027-01-01
updated: 2027-01-01
author: "Naveen"
scribe: "Claude"
tags: [architecture, domains, ops, enrolment, card]
---

# Operations · Enrolment

`ops.enrolment` says who is in which grade class of a school: each student's place in one grade
class of an academic cycle, and the teachers assigned to each class (its homeroom teacher, its
subject teachers and any assistants). The roll (`ops.attendance`) reads both; before this card
nothing could write them, so no class could have a roll.

In the ontology both are a **Bond** whose circle is the grade class (Neev, 27 Nov 2026: joining
any circle is an Enrollment that ends in a Bond). A place is made by the school (the enrollment
way `placed`) and completes at once, so no separate enrollment row is kept.

## Is this a new subdomain?

Already in the [domain index](../README.md) as a skeleton.

| Question | Answer |
| --- | --- |
| Owns facts no one else owns? | Yes. Places in grade classes and teachers' assignments to them. |
| Its own lifecycle? | Yes. A place or assignment starts, may move (a place), and ends; rows are kept. |
| Its own invariants? | Yes. One place per student per cycle; one homeroom teacher per class at a time. |
| A different authority? | Yes. The school's leadership decides it; teachers and students do not. |
| A different privacy class? | No. School operational record. |

## Facts it owns

- **Place (`student_grade_class_enrollments`):** school, academic cycle, grade class, student,
  `effective_from`, `effective_to`, `status` (`active | completed | withdrawn`), `is_primary`,
  `created_by`.
- **Teacher's assignment (`grade_class_teacher_assignments`):** grade class, academic cycle,
  teacher, optional subject, `role` (`homeroom | subject | assistant` through the API; the
  column is free text), `effective_from`, `effective_to`, `status` (`active | completed | ended`).

## What is built (1 January 2027)

Seven operations, from the spec `ontology/api/ops/enrolment.tsp`, in
`apps/sanctuary-api/src/ops/enrolment.ts`. Every read and change runs as the principal's
account under RLS, through their school bond. Whether the person named holds an active bond in
the school (as a student or a teacher), whether a subject is the school's, and the school's
today come from the service read of the decision: RLS shows a principal neither other people's
bonds nor the school row.

- A place starts now, or at the cycle's first moment when the cycle is still to come.
- A class takes places and teachers only while it is open (`CLASS_CLOSED`) and its cycle is not
  over (`CYCLE_OVER`).
- A student holds one place per cycle (`ALREADY_PLACED`); changing class is a **move**, which
  ends the old place as the new one starts, within the same cycle (`SAME_CYCLE_ONLY`).
- A subject teacher names one of the school's active subjects; a homeroom teacher or assistant
  names none (`SUBJECT_ROLE`). A class has one homeroom teacher at a time (`HOMEROOM_TAKEN`).
- Ending keeps the row: a place becomes `withdrawn`, an assignment `ended`, with
  `effective_to` set. Nothing is deleted.
- Unique indexes back the two "one at a time" rules, so two principals at once cannot both pass.

Migration `20270101280000_class_placements.sql` (not applied anywhere; apply after
`20270101270000`): a leaders-only `school_people()` reader for names and active bonds; write
policies on both tables through `is_school_leader` (active bond) instead of
`has_capacity_in_school` (any bond, ended too); the live rule that let any assigned teacher
write places in their class is replaced; the two unique indexes.

G2: four scenarios in `apps/sanctuary-api/src/learning/assignments.integration.ts` on
PostgreSQL 16 with the live columns and policies.

## Lifecycle

- `enrollment.start` (the principal) places a student or assigns a teacher; the enrollment
  completes at once and the bond forms (`bond.form`).
- `bond.end` (the principal) ends a place or an assignment. A move is `bond.end` followed by
  `enrollment.start` in the same command.

## Authority

The school's principal, through a first-class school bond (Cedar
`packages/policies/src/modules/ops/enrolment.cedar`). Section and grade heads keep the rights the
data gives them; the API admits the principal only so far (working default).

## Commands

- `ops.enrolment.place`
- `ops.enrolment.move`
- `ops.enrolment.endPlacement`
- `ops.enrolment.assignTeacher`
- `ops.enrolment.endAssignment`

## Queries

- `ops.enrolment.classMembers`
- `ops.enrolment.unplaced`

## Designed next

- Teachers seeing the other teachers of their own classes (today only the principal reads a
  class's members; a teacher sees their own classes through ops.attendance.myClasses).
- Section and grade heads deciding places for their own section or grade.
- Closing every place of a cycle as completed when the cycle ends.
- Placing a whole list of students in one command.

## What it reads from other subdomains

| Subdomain | What |
| --- | --- |
| `ops.institutions` | Grade classes, their cycles and the cycle's dates. |
| Platform bonds | Whether a person holds an active student or teacher bond in the school. |

## Open questions

- Whether students should keep reading every placement of their school (live policy: any
  member of the school reads all places). Left as it is.
