// ops.staff, written top down and carried all the way through: the principal's school logbook.
// Spec: ontology/api/ops/staff.tsp. Card: docs/architecture/domains/ops/staff.md. Neev's rule
// (31 Dec 2026): a personal note is readable only by its writer; the logbook has no share, so
// every read and change is of the caller's own entries, under RLS as the account.
import { ORPCError } from '@orpc/server';
import {
  Logbook,
  LogbookEntry,
  type StaffCheckNoteInput,
  type StaffNotesInput,
  type StaffPinNoteInput,
  type StaffWithdrawNoteInput,
  type StaffWriteNoteInput,
} from '@repo/core/api/v1/generated/ops.staff';
import { decodeCursor, encodeCursor } from '../core/cursor';
import type { DbClient } from '../core/dbPort';
import type { OperationJSON } from '../operations/store';
import type { Platform } from '../platform';
import type { ActiveScope, AuthenticatedIdentity, Capability } from '../security/security';

type Context = {
  identity: AuthenticatedIdentity;
  platform: Pick<Platform, 'security' | 'executeAccountCommand' | 'withAccountData'>;
};

type Verb = 'writeNote' | 'pinNote' | 'checkNote' | 'withdrawNote' | 'notes';
const capabilityName = (verb: Verb) => `Ops::staff.${verb}` as const;
const PAGE = 50;

/** What the decision read as the service, for the command to act on. */
type Facts = { teacherInSchool?: boolean; classroomInSchool?: boolean };

/**
 * The bond's school, as the policy sees it. A teacher or classroom an entry names is checked
 * against that school in the same read, since RLS shows neither to the principal here.
 */
function schoolCapability(
  verb: Verb,
  facts: Facts = {},
  about: { teacherId?: string; classroomId?: string } = {},
): Capability {
  return {
    name: capabilityName(verb),
    resourceType: 'School',
    resolveResource: async (db, scope) => {
      if (scope.entityType !== 'SCHOOL') return null;
      if (about.teacherId) {
        const teacher = await db.query(
          `select 1 from public.bonds
            where user_id = $1::uuid and entity_type = 'SCHOOL' and entity_id = $2
              and capacity = 'teacher' and status = 'active'
            limit 1`,
          [about.teacherId, scope.entityId],
        );
        facts.teacherInSchool = teacher.rows.length > 0;
      }
      if (about.classroomId) {
        const classroom = await db.query(
          `select 1 from public.classrooms
            where id = $1::uuid and school_id::text = $2 and deleted_at is null`,
          [about.classroomId, scope.entityId],
        );
        facts.classroomInSchool = classroom.rows.length > 0;
      }
      return { id: scope.entityId, attributes: { schoolId: scope.entityId } };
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

async function command(
  context: Context,
  signal: AbortSignal,
  verb: Verb,
  input: { bondId: string; idempotencyKey: string },
  payload: Record<string, unknown>,
  mutate: (client: DbClient, scope: ActiveScope) => Promise<LogbookEntry>,
  domainCapability: Capability = schoolCapability(verb),
): Promise<LogbookEntry> {
  const scope = await resolve(context, input.bondId, signal);
  const done = await context.platform.executeAccountCommand({
    scope,
    capability: capabilityName(verb),
    key: input.idempotencyKey,
    payload: payload as OperationJSON,
    domainCapability,
    // One receipt space per bond: the same key through another bond is another request.
    deriveScope: (active) => `bond:${active.bondId}`,
    signal,
    mutate: (client) => mutate(client, scope) as Promise<never>,
  });
  return LogbookEntry.parse(done.result);
}

interface EntryRow {
  id: string;
  school_id: string;
  author_id: string;
  content: string;
  note_type: LogbookEntry['kind'];
  is_pinned: boolean;
  is_done: boolean;
  context_teacher_id: string | null;
  context_classroom_id: string | null;
  target_date: Date | null;
  corrects_note_id: string | null;
  created_at: Date;
  withdrawn_at: Date | null;
}

const ENTRY_SELECT = `select n.id::text, n.school_id::text, n.author_id::text, n.content,
    n.note_type, n.is_pinned, n.is_done, n.context_teacher_id::text,
    n.context_classroom_id::text, n.target_date, n.corrects_note_id::text, n.created_at,
    n.withdrawn_at
  from public.principal_notes n`;

function toEntry(row: EntryRow): LogbookEntry {
  return LogbookEntry.parse({
    id: row.id,
    institutionId: row.school_id,
    authorId: row.author_id,
    content: row.content,
    validFrom: row.created_at.toISOString(),
    state: row.withdrawn_at ? 'ended' : 'active',
    kind: row.note_type,
    pinned: row.is_pinned,
    done: row.is_done,
    aboutTeacherId: row.context_teacher_id,
    aboutClassroomId: row.context_classroom_id,
    targetAt: row.target_date?.toISOString() ?? null,
    corrects: row.corrects_note_id,
    validTo: row.withdrawn_at?.toISOString() ?? null,
  });
}

async function readEntry(db: DbClient, id: string): Promise<LogbookEntry> {
  const row = (await db.query<EntryRow>(`${ENTRY_SELECT} where n.id = $1::uuid`, [id])).rows[0];
  if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
  return toEntry(row);
}

/**
 * The caller's own entry in the bond's school, under lock. RLS shows a principal only their own
 * entries, so one out of sight is someone else's or missing; both read as not found.
 */
async function ownEntry(db: DbClient, id: string, scope: ActiveScope) {
  const row = (
    await db.query<{ author_id: string; withdrawn_at: Date | null }>(
      `select author_id::text, withdrawn_at from public.principal_notes
        where id = $1::uuid and school_id::text = $2 for update`,
      [id, scope.entityId],
    )
  ).rows[0];
  if (!row) throw new ORPCError('NOT_FOUND');
  if (row.author_id !== scope.identity.accountId) throw new ORPCError('NOT_THE_WRITER');
  return row;
}

/** ops.staff.writeNote: an entry only its writer reads. */
export function writeLogbookNote(context: Context, input: StaffWriteNoteInput, signal: AbortSignal) {
  const { bondId, idempotencyKey, ...fields } = input;
  const facts: Facts = {};
  return command(
    context,
    signal,
    'writeNote',
    input,
    fields,
    async (client, scope) => {
      if (facts.teacherInSchool === false || facts.classroomInSchool === false)
        throw new ORPCError('NOT_IN_SCHOOL');
      if (fields.corrects) await ownEntry(client, fields.corrects, scope);
      const made = await client.query<{ id: string }>(
        `insert into public.principal_notes
           (school_id, author_id, content, note_type, is_pinned, context_teacher_id,
            context_classroom_id, target_date, corrects_note_id)
         values ($1::uuid, $2::uuid, $3, $4, $5, $6::uuid, $7::uuid, $8::timestamptz, $9::uuid)
         returning id::text`,
        [
          scope.entityId,
          scope.identity.accountId,
          fields.content,
          fields.kind ?? 'note',
          fields.pinned ?? false,
          fields.aboutTeacherId ?? null,
          fields.aboutClassroomId ?? null,
          fields.targetAt ?? null,
          fields.corrects ?? null,
        ],
      );
      const id = made.rows[0]?.id;
      if (!id) throw new ORPCError('FORBIDDEN');
      return readEntry(client, id);
    },
    schoolCapability('writeNote', facts, {
      teacherId: fields.aboutTeacherId,
      classroomId: fields.aboutClassroomId,
    }),
  );
}

/** One field of the caller's standing entry changes; its words never do. */
function setFlag(
  context: Context,
  signal: AbortSignal,
  verb: 'pinNote' | 'checkNote',
  input: { bondId: string; idempotencyKey: string; noteId: string },
  column: 'is_pinned' | 'is_done',
  value: boolean,
) {
  return command(context, signal, verb, input, { noteId: input.noteId, value }, async (client, scope) => {
    const row = await ownEntry(client, input.noteId, scope);
    if (row.withdrawn_at) throw new ORPCError('ENTRY_WITHDRAWN');
    await client.query(
      `update public.principal_notes set ${column} = $2, updated_at = now() where id = $1::uuid`,
      [input.noteId, value],
    );
    return readEntry(client, input.noteId);
  });
}

/** ops.staff.pinNote: the writer pins or unpins an entry. */
export function pinLogbookNote(context: Context, input: StaffPinNoteInput, signal: AbortSignal) {
  return setFlag(context, signal, 'pinNote', input, 'is_pinned', input.pinned);
}

/** ops.staff.checkNote: the writer checks a to-do off, or back on; it is kept. */
export function checkLogbookNote(context: Context, input: StaffCheckNoteInput, signal: AbortSignal) {
  return setFlag(context, signal, 'checkNote', input, 'is_done', input.done);
}

/** ops.staff.withdrawNote: the entry leaves the logbook; its row is kept. */
export function withdrawLogbookNote(
  context: Context,
  input: StaffWithdrawNoteInput,
  signal: AbortSignal,
) {
  const { noteId } = input;
  return command(context, signal, 'withdrawNote', input, { noteId }, async (client, scope) => {
    const row = await ownEntry(client, noteId, scope);
    if (!row.withdrawn_at)
      await client.query(
        `update public.principal_notes
            set withdrawn_at = now(), withdrawn_by = $2::uuid, updated_at = now()
          where id = $1::uuid`,
        [noteId, scope.identity.accountId],
      );
    return readEntry(client, noteId);
  });
}

/**
 * ops.staff.notes: the caller's own standing entries for the bond's school, newest first. The
 * cursor carries milliseconds, so the order compares at milliseconds too.
 */
export async function listLogbook(
  context: Context,
  input: StaffNotesInput,
  signal: AbortSignal,
): Promise<Logbook> {
  const after = decodeCursor(input.cursor);
  const limit = input.limit ?? PAGE;
  const scope = await resolve(context, input.bondId, signal);
  await context.platform.security.authorizeCapability(scope, schoolCapability('notes'), signal);
  try {
    return await context.platform.withAccountData(context.identity, signal, async (db) => {
      const values: unknown[] = [scope.entityId, scope.identity.accountId];
      const where = ['n.school_id::text = $1', 'n.author_id = $2::uuid', 'n.withdrawn_at is null'];
      if (input.kind) {
        values.push(input.kind);
        where.push(`n.note_type = $${values.length}`);
      }
      if (input.openOnly) where.push(`n.note_type = 'todo' and not n.is_done`);
      if (after) {
        values.push(after[0], after[1]);
        const at = values.length - 1;
        where.push(
          `(date_trunc('milliseconds', n.created_at), n.id) < ($${at}::timestamptz, $${at + 1}::uuid)`,
        );
      }
      values.push(limit + 1);
      const rows = await db.query<EntryRow>(
        `${ENTRY_SELECT} where ${where.join(' and ')}
         order by date_trunc('milliseconds', n.created_at) desc, n.id desc
         limit $${values.length}`,
        values,
      );
      const page = rows.rows.slice(0, limit);
      const last = page.at(-1);
      return Logbook.parse({
        items: page.map(toEntry),
        nextCursor: rows.rows.length > limit && last ? encodeCursor(last.created_at, last.id) : null,
      });
    });
  } catch (error) {
    if (error instanceof ORPCError) throw error;
    throw new ORPCError('SERVICE_UNAVAILABLE');
  }
}
