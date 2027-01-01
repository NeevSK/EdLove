// learning.classrooms, written top down from its card
// (docs/architecture/domains/learning/classrooms.md). Models come from the ontology through
// ontology/generated/models.tsp; only the operations, and the views they answer with, are here.
//
// `learning.classrooms.list` is older and hand-written in packages/core/src/api/v1/contract.ts;
// the contract this emits is spread beside it.
import "../lib/gurudevi.tsp";
import "../../generated/models.tsp";

using Gurudevi;
using Gurudevi.Ontology;

/** A teaching circle and its roll. Facts owned by the institution, or by a tutor's own practice. */
namespace Learning.Classrooms;

/** The classroom is closed; it takes no changes. */
alias ClassroomClosed = Problem<"CLASSROOM_CLOSED">;
/** The teacher named holds no active teacher bond in the school. */
alias TeacherNotInSchool = Problem<"TEACHER_NOT_IN_SCHOOL">;
/** That person already has an active place on this roll. */
alias AlreadyOnRoll = Problem<"ALREADY_ON_ROLL">;
/** The code is unknown, used, or expired. */
alias CodeInvalid = Problem<"CODE_INVALID">;
/** The place was ended; it takes no changes. */
alias PlaceEnded = Problem<"PLACE_ENDED">;

/** What a classroom is for. */
enum ClassroomKind {
  homeroom,
  subject,
  cohort,
}

/** How marks are shown: as marks, as letter grades, as GPA, or all of them. */
enum GradingMode {
  marks,
  grade,
  gpa,
  both,
}

/** A place on the roll is held, paused, or has ended (stored as status 'left'). */
enum PlaceState {
  active,
  suspended,
  ended,
}

/** A classroom as its members and its school see it. */
model ClassroomView {
  id: Id;
  name: string;

  /** The school, or null for a tutor's own classroom. */
  schoolId: Id | null;

  /** The teacher, or null while the school has not named one. */
  teacherId: Id | null;

  /** Free text until subjects are rows of their own. */
  subject: string | null;

  description: string | null;
  kind: ClassroomKind | null;

  /** The school year, for example 2027. */
  academicYear: string;

  state: HolonState;
  validFrom: offsetDateTime;

  /** When it closed, or null while it is open. */
  validTo: offsetDateTime | null;

  /** Active places on the roll, claimed or not. */
  onRoll: int32;

  /** Active places a student has claimed with an account. */
  claimed: int32;

  gradingMode: GradingMode;
  showRanks: boolean;
}

/** A place on a classroom's roll. */
model Place {
  id: Id;
  classroomId: Id;

  /** The student's account, or null until someone claims the place. */
  personId: Id | null;

  fullName: string | null;
  rollNumber: int32 | null;
  state: PlaceState;
  validFrom: offsetDateTime;

  /** When the place ended, or null while it is held. */
  validTo: offsetDateTime | null;

  /** When it was claimed, or null. */
  claimedAt: offsetDateTime | null;

  /** The code a student claims the place with. Shown to the classroom's teacher only. */
  inviteCode: string | null;

  /** The teacher's note on the place. Shown to the classroom's teacher only. */
  notes: string | null;
}

/** A page of the roll, in roll order. */
model Roll {
  items: Place[];
  nextCursor: string | null;
}

/** A classroom and its roll, as the caller may see them. */
@capability("learning.classrooms.get")
@query
@requiresBond("CLASSROOM", #["teacher", "student", "principal"])
@delegable("run")
@rate("read")
op get(classroomId: Id): ClassroomView | NotFound;

/** The roll, a page at a time in roll order. */
@capability("learning.classrooms.roll")
@query
@requiresBond("CLASSROOM", #["teacher", "principal"])
@delegable("run")
@rate("read")
op roll(
  classroomId: Id,
  /** Ended places too. Left out: active places only. */
  withEnded?: boolean,
  cursor?: string,
  @minValue(1) @maxValue(200) limit?: int32,
): Roll | BadCursor;

/**
 * A classroom opens. A teacher opens one and teaches it, in their school or, through a personal
 * bond, as their own. A principal opens one in their school and may name its teacher. Event:
 * classroom opened.
 */
@capability("learning.classrooms.create")
@step("classroom.create")
@command
@idempotent
@requiresBond("CLASSROOM", #["teacher", "principal"])
@delegable("propose")
@rate("write")
op create(
  @minLength(1) @maxLength(120) name: string,
  @maxLength(120) subject?: string,
  @maxLength(2000) description?: string,
  kind?: ClassroomKind,
  /** The school year. Left out: the current year. */
  @minLength(4) @maxLength(9) academicYear?: string,
  /** A principal names the teacher. Left out: the caller teaches it, or no one yet. */
  teacherId?: Id,
): ClassroomView | TeacherNotInSchool;

/**
 * A teacher of the classroom, or its school's principal, changes it. A field left out stays as it
 * is; null clears it.
 */
@capability("learning.classrooms.update")
@edits("Classroom")
@command
@idempotent
@requiresBond("CLASSROOM", #["teacher", "principal"])
@delegable("propose")
@rate("write")
op update(
  classroomId: Id,
  @minLength(1) @maxLength(120) name?: string,
  @maxLength(120) subject?: string | null,
  @maxLength(2000) description?: string | null,
  kind?: ClassroomKind | null,
  gradingMode?: GradingMode,
  showRanks?: boolean,
): ClassroomView | NotFound | ClassroomClosed;

/**
 * The classroom closes at the end of its year or earlier. Its work, marks and roll are kept.
 * Closing a closed one changes nothing. Event: classroom closed.
 */
@capability("learning.classrooms.close")
@step("classroom.close")
@command
@idempotent
@requiresBond("CLASSROOM", #["teacher", "principal"])
@delegable("propose")
@rate("write")
op close(classroomId: Id): ClassroomView | NotFound;

/**
 * A teacher puts a student on the roll: someone with an account, or a name for a place that the
 * student claims later with its code.
 */
@capability("learning.classrooms.place")
@step("enrollment.start")
@command
@idempotent
@offline
@requiresBond("CLASSROOM", #["teacher"])
@delegable("propose")
@rate("write")
op place(
  classroomId: Id,
  @minLength(1) @maxLength(120) fullName: string,
  @minValue(1) @maxValue(9999) rollNumber?: int32,
  /** The student's account, when the teacher knows it. Left out: a place to claim. */
  personId?: Id,
  @maxLength(1000) notes?: string,
): Place | NotFound | ClassroomClosed | AlreadyOnRoll;

/** A teacher changes a place's name, roll number or note. Null clears it. */
@capability("learning.classrooms.updatePlace")
@edits("Bond")
@command
@idempotent
@requiresBond("CLASSROOM", #["teacher"])
@delegable("propose")
@rate("write")
op updatePlace(
  placeId: Id,
  @minLength(1) @maxLength(120) fullName?: string,
  @minValue(1) @maxValue(9999) rollNumber?: int32 | null,
  @maxLength(1000) notes?: string | null,
): Place | NotFound | PlaceEnded;

/**
 * A teacher takes a student off the roll. The place is kept, ended, with its history. Ending
 * an ended place changes nothing.
 */
@capability("learning.classrooms.endPlace")
@step("bond.end")
@command
@idempotent
@requiresBond("CLASSROOM", #["teacher"])
@delegable("propose")
@rate("write")
op endPlace(placeId: Id): Place | NotFound;

/** A student claims their place on a roll with its code, through their student bond. */
@capability("learning.classrooms.claim")
@step("enrollment.complete")
@command
@idempotent
@requiresBond("CLASSROOM", #["student"])
@delegable("propose")
@rate("write")
op claim(@minLength(4) @maxLength(32) code: string): Place | CodeInvalid | ClassroomClosed | AlreadyOnRoll;
