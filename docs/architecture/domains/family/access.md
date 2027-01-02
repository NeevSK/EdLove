---
title: "Family · Access"
status: "admitted"
owner: "Naveen"
created: 2026-12-30
updated: 2027-01-02
author: "Naveen"
scribe: "Antigravity"
tags: [architecture, domains, family, access, card]
---

# Family · Access

`family.access` owns verified student-guardian links (`public.student_guardian_relationships`).

## Facts it owns

- Student ID, guardian ID, relationship type, and verification status (`public.student_guardian_relationships`).

## Invariants

- Strictly scoped to links where `guardian_id = accountId OR student_id = accountId`.
- Each link shows the other person's name (the student for a guardian, the guardian for a student)
  through `my_family_links()`, since neither can read the other's `users` row; nothing else of
  theirs (migration `20270102070000`, not applied yet). Before 6 Nov `guardian.getStudentGuardians`
  read the guardians' whole profile rows.
- Claims, confirmation and ending belong to [`family.verification`](verification.md).

## Commands

- _(none admitted in v1 yet)_

## Queries

- `family.access.list`

## Not built

- **The guardian dashboard** (`guardian.getDashboard`, `getStudents`' overview): it read legacy
  `attendance`, every `assignments` row, `guardian_notifications` (no such table) and
  `school_events` straight from the phone. What a verified guardian sees of a child is designed
  next here, asked for and granted rather than read.
- **Reading permissions** (`guardian.updatePermissions`): the guardian granted themselves access
  to assessment results; live had no insert policy, so it never worked. Who grants it is open.
- **Notification settings** (`guardian.updateNotificationSettings`): `guardian_notification_settings`
  exists in no migration or live database.
