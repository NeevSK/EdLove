// learning.notes, written top down and carried all the way through.
// Spec: ontology/api/learning/notes.tsp. Card: docs/architecture/domains/learning/notes.md.
// Neev's rule (31 Dec 2026): a personal note is readable only by its writer unless they share it.
// The Learning Cedar policies say who may ask at all; which notes each person then reads is the
// database's to decide, under the account's RLS, from the note's standing shares (migration
// 20270101200000). Only the writer pins, withdraws, shares or unshares, and a note's words are
// never rewritten: a correction is a new note that names the one it corrects.
import { ORPCError } from '@orpc/server';
import {
  type NotesListInput,
  type NotesPinInput,
  type NotesShareInput,
  type NotesUnshareInput,
  type NotesWithdrawInput,
  type NotesWriteInput,
  NoteView,
  Notes,
} from '@repo/core/api/v1/generated/learning.notes';
import { canMove } from '@repo/core/ontology/generated/lifecycles';
import type { DbClient } from '../core/dbPort';
import { decodeCursor, encodeCursor } from '../core/cursor';
import {
  type ClassroomFacts,
  type ClassroomRef,
  type Context,
  classroomCommand,
  classroomQuery,
  type LearningCapability,
} from './classroom';

type Verb =
  | 'write'
  | 'pin'
  | 'withdraw'
  | 'share'
  | 'unshare'
  | 'list'
  | 'writeRecord'
  | 'makeOfficial'
  | 'correctRecord'
  | 'respond'
  | 'records';

export const notesCapability = (verb: Verb): LearningCapability => `Learning::notes.${verb}`;

const PAGE = 50;

export interface NoteRow {
  id: string;
  classroom_id: string;
  author_id: string;
  content: string;
  note_type: string;
  is_pinned: boolean;
  corrects_note_id: string | null;
  created_at: Date;
  withdrawn_at: Date | null;
}

export interface ShareRow {
  id: string;
  note_id: string;
  audience: string;
  shared_at: Date;
  withdrawn_at: Date | null;
}

const NOTE_SELECT = `select n.id::text, n.classroom_id::text, n.author_id::text, n.content, n.note_type,
    n.is_pinned, n.corrects_note_id::text, n.created_at, n.withdrawn_at
  from public.classroom_notes n`;

const SHARE_SELECT = `select s.id::text, s.note_id::text, s.audience, s.shared_at, s.withdrawn_at
  from public.classroom_note_shares s`;

/** A note as the caller sees it. Its shares are shown to its writer alone. */
export function toNote(row: NoteRow, me: string, shares: readonly ShareRow[]): NoteView {
  const mine = row.author_id === me;
  return NoteView.parse({
    id: row.id,
    classroomId: row.classroom_id,
    authorId: row.author_id,
    content: row.content,
    state: row.withdrawn_at ? 'ended' : 'active',
    validFrom: row.created_at.toISOString(),
    kind: row.note_type,
    pinned: row.is_pinned,
    mine,
    corrects: row.corrects_note_id,
    validTo: row.withdrawn_at?.toISOString() ?? null,
    shares: mine
      ? shares.map((s) => ({
          id: s.id,
          noteId: s.note_id,
          audience: s.audience,
          state: s.withdrawn_at ? 'ended' : 'held',
          validFrom: s.shared_at.toISOString(),
          validTo: s.withdrawn_at?.toISOString() ?? null,
        }))
      : [],
  });
}

async function sharesOf(db: DbClient, noteIds: readonly string[]) {
  if (!noteIds.length) return new Map<string, ShareRow[]>();
  const rows = await db.query<ShareRow>(
    `${SHARE_SELECT} where s.note_id = any($1::uuid[]) order by s.shared_at, s.id`,
    [noteIds],
  );
  const byNote = new Map<string, ShareRow[]>();
  for (const row of rows.rows) byNote.set(row.note_id, [...(byNote.get(row.note_id) ?? []), row]);
  return byNote;
}

async function readNote(db: DbClient, noteId: string, me: string): Promise<NoteView> {
  const row = (await db.query<NoteRow>(`${NOTE_SELECT} where n.id = $1::uuid`, [noteId])).rows[0];
  if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
  return toNote(row, me, (await sharesOf(db, [noteId])).get(noteId) ?? []);
}

/**
 * The caller's own note, under lock. A note out of the caller's sight is not found; one they
 * may read but didn't write is not theirs to change.
 */
async function ownNote(db: DbClient, noteId: string, me: string) {
  const seen = (
    await db.query<{ author_id: string }>(
      'select author_id::text from public.classroom_notes where id = $1::uuid',
      [noteId],
    )
  ).rows[0];
  if (!seen) throw new ORPCError('NOT_FOUND');
  if (seen.author_id !== me) throw new ORPCError('NOT_THE_WRITER');
  const row = (
    await db.query<{ withdrawn_at: Date | null }>(
      'select withdrawn_at from public.classroom_notes where id = $1::uuid for update',
      [noteId],
    )
  ).rows[0];
  if (!row) throw new ORPCError('NOT_FOUND');
  return row;
}

/** The old column read by clients from before the API: `class` while a public share stands. */
async function mirrorVisibility(db: DbClient, noteId: string) {
  await db.query(
    `update public.classroom_notes n
        set visibility = case when exists (
              select 1 from public.classroom_note_shares s
               where s.note_id = n.id and s.audience = 'public' and s.withdrawn_at is null)
            then 'class' else 'private' end
      where n.id = $1::uuid`,
    [noteId],
  );
}

function command(
  context: Context,
  signal: AbortSignal,
  verb: Verb,
  input: { bondId: string; idempotencyKey: string },
  ref: ClassroomRef,
  payload: Record<string, unknown>,
  mutate: (client: DbClient, facts: ClassroomFacts, me: string) => Promise<NoteView>,
) {
  const facts: ClassroomFacts = {};
  return classroomCommand(context, signal, {
    capability: notesCapability(verb),
    bondId: input.bondId,
    key: input.idempotencyKey,
    ref,
    facts,
    payload: payload as never,
    mutate: (client) => mutate(client, facts, context.identity.accountId) as never,
  }).then((result) => NoteView.parse(result));
}

/** learning.notes.write: a note only its writer reads, until they share it. */
export function writeNote(context: Context, input: NotesWriteInput, signal: AbortSignal) {
  const { bondId, idempotencyKey, ...fields } = input;
  return command(context, signal, 'write', input, { classroomId: fields.classroomId }, fields, async (client, facts, me) => {
    if (facts.archived) throw new ORPCError('CLASSROOM_CLOSED');
    if (fields.corrects) {
      const corrected = await client.query(
        `select 1 from public.classroom_notes
          where id = $1::uuid and classroom_id = $2::uuid and author_id = $3::uuid`,
        [fields.corrects, fields.classroomId, me],
      );
      if (!corrected.rows.length) throw new ORPCError('NOT_FOUND');
    }
    const made = await client.query<{ id: string }>(
      `insert into public.classroom_notes
         (classroom_id, author_id, content, note_type, visibility, is_pinned, corrects_note_id)
       values ($1::uuid, $2::uuid, $3, $4, 'private', $5, $6::uuid)
       returning id::text`,
      [
        fields.classroomId,
        me,
        fields.content,
        fields.kind ?? 'note',
        fields.pinned ?? false,
        fields.corrects ?? null,
      ],
    );
    const id = made.rows[0]?.id;
    if (!id) throw new ORPCError('FORBIDDEN');
    return readNote(client, id, me);
  });
}

/** learning.notes.pin: the writer pins or unpins; the words stay as written. */
export function pinNote(context: Context, input: NotesPinInput, signal: AbortSignal) {
  const { noteId, pinned } = input;
  return command(context, signal, 'pin', input, { noteId }, { noteId, pinned }, async (client, _facts, me) => {
    const row = await ownNote(client, noteId, me);
    if (row.withdrawn_at) throw new ORPCError('NOTE_WITHDRAWN');
    await client.query(
      'update public.classroom_notes set is_pinned = $2, updated_at = now() where id = $1::uuid',
      [noteId, pinned],
    );
    return readNote(client, noteId, me);
  });
}

/** learning.notes.withdraw: nobody reads it any more and its shares end; the row is kept. */
export function withdrawNote(context: Context, input: NotesWithdrawInput, signal: AbortSignal) {
  const { noteId } = input;
  return command(context, signal, 'withdraw', input, { noteId }, { noteId }, async (client, _facts, me) => {
    const row = await ownNote(client, noteId, me);
    if (!row.withdrawn_at) {
      await client.query(
        `update public.classroom_note_shares set withdrawn_at = now(), withdrawn_by = $2::uuid
          where note_id = $1::uuid and withdrawn_at is null`,
        [noteId, me],
      );
      await client.query(
        `update public.classroom_notes
            set withdrawn_at = now(), withdrawn_by = $2::uuid, updated_at = now()
          where id = $1::uuid`,
        [noteId, me],
      );
      await mirrorVisibility(client, noteId);
    }
    return readNote(client, noteId, me);
  });
}

/** learning.notes.share: the writer lets an audience read it; one standing share per audience. */
export function shareNote(context: Context, input: NotesShareInput, signal: AbortSignal) {
  const { noteId, audience } = input;
  return command(context, signal, 'share', input, { noteId }, { noteId, audience }, async (client, _facts, me) => {
    const row = await ownNote(client, noteId, me);
    if (row.withdrawn_at) throw new ORPCError('NOTE_WITHDRAWN');
    await client.query(
      `insert into public.classroom_note_shares (note_id, audience, shared_by)
       values ($1::uuid, $2, $3::uuid)
       on conflict (note_id, audience) where withdrawn_at is null do nothing`,
      [noteId, audience, me],
    );
    await mirrorVisibility(client, noteId);
    return readNote(client, noteId, me);
  });
}

/** learning.notes.unshare: the writer takes a share back. */
export function unshareNote(context: Context, input: NotesUnshareInput, signal: AbortSignal) {
  const { shareId } = input;
  return command(context, signal, 'unshare', input, { shareId }, { shareId }, async (client, _facts, me) => {
    // Share rows are the writer's alone to see, so one out of sight is someone else's.
    const share = (
      await client.query<{ note_id: string; withdrawn_at: Date | null }>(
        'select note_id::text, withdrawn_at from public.classroom_note_shares where id = $1::uuid for update',
        [shareId],
      )
    ).rows[0];
    if (!share) throw new ORPCError('NOT_THE_WRITER');
    await ownNote(client, share.note_id, me);
    if (!share.withdrawn_at) {
      if (canMove('NoteShare', 'note.unshare', 'held') !== 'ended') throw new ORPCError('SERVICE_UNAVAILABLE');
      await client.query(
        `update public.classroom_note_shares set withdrawn_at = now(), withdrawn_by = $2::uuid
          where id = $1::uuid`,
        [shareId, me],
      );
      await mirrorVisibility(client, share.note_id);
    }
    return readNote(client, share.note_id, me);
  });
}

/**
 * learning.notes.list: the caller's own notes and those shared with them, newest first. The
 * cursor carries milliseconds, so the order compares at milliseconds too.
 */
export function listNotes(context: Context, input: NotesListInput, signal: AbortSignal): Promise<Notes> {
  const after = decodeCursor(input.cursor);
  const limit = input.limit ?? PAGE;
  const me = context.identity.accountId;
  return classroomQuery(context, signal, {
    capability: notesCapability('list'),
    bondId: input.bondId,
    ref: { classroomId: input.classroomId },
    read: async (db) => {
      const rows = await db.query<NoteRow>(
        `${NOTE_SELECT}
          where n.classroom_id = $1::uuid
            and (n.withdrawn_at is null or ($2::boolean and n.author_id = $3::uuid))
            and ($4::timestamptz is null
                 or (date_trunc('milliseconds', n.created_at), n.id) < ($4::timestamptz, $5::uuid))
          order by date_trunc('milliseconds', n.created_at) desc, n.id desc
          limit $6`,
        [input.classroomId, input.withWithdrawn ?? false, me, after?.[0] ?? null, after?.[1] ?? null, limit + 1],
      );
      const page = rows.rows.slice(0, limit);
      const shares = await sharesOf(
        db,
        page.filter((n) => n.author_id === me).map((n) => n.id),
      );
      const last = page.at(-1);
      return Notes.parse({
        items: page.map((n) => toNote(n, me, shares.get(n.id) ?? [])),
        nextCursor: rows.rows.length > limit && last ? encodeCursor(last.created_at, last.id) : null,
      });
    },
  });
}
