// community.notices, what a school tells its families, written top down from its card
// (docs/architecture/domains/community/notices.md): notices to the whole school or one grade
// class, sent at a time chosen with the school's quiet hours in mind, and the quiet hours
// themselves. The school's sweep sends a notice at its time (release_school_notice); these
// operations write, move, call off and read them.
// Models come from the ontology through ontology/generated/models.tsp.
import "../lib/gurudevi.tsp";
import "../../generated/models.tsp";

using Gurudevi;
using Gurudevi.Ontology;

/** School notices and quiet hours. */
namespace Community.Notices;

/** The time falls in the school's quiet hours, which hold notices; send later or override. */
alias QuietHoursProblem = Problem<"QUIET_HOURS">;
/** The school has not let the caller's role send during quiet hours. */
alias OverrideNotAllowed = Problem<"OVERRIDE_NOT_ALLOWED">;
/** An override needs a reason of at least 10 characters. */
alias OverrideReasonRequired = Problem<"OVERRIDE_REASON_REQUIRED">;
/** The caller has used the overrides the school allows in a day. */
alias OverrideRateLimited = Problem<"OVERRIDE_RATE_LIMITED">;
/** The time asked for has already passed. */
alias InThePast = Problem<"IN_THE_PAST">;
/** The notice has already gone out or was called off. */
alias NotScheduled = Problem<"NOT_SCHEDULED">;
/** The calendar event is not this notice's class or school. */
alias BadEvent = Problem<"BAD_EVENT">;
/** Quiet hours need times as HH:MM and known days. */
alias BadSchedule = Problem<"BAD_SCHEDULE">;
/** The time zone is not one the server knows. */
alias BadTimezone = Problem<"BAD_TIMEZONE">;

/** How the sender wants the time treated. */
enum Timing {
  /** Exactly when asked; refused in locked quiet hours. */
  as_requested,

  /** When asked, or when the quiet hours end. */
  next_allowed,

  /** When asked, even in quiet hours, with a reason the school logs. */
  override,
}

/** How firmly a school's quiet hours hold. */
enum Lock {
  locked,
  suggested,
  off,
}

/** Which of the school's quiet times. */
enum QuietMode {
  /** School nights. */
  good_night,

  /** Rest days. */
  rest_day,
}

/** A grade class the caller may write to, with how many it would reach. */
model Audience {
  gradeClassId: Id;
  name: string;
  enrolled: int32;

  /** Families (guardians) a notice to this class reaches now. */
  reaches: int32;
}

/** One weekly quiet time: days, and from when to when in the school's time zone. */
model QuietRule {
  days: string[];
  @pattern("^[0-2][0-9]:[0-5][0-9]$") start: string;
  @pattern("^[0-2][0-9]:[0-5][0-9]$") end: string;
}

/** One of a school's quiet times as it stands. */
model QuietTime {
  mode: QuietMode;
  lock: Lock;
  weekly: QuietRule[];

  /** Roles that may send anyway, with a reason. */
  overrideRoles: string[];

  /** Overrides a person may use in a day, or null for no limit. */
  overridesPerDay: int32 | null;

  /** True while the school uses the provisional default rather than its own. */
  provisional: boolean;
}

/** A school's notice settings. */
model NoticeSettings {
  schoolId: Id;
  timezone: string;
  quietTimes: QuietTime[];

  /** The caller may change them. */
  canEdit: boolean;

  /** The caller may send during quiet hours with a reason. */
  canOverride: boolean;
}

/** What would happen to a notice sent at a time. */
model SendPreview {
  timezone: string;
  requestedAt: offsetDateTime;
  inQuietHours: boolean;

  /** When it would go if left to wait for the quiet hours to end. */
  suggestedAt: offsetDateTime;

  mode: QuietMode | null;
  lock: Lock | null;
  canOverride: boolean;
  reaches: int32;
}

/** A notice as its readers see it: the ontology's Notice with its timing. */
model NoticeView {
  ...Notice;
  gradeClassName: string | null;
  calendarEventId: Id | null;

  /** When it goes, or went. */
  sendAt: offsetDateTime | null;

  sentAt: offsetDateTime | null;
  reached: int32 | null;

  /** The quiet time that moved it later, or null. */
  heldBy: QuietMode | null;

  /** Why it was sent in quiet hours, when it was. */
  overrideReason: string | null;
}

/** Notices, newest first. */
model Notices {
  items: NoticeView[];
  nextCursor: string | null;
}

/** The grade classes the caller may write to (a leader: all of the school's open ones). */
@capability("community.notices.classes")
@query
@requiresBond("SCHOOL", #["teacher", "principal"])
@delegable("run")
@rate("read")
op classes(): Audience[];

/** The school's notice settings: time zone and quiet hours. */
@capability("community.notices.settings")
@query
@requiresBond("SCHOOL", #["teacher", "principal"])
@delegable("run")
@rate("read")
op settings(): NoticeSettings;

/** What would happen to a notice to this class (or the whole school) sent at a time. */
@capability("community.notices.preview")
@query
@requiresBond("SCHOOL", #["teacher", "principal"])
@delegable("run")
@rate("read")
op preview(gradeClassId?: Id, sendAt?: offsetDateTime): SendPreview;

/** Notices the caller writes or oversees: a leader all of the school's, a teacher their classes'. */
@capability("community.notices.list")
@query
@requiresBond("SCHOOL", #["teacher", "principal"])
@delegable("run")
@offline
@rate("read")
op list(gradeClassId?: Id, cursor?: string, @minValue(1) @maxValue(50) limit?: int32): Notices | BadCursor;

/** Notices sent to the caller: the school's, and their grade class's. */
@capability("community.notices.board")
@query
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@delegable("run")
@offline
@rate("read")
op board(cursor?: string, @minValue(1) @maxValue(50) limit?: int32): Notices | BadCursor;

/** A leader, or a teacher for a class they teach, writes a notice and picks when it goes. */
@capability("community.notices.schedule")
@step("notice.schedule")
@command
@idempotent
@requiresBond("SCHOOL", #["teacher", "principal"])
@delegable("propose")
@rate("write")
op schedule(
  /** Empty for the whole school (leaders only). */
  gradeClassId?: Id,

  calendarEventId?: Id,
  @minLength(2) @maxLength(140) title: string,
  @minLength(2) @maxLength(2000) body: string,
  sendAt?: offsetDateTime,
  timing: Timing,
  @minLength(10) @maxLength(500) overrideReason?: string,
): NoticeView | QuietHoursProblem | OverrideNotAllowed | OverrideReasonRequired | OverrideRateLimited | InThePast | BadEvent;

/** Its author or a leader changes a waiting notice's words or time. */
@capability("community.notices.reschedule")
@step("notice.reschedule")
@command
@idempotent
@requiresBond("SCHOOL", #["teacher", "principal"])
@rate("write")
op reschedule(
  noticeId: Id,
  @minLength(2) @maxLength(140) title: string,
  @minLength(2) @maxLength(2000) body: string,
  sendAt?: offsetDateTime,
  timing: Timing,
  @minLength(10) @maxLength(500) overrideReason?: string,
): NoticeView | NotScheduled | QuietHoursProblem | OverrideNotAllowed | OverrideReasonRequired | OverrideRateLimited | InThePast;

/** Its author or a leader calls a waiting notice off; it is kept. */
@capability("community.notices.cancel")
@step("notice.cancel")
@command
@idempotent
@requiresBond("SCHOOL", #["teacher", "principal"])
@rate("write")
op cancel(noticeId: Id): NoticeView | NotScheduled;

/** The principal sets one of the school's quiet times, and perhaps the school's time zone. */
@capability("community.notices.setQuietHours")
@step("quiet_hours.set")
@command
@idempotent
@requiresBond("SCHOOL", #["principal"])
@rate("write")
op setQuietHours(
  mode: QuietMode,
  @minItems(1) @maxItems(7) weekly: QuietRule[],
  lock?: Lock,
  @maxItems(10) overrideRoles?: string[],
  @minValue(0) @maxValue(50) overridesPerDay?: int32 | null,
  @minLength(1) @maxLength(64) timezone?: string,
): NoticeSettings | BadSchedule | BadTimezone;
