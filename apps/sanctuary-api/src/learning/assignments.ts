// learning.assignments: the first operation written top down and carried all the way through.
// Spec: ontology/api/learning/assignments.tsp. Card: docs/architecture/domains/learning/assignments.md.
// Who may is decided once, by the Learning::"assignments.create" Cedar policy; this file
// only reads the facts that policy needs and does the write.
import { ORPCError } from '@orpc/server';
import {
  Assignment,
  type AssignmentsCreateInput,
} from '@repo/core/api/v1/generated/learning.assignments';
import type { DbClient } from '../core/dbPort';
import type { Platform } from '../platform';
import type { ActiveScope, AuthenticatedIdentity, Capability } from '../security/security';

/** The receipt and the Cedar decision name the same thing: learning + assignments.create. */
export const CREATE_ASSIGNMENT = 'Learning::assignments.create' as const;

/** Until assignments.max_points holds decimals, a maximum score is a whole number. */
const MAX_POINTS = 10_000;

/** A Decimal string that is a whole number from 1 to 10000, as an integer, or null. */
export function wholePoints(maxScore: string): number | null {
  const match = /^([0-9]+)(?:\.0+)?$/.exec(maxScore);
  if (!match?.[1]) return null;
  const points = Number(match[1]);
  return Number.isSafeInteger(points) && points >= 1 && points <= MAX_POINTS ? points : null;
}

/** The classroom as the policy sees it, read under lock so a change of teacher can't race. */
export function classroomResource(classroomId: string): Capability {
  return {
    name: CREATE_ASSIGNMENT,
    resourceType: 'Classroom',
    resolveResource: async (db, scope) => {
      const result = await db.query<{ id: string; school_id: string; taught: boolean }>(
        `select id::text, coalesce(school_id::text, '') as school_id,
                coalesce(teacher_id = $2::uuid, false) as taught
           from public.classrooms
          where id = $1::uuid and deleted_at is null
          for share`,
        [classroomId, scope.identity.accountId],
      );
      const row = result.rows[0];
      // A classroom that doesn't exist reads as not allowed, so its existence doesn't leak.
      return row
        ? { id: row.id, attributes: { schoolId: row.school_id, taughtByActor: row.taught } }
        : null;
    },
  };
}

interface AssignmentRow {
  id: string;
  classroom_id: string;
  lesson_id: string | null;
  title: string;
  due_date: Date | null;
  max_points: number;
  created_at: Date;
}

export function toAssignment(row: AssignmentRow): Assignment {
  return {
    id: row.id,
    classroomId: row.classroom_id,
    lessonId: row.lesson_id,
    title: row.title,
    dueAt: row.due_date ? row.due_date.toISOString() : null,
    maxScore: String(row.max_points),
    // assignments has no state column yet: a new assignment is open.
    state: 'open',
    validFrom: row.created_at.toISOString(),
  };
}

/** The write itself, as the account under RLS, after the policy has said yes. */
export async function insertAssignment(
  db: DbClient,
  input: Omit<AssignmentsCreateInput, 'bondId' | 'idempotencyKey'>,
  points: number,
): Promise<Assignment> {
  const classroom = await db.query<{ is_archived: boolean }>(
    'select is_archived from public.classrooms where id = $1::uuid and deleted_at is null',
    [input.classroomId],
  );
  const room = classroom.rows[0];
  if (!room) throw new ORPCError('FORBIDDEN');
  if (room.is_archived) throw new ORPCError('CLASSROOM_CLOSED');
  if (input.dueAt) {
    const due = await db.query<{ past: boolean }>(
      'select $1::timestamptz < clock_timestamp() as past',
      [input.dueAt],
    );
    if (due.rows[0]?.past) throw new ORPCError('DUE_IN_PAST');
  }
  if (input.lessonId) {
    const lesson = await db.query(
      'select 1 from public.lessons where id = $1::uuid and classroom_id = $2::uuid',
      [input.lessonId, input.classroomId],
    );
    if (!lesson.rowCount) throw new ORPCError('NOT_FOUND', { message: 'No such lesson here.' });
  }
  const inserted = await db.query<AssignmentRow>(
    `insert into public.assignments (classroom_id, lesson_id, title, due_date, max_points)
     values ($1::uuid, $2::uuid, $3, $4::timestamptz, $5)
     returning id::text, classroom_id::text, lesson_id::text, title, due_date, max_points, created_at`,
    [input.classroomId, input.lessonId ?? null, input.title, input.dueAt ?? null, points],
  );
  const row = inserted.rows[0];
  if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
  return toAssignment(row);
}

/** learning.assignments.create: a teacher sets work for their classroom. */
export async function createAssignment(
  context: {
    identity: AuthenticatedIdentity;
    platform: Pick<Platform, 'security' | 'executeAccountCommand'>;
  },
  input: AssignmentsCreateInput,
  signal: AbortSignal,
): Promise<Assignment> {
  const points = wholePoints(input.maxScore);
  if (points === null) throw new ORPCError('MAX_SCORE_INVALID');
  const { bondId, idempotencyKey, ...fields } = input;
  let scope: ActiveScope;
  try {
    scope = await context.platform.security.resolveScope(context.identity, bondId, signal);
  } catch (error) {
    if (error instanceof ORPCError) throw error;
    throw new ORPCError('SERVICE_UNAVAILABLE');
  }
  const done = await context.platform.executeAccountCommand({
    scope,
    capability: CREATE_ASSIGNMENT,
    key: idempotencyKey,
    payload: { ...fields, lessonId: fields.lessonId ?? null, dueAt: fields.dueAt ?? null },
    domainCapability: classroomResource(fields.classroomId),
    // One receipt space per bond: the same key through another bond is another request.
    deriveScope: (active) => `bond:${active.bondId}`,
    signal,
    mutate: (client) => insertAssignment(client, fields, points),
  });
  // A replay returns the stored answer; it is checked against today's shape before it leaves.
  return Assignment.parse(done.result);
}
