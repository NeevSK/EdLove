import type { SchoolEventListInput, SchoolEventListResult } from '@repo/core/api/v1/contract';
import type { DbClient } from '../core/dbPort';

interface EventRow {
  id: string;
  school_id: string;
  title: string;
  description: string | null;
  start_date: Date | string;
  type: string;
}

/**
 * The school's events from calendar_events (the Plan & Bridge calendar; `school_events` exists in
 * no live database). Which rows the caller sees is the table's read policy. Platform-wide events
 * (no school) are not kept anywhere, so no school given lists none. ops.events.calendar is the
 * bond-based read with classes and paging.
 */
export async function listSchoolEvents(
  db: DbClient,
  _accountId: string,
  input: SchoolEventListInput,
): Promise<SchoolEventListResult> {
  if (!input.schoolId) return { items: [] };
  const res = await db.query<EventRow>(
    `SELECT id::text, school_id::text, title, description, start_date, type
     FROM public.calendar_events
     WHERE school_id = $1::uuid AND cancelled_at IS NULL
     ORDER BY start_date ASC, id
     LIMIT $2`,
    [input.schoolId, input.limit],
  );

  return {
    items: res.rows.map((row) => ({
      id: row.id,
      schoolId: row.school_id,
      title: row.title,
      description: row.description ?? null,
      date: row.start_date instanceof Date ? row.start_date.toISOString() : String(row.start_date),
      time: null,
      location: null,
      type: row.type,
      requiresRsvp: false,
    })),
  };
}
