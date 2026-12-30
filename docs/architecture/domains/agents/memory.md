---
title: "Agents · Memory"
status: "admitted"
owner: "Naveen"
created: 2026-12-30
updated: 2026-12-30
author: "Naveen"
scribe: "Antigravity"
tags: [architecture, domains, agents, memory, card]
---

# Agents · Memory

`agents.memory` owns a person's saved assistant conversation messages (`public.ai_messages`).

## Facts it owns

- Thread ID, role, content, privacy mode, and timestamp (`public.ai_messages`).

## Invariants

- Strictly owner-scoped to `user_id = accountId`.

## Commands

- _(none admitted in v1 yet)_

## Queries

- `agents.memory.list`
