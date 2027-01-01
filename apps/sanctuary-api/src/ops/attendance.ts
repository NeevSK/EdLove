// ops.attendance, the daily roll, written top down and carried all the way through. Spec:
// ontology/api/ops/attendance.tsp. Card: docs/architecture/domains/ops/attendance.md.
// Before 6 Nov the roll lived twice: old handlers upserted public.attendance by classroom, and a
// contract for the grade-class roll (daily_attendance) that no server answered. Here the roll is
// daily_attendance alone, every read and change runs as the account under RLS (migration
// 20270101270000), and a changed mark keeps what it was in daily_attendance_changes.
import { ORPCError } from '@orpc/server';
import {
  type AttendanceCorrectMarkInput,
  type AttendanceHistoryInput,
  type AttendanceMarkRollInput,
  type AttendanceMineInput,
  type AttendanceMyClassesInput,
  AttendanceReport,
  type AttendanceReportInput,
  type AttendanceRollInput,
  type AttendanceSchoolDayInput,
  type AttendanceStatus,
  type MarkChange,
  MarkRecord,
  MarkRecords,
  Roll,
  RollClass,
  SchoolDay,
} from '@repo/core/api/v1/generated/ops.attendance';
import { decodeCursor, encodeCursor } from '../core/cursor';
import type { DbClient } from '../core/dbPort';
import type { ActiveScope, Capability } from '../security/security';
import { type Context, opsArea } from './school';

const { schoolCapability, schoolCommand, schoolQuery } = opsArea('attendance');

const PAGE = 50;
/** A roll may be taken for today or the seven days before; older marks change one at a time. */
const ROLL_WINDOW_DAYS = 7;
const MAX_RANGE_DAYS = 366;

type Db = Parameters<Capability['resolveResource']>[0];

interface GradeClassFacts {
  id: string;
  name: string;
  academicCycleId: string;
  cycleStart: string;
  cycleEnd: string;
  assigned: boolean;
}

/** What the service read found, for the command or query to decide on after the policy. */
interface Facts {
  today?: string;
  gradeClass?: GradeClassFacts | null;
}

const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;

async function readToday(db: Db, schoolId: string) {
  const row = (
    await db.query<{ day: string }>(
      `select to_char((now() at time zone s.timezone)::date, 'YYYY-MM-DD') as day
         from public.schools s where s.id::text = $1`,
      [schoolId],
    )
  ).rows[0];
  return row?.day;
}

/** A grade class of the bond's school, and whether the caller teaches it now. */
async function readGradeClass(db: Db, schoolId: string, gradeClassId: string, accountId: string) {
  const row = (
    await db.query<{
      id: string;
      name: string;
      academic_cycle_id: string;
      cycle_start: string;
      cycle_end: string;
      assigned: boolean;
    }>(
      `select c.id::text, c.name, c.academic_cycle_id::text,
              to_char(y.start_date, 'YYYY-MM-DD') as cycle_start,
              to_char(y.end_date, 'YYYY-MM-DD') as cycle_end,
              exists (
                select 1 from public.grade_class_teacher_assignments a
                 where a.grade_class_id = c.id and a.teacher_id = $3::uuid and a.status = 'active'
                   and a.effective_from <= now()
                   and (a.effective_to is null or a.effective_to >= now())
              ) as assigned
         from public.grade_classes c
         join public.academic_cycles y on y.id = c.academic_cycle_id
        where c.id = $1::uuid and c.school_id::text = $2`,
      [gradeClassId, schoolId, accountId],
    )
  ).rows[0];
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    academicCycleId: row.academic_cycle_id,
    cycleStart: row.cycle_start,
    cycleEnd: row.cycle_end,
    assigned: row.assigned,
  };
}

/** The school's today and, when named, the grade class, read with the decision. */
function classCapability(verb: string, facts: Facts, gradeClassId?: string) {
  return schoolCapability(verb, async (db, schoolId, scope) => {
    facts.today = await readToday(db, schoolId);
    if (gradeClassId)
      facts.gradeClass = await readGradeClass(db, schoolId, gradeClassId, scope.identity.accountId);
  });
}

function today(facts: Facts): string {
  if (!facts.today) throw new ORPCError('SERVICE_UNAVAILABLE');
  return facts.today;
}

/** The class, if it is in the school and the caller may take its roll. */
function ownClass(facts: Facts, scope: ActiveScope): GradeClassFacts {
  const gradeClass = facts.gradeClass;
  if (!gradeClass) throw new ORPCError('NOT_FOUND');
  if (scope.capacity !== 'principal' && !gradeClass.assigned)
    throw new ORPCError('NOT_YOUR_CLASS');
  return gradeClass;
}

function inCycle(gradeClass: GradeClassFacts, day: string) {
  if (day < gradeClass.cycleStart || day > gradeClass.cycleEnd)
    throw new ORPCError('OUTSIDE_CYCLE');
}

function range(from: string | undefined, to: string | undefined) {
  if (from && to && (from > to || dayNumber(to) - dayNumber(from) >= MAX_RANGE_DAYS))
    throw new ORPCError('BAD_RANGE');
}

interface RollStudent {
  grade_class_id: string;
  student_id: string;
  display_name: string;
}

async function rollStudents(
  db: DbClient,
  schoolId: string,
  gradeClassId: string | null,
  from: string,
  to: string,
) {
  return (
    await db.query<RollStudent>(
      `select grade_class_id::text, student_id::text, display_name
         from public.roll_students($1::uuid, $2::uuid, $3::date, $4::date)
        order by display_name, student_id`,
      [schoolId, gradeClassId, from, to],
    )
  ).rows;
}

interface MarkRow {
  id: string;
  student_id: string;
  grade_class_id: string;
  grade_class_name: string;
  on_date: string;
  status: AttendanceStatus;
  note: string | null;
  recorded_by: string;
  updated_at: Date;
}

const MARK_SELECT = `select d.id::text, d.student_id::text, d.grade_class_id::text,
    coalesce(c.name, '') as grade_class_name, to_char(d.attendance_date, 'YYYY-MM-DD') as on_date,
    d.status, d.note, d.recorded_by::text, d.updated_at
  from public.daily_attendance d
  left join public.grade_classes c on c.id = d.grade_class_id`;

async function readRoll(
  db: DbClient,
  schoolId: string,
  gradeClass: GradeClassFacts,
  day: string,
): Promise<Roll> {
  const students = await rollStudents(db, schoolId, gradeClass.id, day, day);
  const marks = await db.query<MarkRow>(
    `${MARK_SELECT} where d.grade_class_id = $1::uuid and d.attendance_date = $2::date`,
    [gradeClass.id, day],
  );
  const byStudent = new Map(marks.rows.map((m) => [m.student_id, m]));
  const entries = students.map((s) => {
    const mark = byStudent.get(s.student_id);
    return {
      studentId: s.student_id,
      displayName: s.display_name,
      markId: mark?.id ?? null,
      mark: mark?.status ?? null,
      remark: mark?.note ?? null,
      markedAt: mark?.updated_at.toISOString() ?? null,
    };
  });
  const marked = entries.filter((e) => e.mark !== null).length;
  return Roll.parse({
    gradeClassId: gradeClass.id,
    name: gradeClass.name,
    onDate: day,
    students: entries,
    marked,
    unmarked: entries.length - marked,
  });
}

interface ChangeRow {
  id: string;
  daily_attendance_id: string;
  from_status: AttendanceStatus;
  to_status: AttendanceStatus;
  reason: string | null;
  changed_by: string;
  changed_at: Date;
}

/** Marks with their changes, oldest change first. The changes are read as the marks are: under RLS. */
async function withChanges(db: DbClient, rows: MarkRow[]): Promise<MarkRecord[]> {
  const changes = rows.length
    ? await db.query<ChangeRow>(
        `select id::text, daily_attendance_id::text, from_status, to_status, reason,
                changed_by::text, changed_at
           from public.daily_attendance_changes
          where daily_attendance_id = any($1::uuid[])
          order by changed_at, id`,
        [rows.map((r) => r.id)],
      )
    : { rows: [] as ChangeRow[] };
  const byMark = new Map<string, MarkChange[]>();
  for (const c of changes.rows) {
    const list = byMark.get(c.daily_attendance_id) ?? [];
    list.push({
      id: c.id,
      attendanceId: c.daily_attendance_id,
      fromMark: c.from_status,
      mark: c.to_status,
      reason: c.reason,
      recordedById: c.changed_by,
      validFrom: c.changed_at.toISOString(),
    });
    byMark.set(c.daily_attendance_id, list);
  }
  return rows.map((r) =>
    MarkRecord.parse({
      id: r.id,
      studentId: r.student_id,
      gradeClassId: r.grade_class_id,
      onDate: r.on_date,
      mark: r.status,
      remark: r.note,
      recordedById: r.recorded_by,
      validFrom: r.updated_at.toISOString(),
      gradeClassName: r.grade_class_name,
      changes: byMark.get(r.id) ?? [],
    }),
  );
}

/** ops.attendance.myClasses: the grade classes the caller may take the roll for today. */
export function myClasses(context: Context, input: AttendanceMyClassesInput, signal: AbortSignal) {
  const facts: Facts = {};
  return schoolQuery(
    context,
    signal,
    'myClasses',
    input.bondId,
    async (db, scope) => {
      const day = today(facts);
      const principal = scope.capacity === 'principal';
      // A principal sees every standing class of the school; a teacher the classes they are
      // assigned to now. Both read grade_classes under RLS, as members of the school.
      const rows = await db.query<{
        id: string;
        name: string;
        academic_cycle_id: string;
        role: string | null;
      }>(
        `select c.id::text, c.name, c.academic_cycle_id::text, a.role
           from public.grade_classes c
           join public.academic_cycles y on y.id = c.academic_cycle_id
           left join lateral (
             select min(t.role) as role from public.grade_class_teacher_assignments t
              where t.grade_class_id = c.id and t.teacher_id = $2::uuid and t.status = 'active'
                and t.effective_from <= now()
                and (t.effective_to is null or t.effective_to >= now())
           ) a on true
          where c.school_id::text = $1 and c.status = 'active'
            and $3::date between y.start_date and y.end_date
            and ($4 or a.role is not null)
          order by c.name, c.id`,
        [scope.entityId, scope.identity.accountId, day, principal],
      );
      if (rows.rows.length === 0) return [];
      // The whole school at once for its principal; a teacher may ask only for their classes.
      const students = principal ? await rollStudents(db, scope.entityId, null, day, day) : [];
      if (!principal)
        for (const row of rows.rows)
          students.push(...(await rollStudents(db, scope.entityId, row.id, day, day)));
      const counts = new Map<string, number>();
      for (const s of students) counts.set(s.grade_class_id, (counts.get(s.grade_class_id) ?? 0) + 1);
      return rows.rows.map((r) =>
        RollClass.parse({
          gradeClassId: r.id,
          name: r.name,
          academicCycleId: r.academic_cycle_id,
          role: principal ? null : r.role,
          students: counts.get(r.id) ?? 0,
        }),
      );
    },
    classCapability('myClasses', facts),
  );
}

/** ops.attendance.roll: a grade class's roll for a day. */
export function roll(context: Context, input: AttendanceRollInput, signal: AbortSignal) {
  const facts: Facts = {};
  return schoolQuery(
    context,
    signal,
    'roll',
    input.bondId,
    async (db, scope) => {
      const gradeClass = ownClass(facts, scope);
      const day = input.onDate ?? today(facts);
      if (day > today(facts)) throw new ORPCError('ROLL_IN_FUTURE');
      inCycle(gradeClass, day);
      return readRoll(db, scope.entityId, gradeClass, day);
    },
    classCapability('roll', facts, input.gradeClassId),
  );
}

/** ops.attendance.markRoll: take the roll for a day; a changed mark keeps what it was. */
export function markRoll(context: Context, input: AttendanceMarkRollInput, signal: AbortSignal) {
  const facts: Facts = {};
  const { gradeClassId, onDate, marks } = input;
  return schoolCommand(
    context,
    signal,
    'markRoll',
    input,
    { gradeClassId, onDate, marks },
    (value) => Roll.parse(value),
    async (client, scope) => {
      const gradeClass = ownClass(facts, scope);
      const now = today(facts);
      if (onDate > now) throw new ORPCError('ROLL_IN_FUTURE');
      if (dayNumber(now) - dayNumber(onDate) > ROLL_WINDOW_DAYS) throw new ORPCError('ROLL_TOO_OLD');
      inCycle(gradeClass, onDate);
      const ids = marks.map((m) => m.studentId);
      if (new Set(ids).size !== ids.length) throw new ORPCError('DUPLICATE_STUDENT');
      const onRoll = new Set(
        (await rollStudents(client, scope.entityId, gradeClass.id, onDate, onDate)).map(
          (s) => s.student_id,
        ),
      );
      if (ids.some((id) => !onRoll.has(id))) throw new ORPCError('NOT_ENROLLED');

      // The marks already taken, held until this roll is written, so each change is kept once.
      const before = await client.query<{ id: string; student_id: string; status: AttendanceStatus }>(
        `select id::text, student_id::text, status from public.daily_attendance
          where grade_class_id = $1::uuid and attendance_date = $2::date
            and student_id = any($3::uuid[])
          for update`,
        [gradeClass.id, onDate, ids],
      );
      const was = new Map(before.rows.map((r) => [r.student_id, r]));
      const me = scope.identity.accountId;
      await client.query(
        `insert into public.daily_attendance
           (school_id, academic_cycle_id, grade_class_id, student_id, attendance_date, status,
            note, recorded_by)
         select $1::uuid, $2::uuid, $3::uuid, m.student_id, $4::date, m.status, m.note, $5::uuid
           from unnest($6::uuid[], $7::text[], $8::text[]) as m(student_id, status, note)
         on conflict (student_id, grade_class_id, attendance_date) do update
           set status = excluded.status, note = excluded.note, recorded_by = excluded.recorded_by,
               updated_at = now()
         where public.daily_attendance.status is distinct from excluded.status
            or public.daily_attendance.note is distinct from excluded.note`,
        [
          scope.entityId,
          gradeClass.academicCycleId,
          gradeClass.id,
          onDate,
          me,
          ids,
          marks.map((m) => m.mark),
          marks.map((m) => m.remark ?? null),
        ],
      );
      const changed = marks.flatMap((m) => {
        const old = was.get(m.studentId);
        return old && old.status !== m.mark ? [{ id: old.id, from: old.status, to: m.mark }] : [];
      });
      if (changed.length)
        await client.query(
          `insert into public.daily_attendance_changes
             (daily_attendance_id, school_id, grade_class_id, from_status, to_status, changed_by)
           select c.id, $1::uuid, $2::uuid, c.from_status, c.to_status, $3::uuid
             from unnest($4::uuid[], $5::text[], $6::text[]) as c(id, from_status, to_status)`,
          [
            scope.entityId,
            gradeClass.id,
            me,
            changed.map((c) => c.id),
            changed.map((c) => c.from),
            changed.map((c) => c.to),
          ],
        );
      return readRoll(client, scope.entityId, gradeClass, onDate);
    },
    classCapability('markRoll', facts, gradeClassId),
  );
}

/** ops.attendance.correctMark: change one mark on any earlier day, with the reason kept. */
export function correctMark(
  context: Context,
  input: AttendanceCorrectMarkInput,
  signal: AbortSignal,
) {
  const facts: Facts & { markClass?: string | null } = {};
  const { markId, mark, reason } = input;
  // The mark's class is found with the decision, so a teacher of another class is told so
  // rather than that the mark does not exist.
  const capability = schoolCapability('correctMark', async (db, schoolId, scope) => {
    facts.today = await readToday(db, schoolId);
    const row = (
      await db.query<{ grade_class_id: string }>(
        `select grade_class_id::text from public.daily_attendance
          where id = $1::uuid and school_id::text = $2`,
        [markId, schoolId],
      )
    ).rows[0];
    facts.gradeClass = row
      ? await readGradeClass(db, schoolId, row.grade_class_id, scope.identity.accountId)
      : null;
  });
  return schoolCommand(
    context,
    signal,
    'correctMark',
    input,
    { markId, mark, reason },
    (value) => MarkRecord.parse(value),
    async (client, scope) => {
      const gradeClass = ownClass(facts, scope);
      const old = (
        await client.query<{ status: AttendanceStatus }>(
          `select status from public.daily_attendance where id = $1::uuid for update`,
          [markId],
        )
      ).rows[0];
      if (!old) throw new ORPCError('NOT_FOUND');
      if (old.status === mark) throw new ORPCError('SAME_MARK');
      const me = scope.identity.accountId;
      await client.query(
        `update public.daily_attendance set status = $2, recorded_by = $3::uuid, updated_at = now()
          where id = $1::uuid`,
        [markId, mark, me],
      );
      await client.query(
        `insert into public.daily_attendance_changes
           (daily_attendance_id, school_id, grade_class_id, from_status, to_status, reason,
            changed_by)
         values ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7::uuid)`,
        [markId, scope.entityId, gradeClass.id, old.status, mark, reason, me],
      );
      const rows = await client.query<MarkRow>(`${MARK_SELECT} where d.id = $1::uuid`, [markId]);
      const [record] = await withChanges(client, rows.rows);
      if (!record) throw new ORPCError('SERVICE_UNAVAILABLE');
      return record;
    },
    capability,
  );
}

/** One student's marks at the school, newest day first, as far as RLS shows the caller. */
async function marksOf(
  db: DbClient,
  schoolId: string,
  studentId: string,
  input: { from?: string; to?: string; cursor?: string; limit?: number },
) {
  range(input.from, input.to);
  const after = decodeCursor(input.cursor);
  const limit = input.limit ?? PAGE;
  const values: unknown[] = [schoolId, studentId];
  const where = ['d.school_id::text = $1', 'd.student_id = $2::uuid'];
  if (input.from) {
    values.push(input.from);
    where.push(`d.attendance_date >= $${values.length}::date`);
  }
  if (input.to) {
    values.push(input.to);
    where.push(`d.attendance_date <= $${values.length}::date`);
  }
  if (after) {
    values.push(after[0], after[1]);
    where.push(
      `(d.attendance_date, d.id) < (($${values.length - 1}::timestamptz at time zone 'UTC')::date, $${values.length}::uuid)`,
    );
  }
  values.push(limit + 1);
  const rows = await db.query<MarkRow>(
    `${MARK_SELECT} where ${where.join(' and ')}
     order by d.attendance_date desc, d.id desc limit $${values.length}`,
    values,
  );
  const page = rows.rows.slice(0, limit);
  const last = page.at(-1);
  return MarkRecords.parse({
    items: await withChanges(db, page),
    nextCursor:
      rows.rows.length > limit && last ? encodeCursor(`${last.on_date}T00:00:00Z`, last.id) : null,
  });
}

/** ops.attendance.history: one student's marks; a teacher sees the classes they teach. */
export function history(context: Context, input: AttendanceHistoryInput, signal: AbortSignal) {
  return schoolQuery(context, signal, 'history', input.bondId, (db, scope) =>
    marksOf(db, scope.entityId, input.studentId, input),
  );
}

/** ops.attendance.mine: a student's own marks at their school. */
export function mine(context: Context, input: AttendanceMineInput, signal: AbortSignal) {
  return schoolQuery(context, signal, 'mine', input.bondId, (db, scope) =>
    marksOf(db, scope.entityId, scope.identity.accountId, input),
  );
}

const noMarks = () => ({ present: 0, late: 0, absent: 0, excused: 0 });

/** ops.attendance.schoolDay: the school's roll on a day, class by class, for its principal. */
export function schoolDay(context: Context, input: AttendanceSchoolDayInput, signal: AbortSignal) {
  const facts: Facts = {};
  return schoolQuery(
    context,
    signal,
    'schoolDay',
    input.bondId,
    async (db, scope) => {
      const day = input.onDate ?? today(facts);
      if (day > today(facts)) throw new ORPCError('ROLL_IN_FUTURE');
      const classes = await db.query<{ id: string; name: string }>(
        `select c.id::text, c.name from public.grade_classes c
           join public.academic_cycles y on y.id = c.academic_cycle_id
          where c.school_id::text = $1 and c.status = 'active'
            and $2::date between y.start_date and y.end_date
          order by c.name, c.id`,
        [scope.entityId, day],
      );
      const students = await rollStudents(db, scope.entityId, null, day, day);
      const marks = await db.query<{ grade_class_id: string; student_id: string; status: AttendanceStatus }>(
        `select grade_class_id::text, student_id::text, status from public.daily_attendance
          where school_id::text = $1 and attendance_date = $2::date`,
        [scope.entityId, day],
      );
      const markOf = new Map(marks.rows.map((m) => [`${m.grade_class_id}:${m.student_id}`, m.status]));
      const total = { enrolled: 0, unmarked: 0, ...noMarks() };
      const byClass = classes.rows.map((c) => {
        const row = { gradeClassId: c.id, name: c.name, enrolled: 0, unmarked: 0, ...noMarks() };
        for (const s of students) {
          if (s.grade_class_id !== c.id) continue;
          row.enrolled += 1;
          const status = markOf.get(`${c.id}:${s.student_id}`);
          if (status) row[status] += 1;
          else row.unmarked += 1;
        }
        total.enrolled += row.enrolled;
        total.unmarked += row.unmarked;
        for (const k of ['present', 'late', 'absent', 'excused'] as const) total[k] += row[k];
        return row;
      });
      return SchoolDay.parse({ onDate: day, classes: byClass, ...total });
    },
    classCapability('schoolDay', facts),
  );
}

/** ops.attendance.report: marks over a range of days, per student. */
export function report(context: Context, input: AttendanceReportInput, signal: AbortSignal) {
  const facts: Facts = {};
  const gradeClassId = input.gradeClassId ?? null;
  return schoolQuery(
    context,
    signal,
    'report',
    input.bondId,
    async (db, scope) => {
      range(input.from, input.to);
      if (gradeClassId) ownClass(facts, scope);
      else if (scope.capacity !== 'principal') throw new ORPCError('NOT_YOUR_CLASS');
      const students = await rollStudents(db, scope.entityId, gradeClassId, input.from, input.to);
      const counts = await db.query<{ student_id: string; status: AttendanceStatus; n: number }>(
        `select student_id::text, status, count(*)::int as n from public.daily_attendance
          where school_id::text = $1 and attendance_date between $2::date and $3::date
            and ($4::uuid is null or grade_class_id = $4::uuid)
          group by student_id, status`,
        [scope.entityId, input.from, input.to, gradeClassId],
      );
      const spans = new Map<string, { studentId: string; displayName: string } & ReturnType<typeof noMarks>>();
      for (const s of students)
        if (!spans.has(s.student_id))
          spans.set(s.student_id, { studentId: s.student_id, displayName: s.display_name, ...noMarks() });
      const total = noMarks();
      for (const c of counts.rows) {
        const span = spans.get(c.student_id);
        if (!span) continue;
        span[c.status] += c.n;
        total[c.status] += c.n;
      }
      return AttendanceReport.parse({
        from: input.from,
        to: input.to,
        gradeClassId,
        students: [...spans.values()],
        ...total,
      });
    },
    classCapability('report', facts, gradeClassId ?? undefined),
  );
}
