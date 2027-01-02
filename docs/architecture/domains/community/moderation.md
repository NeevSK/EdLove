---
title: "Community · Moderation and safety"
status: "admitted"
owner: "Naveen"
created: 2027-01-02
updated: 2027-01-02
author: "Naveen"
scribe: "Claude"
tags: [architecture, domains, community, moderation, card]
---

# Community · Moderation and safety

`community.moderation` owns how people keep themselves safe from each other: blocks
(`public.user_blocks`) and reports (`public.community_reports`). In the ontology a block is a
structure one person sets and lifts (`block.set`, `block.lift`). A report is a course, made once
(`report.make`).

## Facts it owns

- Blocks: who set it, who it keeps away, and since when. One a pair.
- Reports: who made it, the one post, group or person it is about, the worry in the reporter's
  words, whom they want to see it (a teacher, the principal or the platform), and what became of
  it (pending, reviewing, resolved, dismissed).

## Invariants

- A block is its maker's own. Only they set it, lift it or see it in their list. The other person
  learns only that a wall stands, which the screens need in order to close the message box, not
  who set it.
- While a block stands, neither person opens a conversation with the other or writes to them,
  and neither sees the other's posts (`community.conversations`, `community.posts`).
- Lifting a block forgets it. Nobody blocks themselves (`SELF`). A person who doesn't exist is
  `NOT_FOUND`.
- A report names exactly one thing (`BAD_TARGET`), something the reporter can see: a post or
  group that RLS shows them, or a person at their school or in one of their conversations.
  Anything else is `NOT_FOUND`, so a report never confirms that a hidden thing exists.
- A reporter sees only their own reports. They write only what and why, never the status or
  the handler.

## What is built (2 January 2027)

Six operations from the spec `ontology/api/community/moderation.tsp`, in
`apps/sanctuary-api/src/community/moderation.ts`. The policy
(`packages/policies/src/modules/community/moderation.cedar`) admits students, teachers and the
principal through their own first-class bond with the school. The reads and writes then run as
the account under RLS.

Migration `20270101330000_community_moderation.sql` (not applied anywhere) closes what the live
rules left open:

- A reporter could write every column, so a report could arrive already resolved, or name its
  own handler. Now the reporter may insert only the what and why columns.
- Nothing held a report to one thing or to a sensible length. Both are now checked for new rows.
- `my_blocked_people()` gives the blocked list with names, which RLS hides.

It relies on `shares_school_with()`, `blocked_between()` and `conversation_people()` from
`20270101310000_community_conversations.sql`.

Before 6 November there were two report tables. `group_reports` was written by the old server as
the service, and nothing can insert into it under RLS. `community_reports` has the live insert
policy and the target the screens chose. Every report now goes to `community_reports`.

G2: three scenarios in `apps/sanctuary-api/src/learning/assignments.integration.ts`, in the
community block, on PostgreSQL 16 with the live constraints and policies and the migration on top.

## Commands

- `community.moderation.block`
- `community.moderation.unblock`
- `community.moderation.report`

## Queries

- `community.moderation.blocked`
- `community.moderation.blockStatus`
- `community.moderation.reports`

## Designed next

- Handling reports: a queue for the teacher, principal or platform a report was sent to, with
  status changes the reporter can see. Nothing before 6 November read reports.
- Muting a person without blocking them (the old screens' "mute" was the block list).
