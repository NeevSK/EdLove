import type { MoodListInput, MoodListResult, MoodLogInput, MoodLogItem } from '@repo/core/api/v1/contract';
import { randomUUID } from 'node:crypto';
import type { DbClient } from '../core/dbPort';

interface MoodRow {
  id: string;
  mood_score: number;
  mood: string | null;
  note: string | null;
  created_at: Date | string;
}

function mapMood(row: MoodRow): MoodLogItem {
  return {
    id: row.id,
    moodScore: Number(row.mood_score),
    mood: row.mood ?? null,
    note: row.note ?? null,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  };
}

export async function listMoodLogs(
  db: DbClient,
  accountId: string,
  input: MoodListInput,
): Promise<MoodListResult> {
  const res = await db.query<MoodRow>(
    `SELECT id, mood_score, mood, note, created_at
     FROM public.mood_logs
     WHERE user_id = $1
     ORDER BY created_at DESC
     LIMIT $2`,
    [accountId, input.limit],
  );
  return { items: res.rows.map(mapMood) };
}

export async function logMood(
  db: DbClient,
  accountId: string,
  input: MoodLogInput,
): Promise<MoodLogItem> {
  if (input.idempotencyKey) {
    const existing = await db.query<MoodRow>(
      `SELECT id, mood_score, mood, note, created_at
       FROM public.mood_logs
       WHERE user_id = $1 AND idempotency_key = $2
       LIMIT 1`,
      [accountId, input.idempotencyKey],
    );
    if (existing.rows[0]) return mapMood(existing.rows[0]);
  }

  const id = randomUUID();
  const res = await db.query<MoodRow>(
    `INSERT INTO public.mood_logs (id, user_id, mood_score, mood, note, idempotency_key)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, mood_score, mood, note, created_at`,
    [id, accountId, input.moodScore, input.mood ?? null, input.note ?? null, input.idempotencyKey ?? null],
  );
  const row = res.rows[0];
  return mapMood(
    row ?? {
      id,
      mood_score: input.moodScore,
      mood: input.mood ?? null,
      note: input.note ?? null,
      created_at: new Date(),
    },
  );
}
