// community.posts missions and resonance: a school's shared intentions ("sacred missions") and
// how people answered the caller's own posts. Spec: ontology/api/community/posts.tsp. Card:
// docs/architecture/domains/community/posts.md. Before 6 Nov the screens called
// sacredMissions.* / coreSacredMissions.* (getManifestos, list, create, endorse, unendorse) and
// social.getCommunityResonance. Kept beside posts.ts because missions belong to the whole school,
// not to one group.
import { ORPCError } from '@orpc/server';
import {
  MissionView,
  Missions,
  type PostsEndorseInput,
  type PostsMissionsInput,
  type PostsResonanceInput,
  type PostsStartMissionInput,
  type PostsUnendorseInput,
  Resonance,
} from '@repo/core/api/v1/generated/community.posts';
import type { DbClient } from '../core/dbPort';
import type { Capability } from '../security/security';
import { type CommunityCapability, type Context, communityCommand, communityQuery } from './authority';

const capability = (verb: string): CommunityCapability => `Community::posts.${verb}`;

/**
 * The school as a whole, as the policy sees it. With a mission named, the school is the
 * mission's, read as the service; a mission of another school, or none, reads as no school, so
 * its existence doesn't leak.
 */
function schoolResource(name: CommunityCapability, missionId?: string): Capability {
  return {
    name,
    resourceType: 'School',
    resolveResource: async (db, scope) => {
      if (scope.entityType !== 'SCHOOL') return null;
      if (missionId) {
        const row = await db.query<{ school_id: string }>(
          'select school_id::text from public.sanctuary_manifestos where id = $1::uuid for share',
          [missionId],
        );
        if (row.rows[0]?.school_id !== scope.entityId) return null;
      }
      return { id: scope.entityId, attributes: { schoolId: scope.entityId } };
    },
  };
}

interface MissionRow {
  id: string;
  school_id: string;
  creator_id: string;
  title: string;
  content: string;
  vibe: string | null;
  target_date: Date | null;
  created_at: Date;
  commitment_text: string | null;
  endorsed: boolean;
}

const VIBES = new Set(['visionary', 'supportive', 'academic', 'wellbeing']);

/** The school's active missions (or one), with the caller's own endorsement. */
async function readMissions(db: DbClient, schoolId: string, missionId: string | null) {
  const rows = await db.query<MissionRow>(
    `select m.id::text, m.school_id::text, m.creator_id::text, m.title, m.content, m.vibe, m.target_date,
            m.created_at, e.commitment_text, e.id is not null as endorsed
       from public.sanctuary_manifestos m
       left join public.manifesto_endorsements e on e.manifesto_id = m.id and e.user_id = public.get_my_id()
      where m.school_id = $1::uuid and coalesce(m.status, 'active') = 'active'
        and ($2::uuid is null or m.id = $2::uuid)
      order by m.created_at desc, m.id desc`,
    [schoolId, missionId],
  );
  const counts = new Map(
    (
      await db.query<{ mission_id: string; endorsements: number }>(
        'select mission_id::text, endorsements from public.mission_endorsement_counts($1::uuid)',
        [schoolId],
      )
    ).rows.map((r) => [r.mission_id, r.endorsements]),
  );
  return rows.rows.map((r) =>
    MissionView.parse({
      id: r.id,
      institutionId: r.school_id,
      authorId: r.creator_id,
      title: r.title,
      content: r.content,
      validFrom: r.created_at.toISOString(),
      vibe: r.vibe && VIBES.has(r.vibe) ? r.vibe : 'visionary',
      targetDate: r.target_date ? r.target_date.toISOString() : null,
      endorsements: counts.get(r.id) ?? 0,
      endorsed: r.endorsed,
      myCommitment: r.commitment_text,
    }),
  );
}

async function oneMission(db: DbClient, schoolId: string, missionId: string) {
  const mission = (await readMissions(db, schoolId, missionId))[0];
  // Only an active mission is shown; one the school closed reads as not there.
  if (!mission) throw new ORPCError('FORBIDDEN');
  return mission;
}

/** community.posts.missions: the missions of the caller's school, newest first. */
export function missions(context: Context, input: PostsMissionsInput, signal: AbortSignal) {
  return communityQuery(context, signal, input.bondId, schoolResource(capability('missions')), async (db, scope) =>
    Missions.parse({ items: await readMissions(db, scope.entityId, null) }),
  );
}

/** community.posts.startMission: the principal puts a shared intention to the whole school. */
export function startMission(context: Context, input: PostsStartMissionInput, signal: AbortSignal) {
  const { title, content, vibe, targetDate } = input;
  return communityCommand(
    context,
    signal,
    input,
    schoolResource(capability('startMission')),
    { title, content, vibe: vibe ?? null, targetDate: targetDate ?? null },
    (value) => MissionView.parse(value),
    async (client, scope) => {
      const row = (
        await client.query<{ id: string }>(
          `insert into public.sanctuary_manifestos (school_id, creator_id, title, content, vibe, status, target_date)
           values ($1::uuid, $2::uuid, $3, $4, $5, 'active', $6::timestamptz) returning id::text`,
          [scope.entityId, scope.identity.accountId, title, content, vibe ?? 'visionary', targetDate ?? null],
        )
      ).rows[0];
      if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
      return oneMission(client, scope.entityId, row.id);
    },
  );
}

/** community.posts.endorse: someone at the school stands behind a mission, or changes their words. */
export function endorse(context: Context, input: PostsEndorseInput, signal: AbortSignal) {
  const { missionId, commitment } = input;
  return communityCommand(
    context,
    signal,
    input,
    schoolResource(capability('endorse'), missionId),
    { missionId, commitment: commitment ?? null },
    (value) => MissionView.parse(value),
    async (client, scope) => {
      await oneMission(client, scope.entityId, missionId);
      // One endorsement a person (live unique key); endorsing again changes the words.
      await client.query(
        `insert into public.manifesto_endorsements (manifesto_id, user_id, commitment_text)
         values ($1::uuid, $2::uuid, $3)
         on conflict (manifesto_id, user_id) do update set commitment_text = excluded.commitment_text`,
        [missionId, scope.identity.accountId, commitment ?? null],
      );
      return oneMission(client, scope.entityId, missionId);
    },
  );
}

/** community.posts.unendorse: someone takes back their endorsement. */
export function unendorse(context: Context, input: PostsUnendorseInput, signal: AbortSignal) {
  const { missionId } = input;
  return communityCommand(
    context,
    signal,
    input,
    schoolResource(capability('unendorse'), missionId),
    { missionId },
    (value) => MissionView.parse(value),
    async (client, scope) => {
      await client.query('delete from public.manifesto_endorsements where manifesto_id = $1::uuid and user_id = $2::uuid', [
        missionId,
        scope.identity.accountId,
      ]);
      return oneMission(client, scope.entityId, missionId);
    },
  );
}

/**
 * community.posts.resonance: signs and replies on the caller's own posts in the school, not
 * counting posts taken down or replies taken back. Counted under RLS, so it is what the caller
 * can see of their own groups.
 */
export function resonance(context: Context, input: PostsResonanceInput, signal: AbortSignal) {
  return communityQuery(context, signal, input.bondId, schoolResource(capability('resonance')), async (db, scope) => {
    const row = (
      await db.query<{ posts: number; reactions: number; comments: number }>(
        `select count(*)::int as posts,
                coalesce(sum((select count(*) from public.community_reactions r where r.post_id = p.id)), 0)::int as reactions,
                coalesce(sum((select count(*) from public.community_comments c
                               where c.post_id = p.id and c.deleted_at is null)), 0)::int as comments
           from public.community_posts p
           join public.community_groups g on g.id = p.group_id
          where p.author_id = $1::uuid and p.deleted_at is null and g.school_id = $2::uuid`,
        [scope.identity.accountId, scope.entityId],
      )
    ).rows[0];
    return Resonance.parse({ posts: row?.posts ?? 0, reactions: row?.reactions ?? 0, comments: row?.comments ?? 0 });
  });
}
