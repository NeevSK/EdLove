---
title: "Community · Groups"
status: "admitted"
owner: "Naveen"
created: 2026-12-30
updated: 2027-01-01
author: "Naveen"
scribe: "Antigravity, Claude"
tags: [architecture, domains, community, groups, card]
---

# Community · Groups

`community.groups` owns school and interest groups (`public.community_groups`) and who is in
them (`public.community_group_members`). In the ontology a group is a circle inside a school,
and being in it is a bond with the group as its circle: it starts as a request or at once, as
the group's join policy says, and ends when the person leaves or an admin removes them.

## Facts it owns

- Group name, description, school, join policy (`open | approval_required | invite_only`), type,
  handle and whether it is public (`public.community_groups`).
- Memberships: person, role (`admin | member`; school provisioning writes `owner`, counted as an
  admin), status (`pending | active | rejected | left`), when they joined or asked, and when it
  ended (`public.community_group_members`).

## Invariants

- Non-public groups are seen only by their creator and the people in them or asking.
- A person has one membership row per group; asking again after leaving or being declined
  reuses it.
- A group always keeps an admin (`LAST_ADMIN`).
- Nobody sets their own role; groups and memberships are kept, never deleted.

## What is built (1 January 2027)

Ten operations from the spec `ontology/api/community/groups.tsp`, in
`apps/sanctuary-api/src/community/groups.ts`, beside the earlier hand-written `list`. Everyone acts
through their own first-class school bond (student, teacher or principal). The policy
(`packages/policies/src/modules/community/groups.cedar`) decides on the group as the service reads
it: its school, whether the actor is an active member or admin, and whether they may see it.
The read or change then runs as the account under RLS.

- Joining an open group is at once; any other group takes a request that its admins accept or
  decline, one at a time or all at once.
- Leaving, or an admin removing a member, marks the row `left` with its end time.
- Names come through `group_member_names()`, which shows a group's active members the names of
  everyone it has held (posts keep their authors): RLS shows no one else's users row.

Migration `20270101290000_community_groups.sql` (not applied anywhere) closes what the live
policies left open. Before it, anyone could insert themselves as an active admin of any group,
any member could change their own role, every hidden group was visible to every account, anyone
could start a group in any school, and groups could be deleted. It also makes the member count
trigger run as the definer (joins left the count stale), adds `ended_at` and the `left` status,
keeps one row per person and group, and counts `owner` as an admin.

G2: four scenarios in `apps/sanctuary-api/src/learning/assignments.integration.ts` on
PostgreSQL 16 with the live columns and policies, the migration on top.

## Commands

- `community.groups.create`
- `community.groups.update`
- `community.groups.join`
- `community.groups.leave`
- `community.groups.decide`
- `community.groups.acceptAll`
- `community.groups.setRole`
- `community.groups.remove`

## Queries

- `community.groups.list`
- `community.groups.get`
- `community.groups.members`

## Designed next

- Inviting someone into an invite-only group (today they still ask, and an admin accepts).
- Closing a group (the ontology's group.close); the table has no end column yet.
- Groups of a classroom (classroom_id) following the classroom's roll.

## Open questions

- Whether public groups should stay visible across schools (live: every account sees every
  public group). Left as it is.
