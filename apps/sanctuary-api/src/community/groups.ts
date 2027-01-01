// community.groups, a school's groups and who is in them. Spec: ontology/api/community/groups.tsp.
// Card: docs/architecture/domains/community/groups.md. Before 6 Nov the screens called
// community.joinGroup / handleMemberRequest / updateJoiningPolicy / getActiveMembers /
// getPendingMembers and coreCommunity.updateMemberRole / updateMemberStatus / approveAllMembers /
// getGroupMembers / updateGroupPolicy against the tables. Here every call goes through the
// person's own school bond: the policy decides on the group as the service reads it (its school,
// whether the actor is a member or an admin, whether they may see it), then the read or change
// runs as the account under RLS. The list of groups stays in community.ts.
import { ORPCError } from '@orpc/server';
import {
  type GroupRole,
  type GroupsAcceptAllInput,
  type GroupsCreateInput,
  type GroupsDecideInput,
  type GroupsGetInput,
  type GroupsJoinInput,
  type GroupsLeaveInput,
  type GroupsMembersInput,
  type GroupsRemoveInput,
  type GroupsSetRoleInput,
  type GroupsUpdateInput,
  GroupView,
  Member,
  Members,
  type MembershipState,
} from '@repo/core/api/v1/generated/community.groups';
import type { DbClient } from '../core/dbPort';
import type { OperationJSON } from '../operations/store';
import type { Platform } from '../platform';
import type { ActiveScope, AuthenticatedIdentity, Capability } from '../security/security';

export type Context = {
  identity: AuthenticatedIdentity;
  platform: Pick<Platform, 'security' | 'executeAccountCommand' | 'withAccountData'>;
};

/** Provisioning's 'owner' is an admin; one naming policy comes later (Neev, 27 Nov 2026). */
const ADMIN_ROLES = `('admin', 'owner')`;

/**
 * The group as the policy sees it, read as the service under a share lock: RLS would hide a
 * group from someone about to join it. A group that doesn't exist reads as not allowed.
 */
function groupCapability(verb: string, groupId: string | null): Capability {
  return {
    name: `Community::groups.${verb}`,
    resourceType: 'Group',
    resolveResource: async (db, scope) => {
      if (scope.entityType !== 'SCHOOL') return null;
      // A group about to be made belongs to the bond's school and is seen by its maker.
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

async function resolve(context: Context, bondId: string, signal: AbortSignal) {
  try {
    return await context.platform.security.resolveScope(context.identity, bondId, signal);
  } catch (error) {
    if (error instanceof ORPCError) throw error;
    throw new ORPCError('SERVICE_UNAVAILABLE');
  }
}

async function groupCommand<T>(
  context: Context,
  signal: AbortSignal,
  verb: string,
  input: { bondId: string; idempotencyKey: string },
  groupId: string | null,
  payload: Record<string, unknown>,
  parse: (value: unknown) => T,
  mutate: (client: DbClient, scope: ActiveScope) => Promise<T>,
): Promise<T> {
  const scope = await resolve(context, input.bondId, signal);
  const done = await context.platform.executeAccountCommand({
    scope,
    capability: `Community::groups.${verb}`,
    key: input.idempotencyKey,
    payload: payload as OperationJSON,
    domainCapability: groupCapability(verb, groupId),
    // One receipt space per bond: the same key through another bond is another request.
    deriveScope: (active) => `bond:${active.bondId}`,
    signal,
    mutate: (client) => mutate(client, scope) as Promise<never>,
  });
  return parse(done.result);
}

async function groupQuery<T>(
  context: Context,
  signal: AbortSignal,
  verb: string,
  bondId: string,
  groupId: string,
  read: (db: DbClient, scope: ActiveScope) => Promise<T>,
): Promise<T> {
  const scope = await resolve(context, bondId, signal);
  await context.platform.security.authorizeCapability(scope, groupCapability(verb, groupId), signal);
  try {
    return await context.platform.withAccountData(context.identity, signal, (db) => read(db, scope));
  } catch (error) {
    if (error instanceof ORPCError) throw error;
    throw new ORPCError('SERVICE_UNAVAILABLE');
  }
}

/** The stored status as the API says it. */
const MEMBERSHIP: Record<string, MembershipState> = {
  pending: 'pending',
  active: 'active',
  rejected: 'declined',
  left: 'left',
};

const roleOf = (stored: string): GroupRole => (stored === 'admin' || stored === 'owner' ? 'admin' : 'member');

interface GroupRow {
  id: string;
  name: string;
  school_id: string;
  created_at: Date;
  description: string | null;
  group_type: string | null;
  join_policy: string | null;
  is_public: boolean | null;
  handle: string | null;
  member_count: number | null;
  my_role: string | null;
  my_status: string | null;
}

/** A group and where the caller stands with it, under RLS. */
async function readGroup(db: DbClient, groupId: string, accountId: string): Promise<GroupView> {
  const row = (
    await db.query<GroupRow>(
      `select g.id::text, g.name, g.school_id::text, g.created_at, g.description, g.group_type,
              g.join_policy, g.is_public, g.handle, g.member_count,
              m.role as my_role, m.status as my_status
         from public.community_groups g
         left join public.community_group_members m on m.group_id = g.id and m.user_id = $2::uuid
        where g.id = $1::uuid`,
      [groupId, accountId],
    )
  ).rows[0];
  if (!row) throw new ORPCError('NOT_FOUND');
  return GroupView.parse({
    id: row.id,
    name: row.name,
    institutionId: row.school_id,
    // Groups have no end yet; the live table keeps no state.
    state: 'active',
    validFrom: row.created_at.toISOString(),
    description: row.description,
    groupType: row.group_type,
    joinPolicy: row.join_policy ?? 'open',
    isPublic: row.is_public ?? true,
    handle: row.handle,
    memberCount: row.member_count ?? 0,
    myRole: row.my_status === 'active' && row.my_role ? roleOf(row.my_role) : null,
    myState: row.my_status ? (MEMBERSHIP[row.my_status] ?? null) : null,
  });
}

interface MemberRow {
  id: string;
  group_id: string;
  user_id: string;
  role: string;
  status: string;
  joined_at: Date | null;
  ended_at: Date | null;
}

const MEMBER_SELECT = `select m.id::text, m.group_id::text, m.user_id::text, m.role, m.status, m.joined_at, m.ended_at
  from public.community_group_members m`;

async function namesIn(db: DbClient, groupId: string) {
  const rows = await db.query<{ person_id: string; display_name: string }>(
    'select person_id::text, display_name from public.group_member_names($1::uuid)',
    [groupId],
  );
  return new Map(rows.rows.map((r) => [r.person_id, r.display_name]));
}

function toMember(row: MemberRow, names: Map<string, string>): Member {
  return Member.parse({
    id: row.id,
    groupId: row.group_id,
    personId: row.user_id,
    displayName: names.get(row.user_id) ?? 'Member',
    role: roleOf(row.role),
    membership: MEMBERSHIP[row.status] ?? 'left',
    since: row.joined_at?.toISOString() ?? null,
    endedAt: row.ended_at?.toISOString() ?? null,
  });
}

async function oneMember(db: DbClient, groupId: string, personId: string) {
  const row = (
    await db.query<MemberRow>(`${MEMBER_SELECT} where m.group_id = $1::uuid and m.user_id = $2::uuid`, [groupId, personId])
  ).rows[0];
  return row ?? null;
}

async function memberView(db: DbClient, groupId: string, personId: string) {
  const row = await oneMember(db, groupId, personId);
  if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
  return toMember(row, await namesIn(db, groupId));
}

/** Whether taking this admin away would leave the group with none. */
async function lastAdmin(db: DbClient, groupId: string, personId: string) {
  const others = await db.query(
    `select 1 from public.community_group_members
      where group_id = $1::uuid and user_id <> $2::uuid and status = 'active' and role in ${ADMIN_ROLES}
      limit 1`,
    [groupId, personId],
  );
  return others.rows.length === 0;
}

/** Whether a unique constraint refused the write. */
const isUnique = (error: unknown, constraint: string) =>
  typeof error === 'object' &&
  error !== null &&
  (error as { code?: string }).code === '23505' &&
  (error as { constraint?: string }).constraint === constraint;

/** community.groups.get: a group and where the caller stands with it. */
export function get(context: Context, input: GroupsGetInput, signal: AbortSignal) {
  return groupQuery(context, signal, 'get', input.bondId, input.groupId, (db, scope) =>
    readGroup(db, input.groupId, scope.identity.accountId),
  );
}

/** community.groups.create: a person starts a group in their school and becomes its first admin. */
export function create(context: Context, input: GroupsCreateInput, signal: AbortSignal) {
  const { name, description, joinPolicy, isPublic, handle } = input;
  return groupCommand(
    context,
    signal,
    'create',
    input,
    null,
    { name, description: description ?? null, joinPolicy, isPublic, handle: handle ?? null },
    (value) => GroupView.parse(value),
    async (client, scope) => {
      await client.query('savepoint group_create');
      let id: string | undefined;
      try {
        id = (
          await client.query<{ id: string }>(
            `insert into public.community_groups
               (school_id, name, description, created_by, join_policy, is_public, handle)
             values ($1::uuid, $2, $3, $4::uuid, $5, $6, $7) returning id::text`,
            [scope.entityId, name, description ?? null, scope.identity.accountId, joinPolicy, isPublic, handle ?? null],
          )
        ).rows[0]?.id;
        await client.query('release savepoint group_create');
      } catch (error) {
        await client.query('rollback to savepoint group_create');
        if (isUnique(error, 'community_groups_handle_key')) throw new ORPCError('HANDLE_TAKEN');
        throw error;
      }
      if (!id) throw new ORPCError('SERVICE_UNAVAILABLE');
      await client.query(
        `insert into public.community_group_members (group_id, user_id, role, status, joined_at)
         values ($1::uuid, $2::uuid, 'admin', 'active', now())`,
        [id, scope.identity.accountId],
      );
      return readGroup(client, id, scope.identity.accountId);
    },
  );
}

/** community.groups.update: an admin changes the group's details or how people come in. */
export function update(context: Context, input: GroupsUpdateInput, signal: AbortSignal) {
  const { groupId, name, description, joinPolicy, isPublic } = input;
  return groupCommand(
    context,
    signal,
    'update',
    input,
    groupId,
    {
      groupId,
      name: name ?? null,
      // Left out keeps the description; null clears it.
      descriptionGiven: description !== undefined,
      description: description ?? null,
      joinPolicy: joinPolicy ?? null,
      isPublic: isPublic ?? null,
    },
    (value) => GroupView.parse(value),
    async (client, scope) => {
      const done = await client.query(
        `update public.community_groups
            set name = coalesce($2, name),
                description = case when $3::boolean then $4 else description end,
                join_policy = coalesce($5, join_policy),
                is_public = coalesce($6, is_public)
          where id = $1::uuid`,
        [groupId, name ?? null, description !== undefined, description ?? null, joinPolicy ?? null, isPublic ?? null],
      );
      if (done.rowCount === 0) throw new ORPCError('NOT_FOUND');
      return readGroup(client, groupId, scope.identity.accountId);
    },
  );
}

/** community.groups.join: at once into an open group, otherwise a request its admins answer. */
export function join(context: Context, input: GroupsJoinInput, signal: AbortSignal) {
  const { groupId } = input;
  return groupCommand(
    context,
    signal,
    'join',
    input,
    groupId,
    { groupId },
    (value) => GroupView.parse(value),
    async (client, scope) => {
      const me = scope.identity.accountId;
      const policy = (
        await client.query<{ join_policy: string | null }>('select join_policy from public.community_groups where id = $1::uuid', [
          groupId,
        ])
      ).rows[0];
      if (!policy) throw new ORPCError('NOT_FOUND');
      const status = (policy.join_policy ?? 'open') === 'open' ? 'active' : 'pending';
      const held = await oneMember(client, groupId, me);
      if (held?.status === 'active') throw new ORPCError('ALREADY_MEMBER');
      if (held?.status === 'pending') throw new ORPCError('REQUEST_PENDING');
      if (held) {
        // Asked again after leaving or being declined: the same row, as a plain member.
        await client.query(
          `update public.community_group_members
              set status = $3, role = 'member', joined_at = now(), ended_at = null
            where group_id = $1::uuid and user_id = $2::uuid`,
          [groupId, me, status],
        );
      } else {
        await client.query('savepoint group_join');
        try {
          await client.query(
            `insert into public.community_group_members (group_id, user_id, role, status, joined_at)
             values ($1::uuid, $2::uuid, 'member', $3, now())`,
            [groupId, me, status],
          );
          await client.query('release savepoint group_join');
        } catch (error) {
          await client.query('rollback to savepoint group_join');
          // Someone else's request with the same key raced this one in.
          if (isUnique(error, 'community_group_members_one_per_person')) throw new ORPCError('REQUEST_PENDING');
          throw error;
        }
      }
      return readGroup(client, groupId, me);
    },
  );
}

/** Ends a membership or a request from now, keeping the row. */
async function endMembership(client: DbClient, groupId: string, personId: string) {
  const done = await client.query(
    `update public.community_group_members
        set status = 'left', role = 'member', ended_at = now()
      where group_id = $1::uuid and user_id = $2::uuid and status in ('pending', 'active')`,
    [groupId, personId],
  );
  if (done.rowCount === 0) throw new ORPCError('NOT_MEMBER');
}

/** community.groups.leave: the caller leaves, or takes back a request. */
export function leave(context: Context, input: GroupsLeaveInput, signal: AbortSignal) {
  const { groupId } = input;
  return groupCommand(
    context,
    signal,
    'leave',
    input,
    groupId,
    { groupId },
    (value) => GroupView.parse(value),
    async (client, scope) => {
      const me = scope.identity.accountId;
      const held = await oneMember(client, groupId, me);
      if (!held || (held.status !== 'active' && held.status !== 'pending')) throw new ORPCError('NOT_MEMBER');
      if (held.status === 'active' && roleOf(held.role) === 'admin' && (await lastAdmin(client, groupId, me)))
        throw new ORPCError('LAST_ADMIN');
      await endMembership(client, groupId, me);
      return readGroup(client, groupId, me);
    },
  );
}

/** community.groups.members: the active members, or (for admins) the requests waiting. */
export function members(context: Context, input: GroupsMembersInput, signal: AbortSignal) {
  const { groupId } = input;
  const membership = input.membership ?? 'active';
  return groupQuery(context, signal, 'members', input.bondId, groupId, async (db, scope) => {
    if (membership !== 'active') {
      const mine = await oneMember(db, groupId, scope.identity.accountId);
      if (!mine || roleOf(mine.role) !== 'admin') throw new ORPCError('FORBIDDEN');
    }
    const stored = Object.entries(MEMBERSHIP).find(([, v]) => v === membership)?.[0] ?? 'active';
    const rows = await db.query<MemberRow>(
      `${MEMBER_SELECT} where m.group_id = $1::uuid and m.status = $2 order by m.joined_at nulls last, m.id`,
      [groupId, stored],
    );
    const names = await namesIn(db, groupId);
    return Members.parse({
      groupId,
      items: rows.rows
        .map((r) => toMember(r, names))
        .sort((a, b) => a.displayName.localeCompare(b.displayName) || a.id.localeCompare(b.id)),
    });
  });
}

/** community.groups.decide: an admin accepts or declines a request. */
export function decide(context: Context, input: GroupsDecideInput, signal: AbortSignal) {
  const { groupId, personId, accept } = input;
  return groupCommand(
    context,
    signal,
    'decide',
    input,
    groupId,
    { groupId, personId, accept },
    (value) => Member.parse(value),
    async (client) => {
      const done = await client.query(
        `update public.community_group_members
            set status = $3, joined_at = case when $3 = 'active' then now() else joined_at end,
                ended_at = case when $3 = 'rejected' then now() else null end
          where group_id = $1::uuid and user_id = $2::uuid and status = 'pending'`,
        [groupId, personId, accept ? 'active' : 'rejected'],
      );
      if (done.rowCount === 0) throw new ORPCError('NO_REQUEST');
      return memberView(client, groupId, personId);
    },
  );
}

/** community.groups.acceptAll: an admin accepts every request waiting. */
export function acceptAll(context: Context, input: GroupsAcceptAllInput, signal: AbortSignal) {
  const { groupId } = input;
  return groupCommand(
    context,
    signal,
    'acceptAll',
    input,
    groupId,
    { groupId },
    (value) => Members.parse(value),
    async (client) => {
      const done = await client.query<MemberRow>(
        `update public.community_group_members m
            set status = 'active', joined_at = now(), ended_at = null
          where m.group_id = $1::uuid and m.status = 'pending'
          returning m.id::text, m.group_id::text, m.user_id::text, m.role, m.status, m.joined_at, m.ended_at`,
        [groupId],
      );
      const names = await namesIn(client, groupId);
      return Members.parse({
        groupId,
        items: done.rows
          .map((r) => toMember(r, names))
          .sort((a, b) => a.displayName.localeCompare(b.displayName) || a.id.localeCompare(b.id)),
      });
    },
  );
}

/** community.groups.setRole: an admin makes a member an admin, or an admin a member. */
export function setRole(context: Context, input: GroupsSetRoleInput, signal: AbortSignal) {
  const { groupId, personId, role } = input;
  return groupCommand(
    context,
    signal,
    'setRole',
    input,
    groupId,
    { groupId, personId, role },
    (value) => Member.parse(value),
    async (client) => {
      const held = await oneMember(client, groupId, personId);
      if (!held || held.status !== 'active') throw new ORPCError('NOT_MEMBER');
      if (role === 'member' && roleOf(held.role) === 'admin' && (await lastAdmin(client, groupId, personId)))
        throw new ORPCError('LAST_ADMIN');
      // The same role leaves the row as it is (an owner stays an owner).
      if (roleOf(held.role) !== role)
        await client.query(
          'update public.community_group_members set role = $3 where group_id = $1::uuid and user_id = $2::uuid',
          [groupId, personId, role],
        );
      return memberView(client, groupId, personId);
    },
  );
}

/** community.groups.remove: an admin removes a member; the row is kept as left. */
export function remove(context: Context, input: GroupsRemoveInput, signal: AbortSignal) {
  const { groupId, personId } = input;
  return groupCommand(
    context,
    signal,
    'remove',
    input,
    groupId,
    { groupId, personId },
    (value) => Member.parse(value),
    async (client) => {
      const held = await oneMember(client, groupId, personId);
      if (!held || held.status !== 'active') throw new ORPCError('NOT_MEMBER');
      if (roleOf(held.role) === 'admin' && (await lastAdmin(client, groupId, personId)))
        throw new ORPCError('LAST_ADMIN');
      await endMembership(client, groupId, personId);
      return memberView(client, groupId, personId);
    },
  );
}
