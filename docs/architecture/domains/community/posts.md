---
title: "Community · Posts and reactions"
status: "admitted"
owner: "Naveen"
created: 2027-01-01
updated: 2027-01-01
author: "Naveen"
scribe: "Claude"
tags: [architecture, domains, community, posts, card]
---

# Community · Posts and reactions

`community.posts` owns what members say to a group (`public.community_posts`), the replies to it
(`public.community_comments`), the small signs people leave on it (`public.community_reactions`)
and the votes on a post that carries a poll (`public.community_poll_votes`). In the ontology
these are the courses Post, Comment, Reaction and PollVote, each made by one step
(`post.write`, `comment.write`, `reaction.give`, `poll.vote`).

## Facts it owns

- Posts: group, author, words, an optional picture (`media_url`, `media_type`), an optional
  poll (`poll_data`: 2 to 10 options with their ids, and an optional end time), when it was
  written, last changed and taken down (`deleted_at`).
- Comments: post, author, words, when written, changed and taken down.
- Reactions: one emoji per person per post.
- Poll votes: one choice per person per poll.

## Invariants

- Only a group's active members read, write, answer, react or vote in it.
- Only the author changes a post's or comment's words, picture or poll.
- The author, or a group admin, takes a post or comment down. It is kept with its words, shown
  to no one, and can no longer be changed, answered, reacted to or voted on (`REMOVED`).
- Nothing is deleted outright, except a reaction taken back.
- A vote is cast as yourself, for one of the poll's options, before the poll ends
  (`BAD_CHOICE`, `POLL_CLOSED`, `NOT_A_POLL`); voting again changes it.
- Posts from someone the reader blocked, or who blocked the reader, stay hidden.

## What is built (1 January 2027)

Ten operations from the spec `ontology/api/community/posts.tsp`, in
`apps/sanctuary-api/src/community/posts.ts`, on the same shared community authority as groups
(`apps/sanctuary-api/src/community/authority.ts`). Everyone acts through their own school bond.
The policy (`packages/policies/src/modules/community/posts.cedar`) decides on the group for the
feed and for writing, and on the post (its group's membership, its author, whether it is taken
down) for everything else. The read or change then runs as the account under RLS.

- The feed and the comments are paged newest first with an opaque cursor (`BAD_CURSOR`).
- Each post carries its comment and reaction counts, the reader's own reaction, and for a poll
  the counts per option, the total and the reader's choice.

Migration `20270101300000_community_posts.sql` (not applied anywhere) closes what the live
policies left open. Before it, the block rule was permissive, so it let every account read every
post of every group; comments were readable by anyone, signed in or not; anyone could vote as
anyone in any poll; and the saved versions of posts and comments were readable by every account.
It also keeps one reaction per person and post, stops admins changing words (they may only take
a post down), freezes what was taken down, and removes deletes.

G2: three scenarios in `apps/sanctuary-api/src/learning/assignments.integration.ts` on
PostgreSQL 16 with the live columns and policies, the migration on top.

## Commands

- `community.posts.write`
- `community.posts.edit`
- `community.posts.remove`
- `community.posts.comment`
- `community.posts.removeComment`
- `community.posts.react`
- `community.posts.unreact`
- `community.posts.vote`

## Queries

- `community.posts.feed`
- `community.posts.comments`

## Designed next

- Uploading a picture (posts take a media link; the upload belongs to platform storage).
- Editing a comment (the live table has is_edited; nothing offered it before 6 November).
- Left out, never worked before 6 November: comment upvotes (no community_comment_upvotes table
  live) and marking an official answer (no is_official_answer column live).
