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
