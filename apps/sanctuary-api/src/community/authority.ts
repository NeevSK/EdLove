// What every community capability shares: the group or post as the Community Cedar policies see
// it (read as the service, since RLS would hide a group from someone about to join it), and
// the two paths a call takes (a command through the platform's command path, a read under the
// account's RLS). Used by groups.ts, posts.ts and conversations.ts.
import { ORPCError } from '@orpc/server';
import type { DbClient } from '../core/dbPort';
import type { OperationJSON } from '../operations/store';
import type { Platform } from '../platform';
import type { ActiveScope, AuthenticatedIdentity, Capability } from '../security/security';

export type Context = {
  identity: AuthenticatedIdentity;
  platform: Pick<Platform, 'security' | 'executeAccountCommand' | 'withAccountData'>;
};

/** A Community capability name: the receipt's and the Cedar action's. */
export type CommunityCapability = `Community::${string}`;

/** Provisioning's 'owner' is an admin; one naming policy comes later (Neev, 27 Nov 2026). */
export const ADMIN_ROLES = `('admin', 'owner')`;

/**
 * The group as the policy sees it: its school, whether the actor is an active member or admin,
 * and whether they may see it. With no group, one about to be made in the bond's school. A
 * group that doesn't exist reads as not allowed, so its existence doesn't leak.
 */
export function groupResource(name: CommunityCapability, groupId: string | null): Capability {
  return {
    name,
    resourceType: 'Group',
    resolveResource: async (db, scope) => {
      if (scope.entityType !== 'SCHOOL') return null;
      if (groupId === null)
        return {
          id: scope.entityId,
          attributes: { schoolId: scope.entityId, memberActor: false, adminActor: false, visibleToActor: true },
        };
      const row = (
        await db.query<{ school_id: string; member: boolean; admin: boolean; visible: boolean }>(
          `select g.school_id::text,
                  coalesce(m.status = 'active', false) as member,
                  coalesce(m.status = 'active' and m.role in ${ADMIN_ROLES}, false) as admin,
                  (coalesce(g.is_public, true) or g.created_by = $2::uuid
                    or coalesce(m.status in ('pending', 'active'), false)) as visible
             from public.community_groups g
             left join public.community_group_members m on m.group_id = g.id and m.user_id = $2::uuid
            where g.id = $1::uuid
            for share of g`,
          [groupId, scope.identity.accountId],
        )
      ).rows[0];
      return row
        ? {
            id: groupId,
            attributes: {
              schoolId: row.school_id,
              memberActor: row.member,
              adminActor: row.admin,
              visibleToActor: row.visible,
            },
          }
        : null;
    },
  };
}

/** What the post read found, for the work that follows. */
export interface PostFacts {
  postId?: string;
  groupId?: string;
  removed?: boolean;
}

/**
 * A post, or a comment on one, as the policy sees it: its group's school, whether the actor is
 * an active member or admin of that group, and whether the actor wrote it (the comment, when a
 * comment is named). Read as the service under a share lock.
 */
export function postResource(
  name: CommunityCapability,
  ref: { postId: string } | { commentId: string },
  facts: PostFacts = {},
): Capability {
  const byComment = 'commentId' in ref;
  return {
    name,
    resourceType: 'Post',
    resolveResource: async (db, scope) => {
      if (scope.entityType !== 'SCHOOL') return null;
      const row = (
        await db.query<{
          post_id: string;
          group_id: string;
          school_id: string;
          member: boolean;
          admin: boolean;
          author: boolean;
          removed: boolean;
        }>(
          `select p.id::text as post_id, g.id::text as group_id, g.school_id::text,
                  coalesce(m.status = 'active', false) as member,
                  coalesce(m.status = 'active' and m.role in ${ADMIN_ROLES}, false) as admin,
                  ${byComment ? 'c.author_id' : 'p.author_id'} = $2::uuid as author,
                  (${byComment ? 'c.deleted_at is not null or ' : ''}p.deleted_at is not null) as removed
             from ${byComment ? 'public.community_comments c join public.community_posts p on p.id = c.post_id' : 'public.community_posts p'}
             join public.community_groups g on g.id = p.group_id
             left join public.community_group_members m on m.group_id = g.id and m.user_id = $2::uuid
            where ${byComment ? 'c.id' : 'p.id'} = $1::uuid
            for share of p`,
          [byComment ? ref.commentId : ref.postId, scope.identity.accountId],
        )
      ).rows[0];
      facts.postId = row?.post_id;
      facts.groupId = row?.group_id;
      facts.removed = row?.removed;
      return row
        ? {
            id: row.post_id,
            attributes: {
              schoolId: row.school_id,
              memberActor: row.member,
              adminActor: row.admin,
              authorActor: row.author,
            },
          }
        : null;
    },
  };
}

/** What the conversation read found, for the work that follows. */
export interface ConversationFacts {
  otherId?: string;
  blocked?: boolean;
}

/**
 * A direct conversation as the policy sees it: whether the actor is one of its two people, and
 * whether the other holds an active bond with the bond's school. With a person named, the one
 * that would be opened with them; with neither, the caller's own list. Read as the service.
 */
export function conversationResource(
  name: CommunityCapability,
  ref: { list: true } | { personId: string } | { conversationId: string },
  facts: ConversationFacts = {},
): Capability {
  return {
    name,
    resourceType: 'Conversation',
    resolveResource: async (db, scope) => {
      if (scope.entityType !== 'SCHOOL') return null;
      const me = scope.identity.accountId;
      const stand = (participantActor: boolean, otherInSchool: boolean) => ({
        id: 'conversationId' in ref ? ref.conversationId : scope.entityId,
        attributes: { schoolId: scope.entityId, participantActor, otherInSchool },
      });
      if ('list' in ref) return stand(true, true);
      let other: string;
      let participant = true;
      if ('personId' in ref) other = ref.personId;
      else {
        const pair = (
          await db.query<{ user1_id: string; user2_id: string }>(
            `select user1_id::text, user2_id::text from public.direct_conversations where id = $1::uuid for share`,
            [ref.conversationId],
          )
        ).rows[0];
        if (!pair) return null;
        participant = pair.user1_id === me || pair.user2_id === me;
        other = pair.user1_id === me ? pair.user2_id : pair.user1_id;
      }
      const row = (
        await db.query<{ in_school: boolean; blocked: boolean }>(
          `select exists (select 1 from public.bonds where user_id = $1::uuid and entity_type = 'SCHOOL'
                           and entity_id = $2 and status = 'active') as in_school,
                  exists (select 1 from public.user_blocks
                           where (blocker_id = $3::uuid and blocked_id = $1::uuid)
                              or (blocker_id = $1::uuid and blocked_id = $3::uuid)) as blocked`,
          [other, scope.entityId, me],
        )
      ).rows[0];
      facts.otherId = other;
      facts.blocked = row?.blocked ?? false;
      return stand(participant, row?.in_school ?? false);
    },
  };
}

/** What the message read found, for the work that follows. */
export interface MessageFacts {
  removed?: boolean;
  /** The conversation or group it was said in. */
  whereId?: string;
}

interface MessageRead {
  where_id: string;
  school_id: string;
  reader: boolean;
  author: boolean;
  admin: boolean;
  removed: boolean;
}

/**
 * A message as the policy sees it: whether the actor may read where it was said (one of the
 * conversation's two people while the other is at the school too, or an active member of the
 * group), whether the actor wrote it, and whether the actor is an admin of its group.
 */
export function messageResource(
  name: CommunityCapability,
  ref: { direct: string } | { group: string },
  facts: MessageFacts = {},
): Capability {
  return {
    name,
    resourceType: 'Message',
    resolveResource: async (db, scope) => {
      if (scope.entityType !== 'SCHOOL') return null;
      const me = scope.identity.accountId;
      const row = (
        'direct' in ref
          ? await db.query<MessageRead>(
              `select m.conversation_id::text as where_id, $3::text as school_id,
                      ($2::uuid in (c.user1_id, c.user2_id) and exists (
                        select 1 from public.bonds b
                         where b.user_id = case when c.user1_id = $2::uuid then c.user2_id else c.user1_id end
                           and b.entity_type = 'SCHOOL' and b.entity_id = $3 and b.status = 'active')) as reader,
                      m.author_id = $2::uuid as author, false as admin, m.deleted_at is not null as removed
                 from public.direct_messages m
                 join public.direct_conversations c on c.id = m.conversation_id
                where m.id = $1::uuid
                for share of m`,
              [ref.direct, me, scope.entityId],
            )
          : await db.query<MessageRead>(
              `select m.group_id::text as where_id, g.school_id::text,
                      coalesce(gm.status = 'active', false) as reader,
                      m.author_id = $2::uuid as author,
                      coalesce(gm.status = 'active' and gm.role in ${ADMIN_ROLES}, false) as admin,
                      m.deleted_at is not null as removed
                 from public.group_messages m
                 join public.community_groups g on g.id = m.group_id
                 left join public.community_group_members gm on gm.group_id = g.id and gm.user_id = $2::uuid
                where m.id = $1::uuid
                for share of m`,
              [ref.group, me],
            )
      ).rows[0];
      facts.removed = row?.removed;
      facts.whereId = row?.where_id;
      return row
        ? {
            id: 'direct' in ref ? ref.direct : ref.group,
            attributes: { schoolId: row.school_id, readerActor: row.reader, authorActor: row.author, adminActor: row.admin },
          }
        : null;
    },
  };
}

async function resolve(context: Context, bondId: string, signal: AbortSignal) {
  try {
    return await context.platform.security.resolveScope(context.identity, bondId, signal);
  } catch (error) {
    if (error instanceof ORPCError) throw error;
    throw new ORPCError('SERVICE_UNAVAILABLE');
  }
}

/** One command through the platform's command path: authority, receipt, audit, RLS. */
export async function communityCommand<T>(
  context: Context,
  signal: AbortSignal,
  input: { bondId: string; idempotencyKey: string },
  domainCapability: Capability,
  payload: Record<string, unknown>,
  parse: (value: unknown) => T,
  mutate: (client: DbClient, scope: ActiveScope) => Promise<T>,
): Promise<T> {
  const scope = await resolve(context, input.bondId, signal);
  const done = await context.platform.executeAccountCommand({
    scope,
    capability: domainCapability.name,
    key: input.idempotencyKey,
    payload: payload as OperationJSON,
    domainCapability,
    // One receipt space per bond: the same key through another bond is another request.
    deriveScope: (active) => `bond:${active.bondId}`,
    signal,
    mutate: (client) => mutate(client, scope) as Promise<never>,
  });
  return parse(done.result);
}

/** A read through the bond: the policy decides, then RLS as the account. */
export async function communityQuery<T>(
  context: Context,
  signal: AbortSignal,
  bondId: string,
  domainCapability: Capability,
  read: (db: DbClient, scope: ActiveScope) => Promise<T>,
): Promise<T> {
  const scope = await resolve(context, bondId, signal);
  await context.platform.security.authorizeCapability(scope, domainCapability, signal);
  try {
    return await context.platform.withAccountData(context.identity, signal, (db) => read(db, scope));
  } catch (error) {
    if (error instanceof ORPCError) throw error;
    throw new ORPCError('SERVICE_UNAVAILABLE');
  }
}

/** Whether a unique constraint or index refused the write. */
export const isUnique = (error: unknown, constraint: string) =>
  typeof error === 'object' &&
  error !== null &&
  (error as { code?: string }).code === '23505' &&
  (error as { constraint?: string }).constraint === constraint;

/**
 * Runs a write that a unique constraint may refuse, inside a savepoint so the command's own
 * transaction survives, and turns that refusal into the declared error.
 */
export async function unique<T>(client: DbClient, constraint: string, code: string, write: () => Promise<T>) {
  await client.query('savepoint community_write');
  try {
    const value = await write();
    await client.query('release savepoint community_write');
    return value;
  } catch (error) {
    await client.query('rollback to savepoint community_write');
    if (isUnique(error, constraint)) throw new ORPCError(code);
    throw error;
  }
}

/** The names of everyone a group has held, for its members (RLS hides users rows). */
export async function groupNames(db: DbClient, groupId: string) {
  const rows = await db.query<{ person_id: string; display_name: string }>(
    'select person_id::text, display_name from public.group_member_names($1::uuid)',
    [groupId],
  );
  return new Map(rows.rows.map((r) => [r.person_id, r.display_name]));
}
