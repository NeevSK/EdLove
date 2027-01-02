---
title: "Library · Collections"
status: "admitted"
owner: "Naveen"
created: 2026-12-28
updated: 2027-01-02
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
3. **The maker's own**: only the maker makes, changes, fills or withdraws a collection, acting as
   their own account under RLS; anyone else's reads as not there. Verified, official and the
   fork, use and endorsement counts are never the maker's to set (migration
   `20270102030000_library_collection_writes.sql`, not applied yet).
4. **Withdrawn, not deleted**: withdrawing sets `withdrawn_at`; the collection is kept, nothing
   in it changes after, it is shown to no one but its maker, and forks made from it keep their
   link.
5. **One list of resources**: `collection_nodes` is the list; `resource_ids` is kept in step
   after every write for older readers.

## Commands

Spec: `ontology/api/library/collections.tsp` (all but fork). Before 6 Nov the screens called
`library.createCollection`, `updateCollection`, `addToCollection`, `removeFromCollection` and
`deleteCollection`; delete is now withdraw.

- `library.collections.fork`
- `library.collections.make`: a new collection, private unless shared, with resources the maker
  can see.
- `library.collections.update`: name, description, subjects, grades, who sees it.
- `library.collections.add`: at the end or at a place; adding one already there moves it.
- `library.collections.remove`: taking out one that is not there changes nothing.
- `library.collections.withdraw`: ends it (`ListingState` ended).
- `library.collections.saveMap`: saves a knowledge map the caller drew, new (under an id they
  choose, so it can be drawn offline) or a change to their own.
- `library.collections.shareMap`: a share link that works for 1 to 30 days (7 by default); the
  old link stops.
- `library.collections.stopSharingMap`: the link stops.

### Knowledge maps

A knowledge map (`mapping_topologies`, ontology `KnowledgeMap`) is a drawing someone makes of
what they know: points and lines, saved as the screen drew them. Before 6 Nov the screens called
`mapping.getById` and `mapping.upsert`. It is its maker's alone unless they make it public or
share a link; a link is opened only through `open_shared_map`, which never shows the token and
opens nothing once the link has stopped. Live, every map had a token by default that never
expired, and the read policy let anyone read every such map (migration
`20270102050000_library_knowledge_maps.sql`, not applied yet, withdraws those tokens).

## Queries

- `library.collections.maps`: the maps the caller drew.
- `library.collections.openMap`: the caller's own or a public map by id, or anyone's by a link
  that still works.
- `library.collections.list`
- `library.collections.get`
