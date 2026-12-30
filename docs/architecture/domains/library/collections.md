---
title: "Library · Collections"
status: "admitted"
owner: "Naveen"
created: 2026-12-28
updated: 2026-12-28
author: "Naveen"
scribe: "Antigravity"
tags: [architecture, domains, library, collections, card]
---

# Library · Collections

`library.collections` owns ordered sequences of Library resources (`public.collections` and
`public.collection_nodes`), enabling educators and curators to assemble reusable study packs,
units, and O/L or A/L bundles without duplicating resource content.

## Facts it owns

- **Collection (`public.collections`)**: Display metadata, visibility, subject/grade tags,
  official status, and summary counts.
- **Collection Membership (`public.collection_nodes`)**: Ordered join rows mapping a collection
  to visible `public.nodes` resources.

## Invariants

1. **Visibility Isolation**: Non-public collections and non-public member resources are returned
   only to their creator account.
2. **Ordered Retrieval**: Collection detail queries order resources deterministically by
   `collection_nodes.position ASC, added_at ASC NULLS LAST`.

## Commands

- _(none admitted in v1 yet)_

## Queries

- `library.collections.list`
- `library.collections.get`
