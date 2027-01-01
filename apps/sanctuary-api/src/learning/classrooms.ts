// learning.classrooms, written top down and carried all the way through.
// Spec: ontology/api/learning/classrooms.tsp. Card: docs/architecture/domains/learning/classrooms.md.
// Who may is decided once, by the Learning Cedar policies (packages/policies/src/modules/learning/);
// this file does the work under the account's RLS. A closed classroom keeps its row
// (is_archived, closed_at); an ended place on the roll keeps its row (status 'left', ended_at).
// learning.classrooms.list is older and lives in learning.ts.
import { createHash, randomUUID } from 'node:crypto';
import { ORPCError } from '@orpc/server';
import {
  type ClassroomsClaimInput,
  type ClassroomsCloseInput,
  type ClassroomsCreateInput,
  type ClassroomsEndPlaceInput,
  type ClassroomsGetInput,
  type ClassroomsPlaceInput,
  type ClassroomsRollInput,
  type ClassroomsUpdateInput,
  type ClassroomsUpdatePlaceInput,
  ClassroomView,
  Place,
  Roll,
} from '@repo/core/api/v1/generated/learning.classrooms';
import { canMove } from '@repo/core/ontology/generated/lifecycles';
import type { DbClient } from '../core/dbPort';
import type { ActiveScope, Capability } from '../security/security';
import { decodeNumberCursor, encodeCursor } from '../core/cursor';
import {
  type ClassroomFacts,
  type Context,
  classroomCommand,
  classroomQuery,
  type LearningCapability,
} from './classroom';

type Verb = 'get' | 'roll' | 'create' | 'update' | 'close' | 'place' | 'updatePlace' | 'endPlace' | 'claim';
type Db = Pick<DbClient, 'query'>;

export const classroomsCapability = (verb: Verb): LearningCapability => `Learning::classrooms.${verb}`;

const PAGE = 50;
/** Where a place with no roll number sorts: after every numbered one. */
const UNNUMBERED = 2_147_483_647;

interface ClassroomRow {
  id: string;
  school_id: string | null;
  teacher_id: string | null;
  name: string;
  subject: string | null;
  description: string | null;
  kind: string | null;
  academic_year: string;
  is_archived: boolean;
  created_at: Date;
  closed_at: Date | null;
  on_roll: number;
  claimed: number;
  grading_mode: string;
  show_ranks: boolean;
}

const VIEW_SELECT = `select c.id::text, c.school_id::text, c.teacher_id::text, c.name, c.subject,
    c.description, c.kind, c.academic_year, c.is_archived, c.created_at, c.closed_at,
    (select count(*)::int from public.classroom_students cs
      where cs.classroom_id = c.id and cs.status = 'active') as on_roll,
    (select count(*)::int from public.classroom_students cs
      where cs.classroom_id = c.id and cs.status = 'active' and cs.student_id is not null) as claimed,
    coalesce(gs.grading_mode, 'both') as grading_mode, coalesce(gs.show_ranks, true) as show_ranks
  from public.classrooms c
  left join public.classroom_grading_settings gs on gs.classroom_id = c.id
  where c.id = $1::uuid and c.deleted_at is null`;

export function toView(row: ClassroomRow): ClassroomView {
  return ClassroomView.parse({
    id: row.id,
    name: row.name,
    schoolId: row.school_id,
    teacherId: row.teacher_id,
    subject: row.subject,
    description: row.description,
    kind: row.kind,
    academicYear: row.academic_year,
    state: row.is_archived ? 'ended' : 'active',
    validFrom: row.created_at.toISOString(),
    validTo: row.is_archived ? (row.closed_at ?? row.created_at).toISOString() : null,
    onRoll: row.on_roll,
    claimed: row.claimed,
    gradingMode: row.grading_mode,
    showRanks: row.show_ranks,
  });
}

async function readView(db: Db, classroomId: string): Promise<ClassroomView> {
  const row = (await db.query<ClassroomRow>(VIEW_SELECT, [classroomId])).rows[0];
  // The policy already found it; losing it now means the read and the decision disagree.
  if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
  return toView(row);
}

interface PlaceRow {
  id: string;
  classroom_id: string;
  student_id: string | null;
  full_name: string | null;
  roll_number: number | null;
  status: string;
  enrolled_at: Date | string;
  ended_at: Date | string | null;
  claimed_at: Date | string | null;
  invite_code: string | null;
  notes: string | null;
}

const PLACE_SELECT = `select p.id::text, p.classroom_id::text, p.student_id::text, p.full_name,
    p.roll_number, p.status, p.enrolled_at, p.ended_at, p.claimed_at, p.invite_code, p.notes
  from public.classroom_students p`;

/** The roll's stored statuses (packages/core/src/types/Classroom.ts) as the ontology's states. */
const STATE_OF: Record<string, Place['state']> = { active: 'active', suspended: 'suspended', left: 'ended' };

const iso = (at: Date | string | null) => (at === null ? null : new Date(at).toISOString());

/** A place as the caller may see it: the code and the teacher's note are for the teacher only. */
export function toPlace(row: PlaceRow, forTeacher: boolean): Place {
  return Place.parse({
    id: row.id,
    classroomId: row.classroom_id,
    personId: row.student_id,
    fullName: row.full_name,
    rollNumber: row.roll_number,
    state: STATE_OF[row.status] ?? 'ended',
    validFrom: iso(row.enrolled_at),
    validTo: row.status === 'left' ? (iso(row.ended_at) ?? iso(row.enrolled_at)) : null,
    claimedAt: iso(row.claimed_at),
    inviteCode: forTeacher ? row.invite_code : null,
    notes: forTeacher ? row.notes : null,
  });
}

async function readPlace(db: Db, placeId: string): Promise<Place> {
  const row = (await db.query<PlaceRow>(`${PLACE_SELECT} where p.id = $1::uuid`, [placeId])).rows[0];
  if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
  return toPlace(row, true);
}

/** learning.classrooms.get: the classroom and its counts, read as the service once allowed. */
export async function getClassroom(
  context: Context,
  input: ClassroomsGetInput,
  signal: AbortSignal,
): Promise<ClassroomView> {
  // A student may read a classroom they are on, but RLS shows classrooms to their teachers and
  // principals only; the view is read with the decision, under the same lock.
  let view: ClassroomView | undefined;
  const facts: ClassroomFacts = {
    load: async (db, classroomId) => {
      view = await readView(db, classroomId);
    },
  };
  await classroomQuery(context, signal, {
    capability: classroomsCapability('get'),
    bondId: input.bondId,
    ref: { classroomId: input.classroomId },
    facts,
    read: async () => undefined,
  });
  if (!view) throw new ORPCError('SERVICE_UNAVAILABLE');
  return view;
}

/** learning.classrooms.roll: a page of the roll in roll order. */
export async function readRoll(
  context: Context,
  input: ClassroomsRollInput,
  signal: AbortSignal,
): Promise<Roll> {
  const after = decodeNumberCursor(input.cursor);
  const limit = input.limit ?? PAGE;
  return classroomQuery(context, signal, {
    capability: classroomsCapability('roll'),
    bondId: input.bondId,
    ref: { classroomId: input.classroomId },
    read: async (db, scope) => {
      const rows = await db.query<PlaceRow & { position: number }>(
        `select coalesce(p.roll_number, ${UNNUMBERED}) as position, p.id::text,
                p.classroom_id::text, p.student_id::text, p.full_name, p.roll_number, p.status,
                p.enrolled_at, p.ended_at, p.claimed_at, p.invite_code, p.notes
           from public.classroom_students p
          where p.classroom_id = $1::uuid and ($2::boolean or p.status = 'active')
            and ($3::int is null or (coalesce(p.roll_number, ${UNNUMBERED}), p.id) > ($3::int, $4::uuid))
          order by coalesce(p.roll_number, ${UNNUMBERED}), p.id
          limit $5`,
        [input.classroomId, input.withEnded ?? false, after?.[0] ?? null, after?.[1] ?? null, limit + 1],
      );
      const page = rows.rows.slice(0, limit);
      const last = page.at(-1);
      return Roll.parse({
        items: page.map((row) => toPlace(row, scope.capacity === 'teacher')),
        nextCursor: rows.rows.length > limit && last ? encodeCursor(last.position, last.id) : null,
      });
    },
  });
}

/**
 * The classroom a create would make: in the bond's school, or the actor's own. Whether the
 * teacher a principal names teaches in that school is read here too, as the service, since a
 * principal can't read other people's bonds.
 */
export function creatingCapability(
  id: string,
  teacherId: string | undefined,
  facts: { teacherOk?: boolean },
): Capability {
  return {
    name: classroomsCapability('create'),
    resourceType: 'Classroom',
    resolveResource: async (db, scope) => {
      const schoolId = scope.entityType === 'SCHOOL' ? scope.entityId : '';
      if (teacherId === undefined || teacherId === scope.identity.accountId) facts.teacherOk = true;
      else if (!schoolId) facts.teacherOk = false;
      else {
        const found = await db.query(
          `select 1 from public.bonds
            where user_id = $1::uuid and entity_type = 'SCHOOL' and entity_id = $2
              and capacity = 'teacher' and status = 'active'
              and valid_from <= now() and (valid_until is null or valid_until >= now())`,
          [teacherId, schoolId],
        );
        facts.teacherOk = Boolean(found.rowCount);
      }
      return { id, attributes: { schoolId, taughtByActor: true, enrolledActor: false } };
    },
  };
}

/** The teacher of a new classroom: the one named, a teaching caller, or no one yet. */
export function teacherOf(scope: Pick<ActiveScope, 'capacity' | 'identity'>, named?: string): string | null {
  if (named) return named;
  return scope.capacity === 'teacher' ? scope.identity.accountId : null;
}

/** learning.classrooms.create: a classroom opens. */
export async function createClassroom(
  context: Context,
  input: ClassroomsCreateInput,
  signal: AbortSignal,
): Promise<ClassroomView> {
  const { bondId, idempotencyKey, ...fields } = input;
  const id = randomUUID();
  const facts: { teacherOk?: boolean } = {};
  const result = await classroomCommand(context, signal, {
    capability: classroomsCapability('create'),
    bondId,
    key: idempotencyKey,
    ref: { classroomId: id },
    domainCapability: creatingCapability(id, fields.teacherId, facts),
    payload: fields,
    mutate: async (client, scope) => {
      if (!facts.teacherOk) throw new ORPCError('TEACHER_NOT_IN_SCHOOL');
      await client.query(
        `insert into public.classrooms
           (id, school_id, teacher_id, name, subject, description, kind, academic_year, created_by)
         values ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7,
                 coalesce($8, to_char(now(), 'YYYY')), $9::uuid)`,
        [
          id,
          scope.entityType === 'SCHOOL' ? scope.entityId : null,
          teacherOf(scope, fields.teacherId),
          fields.name,
          fields.subject ?? null,
          fields.description ?? null,
          fields.kind ?? null,
          fields.academicYear ?? null,
          context.identity.accountId,
        ],
      );
      return readView(client, id);
    },
  });
  return ClassroomView.parse(result);
}

/** The fields update names, as columns: left out stays, null clears. */
export function classroomChanges(input: Omit<ClassroomsUpdateInput, 'bondId' | 'idempotencyKey' | 'classroomId'>) {
  const set: [string, unknown][] = [];
  for (const [field, column] of [
    ['name', 'name'],
    ['subject', 'subject'],
    ['description', 'description'],
    ['kind', 'kind'],
  ] as const)
    if (input[field] !== undefined) set.push([column, input[field]]);
  return set;
}

/** learning.classrooms.update: a teacher or the principal changes an open classroom. */
export async function updateClassroom(
  context: Context,
  input: ClassroomsUpdateInput,
  signal: AbortSignal,
): Promise<ClassroomView> {
  const { bondId, idempotencyKey, classroomId, ...fields } = input;
  const facts: ClassroomFacts = {};
  const result = await classroomCommand(context, signal, {
    capability: classroomsCapability('update'),
    bondId,
    key: idempotencyKey,
    ref: { classroomId },
    facts,
    payload: { classroomId, ...fields },
    mutate: async (client) => {
      if (facts.archived) throw new ORPCError('CLASSROOM_CLOSED');
      const set = classroomChanges(fields);
      if (set.length) {
        const updated = await client.query(
          `update public.classrooms set ${set.map(([column], i) => `${column} = $${i + 2}`).join(', ')},
                  updated_at = now()
            where id = $1::uuid`,
          [classroomId, ...set.map(([, value]) => value)],
        );
        if (!updated.rowCount) throw new ORPCError('FORBIDDEN');
      }
      if (fields.gradingMode !== undefined || fields.showRanks !== undefined)
        await client.query(
          `insert into public.classroom_grading_settings (classroom_id, grading_mode, show_ranks)
           values ($1::uuid, coalesce($2, 'both'), coalesce($3, true))
           on conflict (classroom_id) do update
             set grading_mode = coalesce($2, classroom_grading_settings.grading_mode),
                 show_ranks = coalesce($3, classroom_grading_settings.show_ranks)`,
          [classroomId, fields.gradingMode ?? null, fields.showRanks ?? null],
        );
      return readView(client, classroomId);
    },
  });
  return ClassroomView.parse(result);
}

/** learning.classrooms.close: the classroom ends; its work, marks and roll are kept. */
export async function closeClassroom(
  context: Context,
  input: ClassroomsCloseInput,
  signal: AbortSignal,
): Promise<ClassroomView> {
  const facts: ClassroomFacts = {};
  const result = await classroomCommand(context, signal, {
    capability: classroomsCapability('close'),
    bondId: input.bondId,
    key: input.idempotencyKey,
    ref: { classroomId: input.classroomId },
    facts,
    payload: { classroomId: input.classroomId },
    mutate: async (client) => {
      if (!facts.archived) {
        if (canMove('Classroom', 'classroom.close', 'active') !== 'ended')
          throw new ORPCError('SERVICE_UNAVAILABLE');
        const updated = await client.query(
          `update public.classrooms set is_archived = true, closed_at = now(), updated_at = now()
            where id = $1::uuid and not is_archived`,
          [input.classroomId],
        );
        if (!updated.rowCount) throw new ORPCError('FORBIDDEN');
      }
      return readView(client, input.classroomId);
    },
  });
  return ClassroomView.parse(result);
}

/** learning.classrooms.place: a teacher puts a student, or a place to claim, on the roll. */
export async function placeStudent(
  context: Context,
  input: ClassroomsPlaceInput,
  signal: AbortSignal,
): Promise<Place> {
  const { bondId, idempotencyKey, ...fields } = input;
  // Whether the person named studies in the classroom's school is read as the service: a
  // teacher can't read other people's bonds. A classroom outside a school takes only claims.
  const facts: ClassroomFacts & { personOk?: boolean } = {
    load: async (db, classroomId) => {
      if (!fields.personId) return;
      const found = await db.query(
        `select 1 from public.classrooms c
           join public.bonds b on b.entity_type = 'SCHOOL' and b.entity_id = c.school_id::text
          where c.id = $1::uuid and b.user_id = $2::uuid and b.capacity = 'student'
            and b.status = 'active' and b.valid_from <= now()
            and (b.valid_until is null or b.valid_until >= now())`,
        [classroomId, fields.personId],
      );
      facts.personOk = Boolean(found.rowCount);
    },
  };
  const result = await classroomCommand(context, signal, {
    capability: classroomsCapability('place'),
    bondId,
    key: idempotencyKey,
    ref: { classroomId: fields.classroomId },
    facts,
    payload: fields,
    mutate: async (client) => {
      if (facts.archived) throw new ORPCError('CLASSROOM_CLOSED');
      if (fields.personId && !facts.personOk) throw new ORPCError('NOT_FOUND');
      const inserted = await client.query<{ id: string }>(
        `insert into public.classroom_students
           (classroom_id, student_id, full_name, roll_number, notes, status)
         values ($1::uuid, $2::uuid, $3, $4, $5, 'active')
         on conflict (classroom_id, student_id) where status = 'active' and student_id is not null
           do nothing
         returning id::text`,
        [
          fields.classroomId,
          fields.personId ?? null,
          fields.fullName,
          fields.rollNumber ?? null,
          fields.notes ?? null,
        ],
      );
      const id = inserted.rows[0]?.id;
      if (!id) throw new ORPCError('ALREADY_ON_ROLL');
      return readPlace(client, id);
    },
  });
  return Place.parse(result);
}

/** learning.classrooms.updatePlace: a teacher changes a place's name, roll number or note. */
export async function updatePlace(
  context: Context,
  input: ClassroomsUpdatePlaceInput,
  signal: AbortSignal,
): Promise<Place> {
  const { bondId, idempotencyKey, placeId, ...fields } = input;
  const result = await classroomCommand(context, signal, {
    capability: classroomsCapability('updatePlace'),
    bondId,
    key: idempotencyKey,
    ref: { placeId },
    payload: { placeId, ...fields },
    mutate: async (client) => {
      const found = await client.query<{ status: string }>(
        'select status from public.classroom_students where id = $1::uuid for update',
        [placeId],
      );
      const row = found.rows[0];
      if (!row) throw new ORPCError('FORBIDDEN');
      if (row.status !== 'active') throw new ORPCError('PLACE_ENDED');
      const set: [string, unknown][] = [];
      for (const [field, column] of [
        ['fullName', 'full_name'],
        ['rollNumber', 'roll_number'],
        ['notes', 'notes'],
      ] as const)
        if (fields[field] !== undefined) set.push([column, fields[field]]);
      if (set.length)
        await client.query(
          `update public.classroom_students
              set ${set.map(([column], i) => `${column} = $${i + 2}`).join(', ')}
            where id = $1::uuid`,
          [placeId, ...set.map(([, value]) => value)],
        );
      return readPlace(client, placeId);
    },
  });
  return Place.parse(result);
}

/** learning.classrooms.endPlace: a student leaves the roll; the place is kept, ended. */
export async function endPlace(
  context: Context,
  input: ClassroomsEndPlaceInput,
  signal: AbortSignal,
): Promise<Place> {
  const result = await classroomCommand(context, signal, {
    capability: classroomsCapability('endPlace'),
    bondId: input.bondId,
    key: input.idempotencyKey,
    ref: { placeId: input.placeId },
    payload: { placeId: input.placeId },
    mutate: async (client) => {
      const found = await client.query<{ status: string }>(
        'select status from public.classroom_students where id = $1::uuid for update',
        [input.placeId],
      );
      const row = found.rows[0];
      if (!row) throw new ORPCError('FORBIDDEN');
      if (row.status !== 'left') {
        const from = STATE_OF[row.status] ?? 'active';
        if (canMove('Bond', 'bond.end', from) !== 'ended') throw new ORPCError('SERVICE_UNAVAILABLE');
        await client.query(
          `update public.classroom_students
              set status = 'left', ended_at = now(), ended_by = $2::uuid
            where id = $1::uuid`,
          [input.placeId, context.identity.accountId],
        );
      }
      return readPlace(client, input.placeId);
    },
  });
  return Place.parse(result);
}

/** The nil UUID: the resource a claim is decided on when its code finds no classroom. */
const NO_CLASSROOM = '00000000-0000-0000-0000-000000000000';

/**
 * The classroom a code belongs to, found as the service (the student isn't on its roll yet).
 * An unknown code is decided on no classroom in the bond's own school, so the claim goes on to
 * answer CODE_INVALID; a code of a classroom in another school is refused as FORBIDDEN.
 */
export function claimingCapability(code: string, facts: ClassroomFacts): Capability {
  return {
    name: classroomsCapability('claim'),
    resourceType: 'Classroom',
    resolveResource: async (db, scope) => {
      const found = await db.query<{ id: string; school_id: string; is_archived: boolean }>(
        `select c.id::text, coalesce(c.school_id::text, '') as school_id, c.is_archived
           from public.classrooms c
          where c.deleted_at is null and c.id = coalesce(
            (select p.classroom_id from public.classroom_desk_passes p
              where upper(p.pass_code) = upper(trim($1)) and p.status = 'active'
                and (p.expires_at is null or p.expires_at > now())),
            (select cs.classroom_id from public.classroom_students cs
              where upper(cs.invite_code) = upper(trim($1)) and cs.student_id is null
                and cs.status = 'active'))
          for share of c`,
        [code],
      );
      const row = found.rows[0];
      facts.archived = row?.is_archived;
      facts.schoolId = row?.school_id;
      const schoolId = row?.school_id ?? (scope.entityType === 'SCHOOL' ? scope.entityId : '');
      return {
        id: row?.id ?? NO_CLASSROOM,
        attributes: { schoolId, taughtByActor: false, enrolledActor: false },
      };
    },
  };
}

/** How the claim function says no, as the contract's errors. */
export function claimError(error: unknown): ORPCError<string, unknown> | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 'P0002') return new ORPCError('CODE_INVALID');
  if (code === '23505') return new ORPCError('ALREADY_ON_ROLL');
  return undefined;
}

/** learning.classrooms.claim: a student takes their place on a roll with its code. */
export async function claimPlace(
  context: Context,
  input: ClassroomsClaimInput,
  signal: AbortSignal,
): Promise<Place> {
  const facts: ClassroomFacts = {};
  const result = await classroomCommand(context, signal, {
    capability: classroomsCapability('claim'),
    bondId: input.bondId,
    key: input.idempotencyKey,
    ref: { classroomId: NO_CLASSROOM },
    domainCapability: claimingCapability(input.code, facts),
    // The code is a secret: the receipt keeps a digest of it, never the code.
    payload: { code: createHash('sha256').update(input.code.trim().toUpperCase()).digest('hex') },
    mutate: async (client) => {
      if (facts.archived === undefined) throw new ORPCError('CODE_INVALID');
      if (facts.archived) throw new ORPCError('CLASSROOM_CLOSED');
      let claimed;
      try {
        claimed = await client.query<{ result: { place: PlaceRow } }>(
          'select public.claim_student_profile($1) as result',
          [input.code],
        );
      } catch (error) {
        throw claimError(error) ?? error;
      }
      const place = claimed.rows[0]?.result.place;
      if (!place) throw new ORPCError('SERVICE_UNAVAILABLE');
      return toPlace({ ...place, id: String(place.id) }, false);
    },
  });
  return Place.parse(result);
}
