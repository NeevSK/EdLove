// ops.events (docs/architecture/domains/ops/events.md): a school's calendar on calendar_events, the
// Plan & Bridge table. Decided by the Ops Cedar policy on the bond's school, then run as the
// account under RLS: the live read policy decides who sees a class's events, and the migration's
// may_plan_school_event() who may plan, change or cancel them.
import { ORPCError } from '@orpc/server';
import {
  Calendar,
  CalendarEventView,
  type EventsCalendarInput,
  type EventsCancelInput,
  type EventsChangeInput,
  type EventsPlanInput,
} from '@repo/core/api/v1/generated/ops.events';
import { decodeCursor, encodeCursor } from '../core/cursor';
import type { DbClient } from '../core/dbPort';
import { type Context, opsArea } from './school';

const { schoolCommand, schoolQuery } = opsArea('events');
const timeout = (signal?: AbortSignal) => signal ?? AbortSignal.timeout(5000);

interface EventRow {
  id: string;
  school_id: string;
  grade_class_id: string | null;
  title: string;
  type: string;
  description: string | null;
  start_date: Date;
  end_date: Date | null;
  notice_lead_days: number | null;
  created_by: string | null;
  created_at: Date;
  cancelled_at: Date | null;
}

const EVENT = `id::text, school_id::text, grade_class_id::text, title, type, description, start_date, end_date,
  notice_lead_days, created_by::text, created_at, cancelled_at`;

function toEvent(row: EventRow): CalendarEventView {
  return CalendarEventView.parse({
    id: row.id,
    institutionId: row.school_id,
    title: row.title,
    validFrom: row.created_at.toISOString(),
    type: row.type,
    description: row.description,
    gradeClassId: row.grade_class_id,
    startsAt: row.start_date.toISOString(),
    endsAt: row.end_date?.toISOString() ?? null,
    noticeLeadDays: row.notice_lead_days,
    plannedById: row.created_by,
    cancelledAt: row.cancelled_at?.toISOString() ?? null,
  });
}

async function readEvent(db: DbClient, id: string, schoolId: string) {
  const row = (
    await db.query<EventRow>(`select ${EVENT} from public.calendar_events where id = $1::uuid and school_id::text = $2`, [
      id,
      schoolId,
    ])
  ).rows[0];
  if (!row) throw new ORPCError('NOT_FOUND');
  return row;
}

async function mayPlan(db: DbClient, schoolId: string, gradeClassId: string | null) {
  if (gradeClassId) {
    const known = await db.query<{ ok: boolean }>('select public.grade_class_in_school($1::uuid, $2::uuid) as ok', [
      gradeClassId,
      schoolId,
    ]);
    if (!known.rows[0]?.ok) throw new ORPCError('NOT_FOUND');
  }
  const may = await db.query<{ ok: boolean }>('select public.may_plan_school_event($1::uuid, $2::uuid) as ok', [
    schoolId,
    gradeClassId,
  ]);
  if (!may.rows[0]?.ok) throw new ORPCError('NOT_YOUR_CLASS');
}

export function calendar(context: Context, input: EventsCalendarInput, signal?: AbortSignal) {
  return schoolQuery(context, timeout(signal), 'calendar', input.bondId, async (db, scope) => {
    const limit = input.limit ?? 50;
    const at = decodeCursor(input.cursor);
    const from = input.from ?? new Date(Date.now() - 86_400_000).toISOString();
    const rows = (
      await db.query<EventRow>(
        `select ${EVENT} from public.calendar_events
          where school_id::text = $1
            and coalesce(end_date, start_date) >= $2::timestamptz
            and ($3::uuid is null or grade_class_id = $3::uuid or grade_class_id is null)
            and ($4::boolean or cancelled_at is null)
            and ($5::timestamptz is null or (start_date, id) > ($5::timestamptz, $6::uuid))
          order by start_date, id limit $7`,
        [scope.entityId, from, input.gradeClassId ?? null, input.includeCancelled ?? false, at?.[0] ?? null, at?.[1] ?? null, limit + 1],
      )
    ).rows;
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return Calendar.parse({
      items: page.map(toEvent),
      nextCursor: rows.length > limit && last ? encodeCursor(last.start_date, last.id) : null,
    });
  });
}

export function plan(context: Context, input: EventsPlanInput, signal?: AbortSignal) {
  const { bondId, idempotencyKey, ...fields } = input;
  return schoolCommand(context, timeout(signal), 'plan', input, fields, (v) => CalendarEventView.parse(v), async (db, scope) => {
    if (fields.endsAt && Date.parse(fields.endsAt) < Date.parse(fields.startsAt)) throw new ORPCError('EVENT_DATES');
    await mayPlan(db, scope.entityId, fields.gradeClassId ?? null);
    const made = await db.query<EventRow>(
      `insert into public.calendar_events
         (school_id, grade_class_id, title, type, description, start_date, end_date, notice_lead_days, is_public, created_by)
       values ($1::uuid, $2::uuid, $3, $4, $5, $6::timestamptz, $7::timestamptz, $8, false, $9::uuid)
       returning ${EVENT}`,
      [
        scope.entityId,
        fields.gradeClassId ?? null,
        fields.title.trim(),
        fields.type,
        fields.description?.trim() || null,
        fields.startsAt,
        fields.endsAt ?? null,
        fields.noticeLeadDays ?? null,
        scope.identity.accountId,
      ],
    );
    const row = made.rows[0];
    if (!row) throw new ORPCError('FORBIDDEN');
    return toEvent(row);
  });
}

export function change(context: Context, input: EventsChangeInput, signal?: AbortSignal) {
  const { bondId, idempotencyKey, eventId, ...fields } = input;
  return schoolCommand(
    context,
    timeout(signal),
    'change',
    input,
    { eventId, ...fields },
    (v) => CalendarEventView.parse(v),
    async (db, scope) => {
      const before = await readEvent(db, eventId, scope.entityId);
      if (before.cancelled_at) throw new ORPCError('EVENT_CANCELLED');
      await mayPlan(db, scope.entityId, before.grade_class_id);
      const startsAt = fields.startsAt ?? before.start_date.toISOString();
      const endsAt = fields.endsAt === undefined ? (before.end_date?.toISOString() ?? null) : fields.endsAt;
      if (endsAt && Date.parse(endsAt) < Date.parse(startsAt)) throw new ORPCError('EVENT_DATES');
      const sets: string[] = [];
      const values: unknown[] = [eventId];
      const put = (column: string, value: unknown, cast = '') => {
        values.push(value);
        sets.push(`${column} = $${values.length}${cast}`);
      };
      if (fields.title !== undefined) put('title', fields.title.trim());
      if (fields.type !== undefined) put('type', fields.type);
      if (fields.description !== undefined) put('description', fields.description?.trim() || null);
      if (fields.startsAt !== undefined) put('start_date', fields.startsAt, '::timestamptz');
      if (fields.endsAt !== undefined) put('end_date', fields.endsAt, '::timestamptz');
      if (fields.noticeLeadDays !== undefined) put('notice_lead_days', fields.noticeLeadDays);
      if (sets.length === 0) return toEvent(before);
      const done = await db.query<EventRow>(
        `update public.calendar_events set ${sets.join(', ')}, updated_at = now()
          where id = $1::uuid and cancelled_at is null returning ${EVENT}`,
        values,
      );
      const row = done.rows[0];
      if (!row) throw new ORPCError('EVENT_CANCELLED');
      return toEvent(row);
    },
  );
}

export function cancel(context: Context, input: EventsCancelInput, signal?: AbortSignal) {
  const { eventId } = input;
  return schoolCommand(context, timeout(signal), 'cancel', input, { eventId }, (v) => CalendarEventView.parse(v), async (db, scope) => {
    const before = await readEvent(db, eventId, scope.entityId);
    if (before.cancelled_at) throw new ORPCError('EVENT_CANCELLED');
    await mayPlan(db, scope.entityId, before.grade_class_id);
    const done = await db.query<EventRow>(
      `update public.calendar_events set cancelled_at = now(), cancelled_by = $2::uuid, updated_at = now()
        where id = $1::uuid and cancelled_at is null returning ${EVENT}`,
      [eventId, scope.identity.accountId],
    );
    const row = done.rows[0];
    if (!row) throw new ORPCError('EVENT_CANCELLED');
    return toEvent(row);
  });
}
