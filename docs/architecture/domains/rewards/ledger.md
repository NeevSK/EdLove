---
title: "Rewards · Ledger"
status: "admitted"
owner: "Naveen"
created: 2026-12-30
updated: 2027-01-02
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

## Not built

- **Points, badges and achievements** (`rewards.addPoints`, `awardBadge`,
  `checkAndAwardAchievements`, `getRewardsAsOf`, `getRewardsHistory`, `getRewardsRangeHistory`,
  `initializeRewards`): the phone called a server route nothing answered, so none ever worked.
  Who may award what (a person can't award themselves) is designed next.
- **Thuthimal gifts of Pro** (`thuthimal.createGift`, `claimGift`): never served either, and the
  live `claim_thuthimal_gift()` writes `users.is_pro`, a column live lacks. Migration
  `20270102080000_thuthimal_gift_holes.sql` (not applied yet) closes what the live policies left
  open: every account read every unclaimed gift token, any account could make itself a gift with
  no payment, and the old claim let the caller name any recipient. Gifts come back with payments.
  `pro_gifts` is a second table for the same gifts.
