// learning.relations, the part built so far: moments a teacher notes about a student, from
// its card (docs/architecture/domains/learning/relations.md). Neev's rule (31 Dec 2026): a personal
// note is readable only by its writer unless they explicitly share it. Working default (1 Jan
// 2027, the coordinator's call): observations stay on the classroom place for now, and move
// under the teaching relation once that is built.
import "../lib/gurudevi.tsp";
import "../../generated/models.tsp";

using Gurudevi;
using Gurudevi.Ontology;

/** What a teacher noticed about one student, private to them until they show it. */
namespace Learning.Relations;

alias ClassroomClosed = Problem<"CLASSROOM_CLOSED">;
/** Only the observation's writer may do this. */
alias NotTheWriter = Problem<"NOT_THE_WRITER">;
/** The observation was withdrawn or finalised; nothing more happens to it. */
alias ObservationFixed = Problem<"OBSERVATION_FIXED">;

/** An observation as the caller may see it. */
model ObservationView {
  id: Id;
  classroomId: Id;

  /** The student's place on the roll. */
  placeId: Id;

  /** The student's account, or null while the place is unclaimed. */
  personId: Id | null;

  authorId: Id;
  content: string;
  kind: ObservationKind;
  visibility: ObservationVisibility;

  /** The caller wrote it. */
  mine: boolean;

  validFrom: offsetDateTime;

  /** When its writer withdrew it, or null. */
  validTo: offsetDateTime | null;
}

/** A page of observations, newest first. */
model Observations {
  items: ObservationView[];
  nextCursor: string | null;
}

/** A teacher notes what they noticed about a student on the roll. Only they read it. */
@capability("learning.relations.noteMoment")
@step("observation.note")
@command
@idempotent
@offline
@requiresBond("CLASSROOM", #["teacher"])
@delegable("propose")
@rate("write")
op noteMoment(
  classroomId: Id,
  placeId: Id,
  @minLength(1) @maxLength(5000) content: string,
  /** Left out: neutral. */
  kind?: ObservationKind,
  /** The teacher says it is honest and fair, as the app asked before. */
  honestyDeclared?: boolean,
): ObservationView | NotFound | ClassroomClosed;

/**
 * The writer chooses who reads it: themselves only, the student, or the student's teachers
 * now and next. Its words never change.
 */
@capability("learning.relations.reveal")
@edits("Observation")
@command
@idempotent
@offline
@requiresBond("CLASSROOM", #["teacher"])
@delegable("propose")
@rate("write")
op reveal(
  observationId: Id,
  visibility: ObservationVisibility,
): ObservationView | NotFound | NotTheWriter | ObservationFixed;

/** The writer takes it back. Nobody else reads it any more; its row is kept. */
@capability("learning.relations.withdraw")
@edits("Observation")
@command
@idempotent
@offline
@requiresBond("CLASSROOM", #["teacher"])
@delegable("propose")
@rate("write")
op withdraw(observationId: Id): ObservationView | NotFound | NotTheWriter;

/**
 * For a teacher: their own observations in the classroom and those handed over about students
 * on its roll. For a student: what their teachers showed them here.
 */
@capability("learning.relations.moments")
@query
@requiresBond("CLASSROOM", #["teacher", "student"])
@delegable("run")
@rate("read")
op moments(
  classroomId: Id,
  /** One student's place only. */
  placeId?: Id,
  /** The caller's own withdrawn ones too. Left out: not. */
  withWithdrawn?: boolean,
  cursor?: string,
  @minValue(1) @maxValue(100) limit?: int32,
): Observations | BadCursor;
