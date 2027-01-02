// learning.relations, the part built so far: moments a teacher notes about a student.
// Spec: ontology/api/learning/relations.tsp. Card: docs/architecture/domains/learning/relations.md.
// Neev's rule (31 Dec 2026): a personal note is readable only by its writer unless they share it.
// An observation is its writer's alone until they show it to the student or hand it over to the
// student's teachers; which rows each person reads is the database's to decide, under the
// account's RLS (migration 20270101210000). Its words never change.
import { ORPCError } from '@orpc/server';
import {
  type RelationsMomentsInput,
  type RelationsRevealInput,
  type RelationsWithdrawInput,
  type RelationsNoteMomentInput,
  ObservationView,
  Observations,
} from '@repo/core/api/v1/generated/learning.relations';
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

type Verb = 'noteMoment' | 'reveal' | 'withdraw' | 'moments';

export const relationsCapability = (verb: Verb): LearningCapability => `Learning::relations.${verb}`;

const PAGE = 50;

export interface ObservationRow {
  id: string;
  classroom_id: string;
  classroom_student_id: string;
  student_id: string | null;
  author_id: string;
  content: string;
  observation_type: string;
  visibility: string;
  created_at: Date;
  withdrawn_at: Date | null;
}

const SELECT = `select o.id::text, o.classroom_id::text, o.classroom_student_id::text,
    o.student_id::text, o.author_id::text, o.content, o.observation_type, o.visibility,
    o.created_at, o.withdrawn_at
  from public.student_observations o`;

export function toObservation(row: ObservationRow, me: string): ObservationView {
  return ObservationView.parse({
    id: row.id,
    classroomId: row.classroom_id,
    placeId: row.classroom_student_id,
    personId: row.student_id,
    authorId: row.author_id,
    content: row.content,
    kind: row.observation_type,
    visibility: row.visibility,
    mine: row.author_id === me,
    validFrom: row.created_at.toISOString(),
    validTo: row.withdrawn_at?.toISOString() ?? null,
  });
}

async function read(db: DbClient, id: string, me: string) {
  const row = (await db.query<ObservationRow>(`${SELECT} where o.id = $1::uuid`, [id])).rows[0];
  if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
  return toObservation(row, me);
}

/**
 * The caller's own observation, under lock. One out of sight is not found; one they may read
 * but didn't write is not theirs to change.
 */
async function own(db: DbClient, id: string, me: string) {
  const seen = (
    await db.query<{ author_id: string }>(
      'select author_id::text from public.student_observations where id = $1::uuid',
      [id],
    )
  ).rows[0];
  if (!seen) throw new ORPCError('NOT_FOUND');
  if (seen.author_id !== me) throw new ORPCError('NOT_THE_WRITER');
  const row = (
    await db.query<{ withdrawn_at: Date | null; is_finalized: boolean }>(
      'select withdrawn_at, is_finalized from public.student_observations where id = $1::uuid for update',
      [id],
    )
  ).rows[0];
  // The live update policy covers unfinalised rows only, so a finalised one can't be locked.
  if (!row) throw new ORPCError('OBSERVATION_FIXED');
  return row;
}

function command(
  context: Context,
  signal: AbortSignal,
  verb: Verb,
  input: { bondId: string; idempotencyKey: string },
  ref: ClassroomRef,
  payload: Record<string, unknown>,
  mutate: (client: DbClient, facts: ClassroomFacts, me: string) => Promise<ObservationView>,
) {
  const facts: ClassroomFacts = {};
  return classroomCommand(context, signal, {
    capability: relationsCapability(verb),
    bondId: input.bondId,
    key: input.idempotencyKey,
    ref,
    facts,
    payload: payload as never,
    mutate: (client) => mutate(client, facts, context.identity.accountId) as never,
  }).then((result) => ObservationView.parse(result));
}

/** learning.relations.noteMoment: about a student with an active place; only its writer reads it. */
export function noteMoment(context: Context, input: RelationsNoteMomentInput, signal: AbortSignal) {
  const { bondId, idempotencyKey, ...fields } = input;
  return command(
    context,
    signal,
    'noteMoment',
    input,
    { classroomId: fields.classroomId },
    fields,
    async (client, facts, me) => {
      if (facts.archived) throw new ORPCError('CLASSROOM_CLOSED');
      const place = (
        await client.query<{ student_id: string | null }>(
          `select student_id::text from public.classroom_students
            where id = $1::uuid and classroom_id = $2::uuid and status = 'active'`,
          [fields.placeId, fields.classroomId],
        )
      ).rows[0];
      if (!place) throw new ORPCError('NOT_FOUND');
      const made = await client.query<{ id: string }>(
        `insert into public.student_observations
           (classroom_id, classroom_student_id, student_id, author_id, content, observation_type,
            visibility, honesty_declaration_accepted)
         values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6, 'private', $7)
         returning id::text`,
        [
          fields.classroomId,
          fields.placeId,
          place.student_id,
          me,
          fields.content,
          fields.kind ?? 'neutral',
          fields.honestyDeclared ?? false,
        ],
      );
      const id = made.rows[0]?.id;
      if (!id) throw new ORPCError('FORBIDDEN');
      return read(client, id, me);
    },
  );
}

/** learning.relations.reveal: its writer chooses who reads it; the words stay. */
export function revealMoment(context: Context, input: RelationsRevealInput, signal: AbortSignal) {
  const { observationId, visibility } = input;
  return command(
    context,
    signal,
    'reveal',
    input,
    { observationId },
    { observationId, visibility },
    async (client, _facts, me) => {
      const row = await own(client, observationId, me);
      if (row.withdrawn_at || row.is_finalized) throw new ORPCError('OBSERVATION_FIXED');
      await client.query(
        'update public.student_observations set visibility = $2, updated_at = now() where id = $1::uuid',
        [observationId, visibility],
      );
      return read(client, observationId, me);
    },
  );
}

/** learning.relations.withdraw: nobody else reads it any more; its row is kept. */
export function withdrawMoment(
  context: Context,
  input: RelationsWithdrawInput,
  signal: AbortSignal,
) {
  const { observationId } = input;
  return command(
    context,
    signal,
    'withdraw',
    input,
    { observationId },
    { observationId },
    async (client, _facts, me) => {
      const row = await own(client, observationId, me);
      if (!row.withdrawn_at)
        await client.query(
          `update public.student_observations
              set withdrawn_at = now(), withdrawn_by = $2::uuid, updated_at = now()
            where id = $1::uuid`,
          [observationId, me],
        );
      return read(client, observationId, me);
    },
  );
}

/**
 * learning.relations.moments: RLS leaves a teacher their own and those handed over about
 * students on their rolls, and a student what was shown to them. Newest first; the cursor
 * carries milliseconds, so the order compares at milliseconds too.
 */
export function listMoments(
  context: Context,
  input: RelationsMomentsInput,
  signal: AbortSignal,
): Promise<Observations> {
  const after = decodeCursor(input.cursor);
  const limit = input.limit ?? PAGE;
  const me = context.identity.accountId;
  return classroomQuery(context, signal, {
    capability: relationsCapability('moments'),
    bondId: input.bondId,
    ref: { classroomId: input.classroomId },
    read: async (db) => {
      // A handed-over observation is about the student, so a teacher sees those written in
      // other classrooms too, for the students on this roll.
      const rows = await db.query<ObservationRow>(
        `${SELECT}
          where (o.classroom_id = $1::uuid
                 or (o.author_id <> $3::uuid and o.visibility = 'handover_visible'
                     and o.student_id in (
                       select cs.student_id from public.classroom_students cs
                        where cs.classroom_id = $1::uuid and cs.status = 'active')))
            and ($2::uuid is null or o.classroom_student_id = $2::uuid
                 or o.student_id = (select cs.student_id from public.classroom_students cs
                                     where cs.id = $2::uuid))
            and (o.withdrawn_at is null or ($4::boolean and o.author_id = $3::uuid))
            and ($5::timestamptz is null
                 or (date_trunc('milliseconds', o.created_at), o.id) < ($5::timestamptz, $6::uuid))
          order by date_trunc('milliseconds', o.created_at) desc, o.id desc
          limit $7`,
        [
          input.classroomId,
          input.placeId ?? null,
          me,
          input.withWithdrawn ?? false,
          after?.[0] ?? null,
          after?.[1] ?? null,
          limit + 1,
        ],
      );
      const page = rows.rows.slice(0, limit);
      const last = page.at(-1);
      return Observations.parse({
        items: page.map((o) => toObservation(o, me)),
        nextCursor: rows.rows.length > limit && last ? encodeCursor(last.created_at, last.id) : null,
      });
    },
  });
}
