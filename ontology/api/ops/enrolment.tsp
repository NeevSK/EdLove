// ops.enrolment, who is in which grade class, written top down from its card
// (docs/architecture/domains/ops/enrolment.md). The principal places each student in one grade
// class of a cycle and assigns teachers to the class: its homeroom teacher, its subject teachers
// and any assistants. Both are bonds whose circle is the grade class (the ontology's Bond, stored
// in student_grade_class_enrollments and grade_class_teacher_assignments). The roll
// (ops.attendance) reads them; nothing before this could write them.
// Models come from the ontology through ontology/generated/models.tsp.
import "../lib/gurudevi.tsp";
import "../../generated/models.tsp";

using Gurudevi;
using Gurudevi.Ontology;

/** Students' places in grade classes, and the teachers assigned to each class. */
namespace Ops.Enrolment;

/** The person holds no active student bond in this school. */
alias NotAStudent = Problem<"NOT_A_STUDENT">;
/** The person holds no active teacher bond in this school. */
alias NotATeacher = Problem<"NOT_A_TEACHER">;
/** The student already has a place in a class of this cycle: move them instead. */
alias AlreadyPlaced = Problem<"ALREADY_PLACED">;
/** The teacher already holds this role (and subject) in this class. */
alias AlreadyAssigned = Problem<"ALREADY_ASSIGNED">;
/** The class already has a homeroom teacher: end that assignment first. */
alias HomeroomTaken = Problem<"HOMEROOM_TAKEN">;
/** A subject teacher names one of the school's subjects; a homeroom teacher or assistant names none. */
alias SubjectRole = Problem<"SUBJECT_ROLE">;
/** The grade class was closed. */
alias ClassClosed = Problem<"CLASS_CLOSED">;
/** The class's cycle is over. */
alias CycleOver = Problem<"CYCLE_OVER">;
/** A move goes to another class of the same cycle. */
alias SameCycleOnly = Problem<"SAME_CYCLE_ONLY">;
/** The place or assignment has already ended. */
alias AlreadyEnded = Problem<"ALREADY_ENDED">;

/** What a teacher does in a grade class. */
enum TeachingRole {
  homeroom,
  subject,
  assistant,
}

/** A student's place in a grade class for a cycle. */
model Placement {
  /** circleId is the grade class; validFrom is when the place starts. */
  ...Bond;
  displayName: string;
  academicCycleId: Id;

  /** When the place ended, or null while it holds. */
  validTo: offsetDateTime | null;
}

/** A teacher's assignment to a grade class. */
model TeacherAssignment {
  /** circleId is the grade class; validFrom is when the assignment starts. */
  ...Bond;
  displayName: string;
  academicCycleId: Id;
  role: TeachingRole;

  /** The subject a subject teacher teaches, or null. */
  subjectId: Id | null;

  /** When the assignment ended, or null while it holds. */
  validTo: offsetDateTime | null;
}

/** A grade class with its students and teachers. */
model ClassMembers {
  gradeClassId: Id;
  name: string;
  academicCycleId: Id;
  students: Placement[];
  teachers: TeacherAssignment[];
}

/** A student of the school. */
model SchoolStudent {
  personId: Id;
  displayName: string;
}

/** The school's students who have no place in any class of a cycle. */
model Unplaced {
  academicCycleId: Id;
  items: SchoolStudent[];
}

/** The students and teachers of a grade class, for the school's principal. */
@capability("ops.enrolment.classMembers")
@query
@requiresBond("SCHOOL", #["principal"])
@delegable("run")
@rate("read")
op classMembers(
  gradeClassId: Id,

  /** Ended places and assignments too. Left out: those that hold now or are still to start. */
  ended?: boolean,
): ClassMembers | NotFound;

/** The school's students without a place in a class of the cycle. */
@capability("ops.enrolment.unplaced")
@query
@requiresBond("SCHOOL", #["principal"])
@delegable("run")
@rate("read")
op unplaced(cycleId: Id): Unplaced | NotFound;

/**
 * The principal places a student in a grade class. The place starts now, or on the cycle's first
 * day if it is still to come; a student holds one place in each cycle.
 */
@capability("ops.enrolment.place")
@step("enrollment.start")
@command
@idempotent
@requiresBond("SCHOOL", #["principal"])
@delegable("propose")
@rate("write")
op place(
  gradeClassId: Id,
  studentId: Id,
): Placement | NotFound | NotAStudent | AlreadyPlaced | ClassClosed | CycleOver;

/** A student moves to another class of the same cycle: the old place ends as the new one starts. */
@capability("ops.enrolment.move")
@step("bond.end")
@command
@idempotent
@requiresBond("SCHOOL", #["principal"])
@delegable("propose")
@rate("write")
op move(
  placementId: Id,
  gradeClassId: Id,
): Placement | NotFound | AlreadyEnded | SameCycleOnly | AlreadyPlaced | ClassClosed | CycleOver;

/** A student's place ends (they leave the class or the school); its history is kept. */
@capability("ops.enrolment.endPlacement")
@step("bond.end")
@command
@idempotent
@requiresBond("SCHOOL", #["principal"])
@rate("write")
op endPlacement(placementId: Id): Placement | NotFound | AlreadyEnded;

/** The principal assigns a teacher to a grade class, as its homeroom teacher, a subject teacher or an assistant. */
@capability("ops.enrolment.assignTeacher")
@step("enrollment.start")
@command
@idempotent
@requiresBond("SCHOOL", #["principal"])
@delegable("propose")
@rate("write")
op assignTeacher(
  gradeClassId: Id,
  teacherId: Id,
  role: TeachingRole,
  subjectId?: Id,
): TeacherAssignment | NotFound | NotATeacher | SubjectRole | AlreadyAssigned | HomeroomTaken | ClassClosed | CycleOver;

/** A teacher's assignment ends; its history is kept. */
@capability("ops.enrolment.endAssignment")
@step("bond.end")
@command
@idempotent
@requiresBond("SCHOOL", #["principal"])
@rate("write")
op endAssignment(assignmentId: Id): TeacherAssignment | NotFound | AlreadyEnded;
