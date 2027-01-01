// What every community capability shares: the group or post as the Community Cedar policies see
// it (read as the service, since RLS would hide a group from someone about to join it), and
// the two paths a call takes (a command through the platform's command path, a read under the
// account's RLS). Used by groups.ts and posts.ts.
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
