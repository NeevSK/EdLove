// learning.assignments, written top down from its card
// (docs/architecture/domains/learning/assignments.md). Models come from the ontology through
// ontology/generated/models.tsp; only the operations are written here.
import "../lib/gurudevi.tsp";
import "../../generated/models.tsp";

using Gurudevi;
using Gurudevi.Ontology;

/** Work a teacher sets a classroom, and the work students hand in. Facts owned by the institution. */
namespace Learning.Assignments;

alias ClassroomClosed = Problem<"CLASSROOM_CLOSED">;
alias DueInPast = Problem<"DUE_IN_PAST">;

/** A teacher sets work for their classroom. Event: assignment published. */
@capability("learning.assignments.create")
@step("assignment.create")
@command
@idempotent
@requiresBond("CLASSROOM", #["teacher"])
@delegable("propose")
@rate("write")
op create(
  classroomId: Id,
  lessonId?: Id | null,
  @minLength(1) @maxLength(200) title: string,
  /** With its offset. null or left out: no due time. */
  dueAt?: offsetDateTime | null,
  maxScore: Decimal,
): Assignment | NotFound | ClassroomClosed | DueInPast;
