// learning.notes, written top down from its card (docs/architecture/domains/learning/notes.md).
// Neev's rule (31 Dec 2026): a personal note is readable only by its writer unless they
// explicitly share it; anything the school officially needs is asked for, never read from notes.
// Models come from the ontology through ontology/generated/models.tsp; only the operations, and
// the views they answer with, are here. Official records are a separate area, built next.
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
