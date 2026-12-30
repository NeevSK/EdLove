---
title: "Wellbeing · Mood"
status: "admitted"
owner: "Naveen"
created: 2026-12-30
updated: 2026-12-30
author: "Naveen"
scribe: "Antigravity"
tags: [architecture, domains, wellbeing, mood, card]
---

# Wellbeing · Mood

`wellbeing.mood` owns a person's private mood check-ins (`public.mood_logs`).

## Facts it owns

- Mood score, optional mood label, optional note, and idempotency key (`public.mood_logs`).

## Invariants

- Strictly owner-scoped to `user_id = accountId`.
- Retrying `wellbeing.mood.log` with the same `idempotencyKey` replays the existing row.

## Commands

- `wellbeing.mood.log`

## Queries

- `wellbeing.mood.list`
