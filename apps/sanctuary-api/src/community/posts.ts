// community.posts, what members say to a group. Spec: ontology/api/community/posts.tsp. Card:
// docs/architecture/domains/community/posts.md. Before 6 Nov the screens called
// community.* / coreCommunity.* getPosts, createPost, updatePost, deletePost, getComments,
// createComment, deleteComment, togglePostReaction, getPollStatus and voteInPoll against the
// tables (getPosts through a view that never existed). Here only a group's active members read
// and write in it, through their own school bond; something taken down is kept, ended, and its
// words are shown to no one.
import { ORPCError } from '@orpc/server';
import {
  CommentView,
  Comments,
  Feed,
  type Poll,
  type PollOption,
  type PostsCommentInput,
  type PostsCommentsInput,
  type PostsEditInput,
  type PostsFeedInput,
  type PostsReactInput,
  type PostsRemoveCommentInput,
  type PostsRemoveInput,
  type PostsUnreactInput,
  type PostsVoteInput,
  type PostsWriteInput,
  PostView,
} from '@repo/core/api/v1/generated/community.posts';
import { decodeCursor, encodeCursor } from '../core/cursor';
import type { DbClient } from '../core/dbPort';
import {
  type CommunityCapability,
  type Context,
  communityCommand,
  communityQuery,
  groupNames,
  groupResource,
  type PostFacts,
  postResource,
} from './authority';

const capability = (verb: string): CommunityCapability => `Community::posts.${verb}`;

/** The poll as stored in community_posts.poll_data (the shape the screens wrote before 6 Nov). */
interface StoredPoll {
  options?: { id?: unknown; text?: unknown }[];
  ends_at?: string | null;
}

interface PostRow {
  id: string;
  group_id: string;
  author_id: string;
  content: string;
  created_at: Date;
  updated_at: Date;
  deleted_at: Date | null;
  media_url: string | null;
  media_type: string | null;
  poll_data: StoredPoll | null;
  comments: number;
  reactions: number;
  my_reaction: string | null;
}

const POST_SELECT = `select p.id::text, p.group_id::text, p.author_id::text, p.content, p.created_at,
    p.updated_at, p.deleted_at, p.media_url, p.media_type, p.poll_data,
    (select count(*)::int from public.community_comments c where c.post_id = p.id and c.deleted_at is null) as comments,
    (select count(*)::int from public.community_reactions r where r.post_id = p.id) as reactions,
    (select r.emoji from public.community_reactions r where r.post_id = p.id and r.user_id = $1::uuid limit 1) as my_reaction
  from public.community_posts p`;

/** A change after the row was written, or null. */
const editedAt = (created: Date, updated: Date) =>
  updated.getTime() - created.getTime() > 1000 ? updated.toISOString() : null;

function storedOptions(poll: StoredPoll): PollOption[] {
  return (poll.options ?? [])
    .filter((o) => typeof o.id === 'string' && typeof o.text === 'string')
    .map((o) => ({ id: String(o.id).slice(0, 40), text: String(o.text).slice(0, 200) }));
}

/** Polls of the posts shown, with their counts and the caller's choice, in two reads. */
async function readPolls(db: DbClient, rows: PostRow[], accountId: string): Promise<Map<string, Poll>> {
  const polled = rows.filter((r) => r.poll_data && !r.deleted_at);
  const polls = new Map<string, Poll>();
  if (polled.length === 0) return polls;
  const votes = await db.query<{ post_id: string; option_id: string; votes: number; mine: boolean }>(
    `select post_id::text, option_id, count(*)::int as votes, bool_or(user_id = $2::uuid) as mine
       from public.community_poll_votes where post_id = any($1::uuid[])
      group by post_id, option_id`,
    [polled.map((r) => r.id), accountId],
  );
  for (const row of polled) {
    const stored = row.poll_data as StoredPoll;
    const options = storedOptions(stored);
    const mine = votes.rows.filter((v) => v.post_id === row.id);
    polls.set(row.id, {
      options,
      endsAt: stored.ends_at ? new Date(stored.ends_at).toISOString() : null,
      counts: options.map((o) => ({ choice: o.id, votes: mine.find((v) => v.option_id === o.id)?.votes ?? 0 })),
      total: mine.reduce((sum, v) => sum + v.votes, 0),
      myChoice: mine.find((v) => v.mine)?.option_id ?? null,
    });
  }
  return polls;
}

async function toPosts(db: DbClient, rows: PostRow[], accountId: string, groupId: string): Promise<PostView[]> {
  const names = await groupNames(db, groupId);
  const polls = await readPolls(db, rows, accountId);
  return rows.map((r) =>
    PostView.parse({
      id: r.id,
      groupId: r.group_id,
      authorId: r.author_id,
      // Taken down: kept, but its words are shown to no one.
      content: r.deleted_at ? null : r.content,
      validFrom: r.created_at.toISOString(),
      authorName: names.get(r.author_id) ?? 'Member',
      editedAt: r.deleted_at ? null : editedAt(r.created_at, r.updated_at),
      mediaUrl: r.deleted_at ? null : r.media_url,
      mediaType: r.deleted_at ? null : r.media_type,
      comments: r.comments,
      reactions: r.reactions,
      myReaction: r.my_reaction,
      poll: polls.get(r.id) ?? null,
    }),
  );
}

async function onePost(db: DbClient, postId: string, accountId: string): Promise<PostView> {
  const rows = await db.query<PostRow>(`${POST_SELECT} where p.id = $2::uuid`, [accountId, postId]);
  const row = rows.rows[0];
  if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
  const [post] = await toPosts(db, [row], accountId, row.group_id);
  if (!post) throw new ORPCError('SERVICE_UNAVAILABLE');
  return post;
}

/** community.posts.feed: a group's posts, newest first, for its members. */
export function feed(context: Context, input: PostsFeedInput, signal: AbortSignal) {
  const limit = input.limit ?? 20;
  const after = decodeCursor(input.cursor);
  return communityQuery(context, signal, input.bondId, groupResource(capability('feed'), input.groupId), async (db, scope) => {
    const me = scope.identity.accountId;
    const rows = await db.query<PostRow>(
      `${POST_SELECT}
        where p.group_id = $2::uuid and p.deleted_at is null
          and ($3::timestamptz is null or (p.created_at, p.id) < ($3::timestamptz, $4::uuid))
        order by p.created_at desc, p.id desc
        limit $5`,
      [me, input.groupId, after?.[0] ?? null, after?.[1] ?? null, limit + 1],
    );
    const page = rows.rows.slice(0, limit);
    const last = page.at(-1);
    return Feed.parse({
      items: await toPosts(db, page, me, input.groupId),
      nextCursor: rows.rows.length > limit && last ? encodeCursor(last.created_at, last.id) : null,
    });
  });
}

/** A poll's answers have distinct ids and it closes ahead, if at all. */
function storedPoll(poll: PostsWriteInput['poll']): StoredPoll | null {
  if (!poll) return null;
  const ids = new Set(poll.options.map((o) => o.id));
  if (ids.size !== poll.options.length) throw new ORPCError('BAD_POLL');
  if (poll.endsAt && Date.parse(poll.endsAt) <= Date.now()) throw new ORPCError('BAD_POLL');
  return { options: poll.options.map((o) => ({ id: o.id, text: o.text })), ends_at: poll.endsAt ?? null };
}

/** community.posts.write: a member says something to the group, perhaps with a poll. */
export function write(context: Context, input: PostsWriteInput, signal: AbortSignal) {
  const { groupId, content } = input;
  const poll = storedPoll(input.poll);
  return communityCommand(
    context,
    signal,
    input,
    groupResource(capability('write'), groupId),
    { groupId, content, poll: poll as Record<string, unknown> | null },
    (value) => PostView.parse(value),
    async (client, scope) => {
      const me = scope.identity.accountId;
      const id = (
        await client.query<{ id: string }>(
          `insert into public.community_posts (group_id, school_id, author_id, content, post_type, poll_data)
           values ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6::jsonb) returning id::text`,
          [groupId, scope.entityId, me, content, poll ? 'poll' : 'text', poll ? JSON.stringify(poll) : null],
        )
      ).rows[0]?.id;
      if (!id) throw new ORPCError('SERVICE_UNAVAILABLE');
      return onePost(client, id, me);
    },
  );
}

/** A command on one post (or comment), refused with REMOVED once it was taken down. */
function postCommand<T>(
  context: Context,
  signal: AbortSignal,
  verb: string,
  input: { bondId: string; idempotencyKey: string },
  ref: { postId: string } | { commentId: string },
  payload: Record<string, unknown>,
  parse: (value: unknown) => T,
  mutate: (client: DbClient, me: string, facts: Required<PostFacts>) => Promise<T>,
): Promise<T> {
  const facts: PostFacts = {};
  return communityCommand(
    context,
    signal,
    input,
    postResource(capability(verb), ref, facts),
    payload,
    parse,
    async (client, scope) => {
      if (!facts.postId || !facts.groupId) throw new ORPCError('SERVICE_UNAVAILABLE');
      if (facts.removed) throw new ORPCError('REMOVED');
      return mutate(client, scope.identity.accountId, facts as Required<PostFacts>);
    },
  );
}

/** community.posts.edit: a post's author changes its words. */
export function edit(context: Context, input: PostsEditInput, signal: AbortSignal) {
  const { postId, content } = input;
  return postCommand(context, signal, 'edit', input, { postId }, { postId, content }, (v) => PostView.parse(v), async (client, me) => {
    await client.query('update public.community_posts set content = $2 where id = $1::uuid', [postId, content]);
    return onePost(client, postId, me);
  });
}

/** community.posts.remove: its author or a group admin takes a post down; it is kept. */
export function remove(context: Context, input: PostsRemoveInput, signal: AbortSignal) {
  const { postId } = input;
  return postCommand(context, signal, 'remove', input, { postId }, { postId }, (v) => PostView.parse(v), async (client, me) => {
    const done = await client.query(
      'update public.community_posts set deleted_at = now() where id = $1::uuid and deleted_at is null',
      [postId],
    );
    if (done.rowCount === 0) throw new ORPCError('REMOVED');
    return onePost(client, postId, me);
  });
}

interface CommentRow {
  id: string;
  post_id: string;
  author_id: string | null;
  content: string;
  created_at: Date;
  updated_at: Date;
  deleted_at: Date | null;
}

const COMMENT_SELECT = `select c.id::text, c.post_id::text, c.author_id::text, c.content, c.created_at,
    c.updated_at, c.deleted_at
  from public.community_comments c`;

function toComment(row: CommentRow, names: Map<string, string>): CommentView {
  return CommentView.parse({
    id: row.id,
    postId: row.post_id,
    authorId: row.author_id,
    content: row.deleted_at ? null : row.content,
    validFrom: row.created_at.toISOString(),
    authorName: (row.author_id && names.get(row.author_id)) ?? 'Member',
    editedAt: row.deleted_at ? null : editedAt(row.created_at, row.updated_at),
  });
}

/** community.posts.comments: a post's comments, oldest first, for the group's members. */
export function comments(context: Context, input: PostsCommentsInput, signal: AbortSignal) {
  const facts: PostFacts = {};
  const limit = input.limit ?? 50;
  const after = decodeCursor(input.cursor);
  return communityQuery(
    context,
    signal,
    input.bondId,
    postResource(capability('comments'), { postId: input.postId }, facts),
    async (db) => {
      if (facts.removed) throw new ORPCError('REMOVED');
      const rows = await db.query<CommentRow>(
        `${COMMENT_SELECT}
          where c.post_id = $1::uuid and c.deleted_at is null
            and ($2::timestamptz is null or (c.created_at, c.id) > ($2::timestamptz, $3::uuid))
          order by c.created_at, c.id
          limit $4`,
        [input.postId, after?.[0] ?? null, after?.[1] ?? null, limit + 1],
      );
      const page = rows.rows.slice(0, limit);
      const last = page.at(-1);
      const names = await groupNames(db, facts.groupId ?? '');
      return Comments.parse({
        items: page.map((r) => toComment(r, names)),
        nextCursor: rows.rows.length > limit && last ? encodeCursor(last.created_at, last.id) : null,
      });
    },
  );
}

async function oneComment(db: DbClient, commentId: string, groupId: string) {
  const row = (await db.query<CommentRow>(`${COMMENT_SELECT} where c.id = $1::uuid`, [commentId])).rows[0];
  if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
  return toComment(row, await groupNames(db, groupId));
}

/** community.posts.comment: a member answers a post. */
export function comment(context: Context, input: PostsCommentInput, signal: AbortSignal) {
  const { postId, content } = input;
  return postCommand(
    context,
    signal,
    'comment',
    input,
    { postId },
    { postId, content },
    (v) => CommentView.parse(v),
    async (client, me, facts) => {
      const id = (
        await client.query<{ id: string }>(
          `insert into public.community_comments (post_id, author_id, content)
           values ($1::uuid, $2::uuid, $3) returning id::text`,
          [postId, me, content],
        )
      ).rows[0]?.id;
      if (!id) throw new ORPCError('SERVICE_UNAVAILABLE');
      return oneComment(client, id, facts.groupId);
    },
  );
}

/** community.posts.removeComment: its author or a group admin takes a comment down; it is kept. */
export function removeComment(context: Context, input: PostsRemoveCommentInput, signal: AbortSignal) {
  const { commentId } = input;
  return postCommand(
    context,
    signal,
    'removeComment',
    input,
    { commentId },
    { commentId },
    (v) => CommentView.parse(v),
    async (client, _me, facts) => {
      const done = await client.query(
        'update public.community_comments set deleted_at = now() where id = $1::uuid and deleted_at is null',
        [commentId],
      );
      if (done.rowCount === 0) throw new ORPCError('REMOVED');
      return oneComment(client, commentId, facts.groupId);
    },
  );
}

/** community.posts.react: a member's one sign on a post, given or changed. */
export function react(context: Context, input: PostsReactInput, signal: AbortSignal) {
  const { postId, emoji } = input;
  return postCommand(context, signal, 'react', input, { postId }, { postId, emoji }, (v) => PostView.parse(v), async (client, me) => {
    await client.query(
      `insert into public.community_reactions (post_id, user_id, emoji) values ($1::uuid, $2::uuid, $3)
       on conflict (post_id, user_id) do update set emoji = excluded.emoji`,
      [postId, me, emoji],
    );
    return onePost(client, postId, me);
  });
}

/** community.posts.unreact: a member takes back their sign. */
export function unreact(context: Context, input: PostsUnreactInput, signal: AbortSignal) {
  const { postId } = input;
  return postCommand(context, signal, 'unreact', input, { postId }, { postId }, (v) => PostView.parse(v), async (client, me) => {
    const done = await client.query('delete from public.community_reactions where post_id = $1::uuid and user_id = $2::uuid', [
      postId,
      me,
    ]);
    if (done.rowCount === 0) throw new ORPCError('NO_REACTION');
    return onePost(client, postId, me);
  });
}

/** community.posts.vote: a member picks one answer, or changes it while the poll is open. */
export function vote(context: Context, input: PostsVoteInput, signal: AbortSignal) {
  const { postId, choice } = input;
  return postCommand(context, signal, 'vote', input, { postId }, { postId, choice }, (v) => PostView.parse(v), async (client, me) => {
    const stored = (
      await client.query<{ poll_data: StoredPoll | null }>('select poll_data from public.community_posts where id = $1::uuid', [
        postId,
      ])
    ).rows[0]?.poll_data;
    if (!stored) throw new ORPCError('NOT_A_POLL');
    if (stored.ends_at && Date.parse(stored.ends_at) <= Date.now()) throw new ORPCError('POLL_CLOSED');
    if (!storedOptions(stored).some((o) => o.id === choice)) throw new ORPCError('BAD_CHOICE');
    await client.query(
      `insert into public.community_poll_votes (post_id, user_id, option_id) values ($1::uuid, $2::uuid, $3)
       on conflict (post_id, user_id) do update set option_id = excluded.option_id`,
      [postId, me, choice],
    );
    return onePost(client, postId, me);
  });
}
