// ops.institutions.everySchool and ops.institutions.totals: platform staff read every school and
// how big the platform is. Spec: ontology/api/ops/institutions.tsp. Card:
// docs/architecture/domains/ops/institutions.md. Run as the account; the database functions of
// migration 20270102140000 decide who is platform staff (an active PLATFORM admin bond) and
// refuse anyone else. Working default of 2 Jan 2027: schools and counts only, no list of people.
import { ORPCError } from '@orpc/server';
import {
  type InstitutionsEverySchoolInput,
  PlatformSchools,
  PlatformTotals,
} from '@repo/core/api/v1/generated/ops.institutions';
import type { DbClient } from '../core/dbPort';
import { encodeCursor } from '../core/cursor';

type Db = Pick<DbClient, 'query'>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The database says no one but platform staff; anything else is the service failing. */
async function asStaff<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if ((error as { code?: string }).code === '42501') throw new ORPCError('FORBIDDEN');
    throw error;
  }
}

/** The list's cursor is the last row's (name, id). */
function readCursor(cursor: string | undefined): [string, string] | null {
  if (cursor === undefined) return null;
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (Array.isArray(value) && typeof value[0] === 'string' && typeof value[1] === 'string' && UUID.test(value[1]))
      return [value[0], value[1]];
  } catch {
    // fall through
  }
  throw new ORPCError('BAD_CURSOR');
}

interface SchoolRow {
  id: string;
  name: string;
  handle: string | null;
  created_at: Date;
  deleted_at: Date | null;
  tenant_kind: string;
}

/** ops.institutions.everySchool */
export async function everySchool(db: Db, input: InstitutionsEverySchoolInput): Promise<PlatformSchools> {
  const limit = input.limit ?? 50;
  const after = readCursor(input.cursor);
  const rows = await asStaff(
    async () =>
      (
        await db.query<SchoolRow>(
          `select id::text, name, handle, created_at, deleted_at, tenant_kind
             from public.platform_schools($1, $2, $3::uuid, $4)`,
          [input.includeClosed ?? false, after?.[0] ?? null, after?.[1] ?? null, limit + 1],
        )
      ).rows,
  );
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return PlatformSchools.parse({
    items: page.map((r) => ({
      id: r.id,
      name: r.name,
      state: r.deleted_at ? 'ended' : 'active',
      validFrom: r.created_at.toISOString(),
      validTo: r.deleted_at?.toISOString() ?? null,
      handle: r.handle,
      tenantKind: r.tenant_kind,
    })),
    nextCursor: rows.length > limit && last ? encodeCursor(last.name, last.id) : null,
  });
}

/** ops.institutions.totals */
export async function totals(db: Db): Promise<PlatformTotals> {
  const row = await asStaff(
    async () =>
      (
        await db.query<Omit<PlatformTotals, 'countedAt'> & { counted_at: Date }>(
          `select schools, people, students, teachers, principals, classrooms, now() as counted_at
             from public.platform_totals()`,
        )
      ).rows[0],
  );
  if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
  const { counted_at, ...counts } = row;
  return PlatformTotals.parse({ ...counts, countedAt: counted_at.toISOString() });
}
