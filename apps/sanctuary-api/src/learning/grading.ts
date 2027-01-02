// learning.grading, written top down and carried all the way through.
// Spec: ontology/api/learning/grading.tsp. Card: docs/architecture/domains/learning/grading.md.
// Who may is decided once, by the Learning Cedar policies (packages/policies/src/modules/learning/);
// this file does the work under the account's RLS. Marks on a classroom's assignments live in
// student_grades; a mark is ended when it is withdrawn (deleted_at), and its row is kept.
import { ORPCError } from '@orpc/server';
import {
  type Gradebook,
  type GradingGiveInput,
  type GradingGradebookInput,
  type GradingMineInput,
  type GradingPublishInput,
  type GradingWithdrawInput,
  Mark,
  Marks,
  type PublicationState,
} from '@repo/core/api/v1/generated/learning.grading';
import { canMove } from '@repo/core/ontology/generated/lifecycles';
import type { DbClient } from '../core/dbPort';
import { decodeNumberCursor, encodeCursor } from '../core/cursor';
import { type Context, classroomCommand, classroomQuery, decimal } from './classroom';

type Verb = 'give' | 'publish' | 'withdraw' | 'gradebook' | 'mine';

/** The receipt and the Cedar decision name the same thing: learning + grading.<verb>. */
export const gradingCapability = (verb: Verb) => `Learning::grading.${verb}` as const;

const PAGE = 50;
/** Roll entries with no number come last, in the order they joined. */
const NO_ROLL_NUMBER = 2_147_483_647;

/** A Decimal string of marks, zero or more, as a number; null if it is not. */
export function marksValue(marks: string): number | null {
  const value = Number(marks);
  return /^[0-9]+(\.[0-9]{1,4})?$/.test(marks) && Number.isFinite(value) ? value : null;
}

interface MarkRow {
  id: string;
  student_id: string;
  classroom_id: string;
  assignment_id: string | null;
  submission_id: string | null;
  marks: number;
  max_points: number;
  graded_by: string;
  publication_state: 'draft' | 'published';
  feedback: string | null;
  graded_at: Date;
  deleted_at: Date | null;
}

/** A mark with the assignment's most possible, and the student's submission if there is one. */
const MARK_SELECT = `select g.id::text, g.student_id::text, g.classroom_id::text, g.assignment_id,
    s.id::text as submission_id, g.marks::float8 as marks, a.max_points, g.graded_by::text,
    g.publication_state, g.feedback, g.graded_at, g.deleted_at
  from public.student_grades g
  join public.assignments a on a.id::text = g.assignment_id
  left join public.submissions s on s.assignment_id = a.id and s.student_id = g.student_id`;

const stateOf = (row: Pick<MarkRow, 'deleted_at' | 'publication_state'>): PublicationState =>
  row.deleted_at ? 'ended' : row.publication_state;

export function toMark(row: MarkRow): Mark {
  return {
    id: row.id,
    personId: row.student_id,
    classroomId: row.classroom_id,
    assignmentId: row.assignment_id,
    submissionId: row.submission_id,
    subjectId: null,
    termId: null,
    marksEarned: decimal(row.marks),
    maxScore: String(row.max_points),
    gradedById: row.graded_by,
    state: stateOf(row),
    validFrom: row.graded_at.toISOString(),
    feedback: row.feedback,
    validTo: row.deleted_at ? row.deleted_at.toISOString() : null,
  };
}

async function readMarks(db: DbClient, ids: string[]): Promise<Map<string, Mark>> {
  const rows = await db.query<MarkRow>(`${MARK_SELECT} where g.id = any($1::uuid[])`, [ids]);
  return new Map(rows.rows.map((row) => [row.id, toMark(row)]));
}

/**
 * A draft mark, checked at the time it was given: a device time ahead of the server's clock
 * counts as now, and one before the assignment was set counts as when it was set.
 */
export async function giveMark(
  db: DbClient,
  graderId: string,
  input: Omit<GradingGiveInput, 'bondId' | 'idempotencyKey'>,
  marks: number,
): Promise<Mark> {
  const found = await db.query<{
    classroom_id: string;
    max_points: number;
    state: string;
    at: Date;
  }>(
    `select a.classroom_id::text, a.max_points, a.state,
            greatest(a.created_at,
              least(coalesce($2::timestamptz, clock_timestamp()), clock_timestamp())) as at
       from public.assignments a where a.id = $1::uuid
       for share of a`,
    [input.assignmentId, input.givenAt ?? null],
  );
  const assignment = found.rows[0];
  if (!assignment) throw new ORPCError('NOT_FOUND');
  if (assignment.state === 'ended') throw new ORPCError('ASSIGNMENT_WITHDRAWN');
  if (marks > assignment.max_points) throw new ORPCError('MARKS_ABOVE_MAX');
  const onRoll = await db.query(
    `select 1 from public.classroom_students
      where classroom_id = $1::uuid and student_id = $2::uuid and status = 'active'`,
    [assignment.classroom_id, input.studentId],
  );
  if (!onRoll.rowCount) throw new ORPCError('STUDENT_NOT_IN_CLASSROOM');
  const inserted = await db.query<{ id: string }>(
    `insert into public.student_grades
       (student_id, classroom_id, assignment_id, marks, graded_by, feedback, graded_at,
        publication_state)
     values ($1::uuid, $2::uuid, $3, $4, $5::uuid, $6, $7, 'draft')
     on conflict (assignment_id, student_id)
       where deleted_at is null and assignment_id is not null
       do nothing
     returning id::text`,
    [
      input.studentId,
      assignment.classroom_id,
      input.assignmentId,
      marks,
      graderId,
      input.feedback ?? null,
      assignment.at,
    ],
  );
  const id = inserted.rows[0]?.id;
  // A standing mark already exists: a correction withdraws it first, so history is kept.
  if (!id) throw new ORPCError('ALREADY_MARKED');
  const mark = (await readMarks(db, [id])).get(id);
  if (!mark) throw new ORPCError('SERVICE_UNAVAILABLE');
  return mark;
}

/** learning.grading.give: a teacher gives a student a draft mark for an assignment. */
export async function giveGrade(
  context: Context,
  input: GradingGiveInput,
  signal: AbortSignal,
): Promise<Mark> {
  const marks = marksValue(input.marksEarned);
  if (marks === null) throw new ORPCError('MARKS_INVALID');
  const { bondId, idempotencyKey, ...fields } = input;
  const result = await classroomCommand(context, signal, {
    capability: gradingCapability('give'),
    bondId,
    key: idempotencyKey,
    ref: { assignmentId: fields.assignmentId },
    payload: fields,
    mutate: (client) => giveMark(client, context.identity.accountId, fields, marks),
  });
  return Mark.parse(result);
}

/** Publish draft marks of one classroom; a published one stays as it is. */
export async function publishMarks(
  db: DbClient,
  publisherId: string,
  classroomId: string,
  markIds: string[],
): Promise<Marks> {
  const ids = [...new Set(markIds)];
  const found = await db.query<Pick<MarkRow, 'id' | 'publication_state' | 'deleted_at'>>(
    `select g.id::text, g.publication_state, g.deleted_at from public.student_grades g
      where g.id = any($1::uuid[]) and g.classroom_id = $2::uuid
      for update of g`,
    [ids, classroomId],
  );
  // A mark outside this classroom, or out of sight, reads as not found.
  if (found.rows.length !== ids.length) throw new ORPCError('NOT_FOUND');
  if (found.rows.some((row) => row.deleted_at)) throw new ORPCError('MARK_WITHDRAWN');
  const drafts = found.rows.filter((row) => row.publication_state === 'draft').map((r) => r.id);
  // The ontology allows the move; a mismatch means the two have drifted apart.
  if (drafts.length && canMove('GradeMark', 'mark.publish', 'draft') !== 'published')
    throw new ORPCError('SERVICE_UNAVAILABLE');
  if (drafts.length)
    await db.query(
      `update public.student_grades
          set publication_state = 'published', published_at = now(), published_by = $2::uuid,
              publication_action = 'publish', updated_at = now()
        where id = any($1::uuid[])`,
      [drafts, publisherId],
    );
  const marks = await readMarks(db, ids);
  return {
    items: markIds
      .filter((id, i) => markIds.indexOf(id) === i)
      .map((id) => {
        const mark = marks.get(id);
        if (!mark) throw new ORPCError('SERVICE_UNAVAILABLE');
        return mark;
      }),
  };
}

/** learning.grading.publish: the students of the classroom can now see these marks. */
export async function publishGrades(
  context: Context,
  input: GradingPublishInput,
  signal: AbortSignal,
): Promise<Marks> {
  const { bondId, idempotencyKey, ...fields } = input;
  const result = await classroomCommand(context, signal, {
    capability: gradingCapability('publish'),
    bondId,
    key: idempotencyKey,
    ref: { classroomId: fields.classroomId },
    payload: fields,
    mutate: (client) =>
      publishMarks(client, context.identity.accountId, fields.classroomId, fields.markIds),
  });
  return Marks.parse(result);
}

/** Take a mark back, keeping its row. A principal reaches published marks only. */
export async function withdrawMark(
  db: DbClient,
  withdrawerId: string,
  capacity: string,
  markId: string,
  reason: string,
): Promise<Mark> {
  const found = await db.query<Pick<MarkRow, 'publication_state' | 'deleted_at'>>(
    'select publication_state, deleted_at from public.student_grades where id = $1::uuid for update',
    [markId],
  );
  const row = found.rows[0];
  // RLS hides drafts from a principal; what they can't see they can't withdraw.
  if (!row || (capacity !== 'teacher' && row.publication_state === 'draft'))
    throw new ORPCError('FORBIDDEN');
  if (!row.deleted_at) {
    if (canMove('GradeMark', 'mark.withdraw', row.publication_state) !== 'ended')
      throw new ORPCError('SERVICE_UNAVAILABLE');
    const updated = await db.query(
      `update public.student_grades
          set deleted_at = now(), withdrawn_by = $2::uuid, withdrawal_reason = $3, updated_at = now()
        where id = $1::uuid`,
      [markId, withdrawerId, reason],
    );
    if (!updated.rowCount) throw new ORPCError('FORBIDDEN');
  }
  const mark = (await readMarks(db, [markId])).get(markId);
  if (!mark) throw new ORPCError('SERVICE_UNAVAILABLE');
  return mark;
}

/** learning.grading.withdraw: a mark is taken back, with a reason, and kept in the history. */
export async function withdrawGrade(
  context: Context,
  input: GradingWithdrawInput,
  signal: AbortSignal,
): Promise<Mark> {
  const { bondId, idempotencyKey, ...fields } = input;
  const result = await classroomCommand(context, signal, {
    capability: gradingCapability('withdraw'),
    bondId,
    key: idempotencyKey,
    ref: { markId: fields.markId },
    payload: fields,
    mutate: (client, scope) =>
      withdrawMark(client, context.identity.accountId, scope.capacity, fields.markId, fields.reason),
  });
  return Mark.parse(result);
}

/** learning.grading.gradebook: the classroom's assignments against a page of its roll. */
export async function readGradebook(
  context: Context,
  input: GradingGradebookInput,
  signal: AbortSignal,
): Promise<Gradebook> {
  const after = decodeNumberCursor(input.cursor);
  const limit = input.limit ?? PAGE;
  return classroomQuery(context, signal, {
    capability: gradingCapability('gradebook'),
    bondId: input.bondId,
    ref: { classroomId: input.classroomId },
    read: async (db, scope) => {
      const columns = await db.query<{ id: string; title: string; max_points: number }>(
        `select a.id::text, a.title, a.max_points from public.assignments a
          where a.classroom_id = $1::uuid and a.state <> 'ended'
          order by a.created_at, a.id`,
        [input.classroomId],
      );
      const roll = await db.query<{
        id: string;
        place: number;
        student_id: string | null;
        full_name: string | null;
      }>(
        `select cs.id::text, coalesce(cs.roll_number, ${NO_ROLL_NUMBER}) as place,
                cs.student_id::text, cs.full_name
           from public.classroom_students cs
          where cs.classroom_id = $1::uuid and cs.status = 'active'
            ${after ? 'and (coalesce(cs.roll_number, $3), cs.id) > ($4::int, $5::uuid)' : ''}
          order by 2, cs.id
          limit $2`,
        after
          ? [input.classroomId, limit + 1, NO_ROLL_NUMBER, after[0], after[1]]
          : [input.classroomId, limit + 1],
      );
      const page = roll.rows.slice(0, limit);
      const students = page.flatMap((r) => (r.student_id ? [r.student_id] : []));
      // A principal sees published marks only; RLS says so too.
      const marks = await db.query<MarkRow>(
        `${MARK_SELECT}
          where g.classroom_id = $1::uuid and g.deleted_at is null
            and g.student_id = any($2::uuid[]) and a.state <> 'ended'
            ${scope.capacity === 'teacher' ? '' : `and g.publication_state = 'published'`}
          order by a.created_at, a.id`,
        [input.classroomId, students],
      );
      const byStudent = new Map<string, Mark[]>();
      for (const row of marks.rows)
        byStudent.set(row.student_id, [...(byStudent.get(row.student_id) ?? []), toMark(row)]);
      const last = page.at(-1);
      return {
        columns: columns.rows.map((c) => ({
          assignmentId: c.id,
          title: c.title,
          maxScore: String(c.max_points),
        })),
        rows: page.map((r) => ({
          personId: r.student_id,
          fullName: r.full_name,
          marks: (r.student_id && byStudent.get(r.student_id)) || [],
        })),
        nextCursor: roll.rows.length > limit && last ? encodeCursor(last.place, last.id) : null,
      };
    },
  });
}

/** learning.grading.mine: the caller's own published marks in a classroom, newest first. */
export async function myGrades(
  context: Context,
  input: GradingMineInput,
  signal: AbortSignal,
): Promise<Marks> {
  return classroomQuery(context, signal, {
    capability: gradingCapability('mine'),
    bondId: input.bondId,
    ref: { classroomId: input.classroomId },
    read: async (db, scope) => {
      // RLS lets a student read their own drafts too; only published marks are theirs to see.
      const rows = await db.query<MarkRow>(
        `${MARK_SELECT}
          where g.classroom_id = $1::uuid and g.student_id = $2::uuid
            and g.publication_state = 'published' and g.deleted_at is null
          order by g.graded_at desc, g.id desc`,
        [input.classroomId, scope.identity.accountId],
      );
      return Marks.parse({ items: rows.rows.map(toMark) });
    },
  });
}
