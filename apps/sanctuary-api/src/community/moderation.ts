// community.moderation, keeping people safe from each other. Spec:
// ontology/api/community/moderation.tsp. Card: docs/architecture/domains/community/moderation.md.
// Before 6 Nov the screens called social.* / community.* / coreCommunity.* blockUser,
// unblockUser, isBlockingActive, getMutedUsers (the blocked list) and reportContent. A block is
// the maker's own: only they set it, lift it or see it, and lifting forgets it. A report goes to
// public.community_reports (the table with the live insert policy and the report_target the
// screens chose), never the older group_reports, which nothing can insert into under RLS.
import { ORPCError } from '@orpc/server';
import {
  BlockStatus,
  BlockView,
  Blocks,
  type ModerationBlockInput,
  type ModerationBlockStatusInput,
  type ModerationBlockedInput,
  type ModerationReportInput,
  type ModerationReportsInput,
  type ModerationUnblockInput,
  ReportView,
  Reports,
} from '@repo/core/api/v1/generated/community.moderation';
import { decodeCursor, encodeCursor } from '../core/cursor';
import type { DbClient } from '../core/dbPort';
import type { Capability } from '../security/security';
import { type CommunityCapability, type Context, communityCommand, communityQuery } from './authority';

const capability = (verb: string): CommunityCapability => `Community::moderation.${verb}`;

/** What the service read found about a named person, for the work that follows. */
interface PersonFacts {
  exists?: boolean;
}

/**
 * The caller's own safety in the bond's school, as the policy sees it. With a person named, the
 * service also learns whether that account exists (RLS hides other people's users rows).
 */
function safetyResource(name: CommunityCapability, personId?: string, facts: PersonFacts = {}): Capability {
  return {
    name,
    resourceType: 'Safety',
    resolveResource: async (db, scope) => {
      if (scope.entityType !== 'SCHOOL') return null;
      if (personId) {
        const row = await db.query<{ found: boolean }>(
          'select exists (select 1 from public.users where id = $1::uuid and deleted_at is null) as found',
          [personId],
        );
        facts.exists = row.rows[0]?.found ?? false;
      }
      return { id: scope.entityId, attributes: { schoolId: scope.entityId } };
    },
  };
}

interface BlockRow {
  id: string;
  person_id: string;
  display_name: string;
  created_at: Date;
}

const toBlock = (r: BlockRow, me: string) =>
  BlockView.parse({
    id: r.id,
    blockerId: me,
    blockedId: r.person_id,
    state: 'held',
    validFrom: r.created_at.toISOString(),
    displayName: r.display_name,
  });

/** The caller's blocks with the names of those kept away (RLS hides their users rows). */
async function myBlocks(db: DbClient, personId: string | null) {
  const rows = await db.query<BlockRow>(
    `select id::text, person_id::text, display_name, created_at from public.my_blocked_people()
      where $1::uuid is null or person_id = $1::uuid
      order by created_at desc, id desc`,
    [personId],
  );
  return rows.rows;
}

async function statusWith(db: DbClient, me: string, personId: string) {
  const row = (
    await db.query<{ blocked: boolean; by_me: boolean }>(
      `select public.blocked_between($1::uuid) as blocked,
              exists (select 1 from public.user_blocks where blocker_id = $2::uuid and blocked_id = $1::uuid) as by_me`,
      [personId, me],
    )
  ).rows[0];
  return BlockStatus.parse({ personId, blocked: row?.blocked ?? false, byMe: row?.by_me ?? false });
}

/** community.moderation.block: stops someone reaching the caller. */
export function block(context: Context, input: ModerationBlockInput, signal: AbortSignal) {
  const { personId } = input;
  if (personId === context.identity.accountId) throw new ORPCError('SELF');
  const facts: PersonFacts = {};
  return communityCommand(
    context,
    signal,
    input,
    safetyResource(capability('block'), personId, facts),
    { personId },
    (value) => BlockView.parse(value),
    async (client, scope) => {
      if (!facts.exists) throw new ORPCError('NOT_FOUND');
      const me = scope.identity.accountId;
      // One block a pair (live unique_block_pair); blocking again returns it as it stands.
      await client.query(
        `insert into public.user_blocks (blocker_id, blocked_id) values ($1::uuid, $2::uuid)
         on conflict on constraint unique_block_pair do nothing`,
        [me, personId],
      );
      const row = (await myBlocks(client, personId))[0];
      if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
      return toBlock(row, me);
    },
  );
}

/** community.moderation.unblock: lets someone reach the caller again; the block is forgotten. */
export function unblock(context: Context, input: ModerationUnblockInput, signal: AbortSignal) {
  const { personId } = input;
  return communityCommand(
    context,
    signal,
    input,
    safetyResource(capability('unblock')),
    { personId },
    (value) => BlockStatus.parse(value),
    async (client, scope) => {
      const me = scope.identity.accountId;
      await client.query('delete from public.user_blocks where blocker_id = $1::uuid and blocked_id = $2::uuid', [me, personId]);
      return statusWith(client, me, personId);
    },
  );
}

/** community.moderation.blocked: the people the caller has blocked. */
export function blocked(context: Context, input: ModerationBlockedInput, signal: AbortSignal) {
  return communityQuery(context, signal, input.bondId, safetyResource(capability('blocked')), async (db, scope) =>
    Blocks.parse({ items: (await myBlocks(db, null)).map((r) => toBlock(r, scope.identity.accountId)) }),
  );
}

/** community.moderation.blockStatus: whether a block stands between the caller and one person. */
export function blockStatus(context: Context, input: ModerationBlockStatusInput, signal: AbortSignal) {
  return communityQuery(context, signal, input.bondId, safetyResource(capability('blockStatus')), (db, scope) =>
    statusWith(db, scope.identity.accountId, input.personId),
  );
}

interface ReportRow {
  id: string;
  reporter_id: string;
  post_id: string | null;
  group_id: string | null;
  target_user_id: string | null;
  reason: string;
  report_target: 'teacher' | 'principal' | 'platform';
  status: string | null;
  created_at: Date;
}

const REPORT = `select id::text, reporter_id::text, post_id::text, group_id::text, target_user_id::text, reason,
    report_target::text as report_target, status, created_at from public.community_reports`;

const STATUSES = new Set(['pending', 'reviewing', 'resolved', 'dismissed']);

const toReport = (r: ReportRow) =>
  ReportView.parse({
    id: r.id,
    authorId: r.reporter_id,
    reportedPostId: r.post_id,
    reportedGroupId: r.group_id,
    reportedPersonId: r.target_user_id,
    concern: r.reason,
    reportTarget: r.report_target,
    validFrom: r.created_at.toISOString(),
    // Rows from before the status check read as waiting.
    status: r.status && STATUSES.has(r.status) ? r.status : 'pending',
  });

/**
 * community.moderation.report: raises a worry about one post, group or person the caller can
 * see. What the caller may see is decided by RLS as the caller, so nothing hidden is confirmed.
 */
export function report(context: Context, input: ModerationReportInput, signal: AbortSignal) {
  const { postId, groupId, personId, concern, sendTo } = input;
  if ([postId, groupId, personId].filter((x) => x !== undefined).length !== 1) throw new ORPCError('BAD_TARGET');
  if (personId === context.identity.accountId) throw new ORPCError('SELF');
  return communityCommand(
    context,
    signal,
    input,
    safetyResource(capability('report')),
    { postId: postId ?? null, groupId: groupId ?? null, personId: personId ?? null, concern, sendTo },
    (value) => ReportView.parse(value),
    async (client, scope) => {
      const seen = (
        await client.query<{ seen: boolean }>(
          postId
            ? 'select exists (select 1 from public.community_posts where id = $1::uuid) as seen'
            : groupId
              ? 'select exists (select 1 from public.community_groups where id = $1::uuid) as seen'
              : 'select public.shares_school_with($1::uuid) or exists (select 1 from public.conversation_people() where person_id = $1::uuid) as seen',
          [postId ?? groupId ?? personId],
        )
      ).rows[0];
      if (!seen?.seen) throw new ORPCError('NOT_FOUND');
      const row = (
        await client.query<ReportRow>(
          `insert into public.community_reports (reporter_id, post_id, group_id, target_user_id, reason, report_target)
           values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6::public.report_target_type)
           returning id::text, reporter_id::text, post_id::text, group_id::text, target_user_id::text, reason,
             report_target::text as report_target, status, created_at`,
          [scope.identity.accountId, postId ?? null, groupId ?? null, personId ?? null, concern, sendTo],
        )
      ).rows[0];
      if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
      return toReport(row);
    },
  );
}

/** community.moderation.reports: the caller's own reports, newest first. */
export function reports(context: Context, input: ModerationReportsInput, signal: AbortSignal) {
  const limit = input.limit ?? 20;
  const after = decodeCursor(input.cursor);
  return communityQuery(context, signal, input.bondId, safetyResource(capability('reports')), async (db) => {
    // RLS shows only the caller's own reports.
    const rows = await db.query<ReportRow>(
      `${REPORT}
        where ($1::timestamptz is null or (created_at, id) < ($1::timestamptz, $2::uuid))
        order by created_at desc, id desc
        limit $3`,
      [after?.[0] ?? null, after?.[1] ?? null, limit + 1],
    );
    const items = rows.rows.slice(0, limit);
    const last = items.at(-1);
    return Reports.parse({
      items: items.map(toReport),
      nextCursor: rows.rows.length > limit && last ? encodeCursor(last.created_at, last.id) : null,
    });
  });
}
