// ops.institutions.school and ops.institutions.classrooms: the bond's school as its members see
// it, and the school's classrooms as its principal sees them. Spec: ontology/api/ops/institutions.tsp.
// Card: docs/architecture/domains/ops/institutions.md. Before 6 Nov school.getSchool read the row
// straight from the client and classrooms.getBySchool / getAvailableByGrade read classrooms by
// school or grade; live RLS showed a teacher only their own classrooms, so those lists came back
// with the caller's own rows. The profile is read in the service read of the decision, since RLS
// does not show every member the school's row; classrooms are read as the account, where the
// principal's read policy (migration 20270101090000) shows them all.
import { ORPCError } from '@orpc/server';
import {
  type InstitutionsClassroomsInput,
  type InstitutionsSchoolInput,
  SchoolClassrooms,
  SchoolProfile,
} from '@repo/core/api/v1/generated/ops.institutions';
import { encodeCursor } from '../core/cursor';
import { type Context, opsArea } from '../ops/school';

const { schoolCapability, schoolQuery } = opsArea('institutions');

interface SchoolRow {
  id: string;
  name: string;
  created_at: Date;
  deleted_at: Date | null;
  handle: string | null;
  type: string | null;
  avatar_url: string | null;
  timezone: string;
  guardian_verification_policy: string;
}

/** ops.institutions.school: the bond's school; a closed school reads as NOT_FOUND. */
export async function school(context: Context, input: InstitutionsSchoolInput, signal: AbortSignal) {
  let row: SchoolRow | undefined;
  const capability = schoolCapability('school', async (db, schoolId) => {
    row = (
      await db.query<SchoolRow>(
        `select id::text, name, created_at, deleted_at, handle, type, avatar_url, timezone,
                guardian_verification_policy
           from public.schools where id::text = $1`,
        [schoolId],
      )
    ).rows[0];
  });
  await schoolQuery(context, signal, 'school', input.bondId, async () => undefined, capability);
  if (!row || row.deleted_at) throw new ORPCError('NOT_FOUND', { message: 'School not found.' });
  return SchoolProfile.parse({
    id: row.id,
    name: row.name,
    state: 'active',
    validFrom: row.created_at.toISOString(),
    handle: row.handle,
    type: row.type,
    avatarUrl: row.avatar_url,
    timezone: row.timezone,
    guardianVerificationPolicy: row.guardian_verification_policy,
  });
}

interface ClassroomRow {
  id: string;
  name: string;
  teacher_id: string | null;
  grade_id: string | null;
  subject: string | null;
  academic_year: string;
  is_archived: boolean;
  created_at: Date;
  closed_at: Date | null;
  on_roll: number;
}

/** The cursor of this list is the last row's (name, id). */
function readCursor(cursor: string | undefined): [string, string] | null {
  if (cursor === undefined) return null;
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && typeof value[1] === 'string')
      return [value[0], value[1]];
  } catch {
    // fall through
  }
  throw new ORPCError('BAD_CURSOR');
}

/** ops.institutions.classrooms: the school's classrooms by name, then id, a page at a time. */
export function classrooms(context: Context, input: InstitutionsClassroomsInput, signal: AbortSignal) {
  const limit = input.limit ?? 50;
  const after = readCursor(input.cursor);
  return schoolQuery(context, signal, 'classrooms', input.bondId, async (db, scope) => {
    const params: unknown[] = [scope.entityId];
    const where = ['c.school_id::text = $1', 'c.deleted_at is null'];
    const next = (value: unknown) => {
      params.push(value);
      return `$${params.length}`;
    };
    if (!input.includeClosed) where.push('not c.is_archived');
    if (input.unassigned) where.push('c.teacher_id is null');
    if (input.gradeLevelId) where.push(`c.grade_id = ${next(input.gradeLevelId)}::uuid`);
    if (after) where.push(`(c.name, c.id::text) > (${next(after[0])}, ${next(after[1])})`);
    const cap = next(limit + 1);
    const rows = (
      await db.query<ClassroomRow>(
        `select c.id::text, c.name, c.teacher_id::text, c.grade_id::text, c.subject, c.academic_year,
                c.is_archived, c.created_at, c.closed_at,
                (select count(*)::int from public.classroom_students cs
                  where cs.classroom_id = c.id and cs.status = 'active') as on_roll
           from public.classrooms c
          where ${where.join(' and ')}
          order by c.name, c.id::text
          limit ${cap}`,
        params,
      )
    ).rows;
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return SchoolClassrooms.parse({
      items: page.map((r) => ({
        id: r.id,
        name: r.name,
        state: r.is_archived ? 'ended' : 'active',
        validFrom: r.created_at.toISOString(),
        validTo: r.is_archived ? (r.closed_at ?? r.created_at).toISOString() : null,
        teacherId: r.teacher_id,
        gradeLevelId: r.grade_id,
        subject: r.subject,
        academicYear: r.academic_year,
        onRoll: r.on_roll,
      })),
      nextCursor: rows.length > limit && last ? encodeCursor(last.name, last.id) : null,
    });
  });
}
