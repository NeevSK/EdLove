// What every Learning capability decided on a classroom shares: the facts the Learning Cedar
// policies read, and the two paths a call takes (a command through the platform's command path,
// a query under the account's RLS). Used by every Learning handler file.
import { ORPCError } from '@orpc/server';
import type { DbClient } from '../core/dbPort';
import type { EffectInput, OperationJSON } from '../operations/store';
import type { Platform } from '../platform';
import type { ActiveScope, AuthenticatedIdentity, Capability } from '../security/security';

export type Context = {
  identity: AuthenticatedIdentity;
  platform: Pick<Platform, 'security' | 'executeAccountCommand' | 'withAccountData'>;
};

/** The classroom is named, or found from one of its assignments, marks, places, lessons, materials, notes, note shares, observations or records. */
export type ClassroomRef =
  | { classroomId: string }
  | { assignmentId: string }
  | { markId: string }
  | { placeId: string }
  | { lessonId: string }
  | { materialId: string }
  | { noteId: string }
  | { shareId: string }
  | { observationId: string }
  | { recordId: string };

/**
 * Facts read with the policy's, for the work that follows (a student can't read classrooms).
 * `load` reads more as the service, in the same locked read, once the classroom is found.
 */
export type ClassroomFacts = {
  archived?: boolean;
  schoolId?: string;
  load?: (db: Pick<DbClient, 'query'>, classroomId: string, scope: ActiveScope) => Promise<void>;
};

/** A Learning capability name: the receipt's and the Cedar action's. */
export type LearningCapability = `Learning::${string}`;

type RefKey = ClassroomRef extends infer R ? (R extends Record<infer K, string> ? K : never) : never;

const FROM: Record<RefKey, string> = {
  classroomId: 'public.classrooms c where c.id = $1::uuid',
  assignmentId:
    'public.classrooms c join public.assignments a on a.classroom_id = c.id where a.id = $1::uuid',
  markId:
    'public.classrooms c join public.student_grades g on g.classroom_id = c.id where g.id = $1::uuid',
  placeId:
    'public.classrooms c join public.classroom_students p on p.classroom_id = c.id where p.id = $1::uuid',
  lessonId: 'public.classrooms c join public.lessons l on l.classroom_id = c.id where l.id = $1::uuid',
  materialId:
    'public.classrooms c join public.lesson_materials m on m.classroom_id = c.id where m.id = $1::uuid',
  noteId:
    'public.classrooms c join public.classroom_notes n on n.classroom_id = c.id where n.id = $1::uuid',
  shareId: `public.classrooms c join public.classroom_notes n on n.classroom_id = c.id
    join public.classroom_note_shares s on s.note_id = n.id where s.id = $1::uuid`,
  observationId:
    'public.classrooms c join public.student_observations o on o.classroom_id = c.id where o.id = $1::uuid',
  recordId:
    'public.classrooms c join public.official_records r on r.classroom_id = c.id where r.id = $1::uuid',
};

/** A stored number as a Decimal string, at most four places. */
export function decimal(value: number): string {
  return String(Math.round(value * 10_000) / 10_000);
}

/**
 * The classroom as the policies see it: its school, whether the actor teaches it, and whether
 * the actor is an active student on its roll. Read as the service, under a share lock so a
 * change of teacher or roll can't race the decision.
 */
export function classroomCapability(
  name: LearningCapability,
  ref: ClassroomRef,
  facts: ClassroomFacts = {},
): Capability {
  const [key, id] = Object.entries(ref)[0] as [keyof typeof FROM, string];
  return {
    name,
    resourceType: 'Classroom',
    resolveResource: async (db, scope) => {
      const result = await db.query<{
        id: string;
        school_id: string;
        taught: boolean;
        enrolled: boolean;
        is_archived: boolean;
      }>(
        `select c.id::text, coalesce(c.school_id::text, '') as school_id, c.is_archived,
                coalesce(c.teacher_id = $2::uuid, false) as taught,
                exists (select 1 from public.classroom_students cs
                         where cs.classroom_id = c.id and cs.student_id = $2::uuid
                           and cs.status = 'active') as enrolled
           from ${FROM[key]} and c.deleted_at is null
          for share of c`,
        [id, scope.identity.accountId],
      );
      const row = result.rows[0];
      facts.archived = row?.is_archived;
      facts.schoolId = row?.school_id;
      if (row && facts.load) await facts.load(db, row.id, scope);
      // Something that doesn't exist reads as not allowed, so its existence doesn't leak.
      return row
        ? {
            id: row.id,
            attributes: {
              schoolId: row.school_id,
              taughtByActor: row.taught,
              enrolledActor: row.enrolled,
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
export async function classroomCommand(
  context: Context,
  signal: AbortSignal,
  options: {
    capability: LearningCapability;
    bondId: string;
    key: string;
    ref: ClassroomRef;
    facts?: ClassroomFacts;
    /** In place of the classroom found from ref: a classroom about to be made, or found by a code. */
    domainCapability?: Capability;
    payload: OperationJSON;
    /** `stage` adds an effect to the outbox in the same transaction, sent once it commits. */
    mutate: (
      client: DbClient,
      scope: ActiveScope,
      stage: (intent: EffectInput) => Promise<string>,
    ) => Promise<OperationJSON>;
  },
): Promise<OperationJSON> {
  const scope = await resolve(context, options.bondId, signal);
  const done = await context.platform.executeAccountCommand({
    scope,
    capability: options.capability,
    key: options.key,
    payload: options.payload,
    domainCapability:
      options.domainCapability ??
      classroomCapability(options.capability, options.ref, options.facts),
    // One receipt space per bond: the same key through another bond is another request.
    deriveScope: (active) => `bond:${active.bondId}`,
    signal,
    mutate: (client, _payload, stage) => options.mutate(client, scope, stage),
  });
  return done.result;
}

/** A query: the policy decides on the classroom, then the read runs as the account under RLS. */
export async function classroomQuery<T>(
  context: Context,
  signal: AbortSignal,
  options: {
    capability: LearningCapability;
    bondId: string;
    ref: ClassroomRef;
    facts?: ClassroomFacts;
    read: (db: DbClient, scope: ActiveScope) => Promise<T>;
  },
): Promise<T> {
  const scope = await resolve(context, options.bondId, signal);
  await context.platform.security.authorizeCapability(
    scope,
    classroomCapability(options.capability, options.ref, options.facts),
    signal,
  );
  try {
    return await context.platform.withAccountData(context.identity, signal, (db) =>
      options.read(db, scope),
    );
  } catch (error) {
    if (error instanceof ORPCError) throw error;
    throw new ORPCError('SERVICE_UNAVAILABLE');
  }
}

/** A classroom the caller is an active student of, as a read across a circle finds it. */
export type MyClassroom = { id: string; name: string };

/**
 * A student's read across their classrooms in the bond's circle: its school, or, through a
 * personal bond, the classrooms outside any school. The policy decides on the circle; the
 * classrooms the caller is active on the roll of are found as the service in the same decision
 * (RLS shows classrooms only to their teachers), then the read runs as the account under RLS.
 */
export async function circleQuery<T>(
  context: Context,
  signal: AbortSignal,
  options: {
    capability: LearningCapability;
    bondId: string;
    read: (db: DbClient, classrooms: MyClassroom[], scope: ActiveScope) => Promise<T>;
  },
): Promise<T> {
  const scope = await resolve(context, options.bondId, signal);
  let classrooms: MyClassroom[] = [];
  await context.platform.security.authorizeCapability(
    scope,
    {
      name: options.capability,
      resourceType: 'Circle',
      resolveResource: async (db, active) => {
        const school = active.entityType === 'SCHOOL' ? active.entityId : null;
        const rows = await db.query<MyClassroom>(
          `select c.id::text, c.name
             from public.classrooms c
             join public.classroom_students cs on cs.classroom_id = c.id
            where cs.student_id = $1::uuid and cs.status = 'active' and c.deleted_at is null
              and ($2::uuid is null and c.school_id is null or c.school_id = $2::uuid)
            order by c.name, c.id
            for share of c`,
          [active.identity.accountId, school],
        );
        classrooms = rows.rows;
        return { id: active.entityId, attributes: { schoolId: school ?? '' } };
      },
    },
    signal,
  );
  try {
    return await context.platform.withAccountData(context.identity, signal, (db) =>
      options.read(db, classrooms, scope),
    );
  } catch (error) {
    if (error instanceof ORPCError) throw error;
    throw new ORPCError('SERVICE_UNAVAILABLE');
  }
}

/** A cursor is the last row's (key, id), opaque to the client. */
export function encodeCursor(at: Date | string | number, id: string): string {
  const key = at instanceof Date ? at.toISOString() : at;
  return Buffer.from(JSON.stringify([key, id])).toString('base64url');
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A time-keyed cursor, or null when none was given. Anything else is BAD_CURSOR. */
export function decodeCursor(cursor: string | undefined): [string, string] | null {
  if (cursor === undefined) return null;
  const value = parseCursor(cursor);
  if (typeof value[0] === 'string' && !Number.isNaN(Date.parse(value[0])))
    return [value[0], value[1]];
  throw new ORPCError('BAD_CURSOR');
}

/** A number-keyed cursor (a position such as a roll number), or null when none was given. */
export function decodeNumberCursor(cursor: string | undefined): [number, string] | null {
  if (cursor === undefined) return null;
  const value = parseCursor(cursor);
  if (typeof value[0] === 'number' && Number.isSafeInteger(value[0])) return [value[0], value[1]];
  throw new ORPCError('BAD_CURSOR');
}

function parseCursor(cursor: string): [unknown, string] {
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw new ORPCError('BAD_CURSOR');
  }
  if (Array.isArray(value) && value.length === 2 && typeof value[1] === 'string' && UUID.test(value[1]))
    return [value[0], value[1]];
  throw new ORPCError('BAD_CURSOR');
}
