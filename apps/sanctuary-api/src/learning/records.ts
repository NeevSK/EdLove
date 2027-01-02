// learning.notes, its official records: what the school officially records about a student.
// Spec: ontology/api/learning/notes.tsp. Card: docs/architecture/domains/learning/notes.md.
// Neev's rule (31 Dec 2026): anything the school officially needs is asked for, never read from
// notes. A record is the open way: written about a student with a reason, readable by them, and
// they are told. The notice is an effect staged in the same transaction as the record, so a
// record can't be written without it. A record is never edited: a correction is a new record
// naming it (migration 20270101220000). Working default from decision record
// docs/decisions/2026-12-31-personal-notes-stay-personal.md, not a decision of Neev's.
import { ORPCError } from '@orpc/server';
import {
  type NotesCorrectRecordInput,
  type NotesMakeOfficialInput,
  type NotesRecordsInput,
  type NotesRespondInput,
  type NotesWriteRecordInput,
  Records,
  RecordView,
} from '@repo/core/api/v1/generated/learning.notes';
import type { DbClient } from '../core/dbPort';
import type { EffectInput } from '../operations/store';
import { decodeCursor, encodeCursor } from '../core/cursor';
import {
  type ClassroomFacts,
  type ClassroomRef,
  type Context,
  classroomCommand,
  classroomQuery,
} from './classroom';
import { notesCapability } from './notes';

const PAGE = 50;

export interface RecordRow {
  id: string;
  classroom_id: string;
  about_person_id: string;
  recorded_by: string;
  content: string;
  reason: string;
  made_from_note_id: string | null;
  corrects_record_id: string | null;
  corrected_by: string | null;
  created_at: Date;
}

export interface ResponseRow {
  id: string;
  record_id: string;
  person_id: string;
  content: string;
  created_at: Date;
}

const SELECT = `select r.id::text, r.classroom_id::text, r.about_person_id::text, r.recorded_by::text,
    r.content, r.reason, r.made_from_note_id::text, r.corrects_record_id::text,
    (select n.id::text from public.official_records n where n.corrects_record_id = r.id) as corrected_by,
    r.created_at
  from public.official_records r`;

/** A record as the caller sees it. Which note it came from is its writer's to know. */
export function toRecord(row: RecordRow, me: string, responses: readonly ResponseRow[]): RecordView {
  return RecordView.parse({
    id: row.id,
    personId: row.about_person_id,
    recordedById: row.recorded_by,
    content: row.content,
    reason: row.reason,
    madeFromId: row.recorded_by === me ? row.made_from_note_id : null,
    correctsId: row.corrects_record_id,
    state: row.corrected_by ? 'corrected' : 'written',
    validFrom: row.created_at.toISOString(),
    classroomId: row.classroom_id,
    correctedBy: row.corrected_by,
    responses: responses.map((a) => ({
      id: a.id,
      recordId: a.record_id,
      personId: a.person_id,
      content: a.content,
      validFrom: a.created_at.toISOString(),
    })),
  });
}

async function responsesOf(db: DbClient, ids: readonly string[]) {
  const byRecord = new Map<string, ResponseRow[]>();
  if (!ids.length) return byRecord;
  const rows = await db.query<ResponseRow>(
    `select id::text, record_id::text, person_id::text, content, created_at
       from public.official_record_responses where record_id = any($1::uuid[])
      order by created_at, id`,
    [ids],
  );
  for (const row of rows.rows) byRecord.set(row.record_id, [...(byRecord.get(row.record_id) ?? []), row]);
  return byRecord;
}

async function readRecord(db: DbClient, id: string, me: string) {
  const row = (await db.query<RecordRow>(`${SELECT} where r.id = $1::uuid`, [id])).rows[0];
  if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
  return toRecord(row, me, (await responsesOf(db, [id])).get(id) ?? []);
}

/** The notice, as an effect: identifiers only, never the record's words. */
export function notice(
  name: 'record.written' | 'record.corrected' | 'record.answered',
  record: { id: string; classroomId: string },
  tell: string,
  key: string,
): EffectInput {
  return {
    name,
    key: `${name}:${key}`,
    payload: { recordId: record.id, classroomId: record.classroomId, tell },
    privacyClass: 'restricted',
    purpose:
      name === 'record.answered'
        ? 'Tell the writer of an official record that it was answered'
        : 'Tell a person that an official record about them was written',
  };
}

/** The student on an active, claimed place in the classroom, or NOT_IN_CLASSROOM. */
async function studentOn(db: DbClient, classroomId: string, placeId: string) {
  const place = (
    await db.query<{ student_id: string | null }>(
      `select student_id::text from public.classroom_students
        where id = $1::uuid and classroom_id = $2::uuid and status = 'active'`,
      [placeId, classroomId],
    )
  ).rows[0];
  if (!place?.student_id) throw new ORPCError('NOT_IN_CLASSROOM');
  return place.student_id;
}

function command(
  context: Context,
  signal: AbortSignal,
  verb: 'writeRecord' | 'makeOfficial' | 'correctRecord' | 'respond',
  input: { bondId: string; idempotencyKey: string },
  ref: ClassroomRef,
  payload: Record<string, unknown>,
  mutate: (
    client: DbClient,
    facts: ClassroomFacts,
    me: string,
    stage: (intent: EffectInput) => Promise<string>,
  ) => Promise<RecordView>,
) {
  const facts: ClassroomFacts = {};
  return classroomCommand(context, signal, {
    capability: notesCapability(verb),
    bondId: input.bondId,
    key: input.idempotencyKey,
    ref,
    facts,
    payload: payload as never,
    mutate: (client, _scope, stage) =>
      mutate(client, facts, context.identity.accountId, stage) as never,
  }).then((result) => RecordView.parse(result));
}

async function insertRecord(
  client: DbClient,
  fields: {
    classroomId: string;
    about: string;
    me: string;
    content: string;
    reason: string;
    madeFrom?: string;
    corrects?: string;
  },
) {
  const made = await client.query<{ id: string }>(
    `insert into public.official_records
       (classroom_id, about_person_id, recorded_by, content, reason, made_from_note_id, corrects_record_id)
     values ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6::uuid, $7::uuid)
     returning id::text`,
    [
      fields.classroomId,
      fields.about,
      fields.me,
      fields.content,
      fields.reason,
      fields.madeFrom ?? null,
      fields.corrects ?? null,
    ],
  );
  const id = made.rows[0]?.id;
  if (!id) throw new ORPCError('FORBIDDEN');
  return id;
}

/** learning.notes.writeRecord: written openly about a student on the roll; they are told. */
export function writeRecord(context: Context, input: NotesWriteRecordInput, signal: AbortSignal) {
  const { bondId, idempotencyKey, ...fields } = input;
  return command(
    context,
    signal,
    'writeRecord',
    input,
    { classroomId: fields.classroomId },
    fields,
    async (client, facts, me, stage) => {
      if (facts.archived) throw new ORPCError('CLASSROOM_CLOSED');
      const about = await studentOn(client, fields.classroomId, fields.placeId);
      const id = await insertRecord(client, { ...fields, about, me });
      await stage(notice('record.written', { id, classroomId: fields.classroomId }, about, id));
      return readRecord(client, id, me);
    },
  );
}

/** learning.notes.makeOfficial: the writer copies their note into a record; the note stays theirs. */
export function makeOfficial(context: Context, input: NotesMakeOfficialInput, signal: AbortSignal) {
  const { noteId, placeId, reason } = input;
  return command(
    context,
    signal,
    'makeOfficial',
    input,
    { noteId },
    { noteId, placeId, reason },
    async (client, facts, me, stage) => {
      if (facts.archived) throw new ORPCError('CLASSROOM_CLOSED');
      const note = (
        await client.query<{
          author_id: string;
          classroom_id: string;
          content: string;
          withdrawn_at: Date | null;
        }>(
          `select author_id::text, classroom_id::text, content, withdrawn_at
             from public.classroom_notes where id = $1::uuid`,
          [noteId],
        )
      ).rows[0];
      if (!note) throw new ORPCError('NOT_FOUND');
      if (note.author_id !== me) throw new ORPCError('NOT_THE_WRITER');
      if (note.withdrawn_at) throw new ORPCError('NOTE_WITHDRAWN');
      const about = await studentOn(client, note.classroom_id, placeId);
      const id = await insertRecord(client, {
        classroomId: note.classroom_id,
        about,
        me,
        content: note.content,
        reason,
        madeFrom: noteId,
      });
      await stage(notice('record.written', { id, classroomId: note.classroom_id }, about, id));
      return readRecord(client, id, me);
    },
  );
}

/** learning.notes.correctRecord: a new record names the old one, which reads as corrected. */
export function correctRecord(context: Context, input: NotesCorrectRecordInput, signal: AbortSignal) {
  const { recordId, content, reason } = input;
  return command(
    context,
    signal,
    'correctRecord',
    input,
    { recordId },
    { recordId, content, reason },
    async (client, _facts, me, stage) => {
      const old = (await client.query<RecordRow>(`${SELECT} where r.id = $1::uuid`, [recordId])).rows[0];
      if (!old) throw new ORPCError('NOT_FOUND');
      if (old.recorded_by !== me) throw new ORPCError('NOT_THE_WRITER');
      if (old.corrected_by) throw new ORPCError('RECORD_CORRECTED');
      let id: string;
      try {
        id = await insertRecord(client, {
          classroomId: old.classroom_id,
          about: old.about_person_id,
          me,
          content,
          reason,
          corrects: recordId,
        });
      } catch (error) {
        // Two corrections at once: the unique correction wins once.
        if ((error as { code?: string }).code === '23505') throw new ORPCError('RECORD_CORRECTED');
        throw error;
      }
      await stage(
        notice('record.corrected', { id, classroomId: old.classroom_id }, old.about_person_id, id),
      );
      return readRecord(client, id, me);
    },
  );
}

/** learning.notes.respond: the student answers; it stays beside the record; the writer is told. */
export function respondToRecord(context: Context, input: NotesRespondInput, signal: AbortSignal) {
  const { recordId, content } = input;
  return command(
    context,
    signal,
    'respond',
    input,
    { recordId },
    { recordId, content },
    async (client, _facts, me, stage) => {
      const record = (await client.query<RecordRow>(`${SELECT} where r.id = $1::uuid`, [recordId]))
        .rows[0];
      if (!record) throw new ORPCError('NOT_FOUND');
      if (record.about_person_id !== me) throw new ORPCError('NOT_ABOUT_YOU');
      const made = await client.query<{ id: string }>(
        `insert into public.official_record_responses (record_id, person_id, content)
         values ($1::uuid, $2::uuid, $3) returning id::text`,
        [recordId, me, content],
      );
      const answer = made.rows[0]?.id;
      if (!answer) throw new ORPCError('FORBIDDEN');
      await stage(
        notice('record.answered', { id: recordId, classroomId: record.classroom_id }, record.recorded_by, answer),
      );
      return readRecord(client, recordId, me);
    },
  );
}

/**
 * learning.notes.records: RLS leaves a teacher the records they wrote, the principal all, and
 * a student every record about them. Newest first, at milliseconds like every cursor here.
 */
export function listRecords(context: Context, input: NotesRecordsInput, signal: AbortSignal): Promise<Records> {
  const after = decodeCursor(input.cursor);
  const limit = input.limit ?? PAGE;
  const me = context.identity.accountId;
  return classroomQuery(context, signal, {
    capability: notesCapability('records'),
    bondId: input.bondId,
    ref: { classroomId: input.classroomId },
    read: async (db) => {
      const rows = await db.query<RecordRow>(
        `${SELECT}
          where r.classroom_id = $1::uuid
            and ($2::timestamptz is null
                 or (date_trunc('milliseconds', r.created_at), r.id) < ($2::timestamptz, $3::uuid))
          order by date_trunc('milliseconds', r.created_at) desc, r.id desc
          limit $4`,
        [input.classroomId, after?.[0] ?? null, after?.[1] ?? null, limit + 1],
      );
      const page = rows.rows.slice(0, limit);
      const answers = await responsesOf(
        db,
        page.map((r) => r.id),
      );
      const last = page.at(-1);
      return Records.parse({
        items: page.map((r) => toRecord(r, me, answers.get(r.id) ?? [])),
        nextCursor: rows.rows.length > limit && last ? encodeCursor(last.created_at, last.id) : null,
      });
    },
  });
}
