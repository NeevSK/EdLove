---
title: "Learning · Classrooms"
status: "admitted"
owner: "Naveen"
created: 2026-12-30
updated: 2026-12-30
author: "Naveen"
scribe: "Antigravity"
tags: [architecture, domains, learning, classrooms, card]
---

# Learning · Classrooms

`learning.classrooms` owns classroom spaces (`public.classrooms`).

## Facts it owns

- Classroom metadata, handle, subject, teacher, and school link (`public.classrooms`).

## Invariants

- Caller sees only classrooms where `teacher_id = accountId` (further scoped by `schoolId` when supplied).

## Commands

- _(none admitted in v1 yet)_

## Queries

- `learning.classrooms.list`
