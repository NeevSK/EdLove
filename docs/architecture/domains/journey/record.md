---
title: "Journey · Record"
status: "admitted"
owner: "Naveen"
created: 2026-12-30
updated: 2026-12-30
author: "Naveen"
scribe: "Antigravity"
tags: [architecture, domains, journey, record, card]
---

# Journey · Record

`journey.record` owns a person's longitudinal growth state (`public.user_growth_state`).

## Facts it owns

- Stage markers (`bhumi_stage`, `banyan_stage`, `river_stage`, `crystal_tier`) and signal counters (`public.user_growth_state`).

## Invariants

- Strictly owner-scoped to `user_id = accountId`.

## Commands

- _(none admitted in v1 yet)_

## Queries

- `journey.record.read`
