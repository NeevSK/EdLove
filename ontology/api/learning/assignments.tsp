// learning.assignments, written top down from its card
// (docs/architecture/domains/learning/assignments.md). Models come from the ontology through
// ontology/generated/models.tsp; only the operations, and the views they answer with, are here.
import "../lib/gurudevi.tsp";
import "../../generated/models.tsp";

using Gurudevi;
using Gurudevi.Ontology;

/** Work a teacher sets a classroom, and the work students hand in. Facts owned by the institution. */
namespace Learning.Assignments;

alias ClassroomClosed = Problem<"CLASSROOM_CLOSED">;
alias DueInPast = Problem<"DUE_IN_PAST">;
/** Until assignments.max_points holds decimals, a maximum score is a whole number from 1 to 10000. */
alias MaxScoreInvalid = Problem<"MAX_SCORE_INVALID">;
/** The most marks possible can't go below a mark already given. */
alias MaxBelowGivenMarks = Problem<"MAX_BELOW_GIVEN_MARKS">;
/** The assignment was withdrawn; nothing more happens to it. */
alias AssignmentWithdrawn = Problem<"ASSIGNMENT_WITHDRAWN">;
/** The assignment was not open when the work was handed in. */
alias SubmissionsClosed = Problem<"SUBMISSIONS_CLOSED">;
/** One submission per student per assignment; there is no resubmission today. */
alias AlreadySubmitted = Problem<"ALREADY_SUBMITTED">;

/** Work handed in, and whether it came after the due time. */
model HandedIn {
  ...Submission;

  /** When the student handed it in, by their device; the server's arrival time can be later. */
  handedInAt: offsetDateTime;

  /** Handed in after the due time. Late work is taken while the assignment is open. */
  late: boolean;
}

/** A student's own work on an assignment, shown only to that student. */
model MyWork {
  submissionId: Id;
  handedInAt: offsetDateTime;
  late: boolean;

  /** The published mark, or null while none is published. */
  mark: Decimal | null;
}

/** An assignment as the caller sees it. `mine` is the caller's own work if they are a student. */
model AssignmentView {
  assignment: Assignment;
  mine: MyWork | null;
}

/** A student of the classroom, as its roll names them. */
model RollEntry {
  /** The account, or null for a roll entry nobody has claimed yet. */
  personId: Id | null;

  fullName: string | null;
}

/** One handed-in piece of work, for the classroom's teachers. */
model SubmissionRow {
  submission: HandedIn;
  student: RollEntry;
}

/** The submissions, newest first, and everyone on the roll who has not handed in. */
model SubmissionsPage {
  items: SubmissionRow[];
  nextCursor: string | null;

  /** The whole list, on every page; a classroom's roll is small. */
  notHandedIn: RollEntry[];
}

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
): Assignment | NotFound | ClassroomClosed | DueInPast | MaxScoreInvalid;

/**
 * A teacher changes an assignment that is not withdrawn. A field left out stays as it is;
 * null clears it (null is not omission).
 */
@capability("learning.assignments.update")
@edits("Assignment")
@command
@idempotent
@requiresBond("CLASSROOM", #["teacher"])
@delegable("propose")
@rate("write")
op update(
  assignmentId: Id,
  @minLength(1) @maxLength(200) title?: string,
  lessonId?: Id | null,
  dueAt?: offsetDateTime | null,
  maxScore?: Decimal,
): Assignment | NotFound | AssignmentWithdrawn | DueInPast | MaxScoreInvalid | MaxBelowGivenMarks;

/** No more work is taken; work already handed in stays. Closing a closed one changes nothing. */
@capability("learning.assignments.close")
@step("assignment.close")
@command
@idempotent
@requiresBond("CLASSROOM", #["teacher"])
@delegable("propose")
@rate("write")
op close(assignmentId: Id): Assignment | NotFound | AssignmentWithdrawn;

/** The teacher takes work again. Only while the classroom is open. Reopening an open one changes nothing. */
@capability("learning.assignments.reopen")
@step("assignment.reopen")
@command
@idempotent
@requiresBond("CLASSROOM", #["teacher"])
@delegable("propose")
@rate("write")
op reopen(assignmentId: Id): Assignment | NotFound | AssignmentWithdrawn | ClassroomClosed;

/** The teacher takes the assignment back, open or closed; work handed in is kept. Event: assignment withdrawn. */
@capability("learning.assignments.withdraw")
@step("assignment.withdraw")
@command
@idempotent
@requiresBond("CLASSROOM", #["teacher"])
@delegable("propose")
@rate("write")
op withdraw(assignmentId: Id): Assignment | NotFound | AssignmentWithdrawn;

/**
 * A student hands in work, often from a phone without a connection. It is judged against the
 * assignment as it was at handedInAt, so work done offline while it was open is kept.
 * Event: work submitted.
 */
@capability("learning.assignments.submit")
@step("submission.hand_in")
@command
@idempotent
@offline
@requiresBond("CLASSROOM", #["student"])
@delegable("propose")
@rate("write")
op submit(
  assignmentId: Id,
  @minLength(1) @maxLength(20000) answer: string,
  /** By the device, with its offset. Left out: now. */
  handedInAt?: offsetDateTime,
): HandedIn | NotFound | SubmissionsClosed | AlreadySubmitted;

/** The assignments of a classroom, newest first. A student sees open and closed ones, with their own work. */
@capability("learning.assignments.list")
@query
@requiresBond("CLASSROOM", #["teacher", "student", "principal"])
@delegable("run")
@rate("read")
op list(
  classroomId: Id,
  state?: AssignmentState,
  cursor?: string,
  @minValue(1) @maxValue(100) limit?: int32,
): Page<AssignmentView> | BadCursor;

/** One assignment, with the caller's own work if they are a student. */
@capability("learning.assignments.get")
@query
@requiresBond("CLASSROOM", #["teacher", "student", "principal"])
@delegable("run")
@rate("read")
op get(assignmentId: Id): AssignmentView | NotFound;

/** The work handed in for an assignment, and who has not handed in. Teachers only. */
@capability("learning.assignments.submissions")
@query
@requiresBond("CLASSROOM", #["teacher"])
@delegable("run")
@rate("read")
op submissions(
  assignmentId: Id,
  cursor?: string,
  @minValue(1) @maxValue(100) limit?: int32,
): SubmissionsPage | NotFound | BadCursor;

/** An assignment from one of the caller's classrooms, with that classroom's name. */
model AssignmentAcross {
  ...AssignmentView;
  classroomName: string;
}

/** The caller's upcoming assignments, soonest due first. */
model Upcoming {
  items: AssignmentAcross[];
}

/**
 * What is due next across the classrooms the caller is a student of, in the bond's school (or,
 * through a personal bond, outside any school): open assignments due from now, soonest first,
 * with the caller's own work on each.
 */
@capability("learning.assignments.upcoming")
@query
@requiresBond("SCHOOL", #["student"])
@delegable("run")
@rate("read")
op upcoming(@minValue(1) @maxValue(50) limit?: int32): Upcoming;

/**
 * The work the caller has handed in across those classrooms, or in one of them, newest first,
 * with any published mark.
 */
@capability("learning.assignments.handedIn")
@query
@requiresBond("SCHOOL", #["student"])
@delegable("run")
@rate("read")
op handedIn(
  classroomId?: Id,
  cursor?: string,
  @minValue(1) @maxValue(100) limit?: int32,
): Page<AssignmentAcross> | BadCursor;
