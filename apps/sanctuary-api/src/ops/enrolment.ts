// ops.enrolment, who is in which grade class. Spec: ontology/api/ops/enrolment.tsp. Card:
// docs/architecture/domains/ops/enrolment.md. The principal places each student in one grade
// class of a cycle and assigns the class's teachers. Both are bonds whose circle is the grade
// class, kept in student_grade_class_enrollments and grade_class_teacher_assignments; the roll
// (attendance.ts) reads them. Every read and change runs as the account under RLS, through the
// principal's school bond; whether the student or teacher belongs to the school, and the
// school's today, come from the service read of the decision, since RLS shows a principal
// neither other people's bonds nor the school row.
import { ORPCError } from '@orpc/server';
import {
  ClassMembers,
  type EnrolmentAssignTeacherInput,
  type EnrolmentClassMembersInput,
  type EnrolmentEndAssignmentInput,
  type EnrolmentEndPlacementInput,
  type EnrolmentMoveInput,
  type EnrolmentPlaceInput,
  type EnrolmentUnplacedInput,
  Placement,
  TeacherAssignment,
  Unplaced,
} from '@repo/core/api/v1/generated/ops.enrolment';
import type { DbClient } from '../core/dbPort';
import type { Capability } from '../security/security';
import { type Context, opsArea, readSchoolDate } from './school';

const { schoolCapability, schoolCommand, schoolQuery } = opsArea('enrolment');

/** What the service read of the decision found. */
interface Facts {
  today?: string;
  /** Whether the person named holds an active bond in the school, in the capacity asked. */
  belongs?: boolean;
  /** Whether the subject named is one of the school's active subjects. */
  subjectKnown?: boolean;
}

type ServiceDb = Parameters<Capability['resolveResource']>[0];

async function holdsBond(db: ServiceDb, schoolId: string, personId: string, capacity: string) {
  const row = await db.query(
    `select 1 from public.bonds
      where user_id::text = $1 and entity_type = 'SCHOOL' and entity_id = $2
        and capacity = $3 and status = 'active'
      limit 1`,
    [personId, schoolId, capacity],
  );
  return row.rows.length > 0;
}

function withFacts(
  verb: string,
  facts: Facts,
  person?: { id: string; capacity: 'student' | 'teacher' },
  subjectId?: string,
) {
  return schoolCapability(verb, async (db, schoolId) => {
    facts.today = await readSchoolDate(db, schoolId);
    if (person) facts.belongs = await holdsBond(db, schoolId, person.id, person.capacity);
    if (subjectId)
      facts.subjectKnown =
        (
          await db.query(
            'select 1 from public.academic_subjects where id::text = $1 and school_id::text = $2 and is_active',
            [subjectId, schoolId],
          )
        ).rows.length > 0;
  });
}

function today(facts: Facts): string {
  if (!facts.today) throw new ORPCError('SERVICE_UNAVAILABLE');
  return facts.today;
}

/** The names of the school's people in one capacity, through the leaders-only reader. */
async function names(db: DbClient, schoolId: string, capacity: 'student' | 'teacher') {
  const rows = await db.query<{ person_id: string; display_name: string; active: boolean }>(
    'select person_id::text, display_name, active from public.school_people($1::uuid, $2)',
    [schoolId, capacity],
  );
  return new Map(rows.rows.map((r) => [r.person_id, r]));
}

interface ClassRow {
  id: string;
  name: string;
  academic_cycle_id: string;
  status: string;
  ends_on: string;
}

/** A grade class of the school with its cycle's last day; NOT_FOUND when RLS or the school hide it. */
async function readClass(db: DbClient, schoolId: string, gradeClassId: string): Promise<ClassRow> {
  const row = (
    await db.query<ClassRow>(
      `select c.id::text, c.name, c.academic_cycle_id::text, c.status,
              to_char(y.end_date, 'YYYY-MM-DD') as ends_on
         from public.grade_classes c
         join public.academic_cycles y on y.id = c.academic_cycle_id
        where c.id = $1::uuid and c.school_id::text = $2`,
      [gradeClassId, schoolId],
    )
  ).rows[0];
  if (!row) throw new ORPCError('NOT_FOUND');
  return row;
}

/** A class takes new places and teachers only while it is open and its cycle is not over. */
function open(row: ClassRow, on: string) {
  if (row.status === 'archived') throw new ORPCError('CLASS_CLOSED');
  if (row.ends_on < on) throw new ORPCError('CYCLE_OVER');
}

/** The instant a new place or assignment starts: now, or the cycle's first moment if it is still to come. */
const STARTS = `greatest(now(), (select y.starts_at from public.academic_cycles y where y.id = $1::uuid))`;

/** Whether a unique index of the table refused the write. */
const isUnique = (error: unknown, constraint: string) =>
  typeof error === 'object' &&
  error !== null &&
  (error as { code?: string }).code === '23505' &&
  (error as { constraint?: string }).constraint === constraint;

/**
 * Runs a write that a unique index may refuse (two principals at once), inside a savepoint so
 * the command's own transaction survives, and turns that refusal into the declared error.
 */
async function unique<T>(client: DbClient, constraint: string, code: string, write: () => Promise<T>) {
  await client.query('savepoint enrolment_write');
  try {
    const value = await write();
    await client.query('release savepoint enrolment_write');
    return value;
  } catch (error) {
    await client.query('rollback to savepoint enrolment_write');
    if (isUnique(error, constraint)) throw new ORPCError(code);
    throw error;
  }
}

interface PlaceRow {
  id: string;
  student_id: string;
  grade_class_id: string;
  academic_cycle_id: string;
  status: string;
  effective_from: Date;
  effective_to: Date | null;
}

const PLACE_SELECT = `select e.id::text, e.student_id::text, e.grade_class_id::text,
    e.academic_cycle_id::text, e.status, e.effective_from, e.effective_to
  from public.student_grade_class_enrollments e`;

/** Active until it is withdrawn or completed, or its end has passed. */
const stateOf = (status: string, to: Date | null) =>
  status === 'active' && (to === null || to.getTime() > Date.now()) ? 'active' : 'ended';

function toPlacement(row: PlaceRow, name: string): Placement {
  return Placement.parse({
    id: row.id,
    personId: row.student_id,
    circleId: row.grade_class_id,
    capacity: 'student',
    state: stateOf(row.status, row.effective_to),
    validFrom: row.effective_from.toISOString(),
    displayName: name,
    academicCycleId: row.academic_cycle_id,
    validTo: row.effective_to?.toISOString() ?? null,
  });
}

interface AssignmentRow {
  id: string;
  teacher_id: string;
  grade_class_id: string;
  academic_cycle_id: string;
  role: string;
  subject_id: string | null;
  status: string;
  effective_from: Date;
  effective_to: Date | null;
}

const ASSIGNMENT_SELECT = `select a.id::text, a.teacher_id::text, a.grade_class_id::text,
    a.academic_cycle_id::text, a.role, a.subject_id::text, a.status, a.effective_from, a.effective_to
  from public.grade_class_teacher_assignments a`;

function toAssignment(row: AssignmentRow, name: string): TeacherAssignment {
  return TeacherAssignment.parse({
    id: row.id,
    personId: row.teacher_id,
    circleId: row.grade_class_id,
    capacity: 'teacher',
    state: stateOf(row.status, row.effective_to),
    validFrom: row.effective_from.toISOString(),
    displayName: name,
    academicCycleId: row.academic_cycle_id,
    role: row.role,
    subjectId: row.subject_id,
    validTo: row.effective_to?.toISOString() ?? null,
  });
}

async function onePlacement(db: DbClient, schoolId: string, id: string) {
  const row = (await db.query<PlaceRow>(`${PLACE_SELECT} where e.id = $1::uuid and e.school_id::text = $2`, [id, schoolId]))
    .rows[0];
  if (!row) throw new ORPCError('NOT_FOUND');
  return row;
}

async function placementView(db: DbClient, schoolId: string, id: string) {
  const row = await onePlacement(db, schoolId, id);
  return toPlacement(row, (await names(db, schoolId, 'student')).get(row.student_id)?.display_name ?? 'Student');
}

async function oneAssignment(db: DbClient, schoolId: string, id: string) {
  const row = (
    await db.query<AssignmentRow>(
      `${ASSIGNMENT_SELECT} join public.grade_classes c on c.id = a.grade_class_id
        where a.id = $1::uuid and c.school_id::text = $2`,
      [id, schoolId],
    )
  ).rows[0];
  if (!row) throw new ORPCError('NOT_FOUND');
  return row;
}

async function assignmentView(db: DbClient, schoolId: string, id: string) {
  const row = await oneAssignment(db, schoolId, id);
  return toAssignment(row, (await names(db, schoolId, 'teacher')).get(row.teacher_id)?.display_name ?? 'Teacher');
}

/** ops.enrolment.classMembers: a grade class's students and teachers. */
export function classMembers(context: Context, input: EnrolmentClassMembersInput, signal: AbortSignal) {
  return schoolQuery(context, signal, 'classMembers', input.bondId, async (db, scope) => {
    const gradeClass = await readClass(db, scope.entityId, input.gradeClassId);
    const held = (t: string) =>
      input.ended ? '' : ` and ${t}.status = 'active' and (${t}.effective_to is null or ${t}.effective_to > now())`;
    const places = await db.query<PlaceRow>(
      `${PLACE_SELECT} where e.grade_class_id = $1::uuid${held('e')}
       order by e.effective_from, e.id`,
      [input.gradeClassId],
    );
    const assignments = await db.query<AssignmentRow>(
      `${ASSIGNMENT_SELECT} where a.grade_class_id = $1::uuid${held('a')}
       order by a.effective_from, a.id`,
      [input.gradeClassId],
    );
    const students = await names(db, scope.entityId, 'student');
    const teachers = await names(db, scope.entityId, 'teacher');
    const byName = <T extends { displayName: string; id: string }>(a: T, b: T) =>
      a.displayName.localeCompare(b.displayName) || a.id.localeCompare(b.id);
    return ClassMembers.parse({
      gradeClassId: gradeClass.id,
      name: gradeClass.name,
      academicCycleId: gradeClass.academic_cycle_id,
      students: places.rows
        .map((r) => toPlacement(r, students.get(r.student_id)?.display_name ?? 'Student'))
        .sort(byName),
      teachers: assignments.rows
        .map((r) => toAssignment(r, teachers.get(r.teacher_id)?.display_name ?? 'Teacher'))
        .sort(byName),
    });
  });
}

/** ops.enrolment.unplaced: the school's students with no place in a class of the cycle. */
export function unplaced(context: Context, input: EnrolmentUnplacedInput, signal: AbortSignal) {
  return schoolQuery(context, signal, 'unplaced', input.bondId, async (db, scope) => {
    const cycle = await db.query('select 1 from public.academic_cycles where id = $1::uuid and school_id::text = $2', [
      input.cycleId,
      scope.entityId,
    ]);
    if (cycle.rows.length === 0) throw new ORPCError('NOT_FOUND');
    const placed = await db.query<{ student_id: string }>(
      `select distinct student_id::text from public.student_grade_class_enrollments
        where academic_cycle_id = $1::uuid and status = 'active' and is_primary
          and (effective_to is null or effective_to > now())`,
      [input.cycleId],
    );
    const taken = new Set(placed.rows.map((r) => r.student_id));
    const items = [...(await names(db, scope.entityId, 'student')).values()]
      .filter((p) => p.active && !taken.has(p.person_id))
      .map((p) => ({ personId: p.person_id, displayName: p.display_name }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName) || a.personId.localeCompare(b.personId));
    return Unplaced.parse({ academicCycleId: input.cycleId, items });
  });
}

/** A new place for a student in an open class; the one-place-per-cycle index keeps a race out. */
async function insertPlace(
  client: DbClient,
  schoolId: string,
  gradeClass: ClassRow,
  studentId: string,
  accountId: string,
) {
  const held = await client.query(
    `select 1 from public.student_grade_class_enrollments
      where student_id = $1::uuid and academic_cycle_id = $2::uuid and status = 'active' and is_primary
        and (effective_to is null or effective_to > now())`,
    [studentId, gradeClass.academic_cycle_id],
  );
  if (held.rows.length > 0) throw new ORPCError('ALREADY_PLACED');
  return unique(client, 'student_grade_class_enrollments_one_place', 'ALREADY_PLACED', async () => {
    const row = await client.query<{ id: string }>(
      `insert into public.student_grade_class_enrollments
         (school_id, academic_cycle_id, grade_class_id, student_id, effective_from, created_by)
       values ($2::uuid, $1::uuid, $3::uuid, $4::uuid, ${STARTS}, $5::uuid)
       returning id::text`,
      [gradeClass.academic_cycle_id, schoolId, gradeClass.id, studentId, accountId],
    );
    const id = row.rows[0]?.id;
    if (!id) throw new ORPCError('SERVICE_UNAVAILABLE');
    return id;
  });
}

/** ops.enrolment.place: the principal places a student in a grade class. */
export function place(context: Context, input: EnrolmentPlaceInput, signal: AbortSignal) {
  const facts: Facts = {};
  const { gradeClassId, studentId } = input;
  return schoolCommand(
    context,
    signal,
    'place',
    input,
    { gradeClassId, studentId },
    (value) => Placement.parse(value),
    async (client, scope) => {
      const gradeClass = await readClass(client, scope.entityId, gradeClassId);
      if (!facts.belongs) throw new ORPCError('NOT_A_STUDENT');
      open(gradeClass, today(facts));
      const id = await insertPlace(client, scope.entityId, gradeClass, studentId, scope.identity.accountId);
      return placementView(client, scope.entityId, id);
    },
    withFacts('place', facts, { id: studentId, capacity: 'student' }),
  );
}

/**
 * Ends a place from now (or from its start, if it has not begun), keeping the row. The status
 * guard in the update keeps two ends from both passing.
 */
async function endPlace(client: DbClient, id: string) {
  const done = await client.query(
    `update public.student_grade_class_enrollments
        set status = 'withdrawn', effective_to = greatest(now(), effective_from), updated_at = now()
      where id = $1::uuid and status = 'active' and (effective_to is null or effective_to > now())`,
    [id],
  );
  if (done.rowCount === 0) throw new ORPCError('ALREADY_ENDED');
}

/** ops.enrolment.move: a student moves to another class of the same cycle. */
export function move(context: Context, input: EnrolmentMoveInput, signal: AbortSignal) {
  const facts: Facts = {};
  const { placementId, gradeClassId } = input;
  return schoolCommand(
    context,
    signal,
    'move',
    input,
    { placementId, gradeClassId },
    (value) => Placement.parse(value),
    async (client, scope) => {
      const current = await onePlacement(client, scope.entityId, placementId);
      if (stateOf(current.status, current.effective_to) === 'ended') throw new ORPCError('ALREADY_ENDED');
      const target = await readClass(client, scope.entityId, gradeClassId);
      if (target.academic_cycle_id !== current.academic_cycle_id) throw new ORPCError('SAME_CYCLE_ONLY');
      if (target.id === current.grade_class_id) throw new ORPCError('ALREADY_PLACED');
      open(target, today(facts));
      await endPlace(client, placementId);
      const id = await insertPlace(client, scope.entityId, target, current.student_id, scope.identity.accountId);
      return placementView(client, scope.entityId, id);
    },
    withFacts('move', facts),
  );
}

/** ops.enrolment.endPlacement: a student's place ends; its history is kept. */
export function endPlacement(context: Context, input: EnrolmentEndPlacementInput, signal: AbortSignal) {
  const { placementId } = input;
  return schoolCommand(
    context,
    signal,
    'endPlacement',
    input,
    { placementId },
    (value) => Placement.parse(value),
    async (client, scope) => {
      await onePlacement(client, scope.entityId, placementId);
      await endPlace(client, placementId);
      return placementView(client, scope.entityId, placementId);
    },
  );
}

/** ops.enrolment.assignTeacher: the principal assigns a teacher to a grade class. */
export function assignTeacher(context: Context, input: EnrolmentAssignTeacherInput, signal: AbortSignal) {
  const facts: Facts = {};
  const { gradeClassId, teacherId, role } = input;
  const subjectId = input.subjectId ?? null;
  return schoolCommand(
    context,
    signal,
    'assignTeacher',
    input,
    { gradeClassId, teacherId, role, subjectId },
    (value) => TeacherAssignment.parse(value),
    async (client, scope) => {
      const gradeClass = await readClass(client, scope.entityId, gradeClassId);
      if (!facts.belongs) throw new ORPCError('NOT_A_TEACHER');
      if ((role === 'subject') !== (subjectId !== null)) throw new ORPCError('SUBJECT_ROLE');
      if (subjectId !== null && !facts.subjectKnown) throw new ORPCError('SUBJECT_ROLE');
      open(gradeClass, today(facts));
      const live = `status = 'active' and (effective_to is null or effective_to > now())`;
      const same = await client.query(
        `select 1 from public.grade_class_teacher_assignments
          where grade_class_id = $1::uuid and teacher_id = $2::uuid and role = $3
            and subject_id is not distinct from $4::uuid and ${live}`,
        [gradeClassId, teacherId, role, subjectId],
      );
      if (same.rows.length > 0) throw new ORPCError('ALREADY_ASSIGNED');
      if (role === 'homeroom') {
        const taken = await client.query(
          `select 1 from public.grade_class_teacher_assignments
            where grade_class_id = $1::uuid and role = 'homeroom' and ${live}`,
          [gradeClassId],
        );
        if (taken.rows.length > 0) throw new ORPCError('HOMEROOM_TAKEN');
      }
      const id = await unique(client, 'grade_class_teacher_assignments_one_homeroom', 'HOMEROOM_TAKEN', async () => {
        const row = await client.query<{ id: string }>(
          `insert into public.grade_class_teacher_assignments
             (grade_class_id, academic_cycle_id, teacher_id, subject_id, role, effective_from, created_by)
           values ($2::uuid, $1::uuid, $3::uuid, $4::uuid, $5, ${STARTS}, $6::uuid)
           returning id::text`,
          [gradeClass.academic_cycle_id, gradeClassId, teacherId, subjectId, role, scope.identity.accountId],
        );
        return row.rows[0]?.id;
      });
      if (!id) throw new ORPCError('SERVICE_UNAVAILABLE');
      return assignmentView(client, scope.entityId, id);
    },
    withFacts('assignTeacher', facts, { id: teacherId, capacity: 'teacher' }, subjectId ?? undefined),
  );
}

/** ops.enrolment.endAssignment: a teacher's assignment ends; its history is kept. */
export function endAssignment(context: Context, input: EnrolmentEndAssignmentInput, signal: AbortSignal) {
  const { assignmentId } = input;
  return schoolCommand(
    context,
    signal,
    'endAssignment',
    input,
    { assignmentId },
    (value) => TeacherAssignment.parse(value),
    async (client, scope) => {
      await oneAssignment(client, scope.entityId, assignmentId);
      const done = await client.query(
        `update public.grade_class_teacher_assignments
            set status = 'ended', effective_to = greatest(now(), effective_from), updated_at = now()
          where id = $1::uuid and status = 'active' and (effective_to is null or effective_to > now())`,
        [assignmentId],
      );
      if (done.rowCount === 0) throw new ORPCError('ALREADY_ENDED');
      return assignmentView(client, scope.entityId, assignmentId);
    },
  );
}
