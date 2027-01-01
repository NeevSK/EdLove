// ops.staff presence and leave, written top down and carried all the way through. Spec:
// ontology/api/ops/staff.tsp. Card: docs/architecture/domains/ops/staff.md#presence-and-leave.
// Before 6 Nov these were the admin handlers on a service connection and a check-in kept only
// on the device; here every read and change runs as the account under RLS (migration
// 20270101260000), through the caller's school bond.
import { ORPCError } from '@orpc/server';
import {
  LeaveRequest,
  LeaveRequests,
  PresenceDay,
  PresenceDays,
  SchoolToday,
  type StaffCheckInInput,
  type StaffCheckOutInput,
  type StaffGrantLeaveInput,
  type StaffMyLeavesInput,
  type StaffMyPresenceInput,
  type StaffRefuseLeaveInput,
  type StaffRequestLeaveInput,
  type StaffSchoolLeavesInput,
  type StaffTodayInput,
  type StaffWithdrawLeaveInput,
} from '@repo/core/api/v1/generated/ops.staff';
import { decodeCursor, encodeCursor } from '../core/cursor';
import type { DbClient } from '../core/dbPort';
import { type Context, opsArea } from './school';

const { schoolCapability, schoolCommand, schoolQuery } = opsArea('staff');

const PAGE = 50;

/**
 * The school's own day, read with the decision: a day at school is the school's date in its
 * time zone, which RLS does not show a teacher.
 */
function schoolDay(verb: string, day: { value?: string }) {
  return schoolCapability(verb, async (db, schoolId) => {
    const row = (
      await db.query<{ day: string }>(
        `select to_char((now() at time zone s.timezone)::date, 'YYYY-MM-DD') as day
           from public.schools s where s.id::text = $1`,
        [schoolId],
      )
    ).rows[0];
    day.value = row?.day;
  });
}

function today(day: { value?: string }): string {
  if (!day.value) throw new ORPCError('SERVICE_UNAVAILABLE');
  return day.value;
}

interface DayRow {
  id: string;
  user_id: string;
  school_id: string;
  on_date: string;
  check_in: Date;
  check_out: Date | null;
  created_at: Date;
}

const DAY_SELECT = `select a.id::text, a.user_id::text, a.school_id::text,
    to_char(a.date, 'YYYY-MM-DD') as on_date, coalesce(a.check_in, a.created_at) as check_in,
    a.check_out, a.created_at
  from public.staff_attendance a`;

function toDay(row: DayRow): PresenceDay {
  return PresenceDay.parse({
    id: row.id,
    personId: row.user_id,
    institutionId: row.school_id,
    onDate: row.on_date,
    arrivedAt: row.check_in.toISOString(),
    leftAt: row.check_out?.toISOString() ?? null,
    validFrom: row.created_at.toISOString(),
  });
}

async function readDay(db: DbClient, schoolId: string, personId: string, day: string) {
  const row = (
    await db.query<DayRow>(
      `${DAY_SELECT} where a.school_id::text = $1 and a.user_id = $2::uuid and a.date = $3::date`,
      [schoolId, personId, day],
    )
  ).rows[0];
  return row ? toDay(row) : null;
}

/** ops.staff.checkIn: today's day at school starts; checking in again returns the same day. */
export function checkIn(context: Context, input: StaffCheckInInput, signal: AbortSignal) {
  const day: { value?: string } = {};
  return schoolCommand(
    context,
    signal,
    'checkIn',
    input,
    {},
    (value) => PresenceDay.parse(value),
    async (client, scope) => {
      const on = today(day);
      await client.query(
        `insert into public.staff_attendance (school_id, user_id, date, check_in, status)
         values ($1::uuid, $2::uuid, $3::date, now(), 'present')
         on conflict (school_id, user_id, date) do nothing`,
        [scope.entityId, scope.identity.accountId, on],
      );
      const made = await readDay(client, scope.entityId, scope.identity.accountId, on);
      if (!made) throw new ORPCError('FORBIDDEN');
      return made;
    },
    schoolDay('checkIn', day),
  );
}

/** ops.staff.checkOut: the latest check-out of today counts. */
export function checkOut(context: Context, input: StaffCheckOutInput, signal: AbortSignal) {
  const day: { value?: string } = {};
  return schoolCommand(
    context,
    signal,
    'checkOut',
    input,
    {},
    (value) => PresenceDay.parse(value),
    async (client, scope) => {
      const on = today(day);
      const updated = await client.query(
        `update public.staff_attendance set check_out = now()
          where school_id = $1::uuid and user_id = $2::uuid and date = $3::date`,
        [scope.entityId, scope.identity.accountId, on],
      );
      if (updated.rowCount === 0) throw new ORPCError('NOT_CHECKED_IN');
      const left = await readDay(client, scope.entityId, scope.identity.accountId, on);
      if (!left) throw new ORPCError('NOT_CHECKED_IN');
      return left;
    },
    schoolDay('checkOut', day),
  );
}

/** ops.staff.myPresence: the caller's own days, newest first. */
export function myPresence(context: Context, input: StaffMyPresenceInput, signal: AbortSignal) {
  const after = decodeCursor(input.cursor);
  const limit = input.limit ?? PAGE;
  return schoolQuery(context, signal, 'myPresence', input.bondId, async (db, scope) => {
    const values: unknown[] = [scope.entityId, scope.identity.accountId];
    let page = '';
    if (after) {
      values.push(after[0], after[1]);
      page = `and (a.date, a.id) < (($3::timestamptz at time zone 'UTC')::date, $4::uuid)`;
    }
    values.push(limit + 1);
    const rows = await db.query<DayRow>(
      `${DAY_SELECT} where a.school_id::text = $1 and a.user_id = $2::uuid ${page}
       order by a.date desc, a.id desc limit $${values.length}`,
      values,
    );
    const items = rows.rows.slice(0, limit);
    const last = items.at(-1);
    return PresenceDays.parse({
      items: items.map(toDay),
      nextCursor:
        rows.rows.length > limit && last ? encodeCursor(`${last.on_date}T00:00:00Z`, last.id) : null,
    });
  });
}

interface LeaveRow {
  id: string;
  user_id: string;
  school_id: string;
  leave_type: LeaveRequest['kind'];
  starts_on: string;
  ends_on: string;
  reason: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'withdrawn';
  reviewed_by: string | null;
  reviewed_at: Date | null;
  withdrawn_at: Date | null;
  created_at: Date;
}

const LEAVE_SELECT = `select l.id::text, l.user_id::text, l.school_id::text, l.leave_type,
    to_char(l.start_date, 'YYYY-MM-DD') as starts_on, to_char(l.end_date, 'YYYY-MM-DD') as ends_on,
    l.reason, l.status, l.reviewed_by::text, l.reviewed_at, l.withdrawn_at, l.created_at
  from public.staff_leaves l`;

/** The stored statuses for each state of a request. */
const STORED: Record<LeaveRequest['state'], string[]> = {
  requested: ['pending'],
  granted: ['approved'],
  ended: ['rejected', 'withdrawn'],
};

function toLeave(row: LeaveRow): LeaveRequest {
  const state = row.status === 'pending' ? 'requested' : row.status === 'approved' ? 'granted' : 'ended';
  return LeaveRequest.parse({
    id: row.id,
    personId: row.user_id,
    institutionId: row.school_id,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    reason: row.reason,
    reviewedById: row.reviewed_by,
    state,
    validFrom: row.created_at.toISOString(),
    kind: row.leave_type,
    decidedAt: row.reviewed_at?.toISOString() ?? null,
    withdrawnAt: row.withdrawn_at?.toISOString() ?? null,
  });
}

async function readLeave(db: DbClient, id: string) {
  const row = (await db.query<LeaveRow>(`${LEAVE_SELECT} where l.id = $1::uuid`, [id])).rows[0];
  if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
  return toLeave(row);
}

/**
 * A request in the bond's school as the caller may see it; one RLS hides reads as not found.
 * No row lock: RLS lets a row be locked only while its update policy passes, which a decided
 * request no longer does, so the change itself re-checks that the request still waits.
 */
async function seeLeave(db: DbClient, id: string, schoolId: string) {
  const row = (
    await db.query<{ user_id: string; status: LeaveRow['status'] }>(
      `select user_id::text, status from public.staff_leaves
        where id = $1::uuid and school_id::text = $2`,
      [id, schoolId],
    )
  ).rows[0];
  if (!row) throw new ORPCError('NOT_FOUND');
  return row;
}

/** ops.staff.requestLeave: a member of staff asks for days away. */
export function requestLeave(context: Context, input: StaffRequestLeaveInput, signal: AbortSignal) {
  const { bondId, idempotencyKey, ...fields } = input;
  return schoolCommand(
    context,
    signal,
    'requestLeave',
    input,
    fields,
    (value) => LeaveRequest.parse(value),
    async (client, scope) => {
      if (fields.endsOn < fields.startsOn) throw new ORPCError('LEAVE_DATES');
      const overlap = await client.query(
        `select 1 from public.staff_leaves
          where school_id::text = $1 and user_id = $2::uuid and status in ('pending', 'approved')
            and start_date <= $4::date and end_date >= $3::date
          limit 1`,
        [scope.entityId, scope.identity.accountId, fields.startsOn, fields.endsOn],
      );
      if (overlap.rows.length > 0) throw new ORPCError('LEAVE_OVERLAPS');
      const made = await client.query<{ id: string }>(
        `insert into public.staff_leaves (school_id, user_id, leave_type, start_date, end_date, reason)
         values ($1::uuid, $2::uuid, $3, $4::date, $5::date, $6)
         returning id::text`,
        [
          scope.entityId,
          scope.identity.accountId,
          fields.kind,
          fields.startsOn,
          fields.endsOn,
          fields.reason ?? null,
        ],
      );
      const id = made.rows[0]?.id;
      if (!id) throw new ORPCError('FORBIDDEN');
      return readLeave(client, id);
    },
  );
}

/** ops.staff.withdrawLeave: the asker takes back a waiting request; it is kept, ended. */
export function withdrawLeave(context: Context, input: StaffWithdrawLeaveInput, signal: AbortSignal) {
  const { leaveId } = input;
  return schoolCommand(
    context,
    signal,
    'withdrawLeave',
    input,
    { leaveId },
    (value) => LeaveRequest.parse(value),
    async (client, scope) => {
      const row = await seeLeave(client, leaveId, scope.entityId);
      if (row.user_id !== scope.identity.accountId) throw new ORPCError('NOT_THE_ASKER');
      if (row.status !== 'pending') throw new ORPCError('LEAVE_DECIDED');
      const changed = await client.query(
        `update public.staff_leaves set status = 'withdrawn', withdrawn_at = now()
          where id = $1::uuid and status = 'pending'`,
        [leaveId],
      );
      if (changed.rowCount === 0) throw new ORPCError('LEAVE_DECIDED');
      return readLeave(client, leaveId);
    },
  );
}

/** The principal decides a waiting request of someone else in the school. */
function decide(
  context: Context,
  signal: AbortSignal,
  verb: 'grantLeave' | 'refuseLeave',
  input: StaffGrantLeaveInput | StaffRefuseLeaveInput,
  status: 'approved' | 'rejected',
) {
  const { leaveId } = input;
  return schoolCommand(
    context,
    signal,
    verb,
    input,
    { leaveId },
    (value) => LeaveRequest.parse(value),
    async (client, scope) => {
      const row = await seeLeave(client, leaveId, scope.entityId);
      if (row.user_id === scope.identity.accountId) throw new ORPCError('OWN_REQUEST');
      if (row.status !== 'pending') throw new ORPCError('LEAVE_DECIDED');
      const changed = await client.query(
        `update public.staff_leaves
            set status = $2, reviewed_by = $3::uuid, reviewed_at = now()
          where id = $1::uuid and status = 'pending'`,
        [leaveId, status, scope.identity.accountId],
      );
      if (changed.rowCount === 0) throw new ORPCError('LEAVE_DECIDED');
      return readLeave(client, leaveId);
    },
  );
}

/** ops.staff.grantLeave: the days count as leave. */
export function grantLeave(context: Context, input: StaffGrantLeaveInput, signal: AbortSignal) {
  return decide(context, signal, 'grantLeave', input, 'approved');
}

/** ops.staff.refuseLeave: the request is kept, ended. */
export function refuseLeave(context: Context, input: StaffRefuseLeaveInput, signal: AbortSignal) {
  return decide(context, signal, 'refuseLeave', input, 'rejected');
}

/** A page of leave in the bond's school, newest first, the caller's own or everyone's. */
function listLeave(
  context: Context,
  signal: AbortSignal,
  verb: 'myLeaves' | 'schoolLeaves',
  input: StaffMyLeavesInput | StaffSchoolLeavesInput,
) {
  const after = decodeCursor(input.cursor);
  const limit = input.limit ?? PAGE;
  return schoolQuery(context, signal, verb, input.bondId, async (db, scope) => {
    const values: unknown[] = [scope.entityId];
    const where = ['l.school_id::text = $1'];
    if (verb === 'myLeaves') {
      values.push(scope.identity.accountId);
      where.push(`l.user_id = $${values.length}::uuid`);
    }
    if (input.state) {
      values.push(STORED[input.state]);
      where.push(`l.status = any($${values.length}::text[])`);
    }
    if (after) {
      values.push(after[0], after[1]);
      const at = values.length - 1;
      where.push(
        `(date_trunc('milliseconds', l.created_at), l.id) < ($${at}::timestamptz, $${at + 1}::uuid)`,
      );
    }
    values.push(limit + 1);
    const rows = await db.query<LeaveRow>(
      `${LEAVE_SELECT} where ${where.join(' and ')}
       order by date_trunc('milliseconds', l.created_at) desc, l.id desc
       limit $${values.length}`,
      values,
    );
    const items = rows.rows.slice(0, limit);
    const last = items.at(-1);
    return LeaveRequests.parse({
      items: items.map(toLeave),
      nextCursor: rows.rows.length > limit && last ? encodeCursor(last.created_at, last.id) : null,
    });
  });
}

/** ops.staff.myLeaves: the caller's own leave. */
export function myLeaves(context: Context, input: StaffMyLeavesInput, signal: AbortSignal) {
  return listLeave(context, signal, 'myLeaves', input);
}

/** ops.staff.schoolLeaves: everyone's leave, for the school's principal. */
export function schoolLeaves(context: Context, input: StaffSchoolLeavesInput, signal: AbortSignal) {
  return listLeave(context, signal, 'schoolLeaves', input);
}

interface StaffRow {
  person_id: string;
  display_name: string;
  capacity: string;
  arrived_at: Date | null;
  left_at: Date | null;
  on_leave: boolean;
  classrooms: number;
}

/** ops.staff.today: the school's staff today, in its own time zone, for its principal. */
export function schoolToday(
  context: Context,
  input: StaffTodayInput,
  signal: AbortSignal,
): Promise<SchoolToday> {
  const day: { value?: string } = {};
  return schoolQuery(
    context,
    signal,
    'today',
    input.bondId,
    async (db, scope) => {
      const on = today(day);
      const staff = (
        await db.query<StaffRow>(`select * from public.school_staff_on($1::uuid, $2::date)`, [
          scope.entityId,
          on,
        ])
      ).rows;
      const waiting = await db.query<{ n: number }>(
        `select count(*)::int as n from public.staff_leaves
          where school_id::text = $1 and status = 'pending'`,
        [scope.entityId],
      );
      const present = staff.filter((s) => s.arrived_at).length;
      const onLeave = staff.filter((s) => s.on_leave && !s.arrived_at).length;
      return SchoolToday.parse({
        onDate: on,
        staff: staff.map((s) => ({
          personId: s.person_id,
          displayName: s.display_name,
          capacity: s.capacity,
          arrivedAt: s.arrived_at?.toISOString() ?? null,
          leftAt: s.left_at?.toISOString() ?? null,
          onLeave: s.on_leave,
          classrooms: s.classrooms,
        })),
        present,
        onLeave,
        notIn: staff.length - present - onLeave,
        waitingLeave: waiting.rows[0]?.n ?? 0,
      });
    },
    schoolDay('today', day),
  );
}
