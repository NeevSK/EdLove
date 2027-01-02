// learning.assignments, written top down and carried all the way through.
// Spec: ontology/api/learning/assignments.tsp. Card: docs/architecture/domains/learning/assignments.md.
// Who may is decided once, by the Learning Cedar policies (packages/policies/src/modules/learning/);
// this file reads the facts those policies need, and does the work under the account's RLS.
import { ORPCError } from '@orpc/server';
import {
  Assignment,
  type AssignmentState,
  type AssignmentsCloseInput,
  type AssignmentsCreateInput,
  type AssignmentsGetInput,
  type AssignmentsHandedInInput,
  type AssignmentsListInput,
  type AssignmentsSubmissionsInput,
  type AssignmentsSubmitInput,
  type AssignmentsUpdateInput,
  type AssignmentsUpcomingInput,
  type AssignmentAcrossPage,
  AssignmentView,
  type AssignmentViewPage,
  HandedIn,
  type SubmissionsPage,
  type Upcoming,
} from '@repo/core/api/v1/generated/learning.assignments';
import { canMove } from '@repo/core/ontology/generated/lifecycles';
import type { DbClient } from '../core/dbPort';
import type { Capability } from '../security/security';
import { decodeCursor, encodeCursor } from '../core/cursor';
import {
  type ClassroomFacts,
  type Context,
  classroomCapability,
  circleQuery,
  classroomCommand,
  classroomQuery,
  decimal,
} from './classroom';

type Verb =
  | 'create'
  | 'update'
  | 'close'
  | 'reopen'
  | 'withdraw'
  | 'submit'
  | 'list'
  | 'get'
  | 'submissions'
  | 'upcoming'
  | 'handedIn';

/** The receipt and the Cedar decision name the same thing: learning + assignments.<verb>. */
export const capabilityName = (verb: Verb) => `Learning::assignments.${verb}` as const;
export const CREATE_ASSIGNMENT = capabilityName('create');

type Ref = { classroomId: string } | { assignmentId: string };

/** Until assignments.max_points holds decimals, a maximum score is a whole number. */
const MAX_POINTS = 10_000;
const PAGE = 50;

/** A Decimal string that is a whole number from 1 to 10000, as an integer, or null. */
export function wholePoints(maxScore: string): number | null {
  const match = /^([0-9]+)(?:\.0+)?$/.exec(maxScore);
  if (!match?.[1]) return null;
  const points = Number(match[1]);
  return Number.isSafeInteger(points) && points >= 1 && points <= MAX_POINTS ? points : null;
}

/** The classroom, as the Learning policies see it, for one assignments verb. */
export function onClassroom(verb: Verb, ref: Ref, facts: ClassroomFacts = {}): Capability {
  return classroomCapability(capabilityName(verb), ref, facts);
}

interface AssignmentRow {
  id: string;
  classroom_id: string;
  lesson_id: string | null;
  title: string;
  due_date: Date | null;
  max_points: number;
  state: AssignmentState;
  created_at: Date;
}

const ASSIGNMENT_COLUMNS = `a.id::text, a.classroom_id::text, a.lesson_id::text, a.title,
  a.due_date, a.max_points, a.state, a.created_at`;

export function toAssignment(row: AssignmentRow): Assignment {
  return {
    id: row.id,
    classroomId: row.classroom_id,
    lessonId: row.lesson_id,
    title: row.title,
    dueAt: row.due_date ? row.due_date.toISOString() : null,
    maxScore: String(row.max_points),
    state: row.state,
    validFrom: row.created_at.toISOString(),
  };
}

/** One command on the classroom, named by its verb. */
function command(
  context: Context,
  signal: AbortSignal,
  options: Omit<Parameters<typeof classroomCommand>[2], 'capability'> & { verb: Verb },
) {
  const { verb, ...rest } = options;
  return classroomCommand(context, signal, { ...rest, capability: capabilityName(verb) });
}

/** One query on the classroom, named by its verb. */
function query<T>(
  context: Context,
  signal: AbortSignal,
  options: Omit<Parameters<typeof classroomQuery<T>>[2], 'capability'> & { verb: Verb },
) {
  const { verb, ...rest } = options;
  return classroomQuery(context, signal, { ...rest, capability: capabilityName(verb) });
}

async function assertDueAhead(db: DbClient, dueAt: string | null | undefined) {
  if (!dueAt) return;
  const due = await db.query<{ past: boolean }>(
    'select $1::timestamptz < clock_timestamp() as past',
    [dueAt],
  );
  if (due.rows[0]?.past) throw new ORPCError('DUE_IN_PAST');
}

async function assertLessonHere(db: DbClient, lessonId: string, classroomId: string) {
  const lesson = await db.query(
    'select 1 from public.lessons where id = $1::uuid and classroom_id = $2::uuid',
    [lessonId, classroomId],
  );
  if (!lesson.rowCount) throw new ORPCError('NOT_FOUND', { message: 'No such lesson here.' });
}

/** The assignment, locked for the change. RLS shows it for change only to its teacher. */
async function lockAssignment(db: DbClient, assignmentId: string) {
  const found = await db.query<AssignmentRow & { is_archived: boolean }>(
    `select ${ASSIGNMENT_COLUMNS}, c.is_archived
       from public.assignments a join public.classrooms c on c.id = a.classroom_id
      where a.id = $1::uuid
      for update of a`,
    [assignmentId],
  );
  const row = found.rows[0];
  if (!row) throw new ORPCError('FORBIDDEN');
  return row;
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
  await assertDueAhead(db, input.dueAt);
  if (input.lessonId) await assertLessonHere(db, input.lessonId, input.classroomId);
  const inserted = await db.query<AssignmentRow>(
    `insert into public.assignments as a (classroom_id, lesson_id, title, due_date, max_points)
     values ($1::uuid, $2::uuid, $3, $4::timestamptz, $5)
     returning ${ASSIGNMENT_COLUMNS}`,
    [input.classroomId, input.lessonId ?? null, input.title, input.dueAt ?? null, points],
  );
  const row = inserted.rows[0];
  if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
  return toAssignment(row);
}

/** learning.assignments.create: a teacher sets work for their classroom. */
export async function createAssignment(
  context: Context,
  input: AssignmentsCreateInput,
  signal: AbortSignal,
): Promise<Assignment> {
  const points = wholePoints(input.maxScore);
  if (points === null) throw new ORPCError('MAX_SCORE_INVALID');
  const { bondId, idempotencyKey, ...fields } = input;
  const result = await command(context, signal, {
    verb: 'create',
    bondId,
    key: idempotencyKey,
    ref: { classroomId: fields.classroomId },
    payload: { ...fields, lessonId: fields.lessonId ?? null, dueAt: fields.dueAt ?? null },
    mutate: (client) => insertAssignment(client, fields, points),
  });
  // A replay returns the stored answer; it is checked against today's shape before it leaves.
  return Assignment.parse(result);
}

/** The change, with a field left out kept as it is and null clearing it. */
export async function changeAssignment(
  db: DbClient,
  input: Omit<AssignmentsUpdateInput, 'bondId' | 'idempotencyKey'>,
  points: number | undefined,
): Promise<Assignment> {
  const row = await lockAssignment(db, input.assignmentId);
  if (row.state === 'ended') throw new ORPCError('ASSIGNMENT_WITHDRAWN');
  if (input.dueAt !== undefined) await assertDueAhead(db, input.dueAt);
  if (input.lessonId) await assertLessonHere(db, input.lessonId, row.classroom_id);
  if (points !== undefined) {
    // Marks already given, in student_grades and in the older column on submissions.
    const given = await db.query<{ most: number | null }>(
      `select greatest(
         (select max(g.marks) from public.student_grades g
           where g.assignment_id = $1::text and g.deleted_at is null),
         (select max(s.grade) from public.submissions s where s.assignment_id = $1::uuid)
       )::float8 as most`,
      [input.assignmentId],
    );
    const most = given.rows[0]?.most;
    if (most !== null && most !== undefined && points < most)
      throw new ORPCError('MAX_BELOW_GIVEN_MARKS');
  }
  const sets: string[] = [];
  const values: unknown[] = [input.assignmentId];
  const set = (column: string, value: unknown, cast = '') => {
    values.push(value);
    sets.push(`${column} = $${values.length}${cast}`);
  };
  if (input.title !== undefined) set('title', input.title);
  if (input.lessonId !== undefined) set('lesson_id', input.lessonId, '::uuid');
  if (input.dueAt !== undefined) set('due_date', input.dueAt, '::timestamptz');
  if (points !== undefined) set('max_points', points);
  if (!sets.length) return toAssignment(row);
  const updated = await db.query<AssignmentRow>(
    `update public.assignments as a set ${sets.join(', ')}, updated_at = now()
      where a.id = $1::uuid returning ${ASSIGNMENT_COLUMNS}`,
    values,
  );
  const changed = updated.rows[0];
  if (!changed) throw new ORPCError('FORBIDDEN');
  return toAssignment(changed);
}

/** learning.assignments.update: a teacher changes an assignment that is not withdrawn. */
export async function updateAssignment(
  context: Context,
  input: AssignmentsUpdateInput,
  signal: AbortSignal,
): Promise<Assignment> {
  const points = input.maxScore === undefined ? undefined : wholePoints(input.maxScore);
  if (points === null) throw new ORPCError('MAX_SCORE_INVALID');
  const { bondId, idempotencyKey, ...fields } = input;
  const result = await command(context, signal, {
    verb: 'update',
    bondId,
    key: idempotencyKey,
    ref: { assignmentId: fields.assignmentId },
    // Left-out fields stay out of the payload, so omission and null fingerprint differently.
    payload: fields,
    mutate: (client) => changeAssignment(client, fields, points),
  });
  return Assignment.parse(result);
}

type Move = 'close' | 'reopen' | 'withdraw';
const STEP = {
  close: 'assignment.close',
  reopen: 'assignment.reopen',
  withdraw: 'assignment.withdraw',
} as const;
const TARGET = { close: 'closed', reopen: 'open', withdraw: 'ended' } as const;

/** One lifecycle step, checked against the ontology's own transitions. */
export async function moveAssignment(
  db: DbClient,
  assignmentId: string,
  move: Move,
): Promise<Assignment> {
  const row = await lockAssignment(db, assignmentId);
  if (row.state === 'ended') throw new ORPCError('ASSIGNMENT_WITHDRAWN');
  // Asking for the state it is already in changes nothing.
  if (row.state === TARGET[move]) return toAssignment(row);
  const to = canMove('Assignment', STEP[move], row.state);
  // The ontology allows every remaining move; a mismatch means the two have drifted apart.
  if (to !== TARGET[move]) throw new ORPCError('SERVICE_UNAVAILABLE');
  if (move === 'reopen' && row.is_archived) throw new ORPCError('CLASSROOM_CLOSED');
  const updated = await db.query<AssignmentRow>(
    `update public.assignments as a set state = $2, state_changed_at = now(), updated_at = now()
      where a.id = $1::uuid returning ${ASSIGNMENT_COLUMNS}`,
    [assignmentId, to],
  );
  const changed = updated.rows[0];
  if (!changed) throw new ORPCError('FORBIDDEN');
  return toAssignment(changed);
}

function mover(move: Move) {
  return async (
    context: Context,
    input: AssignmentsCloseInput,
    signal: AbortSignal,
  ): Promise<Assignment> => {
    const { bondId, idempotencyKey, assignmentId } = input;
    const result = await command(context, signal, {
      verb: move,
      bondId,
      key: idempotencyKey,
      ref: { assignmentId },
      payload: { assignmentId },
      mutate: (client) => moveAssignment(client, assignmentId, move),
    });
    return Assignment.parse(result);
  };
}

/** learning.assignments.close, reopen and withdraw. */
export const closeAssignment = mover('close');
export const reopenAssignment = mover('reopen');
export const withdrawAssignment = mover('withdraw');

interface SubmissionRow {
  id: string;
  assignment_id: string;
  student_id: string;
  content: string | null;
  handed_in_at: Date;
  late: boolean;
}

const toHandedIn = (row: SubmissionRow): HandedIn => ({
  id: row.id,
  assignmentId: row.assignment_id,
  personId: row.student_id,
  content: row.content,
  // Valid from when it was handed in; the server's arrival time is kept in submitted_at.
  validFrom: row.handed_in_at.toISOString(),
  handedInAt: row.handed_in_at.toISOString(),
  late: row.late,
});

/**
 * The hand-in, judged against the assignment as it was when the work was handed in: work
 * handed in before a close (offline, say) is kept. A device time ahead of the server's clock
 * counts as now; one before the assignment existed counts as when it was set.
 */
export async function handIn(
  db: DbClient,
  accountId: string,
  input: { assignmentId: string; answer: string; handedInAt?: string },
  archived: boolean | undefined,
): Promise<HandedIn> {
  if (archived !== false) throw new ORPCError('SUBMISSIONS_CLOSED');
  const found = await db.query<{ open_at_hand_in: boolean; at: Date }>(
    `select h.at,
            (a.state = 'open' or (a.state = 'closed' and h.at < a.state_changed_at)) as open_at_hand_in
       from public.assignments a
       cross join lateral (
         select greatest(a.created_at,
                  least(coalesce($2::timestamptz, clock_timestamp()), clock_timestamp())) as at
       ) h
      where a.id = $1::uuid`,
    [input.assignmentId, input.handedInAt ?? null],
  );
  const assignment = found.rows[0];
  if (!assignment) throw new ORPCError('NOT_FOUND');
  if (!assignment.open_at_hand_in)
    throw new ORPCError('SUBMISSIONS_CLOSED');
  const inserted = await db.query<SubmissionRow>(
    `insert into public.submissions as s (assignment_id, student_id, content, handed_in_at)
     values ($1::uuid, $2::uuid, $3, $4)
     on conflict (assignment_id, student_id) do nothing
     returning s.id::text, s.assignment_id::text, s.student_id::text, s.content, s.handed_in_at,
       coalesce(s.handed_in_at > (select due_date from public.assignments where id = $1::uuid),
                false) as late`,
    [input.assignmentId, accountId, input.answer, assignment.at],
  );
  const row = inserted.rows[0];
  if (!row) throw new ORPCError('ALREADY_SUBMITTED');
  return toHandedIn(row);
}

/** learning.assignments.submit: a student hands in work, once. */
export async function submitWork(
  context: Context,
  input: AssignmentsSubmitInput,
  signal: AbortSignal,
): Promise<HandedIn> {
  const { bondId, idempotencyKey, ...fields } = input;
  const facts: ClassroomFacts = {};
  const result = await command(context, signal, {
    verb: 'submit',
    bondId,
    key: idempotencyKey,
    ref: { assignmentId: fields.assignmentId },
    facts,
    payload: fields,
    mutate: (client) => handIn(client, context.identity.accountId, fields, facts.archived),
  });
  return HandedIn.parse(result);
}

interface ViewRow extends AssignmentRow {
  submission_id: string | null;
  handed_in_at: Date | null;
  late: boolean | null;
  mark: number | null;
}

/** The caller's own work rides along only when they act as a student ($2 is their account). */
function viewQuery(student: boolean, where: string) {
  const mine = student
    ? `s.id::text as submission_id,
       coalesce(s.handed_in_at, s.submitted_at) as handed_in_at,
       coalesce(coalesce(s.handed_in_at, s.submitted_at) > a.due_date, false) as late,
       (select g.marks::float8 from public.student_grades g
         where g.assignment_id = a.id::text and g.student_id = $2::uuid and g.deleted_at is null
           and g.publication_state = 'published'
         order by g.graded_at desc limit 1) as mark`
    : `null::text as submission_id, null::timestamptz as handed_in_at, null::boolean as late,
       null::float8 as mark`;
  const join = student
    ? 'left join public.submissions s on s.assignment_id = a.id and s.student_id = $2::uuid'
    : '';
  return `select ${ASSIGNMENT_COLUMNS}, ${mine} from public.assignments a ${join} where ${where}`;
}

const toView = (row: ViewRow): AssignmentView => ({
  assignment: toAssignment(row),
  mine:
    row.submission_id && row.handed_in_at
      ? {
          submissionId: row.submission_id,
          handedInAt: row.handed_in_at.toISOString(),
          late: row.late ?? false,
          mark: row.mark === null ? null : decimal(row.mark),
        }
      : null,
});

/** learning.assignments.list: a classroom's assignments, newest first. */
// Cursors carry milliseconds and Postgres keeps microseconds, so the order and the cursor both
// compare at milliseconds; otherwise two rows written in one millisecond could be skipped.
export async function listAssignments(
  context: Context,
  input: AssignmentsListInput,
  signal: AbortSignal,
): Promise<AssignmentViewPage> {
  const after = decodeCursor(input.cursor);
  const limit = input.limit ?? PAGE;
  return query(context, signal, {
    verb: 'list',
    bondId: input.bondId,
    ref: { classroomId: input.classroomId },
    read: async (db, scope) => {
      const student = scope.capacity === 'student';
      // $2 is the student's account, used only by their own-work columns.
      const values: unknown[] = [input.classroomId, ...(student ? [scope.identity.accountId] : [])];
      const where = ['a.classroom_id = $1::uuid'];
      // A student never sees a withdrawn assignment.
      if (student) where.push(`a.state <> 'ended'`);
      if (input.state) {
        values.push(input.state);
        where.push(`a.state = $${values.length}`);
      }
      if (after) {
        values.push(after[0], after[1]);
        where.push(
          `(date_trunc('milliseconds', a.created_at), a.id) < ($${values.length - 1}::timestamptz, $${values.length}::uuid)`,
        );
      }
      values.push(limit + 1);
      const rows = await db.query<ViewRow>(
        `${viewQuery(student, where.join(' and '))}
         order by date_trunc('milliseconds', a.created_at) desc, a.id desc limit $${values.length}`,
        values,
      );
      const page = rows.rows.slice(0, limit);
      const last = page.at(-1);
      return {
        items: page.map(toView),
        nextCursor:
          rows.rows.length > limit && last ? encodeCursor(last.created_at, last.id) : null,
      };
    },
  });
}

/** learning.assignments.get: one assignment, with the caller's own work if they are a student. */
export async function getAssignment(
  context: Context,
  input: AssignmentsGetInput,
  signal: AbortSignal,
): Promise<AssignmentView> {
  return query(context, signal, {
    verb: 'get',
    bondId: input.bondId,
    ref: { assignmentId: input.assignmentId },
    read: async (db, scope) => {
      const student = scope.capacity === 'student';
      const rows = await db.query<ViewRow>(
        viewQuery(student, `a.id = $1::uuid${student ? ` and a.state <> 'ended'` : ''}`),
        [input.assignmentId, ...(student ? [scope.identity.accountId] : [])],
      );
      const row = rows.rows[0];
      if (!row) throw new ORPCError('NOT_FOUND');
      return AssignmentView.parse(toView(row));
    },
  });
}

/** learning.assignments.submissions: the work handed in, and who has not handed in. */
export async function listSubmissions(
  context: Context,
  input: AssignmentsSubmissionsInput,
  signal: AbortSignal,
): Promise<SubmissionsPage> {
  const after = decodeCursor(input.cursor);
  const limit = input.limit ?? PAGE;
  return query(context, signal, {
    verb: 'submissions',
    bondId: input.bondId,
    ref: { assignmentId: input.assignmentId },
    read: async (db) => {
      const values: unknown[] = [input.assignmentId];
      let page = '';
      if (after) {
        values.push(after[0], after[1]);
        page = "and (date_trunc('milliseconds', s.submitted_at), s.id) < ($2::timestamptz, $3::uuid)";
      }
      values.push(limit + 1);
      const rows = await db.query<
        SubmissionRow & { submitted_at: Date; full_name: string | null }
      >(
        `select s.id::text, s.assignment_id::text, s.student_id::text, s.content,
                coalesce(s.handed_in_at, s.submitted_at) as handed_in_at, s.submitted_at,
                coalesce(coalesce(s.handed_in_at, s.submitted_at) > a.due_date, false) as late,
                cs.full_name
           from public.submissions s
           join public.assignments a on a.id = s.assignment_id
           left join public.classroom_students cs
             on cs.classroom_id = a.classroom_id and cs.student_id = s.student_id
          where s.assignment_id = $1::uuid ${page}
          order by date_trunc('milliseconds', s.submitted_at) desc, s.id desc
          limit $${values.length}`,
        values,
      );
      const missing = await db.query<{ student_id: string | null; full_name: string | null }>(
        `select cs.student_id::text, cs.full_name
           from public.assignments a
           join public.classroom_students cs on cs.classroom_id = a.classroom_id
          where a.id = $1::uuid and cs.status = 'active'
            and not exists (select 1 from public.submissions s
                             where s.assignment_id = a.id and s.student_id = cs.student_id)
          order by cs.roll_number nulls last, cs.full_name`,
        [input.assignmentId],
      );
      const items = rows.rows.slice(0, limit);
      const last = items.at(-1);
      return {
        items: items.map((row) => ({
          submission: toHandedIn(row),
          student: { personId: row.student_id, fullName: row.full_name },
        })),
        nextCursor:
          rows.rows.length > limit && last ? encodeCursor(last.submitted_at, last.id) : null,
        notHandedIn: missing.rows.map((m) => ({ personId: m.student_id, fullName: m.full_name })),
      };
    },
  });
}

/**
 * learning.assignments.upcoming: open assignments due from now across the caller's classrooms
 * in the bond's circle, soonest first, with the caller's own work.
 */
export async function upcomingAssignments(
  context: Context,
  input: AssignmentsUpcomingInput,
  signal: AbortSignal,
): Promise<Upcoming> {
  return circleQuery(context, signal, {
    capability: capabilityName('upcoming'),
    bondId: input.bondId,
    read: async (db, classrooms, scope) => {
      if (classrooms.length === 0) return { items: [] };
      const names = new Map(classrooms.map((c) => [c.id, c.name]));
      const rows = await db.query<ViewRow>(
        `${viewQuery(
          true,
          `a.classroom_id = any($1::uuid[]) and a.state = 'open' and a.due_date >= clock_timestamp()`,
        )}
         order by a.due_date, a.id limit $3`,
        [[...names.keys()], scope.identity.accountId, input.limit ?? 6],
      );
      return {
        items: rows.rows.map((row) => ({
          ...toView(row),
          classroomName: names.get(row.classroom_id) ?? '',
        })),
      };
    },
  });
}

/**
 * learning.assignments.handedIn: the work the caller handed in across their classrooms in the
 * bond's circle, or in one of them, newest first, with any published mark.
 */
export async function handedInAssignments(
  context: Context,
  input: AssignmentsHandedInInput,
  signal: AbortSignal,
): Promise<AssignmentAcrossPage> {
  const after = decodeCursor(input.cursor);
  const limit = input.limit ?? PAGE;
  return circleQuery(context, signal, {
    capability: capabilityName('handedIn'),
    bondId: input.bondId,
    read: async (db, classrooms, scope) => {
      const names = new Map(
        classrooms
          .filter((c) => !input.classroomId || c.id === input.classroomId)
          .map((c) => [c.id, c.name]),
      );
      if (names.size === 0) return { items: [], nextCursor: null };
      const handedAt = 'coalesce(s.handed_in_at, s.submitted_at)';
      const values: unknown[] = [[...names.keys()], scope.identity.accountId];
      const where = ['a.classroom_id = any($1::uuid[])', `a.state <> 'ended'`, 's.id is not null'];
      if (after) {
        values.push(after[0], after[1]);
        const at = values.length - 1;
        where.push(
          `(date_trunc('milliseconds', ${handedAt}), s.id) < ($${at}::timestamptz, $${at + 1}::uuid)`,
        );
      }
      values.push(limit + 1);
      const rows = await db.query<ViewRow>(
        `${viewQuery(true, where.join(' and '))}
         order by date_trunc('milliseconds', ${handedAt}) desc, s.id desc
         limit $${values.length}`,
        values,
      );
      const page = rows.rows.slice(0, limit);
      const last = page.at(-1);
      return {
        items: page.map((row) => ({
          ...toView(row),
          classroomName: names.get(row.classroom_id) ?? '',
        })),
        nextCursor:
          rows.rows.length > limit && last?.submission_id && last.handed_in_at
            ? encodeCursor(last.handed_in_at, last.submission_id)
            : null,
      };
    },
  });
}
