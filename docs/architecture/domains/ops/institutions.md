---
title: "Operations · Educational Institutions"
status: "admitted"
owner: "Naveen"
created: 2026-11-17
updated: 2026-11-17
author: "Naveen"
scribe: "Antigravity"
tags: [architecture, domains, ops, institutions, card]
---

# Operations · Educational Institutions

`ops.institutions` is the authoritative domain module for educational institutions, schools,
academies, campuses, and institutes across the EdLove and Gurudevi platform.

It governs both:
1. **Institutional Schools**: Government, national, provincial, and registered schools existing in
   the national educational registry (`EduSchool`, Sri Lankan classification Type 1AB, 1C, 2, 3), claimed
   and bonded by verified principals.
2. **Commercial & Independent Institutions**: Pre-schools, K-12 private/international schools, collegiate
   institutes, tuition centers, and vocational academies provisioned with an initial principal bond and
   community HQ group.

## Facts it owns

- **School / Institution (`public.schools`)**: The core entity record including canonical ID, institutional
  display name, unique slug handle, school level/type (`SchoolLevel`), tenant classification (`SchoolKind`),
  local timezone, and school-wide policies.
- **Institutional Community HQ Group (`public.community_groups`)**: Default community hub initialized upon
  institution provisioning.
- **Institutional Founder/Principal Bond (`public.bonds`)**: Root administrative ReBAC bond linking the
  founding creator account to the school with `capacity: 'principal'` and `citizenship: 'FIRST_CLASS'`.

## Invariants

1. **Unique Identity & Handle**: Every institution must possess a distinct, URL-safe slug handle that is
   globally unique across active institutions.
2. **Atomic Provisioning**: A commercial institution, its community HQ group, and the founder's active
   principal bond are committed together in one transactional boundary.
3. **ReBAC Isolation**: Holding a principal bond at an institution grants authority solely within that
   institution's scope (`entity_type = 'SCHOOL', entity_id = school.id`), never across other institutions
   or platform globals.
4. **Idempotent Submission**: Provisioning requests carry a unique idempotency key; duplicate requests with
   the same key replay the committed result without re-executing inserts.

## Commands

- `ops.institutions.provision`
- `ops.institutions.update`
- `ops.institutions.createInviteCode`
- `ops.institutions.revokeInviteCode`
- `ops.institutions.addSection`
- `ops.institutions.closeSection`
- `ops.institutions.addGrade`
- `ops.institutions.drawCycle`
- `ops.institutions.redrawCycle`
- `ops.institutions.openClass`
- `ops.institutions.closeClass`

## Queries

- `ops.institutions.handleAvailable`
- `ops.institutions.listInviteCodes`
- `ops.institutions.school`: the bond's school (name, handle, picture, time zone, guardian policy); any member reads it. Before 6 Nov `school.getSchool`
- `ops.institutions.classrooms`: the school's classrooms for its principal, by grade level or only those nobody teaches. Before 6 Nov `classrooms.getBySchool` and `getAvailableByGrade`; a teacher reads their own through `learning.classrooms.list`
- `ops.institutions.structure`
- `ops.institutions.everySchool`: platform staff (an active PLATFORM admin bond) read every school by name; anyone else FORBIDDEN. Before 6 Nov `founder.getAllSchools`
- `ops.institutions.totals`: platform staff read open schools, people by active bond, open classrooms. Before 6 Nov `founder.getEcosystemStats`. WORKING DEFAULT (2 Jan 2027, not Neev's decision): schools and counts only; `founder.listAllUsers` (every account with its school) is not brought back

## Structure

Added 1 January 2027, top down from `ontology/api/ops/institutions.tsp` (handlers:
`apps/sanctuary-api/src/institutions/structure.ts`; policy:
`packages/policies/src/modules/ops/institutions.cedar`). A school's principal arranges it: the
sections (`sections`), the grades each holds (`grade_levels`, each grade once in a school), the
school years it draws (`academic_cycles`) and the grade classes it opens in them
(`grade_classes`, for example 7B in 2027). Any member of the school reads it through
`structure`. It brings back `school.createSection`, `getSections`, `createGrade`, `getGrades`,
`sections.createSchoolSection`, `listSchoolSections` and `academicCycles.create`, `update`,
`getAll` and `getCurrent` from before the 6 November move, which read and wrote the tables
directly.

- **Nothing is deleted.** Closing a section sets `deleted_at` (Neev's soft-deletion rule) and is
  refused while it has classes open in a running or coming cycle (`SECTION_IN_USE`). Closing a
  class sets it `archived`; its roll and marks stay. Before the pivot a cycle could be deleted;
  that is not built (see Open questions).
- **A cycle is drawn, not lived.** Whether it is planned, running or over is worked out from its
  days and the school's today, never read from the stored `status`, which is kept in step on
  each write. Cycles of one school do not overlap (`CYCLE_DATES`).
- **The school's dates.** A cycle's instants (`starts_at`, `ends_at`) run from the first day's
  midnight to the midnight after the last day, in the school's time zone.
- **No new data rules.** The live policies already let the school's principal write these
  tables and its members read them. They count a bond whether active or ended
  (`has_capacity_in_school`); the API admits only active bonds, and the wider fix is left to the
  owner since 35 live policies call that helper.

## Events it publishes

- `ops.institution.provisioned`
- `ops.institution.updated`
- `ops.institution.connected`
- `ops.institution.inviteCodeCreated`
- `ops.institution.inviteCodeRevoked`

## What it reads from other subdomains

- `identity`: Verified account identities for founders and members.
- `authority`: Active ReBAC bonds and scopes.

## Open questions

- **Deleting a school year.** Before the pivot `academicCycles.delete` removed a cycle. Kept out:
  a cycle holds classes, rolls and marks, and Neev's rule keeps history. Redraw it instead.
