---
title: "Community · Groups"
status: "admitted"
owner: "Naveen"
created: 2026-12-30
updated: 2026-12-30
author: "Naveen"
scribe: "Antigravity"
tags: [architecture, domains, community, groups, card]
---

# Community · Groups

`community.groups` owns school and interest groups (`public.community_groups`).

## Facts it owns

- Group name, description, school link, join policy, type, and visibility (`public.community_groups`).

## Invariants

- Non-public groups are returned only to their creator (`created_by = accountId`).

## Commands

- _(none admitted in v1 yet)_

## Queries

- `community.groups.list`
