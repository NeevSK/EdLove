---
title: "Rewards · Ledger"
status: "admitted"
owner: "Naveen"
created: 2026-12-30
updated: 2026-12-30
author: "Naveen"
scribe: "Antigravity"
tags: [architecture, domains, rewards, ledger, card]
---

# Rewards · Ledger

`rewards.ledger` owns a person's energy balance summary (`public.user_energy_balances`).

## Facts it owns

- Current balance, earned/spent totals, and daily counter (`public.user_energy_balances`).

## Invariants

- Strictly owner-scoped to `user_id = accountId`.

## Commands

- _(none admitted in v1 yet)_

## Queries

- `rewards.ledger.balance`
