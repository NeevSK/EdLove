// community.conversations, people writing to each other. Spec:
// ontology/api/community/conversations.tsp. Card: docs/architecture/domains/community/conversations.md.
// Before 6 Nov the screens called community.* / coreCommunity.* getDirectConversations,
// getOrCreateDirectConversation, getDirectMessages, sendDirectMessage, getGroupMessages and
// sendGroupMessage (and the messaging.* branch nobody serves any more). Here two people write
// directly only while both are at the school whose bond carries the call and neither blocked the
// other, and a group's chat is for its active members. A message taken back is kept, ended, and
// its words are shown to no one.
import { ORPCError } from '@orpc/server';
import {
  ConversationView,
  Conversations,
  type ConversationsGroupMessagesInput,
  type ConversationsListInput,
  type ConversationsMessagesInput,
  type ConversationsOpenInput,
  type ConversationsSendInput,
  type ConversationsSendToGroupInput,
  type ConversationsUnsendInGroupInput,
  type ConversationsUnsendInput,
  MessageView,
  Messages,
} from '@repo/core/api/v1/generated/community.conversations';
import { decodeCursor, encodeCursor } from '../core/cursor';
import type { DbClient } from '../core/dbPort';
import {
  type CommunityCapability,
  type ConversationFacts,
  type Context,
  communityCommand,
  communityQuery,
  conversationResource,
  groupNames,
  groupResource,
  type MessageFacts,
  messageResource,
} from './authority';

const capability = (verb: string): CommunityCapability => `Community::conversations.${verb}`;

interface MessageRow {
  id: string;
  conversation_id: string | null;
  group_id: string | null;
  author_id: string;
  content: string;
  created_at: Date;
  deleted_at: Date | null;
}

const toMessage = (r: MessageRow, names: Map<string, string>) =>
  MessageView.parse({
    id: r.id,
    conversationId: r.conversation_id,
    groupId: r.group_id,
    authorId: r.author_id,
    authorName: names.get(r.author_id) ?? 'Someone',
    content: r.deleted_at ? null : r.content,
    validFrom: r.created_at.toISOString(),
  });

/** Both people of the caller's conversations, by conversation (RLS hides users rows). */
async function conversationPeople(db: DbClient) {
  const rows = await db.query<{ conversation_id: string; person_id: string; display_name: string }>(
    'select conversation_id::text, person_id::text, display_name from public.conversation_people()',
  );
  return rows.rows;
}

async function namesIn(db: DbClient, conversationId: string) {
  const people = await conversationPeople(db);
  return new Map(people.filter((p) => p.conversation_id === conversationId).map((p) => [p.person_id, p.display_name]));
}

const DIRECT = `select id::text, conversation_id::text, null::text as group_id, author_id::text, content,
    created_at, deleted_at from public.direct_messages`;
const GROUP = `select id::text, null::text as conversation_id, group_id::text, author_id::text, content,
    created_at, deleted_at from public.group_messages`;

/** One page of messages, newest first; taken back ones stay in place without their words. */
async function page(
  db: DbClient,
  select: string,
  key: 'conversation_id' | 'group_id',
  id: string,
  cursor: string | undefined,
  limit: number,
  names: Map<string, string>,
) {
  const after = decodeCursor(cursor);
  const rows = await db.query<MessageRow>(
    `${select}
      where ${key} = $1::uuid
        and ($2::timestamptz is null or (created_at, id) < ($2::timestamptz, $3::uuid))
      order by created_at desc, id desc
      limit $4`,
    [id, after?.[0] ?? null, after?.[1] ?? null, limit + 1],
  );
  const items = rows.rows.slice(0, limit);
  const last = items.at(-1);
  return Messages.parse({
    items: items.map((r) => toMessage(r, names)),
    nextCursor: rows.rows.length > limit && last ? encodeCursor(last.created_at, last.id) : null,
  });
}

interface ConversationRow {
  id: string;
  created_at: Date;
  updated_at: Date;
  last_content: string | null;
  last_at: Date | null;
  last_removed: boolean | null;
}

const CONVERSATION_SELECT = `select c.id::text, c.created_at, c.updated_at,
    last.content as last_content, last.created_at as last_at, last.deleted_at is not null as last_removed
  from public.direct_conversations c
  left join lateral (
    select m.content, m.created_at, m.deleted_at from public.direct_messages m
     where m.conversation_id = c.id order by m.created_at desc, m.id desc limit 1
  ) last on true`;

function toConversation(r: ConversationRow, me: string, people: Awaited<ReturnType<typeof conversationPeople>>) {
  const other = people.find((p) => p.conversation_id === r.id && p.person_id !== me);
  if (!other) throw new ORPCError('SERVICE_UNAVAILABLE');
  return ConversationView.parse({
    id: r.id,
    personId: other.person_id,
    displayName: other.display_name,
    lastMessage: r.last_removed ? null : r.last_content,
    lastAt: r.last_at ? r.last_at.toISOString() : null,
    validFrom: r.created_at.toISOString(),
  });
}

/** community.conversations.list: the caller's conversations, most recently used first. */
export function list(context: Context, input: ConversationsListInput, signal: AbortSignal) {
  const limit = input.limit ?? 20;
  const after = decodeCursor(input.cursor);
  return communityQuery(context, signal, input.bondId, conversationResource(capability('list'), { list: true }), async (db, scope) => {
    const me = scope.identity.accountId;
    // RLS shows only the caller's own conversations.
    const rows = await db.query<ConversationRow>(
      `${CONVERSATION_SELECT}
        where ($1::timestamptz is null or (c.updated_at, c.id) < ($1::timestamptz, $2::uuid))
        order by c.updated_at desc, c.id desc
        limit $3`,
      [after?.[0] ?? null, after?.[1] ?? null, limit + 1],
    );
    const items = rows.rows.slice(0, limit);
    const last = items.at(-1);
    const people = await conversationPeople(db);
    return Conversations.parse({
      items: items.map((r) => toConversation(r, me, people)),
      nextCursor: rows.rows.length > limit && last ? encodeCursor(last.updated_at, last.id) : null,
    });
  });
}

/** community.conversations.open: starts writing to someone at the school, or finds it open. */
export function open(context: Context, input: ConversationsOpenInput, signal: AbortSignal) {
  const { personId } = input;
  if (personId === context.identity.accountId) throw new ORPCError('SELF');
  const facts: ConversationFacts = {};
  return communityCommand(
    context,
    signal,
    input,
    conversationResource(capability('open'), { personId }, facts),
    { personId },
    (value) => ConversationView.parse(value),
    async (client, scope) => {
      if (facts.blocked) throw new ORPCError('BLOCKED');
      const me = scope.identity.accountId;
      const [first, second] = me < personId ? [me, personId] : [personId, me];
      // The pair is stored in order; a conversation already open is found, not made twice.
      await client.query(
        `insert into public.direct_conversations (user1_id, user2_id) values ($1::uuid, $2::uuid)
         on conflict (user1_id, user2_id) do nothing`,
        [first, second],
      );
      const row = (
        await client.query<ConversationRow>(`${CONVERSATION_SELECT} where c.user1_id = $1::uuid and c.user2_id = $2::uuid`, [
          first,
          second,
        ])
      ).rows[0];
      if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
      return toConversation(row, me, await conversationPeople(client));
    },
  );
}

/** community.conversations.messages: a conversation's messages, for its two people. */
export function messages(context: Context, input: ConversationsMessagesInput, signal: AbortSignal) {
  const { conversationId } = input;
  return communityQuery(
    context,
    signal,
    input.bondId,
    conversationResource(capability('messages'), { conversationId }),
    async (db) => page(db, DIRECT, 'conversation_id', conversationId, input.cursor, input.limit ?? 30, await namesIn(db, conversationId)),
  );
}

/** community.conversations.send: one of the two writes to the other. */
export function send(context: Context, input: ConversationsSendInput, signal: AbortSignal) {
  const { conversationId, content } = input;
  const facts: ConversationFacts = {};
  return communityCommand(
    context,
    signal,
    input,
    conversationResource(capability('send'), { conversationId }, facts),
    { conversationId, content },
    (value) => MessageView.parse(value),
    async (client, scope) => {
      if (facts.blocked) throw new ORPCError('BLOCKED');
      const row = (
        await client.query<MessageRow>(
          `insert into public.direct_messages (conversation_id, author_id, content) values ($1::uuid, $2::uuid, $3)
           returning id::text, conversation_id::text, null::text as group_id, author_id::text, content, created_at, deleted_at`,
          [conversationId, scope.identity.accountId, content],
        )
      ).rows[0];
      if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
      return toMessage(row, await namesIn(client, conversationId));
    },
  );
}

/** Takes one message back: kept, its words shown to no one; REMOVED if it already was. */
function takeBack(
  context: Context,
  signal: AbortSignal,
  verb: 'unsend' | 'unsendInGroup',
  input: { bondId: string; idempotencyKey: string; messageId: string },
) {
  const { messageId } = input;
  const facts: MessageFacts = {};
  const direct = verb === 'unsend';
  return communityCommand(
    context,
    signal,
    input,
    messageResource(capability(verb), direct ? { direct: messageId } : { group: messageId }, facts),
    { messageId },
    (value) => MessageView.parse(value),
    async (client) => {
      if (facts.removed) throw new ORPCError('REMOVED');
      if (!facts.whereId) throw new ORPCError('SERVICE_UNAVAILABLE');
      const whereId = facts.whereId;
      const row = (
        await client.query<MessageRow>(
          `update public.${direct ? 'direct_messages' : 'group_messages'} set deleted_at = now()
            where id = $1::uuid and deleted_at is null
           returning id::text, ${direct ? 'conversation_id::text, null::text as group_id' : 'null::text as conversation_id, group_id::text'},
                     author_id::text, content, created_at, deleted_at`,
          [messageId],
        )
      ).rows[0];
      if (!row) throw new ORPCError('REMOVED');
      return toMessage(row, direct ? await namesIn(client, whereId) : await groupNames(client, whereId));
    },
  );
}

/** community.conversations.unsend: its author takes a direct message back. */
export function unsend(context: Context, input: ConversationsUnsendInput, signal: AbortSignal) {
  return takeBack(context, signal, 'unsend', input);
}

/** community.conversations.groupMessages: a group's chat, for its active members. */
export function groupMessages(context: Context, input: ConversationsGroupMessagesInput, signal: AbortSignal) {
  const { groupId } = input;
  return communityQuery(context, signal, input.bondId, groupResource(capability('groupMessages'), groupId), async (db) =>
    page(db, GROUP, 'group_id', groupId, input.cursor, input.limit ?? 30, await groupNames(db, groupId)),
  );
}

/** community.conversations.sendToGroup: a member says something in the group's chat. */
export function sendToGroup(context: Context, input: ConversationsSendToGroupInput, signal: AbortSignal) {
  const { groupId, content } = input;
  return communityCommand(
    context,
    signal,
    input,
    groupResource(capability('sendToGroup'), groupId),
    { groupId, content },
    (value) => MessageView.parse(value),
    async (client, scope) => {
      const row = (
        await client.query<MessageRow>(
          `insert into public.group_messages (group_id, author_id, content) values ($1::uuid, $2::uuid, $3)
           returning id::text, null::text as conversation_id, group_id::text, author_id::text, content, created_at, deleted_at`,
          [groupId, scope.identity.accountId, content],
        )
      ).rows[0];
      if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
      return toMessage(row, await groupNames(client, groupId));
    },
  );
}

/** community.conversations.unsendInGroup: its author or a group admin takes a group message back. */
export function unsendInGroup(context: Context, input: ConversationsUnsendInGroupInput, signal: AbortSignal) {
  return takeBack(context, signal, 'unsendInGroup', input);
}
