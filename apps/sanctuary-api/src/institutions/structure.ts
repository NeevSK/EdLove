// ops.institutions, the school's structure: sections, the grades each holds, the academic
// cycles the school draws and the grade classes it opens in them. Spec:
// ontology/api/ops/institutions.tsp. Card: docs/architecture/domains/ops/institutions.md#structure.
// Before 6 Nov the school screens called school.createSection / getSections / createGrade /
// getGrades, sections.createSchoolSection / listSchoolSections and academicCycles.* against the
// tables directly; here every read and change runs as the account under the live RLS policies,
// through the caller's school bond. Grades are academic_grade_levels, the table grade classes
// point to; the older grade_levels (classrooms.grade_id) is left as it is.
import { ORPCError } from '@orpc/server';
import {
  CycleView,
  GradeClassView,
  type InstitutionsAddGradeInput,
  type InstitutionsAddSectionInput,
  type InstitutionsCloseClassInput,
  type InstitutionsCloseSectionInput,
  type InstitutionsDrawCycleInput,
  type InstitutionsOpenClassInput,
  type InstitutionsRedrawCycleInput,
  type InstitutionsStructureInput,
  SchoolStructure,
  SectionView,
} from '@repo/core/api/v1/generated/ops.institutions';
import type { DbClient } from '../core/dbPort';
import { type Context, opsArea, readSchoolDate } from '../ops/school';

const { schoolCapability, schoolCommand, schoolQuery } = opsArea('institutions');

/** The school's today and time zone, read with the decision: RLS shows no caller the school row. */
interface Day {
  value?: string;
  zone?: string;
}

function withToday(verb: string, day: Day) {
  return schoolCapability(verb, async (db, schoolId) => {
    day.value = await readSchoolDate(db, schoolId);
    const row = (
      await db.query<{ zone: string }>('select timezone as zone from public.schools where id::text = $1', [
        schoolId,
      ])
    ).rows[0];
    day.zone = row?.zone;
  });
}

function today(day: Day): string {
  if (!day.value) throw new ORPCError('SERVICE_UNAVAILABLE');
  return day.value;
}

function zone(day: Day): string {
  if (!day.zone) throw new ORPCError('SERVICE_UNAVAILABLE');
  return day.zone;
}

const phaseOf = (startsOn: string, endsOn: string, on: string) =>
  on < startsOn ? 'planned' : on > endsOn ? 'over' : 'running';

/** The stored word for a phase; the API never reads it back, it works the phase out. */
const STORED_PHASE = { planned: 'planned', running: 'active', over: 'completed' } as const;

interface CycleRow {
  id: string;
  name: string;
  school_id: string;
  starts_on: string;
  ends_on: string;
  created_at: Date;
}

const CYCLE_SELECT = `select y.id::text, y.name, y.school_id::text,
    to_char(y.start_date, 'YYYY-MM-DD') as starts_on, to_char(y.end_date, 'YYYY-MM-DD') as ends_on,
    y.created_at
  from public.academic_cycles y`;

function toCycle(row: CycleRow, on: string): CycleView {
  return CycleView.parse({
    id: row.id,
    name: row.name,
    drawnById: row.school_id,
    validFrom: row.created_at.toISOString(),
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    phase: phaseOf(row.starts_on, row.ends_on, on),
  });
}

interface ClassRow {
  id: string;
  name: string;
  school_id: string;
  grade_id: string;
  grade: number;
  academic_cycle_id: string;
  status: string;
  created_at: Date;
  students: number;
}

/** Grade classes with their grade and the students on their roll on a day, under RLS. */
async function readClasses(db: DbClient, where: string, values: unknown[], on: string, tz: string) {
  values.push(on, tz);
  const day = `$${values.length - 1}::date`;
  const at = `$${values.length}::text`;
  return (
    await db.query<ClassRow>(
      `select c.id::text, c.name, c.school_id::text, g.id::text as grade_id, g.grade_number as grade,
              c.academic_cycle_id::text, c.status, c.created_at,
              (select count(*)::int from public.student_grade_class_enrollments e
                where e.grade_class_id = c.id
                  and (e.status = 'active' or e.effective_to is not null)
                  and (e.effective_from at time zone ${at})::date <= ${day}
                  and (e.effective_to is null or (e.effective_to at time zone ${at})::date >= ${day})
              ) as students
         from public.grade_classes c
         join public.academic_grade_levels g on g.id = c.grade_level_id
        where ${where}
        order by g.grade_number, c.name, c.id`,
      values,
    )
  ).rows;
}

function toClass(row: ClassRow): GradeClassView {
  return GradeClassView.parse({
    id: row.id,
    name: row.name,
    institutionId: row.school_id,
    grade: row.grade,
    academicCycleId: row.academic_cycle_id,
    state: row.status === 'archived' ? 'ended' : 'active',
    validFrom: row.created_at.toISOString(),
    students: row.students,
  });
}

interface SectionRow {
  id: string;
  name: string;
  name_si: string | null;
  name_ta: string | null;
  school_id: string;
  created_at: Date;
  deleted_at: Date | null;
}

const SECTION_SELECT = `select s.id::text, s.name, s.name_si, s.name_ta, s.school_id::text,
    s.created_at, s.deleted_at
  from public.sections s`;

/** Sections with their grades, and each grade's classes in one cycle (none when cycleId is null). */
async function readSections(
  db: DbClient,
  schoolId: string,
  sectionId: string | null,
  cycleId: string | null,
  on: string,
  tz: string,
): Promise<SectionView[]> {
  const sections = await db.query<SectionRow>(
    `${SECTION_SELECT} where s.school_id::text = $1 and ($2::uuid is null or s.id = $2::uuid)
     order by s.deleted_at nulls first, s.name, s.id`,
    [schoolId, sectionId],
  );
  const grades = await db.query<{ id: string; section_id: string; grade: number }>(
    `select g.id::text, g.section_id::text, g.grade_number as grade from public.academic_grade_levels g
      where g.school_id::text = $1
      order by g.grade_number`,
    [schoolId],
  );
  const classes = cycleId
    ? await readClasses(db, 'c.school_id::text = $1 and c.academic_cycle_id = $2::uuid', [schoolId, cycleId], on, tz)
    : [];
  return sections.rows.map((s) =>
    SectionView.parse({
      id: s.id,
      name: s.name,
      institutionId: s.school_id,
      state: s.deleted_at ? 'ended' : 'active',
      validFrom: s.created_at.toISOString(),
      nameSi: s.name_si,
      nameTa: s.name_ta,
      grades: grades.rows
        .filter((g) => g.section_id === s.id)
        .map((g) => ({
          gradeId: g.id,
          grade: g.grade,
          classes: classes.filter((c) => c.grade_id === g.id).map(toClass),
        })),
    }),
  );
}

async function oneSection(db: DbClient, schoolId: string, sectionId: string, on: string) {
  // A section alone is shown without classes, so no time zone is needed.
  const [section] = await readSections(db, schoolId, sectionId, null, on, 'UTC');
  if (!section) throw new ORPCError('SERVICE_UNAVAILABLE');
  return section;
}

/** ops.institutions.structure: how the school is arranged, with the classes of one cycle. */
export function structure(context: Context, input: InstitutionsStructureInput, signal: AbortSignal) {
  const day: Day = {};
  return schoolQuery(
    context,
    signal,
    'structure',
    input.bondId,
    async (db, scope) => {
      const on = today(day);
      const cycles = (
        await db.query<CycleRow>(
          `${CYCLE_SELECT} where y.school_id::text = $1 order by y.start_date, y.id`,
          [scope.entityId],
        )
      ).rows.map((row) => toCycle(row, on));
      if (input.cycleId && !cycles.some((c) => c.id === input.cycleId))
        throw new ORPCError('NOT_FOUND');
      const cycleId = input.cycleId ?? cycles.find((c) => c.phase === 'running')?.id ?? null;
      return SchoolStructure.parse({
        cycles,
        cycleId,
        sections: await readSections(db, scope.entityId, null, cycleId, on, zone(day)),
      });
    },
    withToday('structure', day),
  );
}

/** Whether a constraint of the live tables refused the write. */
const isUnique = (error: unknown, constraint: string) =>
  typeof error === 'object' &&
  error !== null &&
  (error as { code?: string; constraint?: string }).code === '23505' &&
  (error as { constraint?: string }).constraint === constraint;

/**
 * Runs a write that a unique constraint may refuse, inside a savepoint so the command's own
 * transaction survives, and turns that refusal into the declared error.
 */
async function unique<T>(client: DbClient, constraint: string, code: string, write: () => Promise<T>) {
  await client.query('savepoint structure_write');
  try {
    const value = await write();
    await client.query('release savepoint structure_write');
    return value;
  } catch (error) {
    await client.query('rollback to savepoint structure_write');
    if (isUnique(error, constraint)) throw new ORPCError(code);
    throw error;
  }
}

/** ops.institutions.addSection: the principal marks out a section. */
export function addSection(context: Context, input: InstitutionsAddSectionInput, signal: AbortSignal) {
  const day: Day = {};
  const { name, nameSi, nameTa } = input;
  return schoolCommand(
    context,
    signal,
    'addSection',
    input,
    { name, nameSi: nameSi ?? null, nameTa: nameTa ?? null },
    (value) => SectionView.parse(value),
    async (client, scope) => {
      const id = await unique(client, 'sections_school_id_name_key', 'SECTION_EXISTS', async () => {
        const row = await client.query<{ id: string }>(
          `insert into public.sections (school_id, name, name_si, name_ta)
           values ($1::uuid, $2, $3, $4) returning id::text`,
          [scope.entityId, name, nameSi ?? null, nameTa ?? null],
        );
        return row.rows[0]?.id;
      });
      if (!id) throw new ORPCError('SERVICE_UNAVAILABLE');
      return oneSection(client, scope.entityId, id, today(day));
    },
    withToday('addSection', day),
  );
}

async function openSection(client: DbClient, schoolId: string, sectionId: string) {
  const row = (
    await client.query<{ deleted_at: Date | null }>(
      'select deleted_at from public.sections where id = $1::uuid and school_id::text = $2',
      [sectionId, schoolId],
    )
  ).rows[0];
  if (!row) throw new ORPCError('NOT_FOUND');
  if (row.deleted_at) throw new ORPCError('SECTION_CLOSED');
}

/** ops.institutions.closeSection: the section stops; its history is kept (soft deletion). */
export function closeSection(context: Context, input: InstitutionsCloseSectionInput, signal: AbortSignal) {
  const day: Day = {};
  const { sectionId } = input;
  return schoolCommand(
    context,
    signal,
    'closeSection',
    input,
    { sectionId },
    (value) => SectionView.parse(value),
    async (client, scope) => {
      await openSection(client, scope.entityId, sectionId);
      const inUse = await client.query(
        `select 1 from public.grade_classes c
           join public.academic_grade_levels g on g.id = c.grade_level_id
           join public.academic_cycles y on y.id = c.academic_cycle_id
          where g.section_id = $1::uuid and c.status = 'active' and y.end_date >= $2::date
          limit 1`,
        [sectionId, today(day)],
      );
      if (inUse.rows.length > 0) throw new ORPCError('SECTION_IN_USE');
      await client.query(
        'update public.sections set deleted_at = now(), updated_at = now() where id = $1::uuid',
        [sectionId],
      );
      return oneSection(client, scope.entityId, sectionId, today(day));
    },
    withToday('closeSection', day),
  );
}

/** ops.institutions.addGrade: a section takes on a grade, once in the school. */
export function addGrade(context: Context, input: InstitutionsAddGradeInput, signal: AbortSignal) {
  const day: Day = {};
  const { sectionId, grade } = input;
  return schoolCommand(
    context,
    signal,
    'addGrade',
    input,
    { sectionId, grade },
    (value) => SectionView.parse(value),
    async (client, scope) => {
      await openSection(client, scope.entityId, sectionId);
      // The table keeps a grade once per section; a school holds each grade once.
      const held = await client.query(
        'select 1 from public.academic_grade_levels where school_id::text = $1 and grade_number = $2',
        [scope.entityId, grade],
      );
      if (held.rows.length > 0) throw new ORPCError('GRADE_EXISTS');
      await unique(client, 'academic_grade_levels_section_grade_key', 'GRADE_EXISTS', () =>
        client.query(
          `insert into public.academic_grade_levels (school_id, section_id, grade_number, created_by)
           values ($1::uuid, $2::uuid, $3, $4::uuid)`,
          [scope.entityId, sectionId, grade, scope.identity.accountId],
        ),
      );
      return oneSection(client, scope.entityId, sectionId, today(day));
    },
    withToday('addGrade', day),
  );
}

/** A cycle's dates are in order and overlap none of the school's other cycles. */
async function checkDates(
  client: DbClient,
  schoolId: string,
  startsOn: string,
  endsOn: string,
  except: string | null,
) {
  if (endsOn < startsOn) throw new ORPCError('CYCLE_DATES');
  const overlap = await client.query(
    `select 1 from public.academic_cycles
      where school_id::text = $1 and ($4::uuid is null or id <> $4::uuid)
        and start_date <= $3::date and end_date >= $2::date
      limit 1`,
    [schoolId, startsOn, endsOn, except],
  );
  if (overlap.rows.length > 0) throw new ORPCError('CYCLE_DATES');
}

// The live table also keeps the span as instants: from the first day's midnight to the midnight
// after the last day, in the school's time zone.

async function readCycle(client: DbClient, cycleId: string, on: string) {
  const row = (await client.query<CycleRow>(`${CYCLE_SELECT} where y.id = $1::uuid`, [cycleId])).rows[0];
  if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
  return toCycle(row, on);
}

/** ops.institutions.drawCycle: the principal draws a school year. */
export function drawCycle(context: Context, input: InstitutionsDrawCycleInput, signal: AbortSignal) {
  const day: Day = {};
  const { name, startsOn, endsOn } = input;
  return schoolCommand(
    context,
    signal,
    'drawCycle',
    input,
    { name, startsOn, endsOn },
    (value) => CycleView.parse(value),
    async (client, scope) => {
      const on = today(day);
      await checkDates(client, scope.entityId, startsOn, endsOn, null);
      const id = await unique(client, 'academic_cycles_school_name_lifecycle_key', 'CYCLE_EXISTS', async () => {
        const row = await client.query<{ id: string }>(
          `insert into public.academic_cycles
             (school_id, name, start_date, end_date, starts_at, ends_at, status, created_by)
           values ($1::uuid, $4, $2::date, $3::date, ($2::date)::timestamp at time zone $7,
                   ($3::date + 1)::timestamp at time zone $7, $5, $6::uuid)
           returning id::text`,
          [
            scope.entityId,
            startsOn,
            endsOn,
            name,
            STORED_PHASE[phaseOf(startsOn, endsOn, on)],
            scope.identity.accountId,
            zone(day),
          ],
        );
        return row.rows[0]?.id;
      });
      if (!id) throw new ORPCError('SERVICE_UNAVAILABLE');
      return readCycle(client, id, on);
    },
    withToday('drawCycle', day),
  );
}

/** ops.institutions.redrawCycle: the principal changes a cycle's name or days. */
export function redrawCycle(context: Context, input: InstitutionsRedrawCycleInput, signal: AbortSignal) {
  const day: Day = {};
  const { cycleId, name, startsOn, endsOn } = input;
  return schoolCommand(
    context,
    signal,
    'redrawCycle',
    input,
    { cycleId, name: name ?? null, startsOn: startsOn ?? null, endsOn: endsOn ?? null },
    (value) => CycleView.parse(value),
    async (client, scope) => {
      const on = today(day);
      const current = (
        await client.query<CycleRow>(`${CYCLE_SELECT} where y.id = $1::uuid and y.school_id::text = $2`, [
          cycleId,
          scope.entityId,
        ])
      ).rows[0];
      if (!current) throw new ORPCError('NOT_FOUND');
      const from = startsOn ?? current.starts_on;
      const to = endsOn ?? current.ends_on;
      await checkDates(client, scope.entityId, from, to, cycleId);
      await unique(client, 'academic_cycles_school_name_lifecycle_key', 'CYCLE_EXISTS', () =>
        client.query(
          `update public.academic_cycles
              set name = $4, start_date = $2::date, end_date = $3::date,
                  starts_at = ($2::date)::timestamp at time zone $6,
                  ends_at = ($3::date + 1)::timestamp at time zone $6,
                  status = $5
            where id = $1::uuid`,
          [cycleId, from, to, name ?? current.name, STORED_PHASE[phaseOf(from, to, on)], zone(day)],
        ),
      );
      return readCycle(client, cycleId, on);
    },
    withToday('redrawCycle', day),
  );
}

async function oneClass(client: DbClient, gradeClassId: string, on: string, tz: string) {
  const [row] = await readClasses(client, 'c.id = $1::uuid', [gradeClassId], on, tz);
  if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
  return toClass(row);
}

/** ops.institutions.openClass: the principal opens a class of a grade for a cycle. */
export function openClass(context: Context, input: InstitutionsOpenClassInput, signal: AbortSignal) {
  const day: Day = {};
  const { gradeId, cycleId, name } = input;
  return schoolCommand(
    context,
    signal,
    'openClass',
    input,
    { gradeId, cycleId, name },
    (value) => GradeClassView.parse(value),
    async (client, scope) => {
      const on = today(day);
      const grade = (
        await client.query<{ section_closed: boolean }>(
          `select s.deleted_at is not null as section_closed from public.academic_grade_levels g
             join public.sections s on s.id = g.section_id
            where g.id = $1::uuid and g.school_id::text = $2`,
          [gradeId, scope.entityId],
        )
      ).rows[0];
      const cycle = (
        await client.query<{ ends_on: string }>(
          `select to_char(end_date, 'YYYY-MM-DD') as ends_on from public.academic_cycles
            where id = $1::uuid and school_id::text = $2`,
          [cycleId, scope.entityId],
        )
      ).rows[0];
      if (!grade || !cycle) throw new ORPCError('NOT_FOUND');
      if (grade.section_closed) throw new ORPCError('SECTION_CLOSED');
      if (cycle.ends_on < on) throw new ORPCError('CYCLE_OVER');
      const id = await unique(client, 'grade_classes_cycle_level_name_key', 'CLASS_EXISTS', async () => {
        const row = await client.query<{ id: string }>(
          `insert into public.grade_classes (school_id, grade_level_id, academic_cycle_id, name, status, created_by)
           values ($1::uuid, $2::uuid, $3::uuid, $4, 'active', $5::uuid) returning id::text`,
          [scope.entityId, gradeId, cycleId, name, scope.identity.accountId],
        );
        return row.rows[0]?.id;
      });
      if (!id) throw new ORPCError('SERVICE_UNAVAILABLE');
      return oneClass(client, id, on, zone(day));
    },
    withToday('openClass', day),
  );
}

/** ops.institutions.closeClass: the class ends; its roll and marks are kept. */
export function closeClass(context: Context, input: InstitutionsCloseClassInput, signal: AbortSignal) {
  const day: Day = {};
  const { gradeClassId } = input;
  return schoolCommand(
    context,
    signal,
    'closeClass',
    input,
    { gradeClassId },
    (value) => GradeClassView.parse(value),
    async (client, scope) => {
      const row = (
        await client.query<{ status: string }>(
          'select status from public.grade_classes where id = $1::uuid and school_id::text = $2',
          [gradeClassId, scope.entityId],
        )
      ).rows[0];
      if (!row) throw new ORPCError('NOT_FOUND');
      if (row.status === 'archived') throw new ORPCError('CLASS_CLOSED');
      await client.query(
        `update public.grade_classes set status = 'archived' where id = $1::uuid and status = 'active'`,
        [gradeClassId],
      );
      return oneClass(client, gradeClassId, today(day), zone(day));
    },
    withToday('closeClass', day),
  );
}
