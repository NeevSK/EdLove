// learning.grading, written top down from its card
// (docs/architecture/domains/learning/grading.md). Models come from the ontology through
// ontology/generated/models.tsp; only the operations, and the views they answer with, are here.
//
// This pass builds marks on a classroom's assignments (student_grades). Marks on a grade
// class, term and subject (grade_marks) are designed next.
import "../lib/gurudevi.tsp";
import "../../generated/models.tsp";

using Gurudevi;
using Gurudevi.Ontology;

/** The marks a teacher gives for work, and whether the student can see them yet. */
namespace Learning.Grading;

/** Marks are zero or more. */
alias MarksInvalid = Problem<"MARKS_INVALID">;
/** The marks given are more than the assignment's most possible. */
alias MarksAboveMax = Problem<"MARKS_ABOVE_MAX">;
/** The student is not an active student on the classroom's roll. */
alias StudentNotInClassroom = Problem<"STUDENT_NOT_IN_CLASSROOM">;
/** The student already has a mark for this assignment; withdraw it to give a new one. */
alias AlreadyMarked = Problem<"ALREADY_MARKED">;
/** The assignment was withdrawn; it takes no marks. */
alias AssignmentWithdrawn = Problem<"ASSIGNMENT_WITHDRAWN">;
/** The mark was withdrawn; it can't be published. */
alias MarkWithdrawn = Problem<"MARK_WITHDRAWN">;

/** A mark, with the feedback that goes with it. */
model Mark {
  ...GradeMark;

  /** Words for the student, or null. */
  feedback: string | null;

  /** When it was withdrawn, or null while it stands. */
  validTo: offsetDateTime | null;
}

/** The marks a call touched. */
model Marks {
  items: Mark[];
}

/** An assignment as a gradebook column. */
model GradebookColumn {
  assignmentId: Id;
  title: string;
  maxScore: Decimal;
}

/** One student on the roll, and the marks that stand for them. */
model GradebookRow {
  /** The account, or null for a roll entry nobody has claimed yet. */
  personId: Id | null;

  fullName: string | null;
  marks: Mark[];
}

/**
 * The classroom's assignments against its students. A teacher sees drafts too; a principal
 * sees published marks only.
 */
model Gradebook {
  columns: GradebookColumn[];
  rows: GradebookRow[];
  nextCursor: string | null;
}

/**
 * A teacher gives a student a draft mark for an assignment, often offline. It is checked at
 * givenAt, the time it was given. Only teachers see it until it is published.
 */
@capability("learning.grading.give")
@step("mark.give")
@command
@idempotent
@offline
@requiresBond("CLASSROOM", #["teacher"])
@delegable("propose")
@rate("write")
op give(
  assignmentId: Id,
  studentId: Id,
  marksEarned: Decimal,
  @maxLength(5000) feedback?: string,
  /** By the device, with its offset. Left out: now. */
  givenAt?: offsetDateTime,
): Mark | NotFound | MarksInvalid | MarksAboveMax | StudentNotInClassroom | AlreadyMarked | AssignmentWithdrawn;

/**
 * A teacher publishes draft marks in one classroom, so the students can see them. A mark that is
 * already published stays as it is. Event: marks published.
 */
@capability("learning.grading.publish")
@step("mark.publish")
@command
@idempotent
@offline
@requiresBond("CLASSROOM", #["teacher"])
@delegable("propose")
@rate("bulk")
op publish(
  classroomId: Id,
  @minItems(1) @maxItems(200) markIds: Id[],
): Marks | NotFound | MarkWithdrawn;

/**
 * A mark is taken back, with a reason, and kept in the history. A teacher withdraws a draft or
 * a published mark; a principal withdraws a published one. Event: mark withdrawn.
 */
@capability("learning.grading.withdraw")
@step("mark.withdraw")
@command
@idempotent
@requiresBond("CLASSROOM", #["teacher", "principal"])
@delegable("propose")
@rate("write")
op withdraw(markId: Id, @minLength(1) @maxLength(500) reason: string): Mark | NotFound;

/** The classroom's gradebook, a page of students at a time in roll order. */
@capability("learning.grading.gradebook")
@query
@requiresBond("CLASSROOM", #["teacher", "principal"])
@delegable("run")
@rate("read")
op gradebook(
  classroomId: Id,
  cursor?: string,
  @minValue(1) @maxValue(100) limit?: int32,
): Gradebook | BadCursor;

/** The caller's own published marks in a classroom, newest first. */
@capability("learning.grading.mine")
@query
@requiresBond("CLASSROOM", #["student"])
@delegable("run")
@rate("read")
op mine(classroomId: Id): Marks;
