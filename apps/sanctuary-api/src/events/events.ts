import type { SchoolEventListInput, SchoolEventListResult } from '@repo/core/api/v1/contract';
import type { DbClient } from '../core/dbPort';

interface EventRow {
  id: string;
  school_id: string | null;
  title: string;
  description: string | null;
  date: Date | string;
  time: string | null;
  location: string | null;
  type: string;
  requires_rsvp: boolean;
}

export async function listSchoolEvents(
  db: DbClient,
  _accountId: string,
  input: SchoolEventListInput,
): Promise<SchoolEventListResult> {
  const params: unknown[] = [];
  const conditions: string[] = [];

  if (input.schoolId) {
    params.push(input.schoolId);
    conditions.push(`school_id = $${params.length}`);
  } else {
    conditions.push(`school_id IS NULL`);
  }

  params.push(input.limit);
  const res = await db.query<EventRow>(
    `SELECT id, school_id, title, description, date, time, location, type, requires_rsvp
     FROM public.school_events
     WHERE ${conditions.join(' AND ')}
     ORDER BY date ASC
     LIMIT $${params.length}`,
    params,
  );

  return {
    items: res.rows.map((row) => ({
      id: row.id,
      schoolId: row.school_id ?? null,
      title: row.title,
      description: row.description ?? null,
      date: row.date instanceof Date ? row.date.toISOString() : String(row.date),
      time: row.time ?? null,
      location: row.location ?? null,
      type: row.type,
      requiresRsvp: Boolean(row.requires_rsvp),
    })),
  };
}
