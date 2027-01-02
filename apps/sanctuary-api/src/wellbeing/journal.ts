// wellbeing.journal (docs/architecture/domains/wellbeing/journal.md): what a person writes for
// themselves, decisions they note to look back on, and what they burn to let go. Runs as the
// caller under RLS; the tables' own-row policies are the authority, and the queries also name the
// caller so nothing else could ever be read here.
import type {
  DecisionView,
  Decisions,
  JournalBurnedInput,
  JournalDecisionsInput,
  JournalEntries,
  JournalEntriesInput,
  JournalEntryView,
  JournalNoteDecisionInput,
  JournalReviewInput,
  JournalWriteInput,
  LetGoView,
  LetGoes,
} from '@repo/core/api/v1/generated/wellbeing.journal';
import type { PracticeTodayInput, Today } from '@repo/core/api/v1/generated/wellbeing.practice';
import { ORPCError } from '@orpc/server';
import { decodeCursor, encodeCursor } from '../core/cursor';
import type { DbClient } from '../core/dbPort';

const iso = (at: Date | string) => (at instanceof Date ? at.toISOString() : new Date(at).toISOString());

/** Rows after the cursor, newest first, and the cursor for the next page. */
function page<T extends { created_at: Date | string; id: string }>(rows: T[], limit: number) {
  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  return { items, nextCursor: rows.length > limit && last ? encodeCursor(iso(last.created_at), last.id) : null };
}

function after(cursor: string | undefined): [string | null, string | null] {
  const at = decodeCursor(cursor);
  return at ? [at[0], at[1]] : [null, null];
}

interface EntryRow {
  id: string;
  user_id: string;
  content: string;
  created_at: Date | string;
}

const entry = (row: EntryRow): JournalEntryView => ({
  id: row.id,
  personId: row.user_id,
  content: row.content,
  validFrom: iso(row.created_at),
});

export async function writeEntry(db: DbClient, accountId: string, input: JournalWriteInput): Promise<JournalEntryView> {
  const res = await db.query<EntryRow>(
    `insert into public.journal_entries (user_id, content) values ($1, $2)
     returning id, user_id, content, created_at`,
    [accountId, input.content],
  );
  const row = res.rows[0];
  if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
  return entry(row);
}

export async function listEntries(db: DbClient, accountId: string, input: JournalEntriesInput): Promise<JournalEntries> {
  const limit = input.limit ?? 20;
  const [at, id] = after(input.cursor);
  const res = await db.query<EntryRow>(
    `select id, user_id, content, created_at from public.journal_entries
      where user_id = $1 and ($2::timestamptz is null or (created_at, id) < ($2::timestamptz, $3::uuid))
      order by created_at desc, id desc limit $4`,
    [accountId, at, id, limit + 1],
  );
  const { items, nextCursor } = page(res.rows, limit);
  return { items: items.map(entry), nextCursor };
}

interface DecisionRow {
  id: string;
  user_id: string;
  decision_text: string;
  context: string | null;
  is_reviewed: boolean;
  created_at: Date | string;
}

const DECISION = 'id, user_id, decision_text, context, is_reviewed, created_at';

const decision = (row: DecisionRow): DecisionView => ({
  id: row.id,
  personId: row.user_id,
  content: row.decision_text,
  context: row.context,
  reviewed: row.is_reviewed,
  validFrom: iso(row.created_at),
});

/**
 * Notes a decision. The same idempotency key with the same words replays the first; with other
 * words, or a key already used by someone else, it is CONFLICT.
 */
export async function noteDecision(
  db: DbClient,
  accountId: string,
  input: JournalNoteDecisionInput,
): Promise<DecisionView> {
  const context = input.context ?? null;
  const replay = async () => {
    const seen = await db.query<DecisionRow>(
      `select ${DECISION} from public.decision_journals where user_id = $1 and idempotency_key = $2`,
      [accountId, input.idempotencyKey],
    );
    const row = seen.rows[0];
    if (!row) return null;
    if (row.decision_text !== input.decision || row.context !== context) throw new ORPCError('CONFLICT');
    return decision(row);
  };
  const first = await replay();
  if (first) return first;
  await db.query('savepoint decision_note');
  try {
    const res = await db.query<DecisionRow>(
      `insert into public.decision_journals (user_id, decision_text, context, idempotency_key)
       values ($1, $2, $3, $4) returning ${DECISION}`,
      [accountId, input.decision, context, input.idempotencyKey],
    );
    await db.query('release savepoint decision_note');
    const row = res.rows[0];
    if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
    return decision(row);
  } catch (error) {
    if ((error as { code?: string }).code !== '23505') throw error;
    await db.query('rollback to savepoint decision_note');
    // A race with the caller's own retry replays it; anyone else's key is a conflict.
    const raced = await replay();
    if (raced) return raced;
    throw new ORPCError('CONFLICT');
  }
}

export async function listDecisions(db: DbClient, accountId: string, input: JournalDecisionsInput): Promise<Decisions> {
  const limit = input.limit ?? 20;
  const [at, id] = after(input.cursor);
  const res = await db.query<DecisionRow>(
    `select ${DECISION} from public.decision_journals
      where user_id = $1 and ($2::boolean is null or is_reviewed = $2)
        and ($3::timestamptz is null or (created_at, id) < ($3::timestamptz, $4::uuid))
      order by created_at desc, id desc limit $5`,
    [accountId, input.reviewed ?? null, at, id, limit + 1],
  );
  const { items, nextCursor } = page(res.rows, limit);
  return { items: items.map(decision), nextCursor };
}

export async function reviewDecision(db: DbClient, accountId: string, input: JournalReviewInput): Promise<DecisionView> {
  const res = await db.query<DecisionRow>(
    `update public.decision_journals set is_reviewed = true
      where id = $1 and user_id = $2 returning ${DECISION}`,
    [input.decisionId, accountId],
  );
  const row = res.rows[0];
  if (!row) throw new ORPCError('NOT_FOUND');
  return decision(row);
}

interface BurnRow {
  id: string;
  user_id: string;
  created_at: Date | string;
  burned_at: Date | string | null;
}

const letGo = (row: BurnRow): LetGoView => ({
  id: row.id,
  personId: row.user_id,
  validFrom: iso(row.burned_at ?? row.created_at),
});

/** Records that the caller burned something. No words are stored (before 6 Nov, 50 characters were). */
export async function burn(db: DbClient, accountId: string, _input: unknown): Promise<LetGoView> {
  const res = await db.query<BurnRow>(
    `insert into public.fire_journal (user_id, content_preview, is_burned, burned_at)
     values ($1, null, true, now()) returning id, user_id, created_at, burned_at`,
    [accountId],
  );
  const row = res.rows[0];
  if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
  return letGo(row);
}

export async function listBurned(db: DbClient, accountId: string, input: JournalBurnedInput): Promise<LetGoes> {
  const limit = input.limit ?? 20;
  const [at, id] = after(input.cursor);
  const res = await db.query<BurnRow>(
    `select id, user_id, created_at, burned_at from public.fire_journal
      where user_id = $1 and is_burned is true
        and ($2::timestamptz is null or (created_at, id) < ($2::timestamptz, $3::uuid))
      order by created_at desc, id desc limit $4`,
    [accountId, at, id, limit + 1],
  );
  const { items, nextCursor } = page(res.rows, limit);
  return { items: items.map(letGo), nextCursor };
}

interface ThoughtRow {
  id: string;
  type: 'motivation' | 'did_you_know';
  content: string;
  author: string | null;
  date: Date | string;
  created_at: Date | string | null;
}

const day = (value: Date | string) =>
  value instanceof Date
    ? `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
    : String(value).slice(0, 10);

/** The day's thoughts, one of each kind at most; the date is Sri Lanka's today unless given. */
export async function todaysThoughts(db: DbClient, input: PracticeTodayInput): Promise<Today> {
  const res = await db.query<ThoughtRow>(
    `select distinct on (type) id, type, content, author, date::text as date, created_at
       from public.daily_content
      where date = coalesce($1::date, (now() at time zone 'Asia/Colombo')::date) and active is not false
      order by type, created_at desc nulls last, id`,
    [input.date ?? null],
  );
  const view = (type: ThoughtRow['type']) => {
    const row = res.rows.find((r) => r.type === type);
    return row
      ? {
          id: row.id,
          kind: row.type,
          content: row.content,
          author: row.author,
          date: day(row.date),
          validFrom: iso(row.created_at ?? `${day(row.date)}T00:00:00Z`),
        }
      : null;
  };
  return { motivation: view('motivation'), didYouKnow: view('did_you_know') };
}
