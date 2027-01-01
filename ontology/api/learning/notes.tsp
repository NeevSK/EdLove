// learning.notes, written top down from its card (docs/architecture/domains/learning/notes.md).
// Neev's rule (31 Dec 2026): a personal note is readable only by its writer unless they
// explicitly share it; anything the school officially needs is asked for, never read from notes.
// Models come from the ontology through ontology/generated/models.tsp; only the operations, and
// the views they answer with, are here. Official records are at the end.
import "../lib/gurudevi.tsp";
import "../../generated/models.tsp";

using Gurudevi;
using Gurudevi.Ontology;

/** The notes a teacher writes in a classroom, and the shares that let others read them. */
namespace Learning.Notes;

alias ClassroomClosed = Problem<"CLASSROOM_CLOSED">;
/** Only the note's writer may do this. */
alias NotTheWriter = Problem<"NOT_THE_WRITER">;
/** The note was withdrawn; nothing more happens to it. */
alias NoteWithdrawn = Problem<"NOTE_WITHDRAWN">;

/** What a note is for (the stored values). */
enum NoteKind {
  note,
  announcement,
  lesson_recap,
  reminder,
  personal,
}

/**
 * Who a share lets read the note. A classroom has one teacher, so there are no other teachers
 * of it to share with: `internal` is the school's staff, `public` the classroom.
 */
enum NoteAudience {
  internal,
  public,
}

/** The writer's choice to let an audience read one note. */
model ShareView {
  id: Id;
  noteId: Id;
  audience: NoteAudience;
  state: AuthorityState;
  validFrom: offsetDateTime;

  /** When the writer took it back, or null while it holds. */
  validTo: offsetDateTime | null;
}

/** A note as the caller may see it. */
model NoteView {
  ...ClassroomNote;

  /** Ended once its writer withdrew it. */
  state: HolonState;

  kind: NoteKind;
  pinned: boolean;

  /** The caller wrote it. */
  mine: boolean;

  /** The note this one corrects, or null. */
  corrects: Id | null;

  /** When the writer withdrew it, or null while it stands. */
  validTo: offsetDateTime | null;

  /** Its shares, for its writer only; empty for everyone else. */
  shares: ShareView[];
}

/** A page of notes, newest first. */
model Notes {
  items: NoteView[];
  nextCursor: string | null;
}

/** A teacher writes a note. Only they can read it until they share it. */
@capability("learning.notes.write")
@step("note.write")
@command
@idempotent
@offline
@requiresBond("CLASSROOM", #["teacher"])
@delegable("propose")
@rate("write")
op write(
  classroomId: Id,
  @minLength(1) @maxLength(20000) content: string,
  /** Left out: a note. */
  kind?: NoteKind,
  pinned?: boolean,
  /** The writer's own note in this classroom that this one corrects. */
  corrects?: Id,
): NoteView | NotFound | ClassroomClosed;

/** The writer pins or unpins their note. Its words never change. */
@capability("learning.notes.pin")
@edits("ClassroomNote")
@command
@idempotent
@offline
@requiresBond("CLASSROOM", #["teacher"])
@delegable("propose")
@rate("write")
op pin(noteId: Id, pinned: boolean): NoteView | NotFound | NotTheWriter | NoteWithdrawn;

/**
 * The writer takes a note back. Its shares end and nobody reads it; its row is kept. A note
 * is a course, fixed once written (ontology/reality/reality.yaml), so this is not a step in
 * its life: the words and when stay as they were, and only who reads it changes, as with a
 * share.
 */
@capability("learning.notes.withdraw")
@edits("ClassroomNote")
@command
@idempotent
@offline
@requiresBond("CLASSROOM", #["teacher"])
@delegable("propose")
@rate("write")
op withdraw(noteId: Id): NoteView | NotFound | NotTheWriter;

/** The writer lets an audience read the note. Sharing it again with the same audience changes nothing. */
@capability("learning.notes.share")
@step("note.share")
@command
@idempotent
@offline
@requiresBond("CLASSROOM", #["teacher"])
@delegable("propose")
@rate("write")
op share(noteId: Id, audience: NoteAudience): NoteView | NotFound | NotTheWriter | NoteWithdrawn;

/** The writer takes a share back. Taking it back again changes nothing. */
@capability("learning.notes.unshare")
@step("note.unshare")
@command
@idempotent
@offline
@requiresBond("CLASSROOM", #["teacher"])
@delegable("propose")
@rate("write")
op unshare(shareId: Id): NoteView | NotFound | NotTheWriter;

/** The caller's own notes in the classroom, and the notes shared with them. */
@capability("learning.notes.list")
@query
@requiresBond("CLASSROOM", #["teacher", "student", "principal"])
@delegable("run")
@rate("read")
op list(
  classroomId: Id,
  /** The caller's own withdrawn notes too. Left out: not. */
  withWithdrawn?: boolean,
  cursor?: string,
  @minValue(1) @maxValue(100) limit?: int32,
): Notes | BadCursor;

// ---------------------------------------------------------------------------------------------
// Official records: what the school officially records about a student, openly and for a
// reason it needs. The student can always read it, is told when one is written (an effect
// staged in the same transaction), and can answer it. A record is never edited, only corrected.
// Working default from docs/decisions/2026-12-31-personal-notes-stay-personal.md, not Neev's.

/** The student has no claimed, active place in this classroom. */
alias NotInClassroom = Problem<"NOT_IN_CLASSROOM">;
/** The record was already corrected; correct the newer one. */
alias RecordCorrected = Problem<"RECORD_CORRECTED">;
/** Only the person a record is about answers it. */
alias NotAboutYou = Problem<"NOT_ABOUT_YOU">;

/** What the person a record is about said back. */
model ResponseView {
  ...RecordResponse;
}

/** An official record, with the answers beside it. */
model RecordView {
  ...OfficialRecord;
  classroomId: Id;

  /** The record that corrects this one, or null while it stands as written. */
  correctedBy: Id | null;

  responses: ResponseView[];
}

/** A page of records, newest first. */
model Records {
  items: RecordView[];
  nextCursor: string | null;
}

/**
 * A teacher of the classroom, or its school's principal, writes a record about a student on
 * the roll. Event: record written; the student is told.
 */
@capability("learning.notes.writeRecord")
@step("record.write")
@command
@idempotent
@requiresBond("CLASSROOM", #["teacher", "principal"])
@delegable("propose")
@rate("write")
op writeRecord(
  classroomId: Id,
  placeId: Id,
  @minLength(1) @maxLength(20000) content: string,
  @minLength(1) @maxLength(1000) reason: string,
): RecordView | NotFound | ClassroomClosed | NotInClassroom;

/**
 * A note's writer makes it official about a student: the record copies it, and the note stays
 * theirs and unshared. Event: record written; the student is told.
 */
@capability("learning.notes.makeOfficial")
@step("record.make_official")
@command
@idempotent
@requiresBond("CLASSROOM", #["teacher"])
@delegable("propose")
@rate("write")
op makeOfficial(
  noteId: Id,
  placeId: Id,
  @minLength(1) @maxLength(1000) reason: string,
): RecordView | NotFound | NotTheWriter | NoteWithdrawn | NotInClassroom;

/**
 * A record's writer corrects it with a new record naming it; the old one stays readable,
 * marked corrected. Event: record corrected; the student is told.
 */
@capability("learning.notes.correctRecord")
@step("record.correct")
@command
@idempotent
@requiresBond("CLASSROOM", #["teacher", "principal"])
@delegable("propose")
@rate("write")
op correctRecord(
  recordId: Id,
  @minLength(1) @maxLength(20000) content: string,
  @minLength(1) @maxLength(1000) reason: string,
): RecordView | NotFound | NotTheWriter | RecordCorrected;

/** The student a record is about answers it. Event: record answered; the writer is told. */
@capability("learning.notes.respond")
@step("record.respond")
@command
@idempotent
@offline
@requiresBond("CLASSROOM", #["student"])
@delegable("propose")
@rate("write")
op respond(recordId: Id, @minLength(1) @maxLength(5000) content: string): RecordView | NotFound | NotAboutYou;

/**
 * The classroom's records the caller may read: a teacher those they wrote, the principal all,
 * a student every record about them. Newest first, with their answers.
 */
@capability("learning.notes.records")
@query
@requiresBond("CLASSROOM", #["teacher", "student", "principal"])
@delegable("run")
@rate("read")
op records(
  classroomId: Id,
  cursor?: string,
  @minValue(1) @maxValue(100) limit?: int32,
): Records | BadCursor;
