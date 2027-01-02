---
title: "Operations · Attendance"
status: admitted
owner: Naveen
created: 2026-12-15
updated: 2027-01-01
author: "Naveen"
scribe: "Antigravity, Claude"
tags: [architecture, domains, ops, attendance, card]
---

# Operations · Attendance

`ops.attendance` records physical or synchronous presence for an enrolled learner in an
academic cycle and grade class (or teaching session) on a given institutional date. It
also records non-personal **school-day disruption context** (e.g., monsoon closure,
transport strike, midday-meal pause) so structural shocks are never misattributed to
individual student negligence.

This card inherits the upstream Layer 0 invariants in
[`2026-10-11-the-upstream-epistemic-and-systemic-invariants.md`](../../2026-10-11-the-upstream-epistemic-and-systemic-invariants.md),
the epistemic stack in
[`2026-12-15-from-laminated-reality-to-siloed-dsls.md`](../../2026-12-15-from-laminated-reality-to-siloed-dsls.md),
and the empirical trace in
[`2026-12-15-edlove-attendance-laminated-dsl-audit.md`](../../2026-12-15-edlove-attendance-laminated-dsl-audit.md).

## Is this a new subdomain?

Already framed in the [domain index](../README.md) as a skeleton (`ops.attendance` vs.
Learning ownership open for owner confirmation).

| Question | Answer |
| --- | --- |
| Owns facts no one else owns? | Yes. Daily and session-level presence events and institutional day-context markers. |
| Its own lifecycle? | Yes. Opened on a school day/session, marked offline or online, corrected with reason, never erased. |
| Its own invariants? | Yes. Unique per `(student, grade_class, date)` / session, anchored to active enrolment and school IANA timezone. |
| A different authority? | Yes. Class/subject teachers and school leadership record/correct; verified guardians read via `family`; learners read their own history. |
| A different privacy class? | Yes. Institutional operational record (strictly separate from `wellbeing.*` person-private mood/journal data). |

## Facts it owns

- **Daily attendance (`DailyAttendance`):** `school_id`, `academic_cycle_id`, `grade_class_id`,
  `student_id`, `attendance_date` (local to `School.timezone`), `status` (`present | absent | late | excused`),
  optional `note`, `recorded_by`, and optional reference to a non-personal school-day context flag.
- **Session attendance (`AttendanceSession`):** `daily_attendance_id`, `session_kind`
  (`lesson | arrival | departure`), `session_at`, optional `subject_id` / `teacher_id`, `status`.
- **School-day context flag (proposed non-personal extension):** `school_id`, `grade_level_id` (optional),
  `attendance_date`, `disruption_kind` (`weather_flood | transport_strike | utility_heat | meal_program_paused | school_closure`),
  explicitly scoped to institution/grade—never attached to private household or medical facts.

## Scope boundaries

- **`stratumScope`:** `oligo_stratum` (`formal_structural` + `macro_society_institutional`) projecting an `Empirical` slice of an `inter_stratum_interaction` real phenomenon (student participation/disengagement).
- **`targetStrata`:** `formal_structural`, `macro_society_institutional`.
- **`blindStrata`:** `biological_ecological` (nutrition/fatigue/illness), `psychological_conscious` (fear/grief/exam panic), `micro_kinship_family` (caregiving/hardship), `meso_community_convivial` (diglossia/classroom climate/shadow tuition), `planetary_biosphere` (monsoon/heat extremes).
- **Cynefin & Convivial Boundary (`law-method-respects-cynefin-boundary`):** Operates strictly in the `Clear` regime (roll-call bookkeeping). Downstream consumers and dashboards must **never** treat raw `status` counts as a standalone measure of character, learning, or engagement, nor auto-penalize learners without human convivial inquiry across the hidden middle.
- **`calibrationMechanism`:** Non-personal school-day disruption flags (`ops.institutions` / `ops.welfare`) plus non-punitive guardian excuse flows (`family`) prevent systemic/ecological shocks from masquerading as individual truancy.

## Invariants

1. **One real person, active cycle & timezone:** Every row anchors to a canonical `Person` (`users.id`), an active `AcademicCycle`, and `School.timezone` (never device-ambiguous UTC dates).
2. **Idempotent offline capture:** Submissions carry a client-generated `idempotency_key` so offline classroom roll-calls replayed after reconnection commit once.
3. **Corrections keep provenance:** Changing a marked `status` updates with `recorded_by` and audit trail (`StudentLongitudinalEvent` / `audit`), never silent overwrite.
4. **Zero private-wellbeing leakage:** Private `MoodLog`, `ThoughtRecord`, `FireJournalEntry`, and household financial hardship records never flow into `ops.attendance` tables.

## What is built (1 January 2027)

The daily roll is admitted. It brings back what the app called before the 6 November move
(`attendance.getMyGradeClasses`, `getGradeClassRoster`, `getClassroomAttendanceSnapshot`,
`batchRecord`, `upsertAttendanceRecord`, `getStudentHistory`, `getSchoolAttendancePulse`,
`getAttendanceReport` and their aliases), on `daily_attendance` alone. Spec:
`ontology/api/ops/attendance.tsp`; handlers: `apps/sanctuary-api/src/ops/attendance.ts`; policy:
`packages/policies/src/modules/ops/attendance.cedar`; data: migration `20270101270000` (not yet
applied anywhere).

- **One roll, not two.** Before the pivot the old handlers upserted `public.attendance` by
  classroom, while the client contract wrote `daily_attendance` by grade class and no server
  answered it. Only `daily_attendance` is used here; `public.attendance` is left as it is.
- **The day is the school's.** Every date is the school's date in its own time zone. A roll is
  taken for today or the seven days before (`ROLL_TOO_OLD` beyond, `ROLL_IN_FUTURE` after), and
  only inside the class's academic cycle (`OUTSIDE_CYCLE`).
- **Offline roll call counts once.** `markRoll` carries an idempotency key; sent again with the
  same key it returns the first result.
- **A changed mark keeps what it was.** Retaking the roll or `correctMark` (any earlier day, with
  a reason) writes a row in `daily_attendance_changes`: from, to, who, when, why. Nothing is
  deleted.
- **Who reads what.** The child reads their own marks (`mine`). A teacher reads and takes the
  roll only for grade classes they are assigned to now (`NOT_YOUR_CLASS`); the principal for every
  class. Live, any member of the school, students included, could read every child's marks, and
  an ended bond still counted; the migration narrows both.
- **Not a measure of the child.** The API counts marks and nothing else: no rate, streak or
  flag is worked out.

## Lifecycle

- `attendance.mark` (a teacher or the principal) records a mark. `attendance.correct` changes
  one and keeps the change.

| Fact | States | Who moves it |
| --- | --- | --- |
| Daily / session attendance | `present \| absent \| late \| excused` → (`corrected`)* | Assigned teacher / homeroom teacher records; principal / section head / teacher corrects with audit. |
| School-day context flag | `active` → `corrected` | Principal or school admin declares non-personal disruption for the day/grade. |

## Authority

- Writing requires an active `SCHOOL` Bond (`teacher`, `grade_head`, `section_head`, or `principal`) scoped to `school_id`, enforced via Cedar in `packages/policies/src/modules/ops.cedarschema` (never inline ZModel `@@allow` checks on admission).
- Reading is permitted for the student (`auth().id == student_id`), bonded school staff per `School.student_history_access`, and verified guardians via `family` (`law-verified-guardianship-consent`).

## Privacy and visibility class

- **Daily & session records:** Institution-operational + minor-protected (`student_history_access` and verified guardian consent).
- **School-day context flags:** Institution-public to bonded members/guardians (contains zero personal data).

## Mutation kind and sync

- **Mutation kind:** `corrected` (idempotent upsert per `(student_id, grade_class_id, attendance_date)` with audit log on change).
- **Sync:** Local-first PowerSync / outbox command per the [data stack mental model](../../2026-11-13-data-stack-mental-model.md) so morning roll call works offline across 10,000 Sri Lankan schools.

## Commands

- `ops.attendance.markRoll`
- `ops.attendance.correctMark`

## Queries

- `ops.attendance.myClasses`
- `ops.attendance.roll`
- `ops.attendance.history`
- `ops.attendance.mine`
- `ops.attendance.schoolDay`
- `ops.attendance.report`

## Designed next

Not built yet, kept from the draft: session attendance (arrival, departure or one lesson,
`attendance_sessions`), the non-personal school-day context (a flood, a strike, a closure), a
guardian's view and excuse through `family`, and the events below. Nothing is published yet.

- ops.attendance.recorded, ops.attendance.corrected, ops.attendance.dayContextDeclared

## Events it publishes

None yet (see Designed next).

## What it reads from other subdomains

| Subdomain | What it reads |
| --- | --- |
| `ops.institutions` | `School.timezone`, `AcademicCycle`, `GradeClass`, `student_history_access` policy. |
| `ops.enrolment` | Active learner enrolment in `grade_class_id` on `attendance_date`. |
| `ops.timetables` | Period schedule for `AttendanceSession`. |
| `family.verification` / `family.access` | Verified guardianship status for guardian visibility and excused notes. |
| `ops.welfare` | Aggregate school-level meal-program status (non-personal day context). |

## Standards it maps to

- **OneRoster:** Maps to `AcademicSession` + attendance aggregates for institutional export only (lossy with respect to `dayContext`).

## Admission questions

From the [API domain and channel model](../../../../apps/sanctuary-api/docs/architecture/api-domain-and-channel-model.md#ownership-discovery-and-admission):

1. **Owner of the fact:** `ops.attendance` (or `learning.attendance` if owner moves it) owns `DailyAttendance`, `AttendanceSession`, and `SchoolDayContext`.
2. **What authorizes an action:** Active `SCHOOL` Bond + Cedar policy in `packages/policies/src/modules/ops.cedarschema` + `School.student_history_access` + verified `family` link for guardians.
3. **What commits together:** Batch roll-call rows for a `(grade_class_id, attendance_date)` plus `ops.attendance.recorded` outbox event.
4. **Schemas and enforcement:** Zod contracts in `@repo/core/api/v1` and Cedar policies on admission; retire inline ZModel `@@allow` rules.
5. **Channels:** `app` channel first (offline-capable); WhatsApp/SMS guardian alerts only after Gate 4 consent & quiet-hours checks (`law-communication-quiet-and-minor-safe`).
6. **Receipts, retries and audit:** `idempotency_key` deduplicates retries; corrections emit `audit` events.
7. **Scenario evidence needed on admission:**
   - Offline morning roll call across 40 students syncs idempotently on reconnect.
   - A pending or revoked guardian bond is denied reading `forStudentHistory`.
   - Monsoon `declareDayContext` marks the school day without labeling absent students as truant.

## What this means for the current schema

Checked against [`packages/schema/schema.zmodel`](../../../packages/schema/schema.zmodel):

| Finding | Breaks | Change on admission |
| --- | --- | --- |
| Legacy `AttendanceRecord` (`Classroom`) coexists alongside `DailyAttendance` / `AttendanceSession` (`AcademicCycle` / `GradeClass`) | One owner / one DSL per fact | Migrate callers to `DailyAttendance` / `AttendanceSession` and retire `AttendanceRecord`. |
| `DailyAttendance` RLS references `student_guardian_links_as_guardian` while `GuardianBond` uses `[pending, verified, revoked]` | Canonical `Bond` lifecycle & `family` boundary | Resolve guardian verification through `family` (`Bond` lifecycle `invited \| active \| suspended \| ended`). |
| `DailyAttendance` has only `status` + free-text `note` with no school-day disruption context | `blindStrata` (`planetary_biosphere` / `biological_ecological`) | Add non-personal `SchoolDayContext` reference; never add personal health/family surveillance columns. |

## Open questions

- **Section and grade heads.** The live data lets a school's section and grade heads take the
  roll; the ontology has no such capacity yet, so the API admits teachers and the principal only.
  The migration keeps the heads' data rights, now only while their bond is active.
- **The seven-day window.** A working default. A school may want a longer or shorter one.

- **Subdomain home (`ops.attendance` vs `learning.attendance`):** Owner to confirm before admission (currently framed as `ops.attendance` in `catalog.ts`).
- **Guardian excuse submission:** Should a verified guardian submit an `excused` reason directly through `family` or propose an excuse note for teacher acknowledgement? _Default:_ guardian proposes a short reason via `family`, teacher/school confirms `excused`.
