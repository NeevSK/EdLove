// community.notices, what a school tells its families. Spec: ontology/api/community/notices.tsp.
// Card: docs/architecture/domains/community/notices.md. Before 6 Nov the screens called
// planBridge.* (listMyGradeClasses, getSettings, previewNotice, scheduleNotice, cancelNotice,
// listNotices, updateQuietHours, updateModePolicy) and announcements.* (getAnnouncements,
// createAnnouncement), served by a Plan & Bridge server that wrote as the service. Here the same
// rules run through the account's own school bond under RLS; when a notice goes is decided by
// the shared quiet-hours logic (@repo/core/logic/modes), and the school's sweep
// (release_school_notice) sends it at its time.
import { ORPCError } from '@orpc/server';
import {
  Audience,
  type Lock,
  NoticeSettings,
  type NoticesBoardInput,
  type NoticesCancelInput,
  type NoticesClassesInput,
  type NoticesListInput,
  type NoticesPreviewInput,
  type NoticesRescheduleInput,
  type NoticesScheduleInput,
  type NoticesSetQuietHoursInput,
  type NoticesSettingsInput,
  Notices,
  NoticeView,
  type QuietMode,
  SendPreview,
  type Timing,
} from '@repo/core/api/v1/generated/community.notices';
import {
  assertModeSchedule,
  canUseEmergencyLane,
  DAY_KEYS,
  type DayKey,
  DEFAULT_SCHOOL_TIMEZONE,
  isValidTime,
  isValidTimeZone,
  MODE_LOCKS,
  type ModeEffects,
  type ModeSchedule,
  PROVISIONAL_MODE_DEFAULTS,
  resolveSendTime,
  type SchoolModePolicy,
} from '@repo/core/logic/modes';
import { decodeCursor, encodeCursor } from '../core/cursor';
import type { DbClient } from '../core/dbPort';
import type { ActiveScope, Capability } from '../security/security';
import { type CommunityCapability, type Context, communityCommand, communityQuery } from './authority';

const capability = (verb: string): CommunityCapability => `Community::notices.${verb}`;

/** A send time this close to now goes at once (with the next sweep). */
const PAST_TOLERANCE_MS = 60_000;

interface ModeRow {
  mode_key: string;
  lock: string;
  schedule: ModeSchedule;
  effects: ModeEffects | null;
  override_roles: string[] | null;
  override_rate_limit_per_day: number | null;
}

/** The school's quiet hours as they stand: its own rows, or the provisional defaults. */
interface Modes {
  timezone: string;
  goodNight: SchoolModePolicy;
  restDay: SchoolModePolicy;
}

function toModes(timezone: string | null, rows: ModeRow[]): Modes {
  const policy = (key: 'good_night' | 'rest_day'): SchoolModePolicy => {
    const fallback = PROVISIONAL_MODE_DEFAULTS[key];
    const row = rows.find((r) => r.mode_key === key);
    if (!row) return fallback;
    return {
      modeKey: key,
      lock: (MODE_LOCKS as readonly string[]).includes(row.lock) ? (row.lock as SchoolModePolicy['lock']) : fallback.lock,
      schedule: row.schedule,
      effects: { ...fallback.effects, ...(row.effects ?? {}) },
      overrideRoles: row.override_roles ?? [],
      overrideRateLimitPerDay: row.override_rate_limit_per_day,
      isDefault: false,
    };
  };
  return {
    timezone: timezone && isValidTimeZone(timezone) ? timezone : DEFAULT_SCHOOL_TIMEZONE,
    goodNight: policy('good_night'),
    restDay: policy('rest_day'),
  };
}

async function readModes(db: Pick<DbClient, 'query'>, schoolId: string, timezone?: string | null): Promise<Modes> {
  const rows = await db.query<ModeRow>(
    `select mode_key, lock, schedule, effects, override_roles, override_rate_limit_per_day
       from public.school_mode_policies where school_id = $1::uuid`,
    [schoolId],
  );
  const zone =
    timezone !== undefined
      ? timezone
      : ((await db.query<{ timezone: string | null }>('select timezone from public.schools where id = $1::uuid', [schoolId])).rows[0]
          ?.timezone ?? null);
  return toModes(zone, rows.rows);
}

/** A stored notice, as the facts read finds it. */
interface NoticeRow {
  school_id: string;
  author_id: string | null;
  audience_scope: string;
  grade_class_id: string | null;
  status: string;
  schedule_version: number;
}

/** What the notice read found, for the work that follows. */
interface NoticeFacts {
  modes?: Modes;
  notice?: NoticeRow;
  eventFits?: boolean;
}

/**
 * A notice as the policy sees it, read as the service: its school, whether it is for the whole
 * school, whether the actor teaches its class now, and whether the actor wrote it. Without a
 * notice, the audience of one about to be written (a class, or the whole school), or the
 * school itself for the lists. The school's quiet hours come along for the work that follows.
 */
function noticeResource(
  name: CommunityCapability,
  ref: { school: true } | { audience: string | null; calendarEventId?: string } | { noticeId: string },
  facts: NoticeFacts = {},
): Capability {
  return {
    name,
    resourceType: 'Notice',
    resolveResource: async (db, scope) => {
      if (scope.entityType !== 'SCHOOL') return null;
      const me = scope.identity.accountId;
      const school = scope.entityId;
      let gradeClassId: string | null = null;
      let schoolId = school;
      let authorActor = false;
      if ('noticeId' in ref) {
        const row = (
          await db.query<NoticeRow>(
            `select school_id::text, author_id::text, audience_scope, grade_class_id::text, status, schedule_version
               from public.announcements where id = $1::uuid for share`,
            [ref.noticeId],
          )
        ).rows[0];
        if (!row) return null;
        facts.notice = row;
        schoolId = row.school_id;
        gradeClassId = row.grade_class_id;
        authorActor = row.author_id === me;
      } else if ('audience' in ref && ref.audience !== null) {
        gradeClassId = ref.audience;
        const found = (
          await db.query<{ school_id: string }>(
            `select school_id::text from public.grade_classes where id = $1::uuid and status = 'active'`,
            [gradeClassId],
          )
        ).rows[0];
        // A class that isn't open, or isn't this school's, reads as not allowed.
        if (!found) return null;
        schoolId = found.school_id;
      }
      if ('calendarEventId' in ref && ref.calendarEventId) {
        const event = (
          await db.query<{ school_id: string; grade_class_id: string | null }>(
            'select school_id::text, grade_class_id::text from public.calendar_events where id = $1::uuid',
            [ref.calendarEventId],
          )
        ).rows[0];
        facts.eventFits =
          !!event && event.school_id === schoolId && (event.grade_class_id === null || event.grade_class_id === gradeClassId);
      }
      const teaches =
        gradeClassId !== null &&
        ((
          await db.query<{ yes: boolean }>(
            `select exists (
               select 1 from public.grade_class_teacher_assignments a
                where a.grade_class_id = $1::uuid and a.teacher_id = $2::uuid and a.status = 'active'
                  and a.effective_from <= now() and (a.effective_to is null or a.effective_to >= now())) as yes`,
            [gradeClassId, me],
          )
        ).rows[0]?.yes ??
          false);
      facts.modes = await readModes(db, schoolId);
      return {
        id: 'noticeId' in ref ? ref.noticeId : (gradeClassId ?? schoolId),
        attributes: {
          schoolId,
          schoolWide: 'school' in ref ? false : gradeClassId === null,
          teachesClass: teaches,
          authorActor,
        },
      };
    },
  };
}

const iso = (value: Date | null) => (value ? value.toISOString() : null);

function toSettings(scope: ActiveScope, modes: Modes) {
  const quiet = (mode: QuietMode, p: SchoolModePolicy) => ({
    mode,
    lock: p.lock as Lock,
    weekly: p.schedule.weekly.map((r) => ({ days: [...r.days], start: r.start, end: r.end })),
    overrideRoles: [...p.overrideRoles],
    overridesPerDay: p.overrideRateLimitPerDay,
    provisional: p.isDefault,
  });
  return NoticeSettings.parse({
    schoolId: scope.entityId,
    timezone: modes.timezone,
    quietTimes: [quiet('good_night', modes.goodNight), quiet('rest_day', modes.restDay)],
    canEdit: scope.capacity === 'principal',
    canOverride: canUseEmergencyLane(scope.capacity, modes.goodNight) || canUseEmergencyLane(scope.capacity, modes.restDay),
  });
}

interface StoredNotice {
  id: string;
  school_id: string;
  grade_class_id: string | null;
  author_id: string | null;
  title: string;
  content: string;
  status: string;
  created_at: Date;
  calendar_event_id: string | null;
  send_at: Date | null;
  sent_at: Date | null;
  recipient_count: number | null;
  held_by_mode: string | null;
  override_reason: string | null;
}

const NOTICE_SELECT = `select n.id::text, n.school_id::text, n.grade_class_id::text, n.author_id::text, n.title,
    n.content, n.status, n.created_at, n.calendar_event_id::text, n.send_at, n.sent_at, n.recipient_count,
    n.held_by_mode, n.override_reason
  from public.announcements n`;

async function toNotices(db: DbClient, rows: StoredNotice[], schoolId: string) {
  const names = new Map(
    (
      await db.query<{ grade_class_id: string; name: string }>(
        'select grade_class_id::text, name from public.school_grade_class_names($1::uuid)',
        [schoolId],
      )
    ).rows.map((r) => [r.grade_class_id, r.name]),
  );
  return rows.map((r) =>
    NoticeView.parse({
      id: r.id,
      institutionId: r.school_id,
      gradeClassId: r.grade_class_id,
      // A notice from before authors were kept (the key sets it null) reads as the school's.
      authorId: r.author_id ?? r.school_id,
      title: r.title,
      // Called off: kept, but its words are shown to no one.
      content: r.status === 'cancelled' ? null : r.content,
      noticeState: r.status === 'cancelled' ? 'ended' : r.status === 'draft' ? 'scheduled' : r.status,
      validFrom: r.created_at.toISOString(),
      gradeClassName: r.grade_class_id ? (names.get(r.grade_class_id) ?? null) : null,
      calendarEventId: r.calendar_event_id,
      sendAt: iso(r.send_at),
      sentAt: iso(r.sent_at),
      reached: r.recipient_count,
      heldBy: r.held_by_mode === 'good_night' || r.held_by_mode === 'rest_day' ? r.held_by_mode : null,
      overrideReason: r.override_reason,
    }),
  );
}

async function oneNotice(db: DbClient, id: string, schoolId: string) {
  const row = (await db.query<StoredNotice>(`${NOTICE_SELECT} where n.id = $1::uuid`, [id])).rows[0];
  if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
  const [notice] = await toNotices(db, [row], schoolId);
  if (!notice) throw new ORPCError('SERVICE_UNAVAILABLE');
  return notice;
}

/** community.notices.classes: the grade classes the caller may write to. */
export function classes(context: Context, input: NoticesClassesInput, signal: AbortSignal) {
  return communityQuery(context, signal, input.bondId, noticeResource(capability('classes'), { school: true }), async (db, scope) => {
    const rows = await db.query<{ grade_class_id: string; name: string; enrolled: number; reaches: number }>(
      'select grade_class_id::text, name, enrolled, reaches from public.notice_audience($1::uuid)',
      [scope.entityId],
    );
    return rows.rows.map((r) =>
      Audience.parse({ gradeClassId: r.grade_class_id, name: r.name, enrolled: r.enrolled, reaches: r.reaches }),
    );
  });
}

/** community.notices.settings: the school's time zone and quiet hours. */
export function settings(context: Context, input: NoticesSettingsInput, signal: AbortSignal) {
  const facts: NoticeFacts = {};
  return communityQuery(context, signal, input.bondId, noticeResource(capability('settings'), { school: true }, facts), async (_db, scope) => {
    if (!facts.modes) throw new ORPCError('SERVICE_UNAVAILABLE');
    return toSettings(scope, facts.modes);
  });
}

/** community.notices.preview: what would happen to a notice sent at a time. */
export function preview(context: Context, input: NoticesPreviewInput, signal: AbortSignal) {
  const facts: NoticeFacts = {};
  const gradeClassId = input.gradeClassId ?? null;
  return communityQuery(
    context,
    signal,
    input.bondId,
    noticeResource(capability('preview'), { audience: gradeClassId }, facts),
    async (db, scope) => {
      const modes = facts.modes;
      if (!modes) throw new ORPCError('SERVICE_UNAVAILABLE');
      const now = new Date();
      const asked = input.sendAt ? new Date(input.sendAt) : now;
      const requestedAt = asked < now ? now : asked;
      const decision = resolveSendTime({
        requestedAt,
        timezone: modes.timezone,
        policies: [modes.goodNight, modes.restDay],
        senderCapacity: scope.capacity,
        timing: 'next_allowed',
      });
      const mode = decision.modeKey === 'good_night' || decision.modeKey === 'rest_day' ? decision.modeKey : null;
      const reaches = (
        await db.query<{ n: number }>('select public.notice_reach($1::uuid, $2::uuid) as n', [scope.entityId, gradeClassId])
      ).rows[0]?.n;
      return SendPreview.parse({
        timezone: modes.timezone,
        requestedAt: requestedAt.toISOString(),
        inQuietHours: decision.ok ? decision.insideWindow : true,
        suggestedAt: (decision.ok ? decision.sendAt : decision.nextAllowedAt).toISOString(),
        mode,
        lock: mode === 'good_night' ? modes.goodNight.lock : mode === 'rest_day' ? modes.restDay.lock : null,
        canOverride: canUseEmergencyLane(scope.capacity, modes.goodNight),
        reaches: reaches ?? 0,
      });
    },
  );
}

/** One page of notices, newest first. */
async function page(db: DbClient, schoolId: string, where: string, values: unknown[], cursor: string | undefined, limit: number) {
  const after = decodeCursor(cursor);
  const n = values.length;
  const rows = await db.query<StoredNotice>(
    `${NOTICE_SELECT}
      where n.school_id = $1::uuid and (${where})
        and ($${n + 2}::timestamptz is null or (n.created_at, n.id) < ($${n + 2}::timestamptz, $${n + 3}::uuid))
      order by n.created_at desc, n.id desc
      limit $${n + 4}`,
    [schoolId, ...values, after?.[0] ?? null, after?.[1] ?? null, limit + 1],
  );
  const items = rows.rows.slice(0, limit);
  const last = items.at(-1);
  return Notices.parse({
    items: await toNotices(db, items, schoolId),
    nextCursor: rows.rows.length > limit && last ? encodeCursor(last.created_at, last.id) : null,
  });
}

/** community.notices.list: the notices the caller writes or oversees. */
export function list(context: Context, input: NoticesListInput, signal: AbortSignal) {
  return communityQuery(context, signal, input.bondId, noticeResource(capability('list'), { school: true }), async (db, scope) => {
    const me = scope.identity.accountId;
    const leader = scope.capacity === 'principal';
    // A teacher sees their own notices and their classes'; RLS holds the same line.
    const where = leader
      ? '$2::uuid is null or n.grade_class_id = $2::uuid'
      : `($2::uuid is null or n.grade_class_id = $2::uuid)
         and (n.author_id = $3::uuid or (n.audience_scope = 'grade_class' and public.is_assigned_teacher_of(n.grade_class_id)))`;
    const values = leader ? [input.gradeClassId ?? null] : [input.gradeClassId ?? null, me];
    return page(db, scope.entityId, where, values, input.cursor, input.limit ?? 20);
  });
}

/** community.notices.board: notices sent to the caller, the school's and their class's. */
export function board(context: Context, input: NoticesBoardInput, signal: AbortSignal) {
  return communityQuery(context, signal, input.bondId, noticeResource(capability('board'), { school: true }), async (db, scope) =>
    page(
      db,
      scope.entityId,
      `n.status = 'sent' and (n.audience_scope = 'school'
        or exists (select 1 from public.student_grade_class_enrollments e
                    where e.grade_class_id = n.grade_class_id and e.student_id = $2::uuid and e.status = 'active'
                      and e.effective_from <= now() and (e.effective_to is null or e.effective_to >= now()))
        or public.is_assigned_teacher_of(n.grade_class_id))`,
      [scope.identity.accountId],
      input.cursor,
      input.limit ?? 20,
    ),
  );
}

const REFUSALS = {
  INSIDE_POLICY_WINDOW: 'QUIET_HOURS',
  OVERRIDE_NOT_ALLOWED: 'OVERRIDE_NOT_ALLOWED',
  OVERRIDE_REASON_REQUIRED: 'OVERRIDE_REASON_REQUIRED',
  OVERRIDE_RATE_LIMITED: 'OVERRIDE_RATE_LIMITED',
} as const;

/** When a notice goes, as the school's quiet hours and the sender's rights decide. */
async function decide(
  client: DbClient,
  scope: ActiveScope,
  modes: Modes,
  schoolId: string,
  input: { sendAt?: string; timing: Timing; overrideReason?: string },
) {
  const now = new Date();
  const asked = input.sendAt ? new Date(input.sendAt) : now;
  if (asked.getTime() < now.getTime() - PAST_TOLERANCE_MS) throw new ORPCError('IN_THE_PAST');
  const requestedAt = asked < now ? now : asked;
  const overridesUsedToday =
    input.timing === 'override'
      ? ((
          await client.query<{ n: number }>('select public.my_notice_overrides_since($1::uuid, $2::timestamptz) as n', [
            schoolId,
            new Date(now.getTime() - 86_400_000).toISOString(),
          ])
        ).rows[0]?.n ?? 0)
      : 0;
  const decision = resolveSendTime({
    requestedAt,
    timezone: modes.timezone,
    policies: [modes.goodNight, modes.restDay],
    senderCapacity: scope.capacity,
    timing: input.timing,
    overrideReason: input.overrideReason,
    overridesUsedToday,
  });
  if (!decision.ok) throw new ORPCError(REFUSALS[decision.code]);
  const held =
    decision.insideWindow && !decision.overridden && decision.sendAt.getTime() > requestedAt.getTime() ? decision.modeKey : null;
  return {
    sendAt: decision.sendAt,
    insideWindow: decision.insideWindow,
    held,
    override: decision.overridden ? (input.overrideReason ?? '').trim() : null,
    modeKey: decision.modeKey,
    wouldHaveSentAt: decision.nextAllowedAt,
  };
}

type Decision = Awaited<ReturnType<typeof decide>>;

async function logSteps(client: DbClient, noticeId: string, first: 'created' | 'rescheduled', d: Decision, timing: Timing, version: number) {
  const log = (event: string, detail: Record<string, unknown>) =>
    client.query('select public.log_school_notice_event($1::uuid, $2, $3::jsonb)', [noticeId, event, JSON.stringify(detail)]);
  await log(first, { version });
  if (d.override !== null)
    await log('override', { reason: d.override, mode_key: d.modeKey, would_have_sent_at: d.wouldHaveSentAt.toISOString() });
  await log('scheduled', { send_at: d.sendAt.toISOString(), timing, inside_window: d.insideWindow, held_by_mode: d.held });
}

/** community.notices.schedule: a leader, or a teacher for their class, writes a notice. */
export function schedule(context: Context, input: NoticesScheduleInput, signal: AbortSignal) {
  const facts: NoticeFacts = {};
  const gradeClassId = input.gradeClassId ?? null;
  const { calendarEventId, title, body, sendAt, timing, overrideReason } = input;
  return communityCommand(
    context,
    signal,
    input,
    noticeResource(capability('schedule'), { audience: gradeClassId, calendarEventId }, facts),
    { gradeClassId, calendarEventId: calendarEventId ?? null, title, body, sendAt: sendAt ?? null, timing, overrideReason: overrideReason ?? null },
    (value) => NoticeView.parse(value),
    async (client, scope) => {
      if (!facts.modes) throw new ORPCError('SERVICE_UNAVAILABLE');
      if (calendarEventId && !facts.eventFits) throw new ORPCError('BAD_EVENT');
      const d = await decide(client, scope, facts.modes, scope.entityId, input);
      const me = scope.identity.accountId;
      const id = (
        await client.query<{ id: string }>(
          `insert into public.announcements (school_id, author_id, title, content, audience_scope, grade_class_id,
              calendar_event_id, status, send_at, drafted_in_quiet_hours, held_by_mode, override_reason, overridden_by,
              overridden_at)
           values ($1::uuid, $2::uuid, $3, $4, $5, $6::uuid, $7::uuid, 'scheduled', $8::timestamptz, $9, $10, $11,
              case when $11::text is null then null else $2::uuid end, case when $11::text is null then null else now() end)
           returning id::text`,
          [
            scope.entityId,
            me,
            title.trim(),
            body.trim(),
            gradeClassId ? 'grade_class' : 'school',
            gradeClassId,
            calendarEventId ?? null,
            d.sendAt.toISOString(),
            d.insideWindow,
            d.held,
            d.override,
          ],
        )
      ).rows[0]?.id;
      if (!id) throw new ORPCError('SERVICE_UNAVAILABLE');
      await logSteps(client, id, 'created', d, timing, 0);
      return oneNotice(client, id, scope.entityId);
    },
  );
}

/** A command on one waiting notice; NOT_SCHEDULED once it went out or was called off. */
function waitingCommand<T>(
  context: Context,
  signal: AbortSignal,
  verb: 'reschedule' | 'cancel',
  input: { bondId: string; idempotencyKey: string; noticeId: string },
  payload: Record<string, unknown>,
  mutate: (client: DbClient, scope: ActiveScope, facts: Required<Pick<NoticeFacts, 'modes' | 'notice'>>) => Promise<T>,
  parse: (value: unknown) => T,
) {
  const facts: NoticeFacts = {};
  return communityCommand(
    context,
    signal,
    input,
    noticeResource(capability(verb), { noticeId: input.noticeId }, facts),
    payload,
    parse,
    async (client, scope) => {
      const { modes, notice } = facts;
      if (!modes || !notice) throw new ORPCError('SERVICE_UNAVAILABLE');
      if (notice.status !== 'scheduled') throw new ORPCError('NOT_SCHEDULED');
      return mutate(client, scope, { modes, notice });
    },
  );
}

/** community.notices.reschedule: its author or a leader changes a waiting notice. */
export function reschedule(context: Context, input: NoticesRescheduleInput, signal: AbortSignal) {
  const { noticeId, title, body, sendAt, timing, overrideReason } = input;
  return waitingCommand(
    context,
    signal,
    'reschedule',
    input,
    { noticeId, title, body, sendAt: sendAt ?? null, timing, overrideReason: overrideReason ?? null },
    async (client, scope, { modes, notice }) => {
      const d = await decide(client, scope, modes, notice.school_id, input);
      const version = notice.schedule_version + 1;
      const done = await client.query(
        `update public.announcements
            set title = $2, content = $3, send_at = $4::timestamptz, drafted_in_quiet_hours = $5, held_by_mode = $6,
                override_reason = $7, overridden_by = case when $7::text is null then null else $8::uuid end,
                overridden_at = case when $7::text is null then null else now() end,
                schedule_version = $9, updated_at = now()
          where id = $1::uuid and status = 'scheduled'`,
        [noticeId, title.trim(), body.trim(), d.sendAt.toISOString(), d.insideWindow, d.held, d.override, scope.identity.accountId, version],
      );
      if (done.rowCount !== 1) throw new ORPCError('NOT_SCHEDULED');
      await logSteps(client, noticeId, 'rescheduled', d, timing, version);
      return oneNotice(client, noticeId, notice.school_id);
    },
    (value) => NoticeView.parse(value),
  );
}

/** community.notices.cancel: its author or a leader calls a waiting notice off; it is kept. */
export function cancel(context: Context, input: NoticesCancelInput, signal: AbortSignal) {
  const { noticeId } = input;
  return waitingCommand(
    context,
    signal,
    'cancel',
    input,
    { noticeId },
    async (client, _scope, { notice }) => {
      const done = await client.query(
        `update public.announcements set status = 'cancelled', updated_at = now() where id = $1::uuid and status = 'scheduled'`,
        [noticeId],
      );
      if (done.rowCount !== 1) throw new ORPCError('NOT_SCHEDULED');
      await client.query(`select public.log_school_notice_event($1::uuid, 'cancelled', '{}'::jsonb)`, [noticeId]);
      return oneNotice(client, noticeId, notice.school_id);
    },
    (value) => NoticeView.parse(value),
  );
}

/** community.notices.setQuietHours: the principal sets one of the school's quiet times. */
export function setQuietHours(context: Context, input: NoticesSetQuietHoursInput, signal: AbortSignal) {
  const facts: NoticeFacts = {};
  const { mode, weekly, lock, overrideRoles, overridesPerDay, timezone } = input;
  for (const rule of weekly)
    if (
      rule.days.length === 0 ||
      !rule.days.every((day) => (DAY_KEYS as readonly string[]).includes(day)) ||
      !isValidTime(rule.start) ||
      !isValidTime(rule.end)
    )
      throw new ORPCError('BAD_SCHEDULE');
  const scheduleValue: ModeSchedule = {
    weekly: weekly.map((r) => ({ days: r.days as DayKey[], start: r.start, end: r.end })),
    date_overrides: [],
  };
  try {
    assertModeSchedule(scheduleValue);
  } catch {
    throw new ORPCError('BAD_SCHEDULE');
  }
  if (timezone !== undefined && !isValidTimeZone(timezone)) throw new ORPCError('BAD_TIMEZONE');
  return communityCommand(
    context,
    signal,
    input,
    noticeResource(capability('setQuietHours'), { school: true }, facts),
    { mode, weekly, lock: lock ?? null, overrideRoles: overrideRoles ?? null, overridesPerDay: overridesPerDay ?? null, timezone: timezone ?? null },
    (value) => NoticeSettings.parse(value),
    async (client, scope) => {
      const modes = facts.modes;
      if (!modes) throw new ORPCError('SERVICE_UNAVAILABLE');
      const current = mode === 'rest_day' ? modes.restDay : modes.goodNight;
      const me = scope.identity.accountId;
      await client.query(
        `insert into public.school_mode_policies (school_id, mode_key, lock, schedule, effects, override_roles,
            override_rate_limit_per_day, created_by, updated_by)
         values ($1::uuid, $2, $3, $4::jsonb, $5::jsonb, $6::text[], $7, $8::uuid, $8::uuid)
         on conflict (school_id, mode_key) do update
            set lock = excluded.lock, schedule = excluded.schedule, override_roles = excluded.override_roles,
                override_rate_limit_per_day = excluded.override_rate_limit_per_day, updated_by = excluded.updated_by,
                version = public.school_mode_policies.version + 1, updated_at = now()`,
        [
          scope.entityId,
          mode,
          lock ?? current.lock,
          JSON.stringify(scheduleValue),
          JSON.stringify(current.effects),
          overrideRoles ?? [...current.overrideRoles],
          overridesPerDay === undefined ? current.overrideRateLimitPerDay : overridesPerDay,
          me,
        ],
      );
      if (timezone !== undefined) await client.query('select public.set_school_timezone($1::uuid, $2)', [scope.entityId, timezone]);
      return toSettings(scope, await readModes(client, scope.entityId, timezone ?? modes.timezone));
    },
  );
}
