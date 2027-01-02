// ops.attendance, the school's daily roll, written top down from its card
// (docs/architecture/domains/ops/attendance.md). A mark is the school's record of whether a child
// was there, for one grade class and one school day in the school's own time zone. It is read by
// the child, the class's teachers and the school's principal, never a measure of the child: no
// score or streak is worked out. A changed mark keeps what it was.
// Models come from the ontology through ontology/generated/models.tsp.
import "../lib/gurudevi.tsp";
import "../../generated/models.tsp";

using Gurudevi;
using Gurudevi.Ontology;

/** The daily roll of a school's grade classes. */
namespace Ops.Attendance;

/** The caller does not teach this grade class, and is not the school's principal. */
alias NotYourClass = Problem<"NOT_YOUR_CLASS">;
/** A student named is not on this class's roll that day. */
alias NotEnrolled = Problem<"NOT_ENROLLED">;
/** The same student is named twice. */
alias DuplicateStudent = Problem<"DUPLICATE_STUDENT">;
/** The day is after the school's today. */
alias RollInFuture = Problem<"ROLL_IN_FUTURE">;
/** The day is more than seven days ago: change a mark one at a time, with a reason. */
alias RollTooOld = Problem<"ROLL_TOO_OLD">;
/** The day is outside the class's academic cycle. */
alias OutsideCycle = Problem<"OUTSIDE_CYCLE">;
/** The mark already says this. */
alias SameMark = Problem<"SAME_MARK">;
/** The range ends before it starts, or is longer than a year. */
alias BadRange = Problem<"BAD_RANGE">;

/** A grade class the caller may take the roll for. */
model RollClass {
  gradeClassId: Id;
  name: string;
  academicCycleId: Id;

  /** The caller's role in the class (for example homeroom), or null for the principal. */
  role: string | null;

  /** Students on the roll today. */
  students: int32;
}

/** One student on a day's roll, and their mark if one was taken. */
model RollEntry {
  studentId: Id;
  displayName: string;
  markId: Id | null;
  mark: AttendanceStatus | null;
  remark: string | null;

  /** When the mark was last set, or null. */
  markedAt: offsetDateTime | null;
}

/** A grade class's roll for one school day. */
model Roll {
  gradeClassId: Id;
  name: string;
  onDate: plainDate;
  students: RollEntry[];
  marked: int32;
  unmarked: int32;
}

/** One mark to take. */
model RollMark {
  studentId: Id;
  mark: AttendanceStatus;
  @maxLength(500) remark?: string;
}

/** A change to a mark: what it was, what it became, who changed it and why. */
model MarkChange {
  /** validFrom is when the mark changed. */
  ...AttendanceCorrection;
}

/** A mark with the changes made to it, oldest first. */
model MarkRecord {
  ...AttendanceMark;
  gradeClassName: string;
  changes: MarkChange[];
}

/** A page of marks, newest day first. */
model MarkRecords {
  items: MarkRecord[];
  nextCursor: string | null;
}

/** How many days carry each mark. */
model MarkCounts {
  present: int32;
  late: int32;
  absent: int32;
  excused: int32;
}

/** One grade class on one school day, for the principal. */
model ClassDay {
  gradeClassId: Id;
  name: string;

  /** Students on the roll that day. */
  enrolled: int32;

  ...MarkCounts;

  /** On the roll but not marked. */
  unmarked: int32;
}

/** The school's roll on one day, in the school's own time zone. */
model SchoolDay {
  onDate: plainDate;
  classes: ClassDay[];
  enrolled: int32;
  ...MarkCounts;
  unmarked: int32;
}

/** One student's marks over a range of days. */
model StudentSpan {
  studentId: Id;
  displayName: string;
  ...MarkCounts;
}

/** Marks over a range of days, per student, for one grade class or the whole school. */
model AttendanceReport {
  from: plainDate;
  to: plainDate;
  gradeClassId: Id | null;
  students: StudentSpan[];
  ...MarkCounts;
}

/** The grade classes the caller may take the roll for at the bond's school. */
@capability("ops.attendance.myClasses")
@query
@requiresBond("SCHOOL", #["teacher", "principal"])
@delegable("run")
@rate("read")
op myClasses(): RollClass[];

/** A grade class's roll for a day (today in the school's time zone when none is given). */
@capability("ops.attendance.roll")
@query
@requiresBond("SCHOOL", #["teacher", "principal"])
@delegable("run")
@offline
@rate("read")
op roll(gradeClassId: Id, onDate?: plainDate): Roll | NotFound | NotYourClass | RollInFuture | OutsideCycle;

/**
 * A teacher takes the roll for a day, today or in the last seven days. Taken offline, it is sent
 * again with the same key and counts once. A student already marked otherwise is changed, and the
 * change is kept.
 */
@capability("ops.attendance.markRoll")
@step("attendance.mark")
@command
@idempotent
@offline
@requiresBond("SCHOOL", #["teacher", "principal"])
@rate("write")
op markRoll(
  gradeClassId: Id,
  onDate: plainDate,
  @minItems(1) @maxItems(200) marks: RollMark[],
): Roll | NotFound | NotYourClass | NotEnrolled | DuplicateStudent | RollInFuture | RollTooOld | OutsideCycle;

/** A mark on any earlier day is changed, with the reason kept. */
@capability("ops.attendance.correctMark")
@step("attendance.correct")
@command
@idempotent
@requiresBond("SCHOOL", #["teacher", "principal"])
@rate("write")
op correctMark(
  markId: Id,
  mark: AttendanceStatus,
  @minLength(1) @maxLength(1000) reason: string,
): MarkRecord | NotFound | NotYourClass | SameMark;

/** One student's marks, newest day first: every class for the principal, a teacher's own classes for a teacher. */
@capability("ops.attendance.history")
@query
@requiresBond("SCHOOL", #["teacher", "principal"])
@delegable("run")
@rate("read")
op history(
  studentId: Id,
  from?: plainDate,
  to?: plainDate,
  cursor?: string,
  @minValue(1) @maxValue(100) limit?: int32,
): MarkRecords | BadCursor | BadRange;

/** A student's own marks at the bond's school, newest day first. */
@capability("ops.attendance.mine")
@query
@requiresBond("SCHOOL", #["student"])
@delegable("run")
@offline
@rate("read")
op mine(
  from?: plainDate,
  to?: plainDate,
  cursor?: string,
  @minValue(1) @maxValue(100) limit?: int32,
): MarkRecords | BadCursor | BadRange;

/** The school's roll on a day, class by class, for its principal. */
@capability("ops.attendance.schoolDay")
@query
@requiresBond("SCHOOL", #["principal"])
@delegable("run")
@rate("read")
op schoolDay(onDate?: plainDate): SchoolDay | RollInFuture;

/** Marks over a range of days, per student: one class a teacher teaches, or any class or the whole school for the principal. */
@capability("ops.attendance.report")
@query
@requiresBond("SCHOOL", #["teacher", "principal"])
@delegable("run")
@rate("read")
op report(
  from: plainDate,
  to: plainDate,
  gradeClassId?: Id,
): AttendanceReport | NotFound | NotYourClass | BadRange;
