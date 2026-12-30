---
title: "Family · Access"
status: "admitted"
owner: "Naveen"
created: 2026-12-30
updated: 2026-12-30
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

## Commands

- _(none admitted in v1 yet)_

## Queries

- `family.access.list`
