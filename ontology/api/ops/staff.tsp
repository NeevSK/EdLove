// ops.staff, the principal's school logbook, written top down from its card
// (docs/architecture/domains/ops/staff.md). Neev's rule (31 Dec 2026): a personal note is
// readable only by its writer unless they explicitly share it; the logbook has no share.
// Models come from the ontology through ontology/generated/models.tsp.
import "../lib/gurudevi.tsp";
import "../../generated/models.tsp";

using Gurudevi;
using Gurudevi.Ontology;

/** A principal's own working notes about their school. */
namespace Ops.Staff;

/** Only the entry's writer may do this. */
alias NotTheWriter = Problem<"NOT_THE_WRITER">;
/** The entry was withdrawn; nothing more happens to it. */
alias EntryWithdrawn = Problem<"ENTRY_WITHDRAWN">;
/** The teacher or classroom named is not in the bond's school. */
alias NotInSchool = Problem<"NOT_IN_SCHOOL">;

/** What a logbook entry is (the stored values). */
enum LogbookKind {
  todo,
  observation,
  decision,
  reminder,
  note,
}

/** A logbook entry, shown to its writer alone. */
model LogbookEntry {
  ...PrincipalNote;

  /** Ended once its writer withdrew it. */
  state: HolonState;

  kind: LogbookKind;
  pinned: boolean;

  /** A to-do its writer checked off. */
  done: boolean;

  /** The teacher it is about, or null. */
  aboutTeacherId: Id | null;

  /** The classroom it is about, or null. */
  aboutClassroomId: Id | null;

  /** When it is for, or null. */
  targetAt: offsetDateTime | null;

  /** The entry this one corrects, or null. */
  corrects: Id | null;

  /** When the writer withdrew it, or null while it stands. */
  validTo: offsetDateTime | null;
}

/** A page of the caller's logbook. */
model Logbook {
  items: LogbookEntry[];
  nextCursor: string | null;
}

/** A principal writes an entry in their school logbook. Only they will read it. */
@capability("ops.staff.writeNote")
@step("logbook.write")
@command
@idempotent
@offline
@requiresBond("SCHOOL", #["principal"])
@delegable("propose")
@rate("write")
op writeNote(
  @minLength(1) @maxLength(20000) content: string,
  /** Left out: a note. */
  kind?: LogbookKind,
  pinned?: boolean,
  /** A teacher of the bond's school. */
  aboutTeacherId?: Id,
  /** A classroom of the bond's school. */
  aboutClassroomId?: Id,
  targetAt?: offsetDateTime,
  /** The writer's own entry in this logbook that this one corrects. */
  corrects?: Id,
): LogbookEntry | NotFound | NotInSchool;

/** The writer pins or unpins an entry. Its words never change. */
@capability("ops.staff.pinNote")
@edits("PrincipalNote")
@command
@idempotent
@offline
@requiresBond("SCHOOL", #["principal"])
@delegable("propose")
@rate("write")
op pinNote(noteId: Id, pinned: boolean): LogbookEntry | NotFound | NotTheWriter | EntryWithdrawn;

/** The writer checks a to-do off, or back on. It is kept either way. */
@capability("ops.staff.checkNote")
@edits("PrincipalNote")
@command
@idempotent
@offline
@requiresBond("SCHOOL", #["principal"])
@delegable("propose")
@rate("write")
op checkNote(noteId: Id, done: boolean): LogbookEntry | NotFound | NotTheWriter | EntryWithdrawn;

/**
 * The writer takes an entry back. Its row is kept and it leaves the logbook. An entry is a
 * course, fixed once written, so this is not a step in its life.
 */
@capability("ops.staff.withdrawNote")
@edits("PrincipalNote")
@command
@idempotent
@offline
@requiresBond("SCHOOL", #["principal"])
@delegable("propose")
@rate("write")
op withdrawNote(noteId: Id): LogbookEntry | NotFound | NotTheWriter;

/** The caller's own logbook for the bond's school, newest first. Withdrawn entries are left out. */
@capability("ops.staff.notes")
@query
@requiresBond("SCHOOL", #["principal"])
@delegable("run")
@rate("read")
op notes(
  kind?: LogbookKind,
  /** true: only to-dos not yet checked off. */
  openOnly?: boolean,
  cursor?: string,
  @minValue(1) @maxValue(100) limit?: int32,
): Logbook | BadCursor;

// ---------------------------------------------------------------------------------------------
// Staff presence and leave (card: docs/architecture/domains/ops/staff.md#presence-and-leave).
// Before 6 Nov these were the admin handlers getStaffPresence, getTeacherCarousel, submitLeave,
// getPendingLeaves and approveLeave, and a check-in kept only on the device. A day's presence is
// the school's working record, read by the person and the school's principal, never a measure
// of the person: no lateness is worked out, since no school keeps a start time.

/** The caller has not checked in today. */
alias NotCheckedIn = Problem<"NOT_CHECKED_IN">;
/** Leave ends before it starts. */
alias LeaveDates = Problem<"LEAVE_DATES">;
/** The caller already has leave asked for or granted on one of these days. */
alias LeaveOverlaps = Problem<"LEAVE_OVERLAPS">;
/** The request was already decided or taken back. */
alias LeaveDecided = Problem<"LEAVE_DECIDED">;
/** Only the person who asked may take it back. */
alias NotTheAsker = Problem<"NOT_THE_ASKER">;
/** A principal does not decide their own leave. */
alias OwnRequest = Problem<"OWN_REQUEST">;

/** The kind of leave asked for (the stored values). */
enum LeaveKind {
  sick,
  casual,
  annual,
  maternity,
  paternity,
  other,
}

/** One staff member's day at school, as they said it. */
model PresenceDay {
  ...StaffPresence;
}

/** A page of the caller's days, newest first. */
model PresenceDays {
  items: PresenceDay[];
  nextCursor: string | null;
}

/** Time away asked for, and what became of it. */
model LeaveRequest {
  ...StaffLeave;
  kind: LeaveKind;

  /** When it was granted or refused, or null. */
  decidedAt: offsetDateTime | null;

  /** When the asker took it back, or null. */
  withdrawnAt: offsetDateTime | null;
}

/** A page of leave, newest first. */
model LeaveRequests {
  items: LeaveRequest[];
  nextCursor: string | null;
}

/** One member of staff as the principal's day sees them. */
model StaffToday {
  personId: Id;
  displayName: string;

  /** Their capacity in the school: teacher or principal. */
  capacity: string;

  arrivedAt: offsetDateTime | null;
  leftAt: offsetDateTime | null;

  /** Granted leave covers today. */
  onLeave: boolean;

  /** Classrooms of this school they teach. */
  classrooms: int32;
}

/** The school's staff today, in the school's own time zone. */
model SchoolToday {
  onDate: plainDate;
  staff: StaffToday[];

  /** Checked in today. */
  present: int32;

  /** On granted leave today. */
  onLeave: int32;

  /** Neither checked in nor on leave. */
  notIn: int32;

  /** Requests waiting for the principal. */
  waitingLeave: int32;
}

/** A member of staff says they have arrived today. Once a day; again returns the same day. */
@capability("ops.staff.checkIn")
@step("presence.arrive")
@command
@idempotent
@requiresBond("SCHOOL", #["teacher", "principal"])
@rate("write")
op checkIn(): PresenceDay;

/** A member of staff says they are leaving. The latest check-out of the day counts. */
@capability("ops.staff.checkOut")
@edits("StaffPresence")
@command
@idempotent
@requiresBond("SCHOOL", #["teacher", "principal"])
@rate("write")
op checkOut(): PresenceDay | NotCheckedIn;

/** The caller's own days at the bond's school, newest first. */
@capability("ops.staff.myPresence")
@query
@requiresBond("SCHOOL", #["teacher", "principal"])
@delegable("run")
@rate("read")
op myPresence(
  cursor?: string,
  @minValue(1) @maxValue(100) limit?: int32,
): PresenceDays | BadCursor;

/** A member of staff asks for days away. */
@capability("ops.staff.requestLeave")
@step("leave.request")
@command
@idempotent
@requiresBond("SCHOOL", #["teacher", "principal"])
@delegable("propose")
@rate("write")
op requestLeave(
  kind: LeaveKind,
  startsOn: plainDate,
  endsOn: plainDate,
  @maxLength(2000) reason?: string,
): LeaveRequest | LeaveDates | LeaveOverlaps;

/** The asker takes back a request that is still waiting. It is kept, ended. */
@capability("ops.staff.withdrawLeave")
@step("leave.withdraw")
@command
@idempotent
@requiresBond("SCHOOL", #["teacher", "principal"])
@delegable("propose")
@rate("write")
op withdrawLeave(leaveId: Id): LeaveRequest | NotFound | NotTheAsker | LeaveDecided;

/** The school's principal grants a waiting request; the days count as leave. */
@capability("ops.staff.grantLeave")
@step("leave.grant")
@command
@idempotent
@requiresBond("SCHOOL", #["principal"])
@rate("write")
op grantLeave(leaveId: Id): LeaveRequest | NotFound | LeaveDecided | OwnRequest;

/** The school's principal refuses a waiting request. It is kept, ended. */
@capability("ops.staff.refuseLeave")
@step("leave.refuse")
@command
@idempotent
@requiresBond("SCHOOL", #["principal"])
@rate("write")
op refuseLeave(leaveId: Id): LeaveRequest | NotFound | LeaveDecided | OwnRequest;

/** The caller's own leave at the bond's school, newest first. */
@capability("ops.staff.myLeaves")
@query
@requiresBond("SCHOOL", #["teacher", "principal"])
@delegable("run")
@rate("read")
op myLeaves(
  state?: LeaveState,
  cursor?: string,
  @minValue(1) @maxValue(100) limit?: int32,
): LeaveRequests | BadCursor;

/** Everyone's leave at the bond's school, for its principal, newest first. */
@capability("ops.staff.schoolLeaves")
@query
@requiresBond("SCHOOL", #["principal"])
@delegable("run")
@rate("read")
op schoolLeaves(
  state?: LeaveState,
  cursor?: string,
  @minValue(1) @maxValue(100) limit?: int32,
): LeaveRequests | BadCursor;

/** The school's staff today, for its principal: who is in, who is on leave, what waits. */
@capability("ops.staff.today")
@query
@requiresBond("SCHOOL", #["principal"])
@delegable("run")
@rate("read")
op today(): SchoolToday;
