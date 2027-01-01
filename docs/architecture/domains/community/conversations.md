---
title: "Community · Conversations"
status: "admitted"
owner: "Naveen"
created: 2027-01-01
updated: 2027-01-01
author: "Naveen"
scribe: "Claude"
tags: [architecture, domains, community, conversations, card]
---

# Community · Conversations

`community.conversations` owns people writing to each other: direct conversations between two
people (`public.direct_conversations`, `public.direct_messages`) and a group's chat
(`public.group_messages`). In the ontology a conversation is a structure that lasts while two
people use it, opened by `conversation.open`. Each message is a course, sent once
(`message.send`, `group_message.send`).

## Facts it owns

- Conversations: the two people (stored in order, one row a pair), when it was opened, and when
  it was last used.
- Direct messages: conversation, author, words, when sent, and when taken back (`deleted_at`).
- Group messages: group, author, words, when sent, and when taken back.

## Invariants

- Two people write directly only while both hold an active bond with the school whose bond
  carries the call. Someone outside it is refused as `FORBIDDEN`, and so is a conversation
  whose other person has left the school.
- Nobody opens a conversation with themselves (`SELF`).
- A block, either way, stops new conversations and new messages (`BLOCKED`). What was said
  stays readable to the two.
- A group's chat is read and written only by its active members.
- A message is fixed once sent. Its author takes a direct message back. Its author or an admin
  of the group takes a group message back. It is kept, shown without its words, and can't be
  taken back twice (`REMOVED`). Nothing is deleted.

## What is built (1 January 2027)

Eight operations from the spec `ontology/api/community/conversations.tsp`, in
`apps/sanctuary-api/src/community/conversations.ts`, on the shared community authority
(`apps/sanctuary-api/src/community/authority.ts`). The policy
(`packages/policies/src/modules/community/conversations.cedar`) decides on the conversation (is
the actor one of its two people, and is the other at the school too), on the group for its chat,
and on the message for taking it back. The read or change then runs as the account under RLS.
Names come through `conversation_people()` and `group_member_names()`, because RLS shows no one
else's users row.

Migration `20270101310000_community_conversations.sql` (not applied anywhere) closes what the
live policies left open:

- The block rule on direct messages was a permissive insert policy for every role. Permissive
  policies are OR'd, so on its own it let anyone write into any conversation under anyone's name.
- `get_or_create_direct_conversation()` opened a conversation between the caller and anyone at
  all. It now keeps its name but follows the same rule as the API.
- Group messages could be deleted outright.

The migration also lets messages be taken back but never changed. It stamps a conversation's
last use as the definer, so no account may change a conversation.

G2: three scenarios in `apps/sanctuary-api/src/learning/assignments.integration.ts` on
PostgreSQL 16 with the live columns and policies, the migration on top.

Working default (changeable): direct messages are open between anyone who shares a school,
students and staff alike, as they were before 6 November. Whether a student and an adult may
write privately is a safeguarding choice for Neev.

## Commands

- `community.conversations.open`
- `community.conversations.send`
- `community.conversations.unsend`
- `community.conversations.sendToGroup`
- `community.conversations.unsendInGroup`

## Queries

- `community.conversations.list`
- `community.conversations.messages`
- `community.conversations.groupMessages`

## Designed next

- Muting a conversation or a group's chat (the live conversation_settings table holds is_muted;
  notifications would read it).
- Read marks and unread counts (nothing stores them today).
- Live delivery: the screens listened to Supabase Realtime inserts and read again through the
  API; that listener belongs to platform sync.
