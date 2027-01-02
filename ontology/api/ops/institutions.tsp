// ops.institutions, the school's own structure, written top down from its card
// (docs/architecture/domains/ops/institutions.md#structure): its sections, the grades each
// holds, the academic cycles it draws and the grade classes it opens in them. The school's
// provisioning, profile and invite codes are the hand-written operations in
// packages/core/src/api/v1/contract.ts; both halves sit under ops.institutions.
// Models come from the ontology through ontology/generated/models.tsp.
import "../lib/gurudevi.tsp";
import "../../generated/models.tsp";

using Gurudevi;
using Gurudevi.Ontology;

/** A school's sections, grades, academic cycles and grade classes. */
namespace Ops.Institutions;

/** The school already has a section with this name. */
alias SectionExists = Problem<"SECTION_EXISTS">;
/** The school already has this grade, in some section. */
alias GradeExists = Problem<"GRADE_EXISTS">;
/** The section still has grade classes open in a running or coming cycle. */
alias SectionInUse = Problem<"SECTION_IN_USE">;
/** The section was closed. */
alias SectionClosed = Problem<"SECTION_CLOSED">;
/** A cycle ends before it starts, or overlaps another of the school's cycles. */
alias CycleDates = Problem<"CYCLE_DATES">;
/** The school already has a cycle with this name. */
alias CycleExists = Problem<"CYCLE_EXISTS">;
/** A grade class already has this name in this grade and cycle. */
alias ClassExists = Problem<"CLASS_EXISTS">;
/** The grade class was already closed. */
alias ClassClosed = Problem<"CLASS_CLOSED">;
/** The cycle is over; a class is opened in a running or coming one. */
alias CycleOver = Problem<"CYCLE_OVER">;

/** Where a cycle stands against the school's today. */
enum CyclePhase {
  planned,
  running,
  over,
}

/** A span of the school's time, as the school drew it, in its own dates. */
model CycleView {
  ...AcademicCycle;
  startsOn: plainDate;
  endsOn: plainDate;

  /** Worked out from the dates and the school's today: planned, running or over. */
  phase: CyclePhase;
}

/** A grade class as the structure shows it. */
model GradeClassView {
  ...GradeClass;

  /** Students on its roll today. */
  students: int32;
}

/** One grade of a section, and its classes in the cycle asked about. */
model GradeView {
  gradeId: Id;
  grade: int32;
  classes: GradeClassView[];
}

/** A section and its grades, lowest first. */
model SectionView {
  ...Section;
  @maxLength(200) nameSi: string | null;
  @maxLength(200) nameTa: string | null;
  grades: GradeView[];
}

/** The school's structure: its cycles, and its sections with the classes of one cycle. */
model SchoolStructure {
  cycles: CycleView[];

  /** The cycle the classes are shown for: the one asked for, else the running one, else none. */
  cycleId: Id | null;

  sections: SectionView[];
}

/** The school's sections, grades, cycles and the grade classes of one cycle; any member reads it. */
@capability("ops.institutions.structure")
@query
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@delegable("run")
@offline
@rate("read")
op structure(cycleId?: Id): SchoolStructure | NotFound;

/** The principal marks out a section of the school. */
@capability("ops.institutions.addSection")
@step("section.create")
@command
@idempotent
@requiresBond("SCHOOL", #["principal"])
@rate("write")
op addSection(
  @minLength(1) @maxLength(200) name: string,
  @maxLength(200) nameSi?: string,
  @maxLength(200) nameTa?: string,
): SectionView | SectionExists;

/** The section stops; its history and its classes' history are kept. */
@capability("ops.institutions.closeSection")
@step("section.close")
@command
@idempotent
@requiresBond("SCHOOL", #["principal"])
@rate("write")
op closeSection(sectionId: Id): SectionView | NotFound | SectionClosed | SectionInUse;

/** A section takes on a grade; a school holds each grade once. */
@capability("ops.institutions.addGrade")
@step("grade.add")
@command
@idempotent
@requiresBond("SCHOOL", #["principal"])
@rate("write")
op addGrade(
  sectionId: Id,
  @minValue(1) @maxValue(13) grade: int32,
): SectionView | NotFound | SectionClosed | GradeExists;

/** The principal draws a school year: a name and its first and last day, not overlapping another. */
@capability("ops.institutions.drawCycle")
@step("academic_cycle.draw")
@command
@idempotent
@requiresBond("SCHOOL", #["principal"])
@rate("write")
op drawCycle(
  @minLength(1) @maxLength(100) name: string,
  startsOn: plainDate,
  endsOn: plainDate,
): CycleView | CycleDates | CycleExists;

/** The principal redraws a cycle: its name or its days. */
@capability("ops.institutions.redrawCycle")
@edits("AcademicCycle")
@command
@idempotent
@requiresBond("SCHOOL", #["principal"])
@rate("write")
op redrawCycle(
  cycleId: Id,
  @minLength(1) @maxLength(100) name?: string,
  startsOn?: plainDate,
  endsOn?: plainDate,
): CycleView | NotFound | CycleDates | CycleExists;

/** The principal opens a class of a grade for a cycle (for example 7B in 2027). */
@capability("ops.institutions.openClass")
@step("grade_class.create")
@command
@idempotent
@requiresBond("SCHOOL", #["principal"])
@rate("write")
op openClass(
  gradeId: Id,
  cycleId: Id,
  @minLength(1) @maxLength(50) name: string,
): GradeClassView | NotFound | SectionClosed | CycleOver | ClassExists;

/** The class ends; its roll and marks are kept. */
@capability("ops.institutions.closeClass")
@step("grade_class.close")
@command
@idempotent
@requiresBond("SCHOOL", #["principal"])
@rate("write")
op closeClass(gradeClassId: Id): GradeClassView | NotFound | ClassClosed;

/** The school as its members see it. */
model SchoolProfile {
  ...Institution;
  @maxLength(80) handle: string | null;

  /** primary, secondary, combined, or null. */
  type: string | null;

  avatarUrl: string | null;

  /** The school's own time zone; its days are counted in it. */
  timezone: string;

  /** `open` or `strict`: how a guardian's claim on a student is confirmed. */
  guardianVerificationPolicy: string;
}

/** The bond's school: its name, handle, picture and time zone. Any member reads it. */
@capability("ops.institutions.school")
@query
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@delegable("run")
@offline
@rate("read")
op school(): SchoolProfile | NotFound;

/** A classroom of the school as the principal sees it in the list. */
model SchoolClassroom {
  id: Id;
  name: string;
  state: HolonState;
  validFrom: offsetDateTime;

  /** When it closed, or null while it is open. */
  validTo: offsetDateTime | null;

  /** The teacher, or null while nobody teaches it. */
  teacherId: Id | null;

  /** The older grade level the classroom was filed under, or null. */
  gradeLevelId: Id | null;

  /** Free text until subjects are rows of their own. */
  subject: string | null;

  /** The school year, for example 2027. */
  academicYear: string;

  /** Active places on its roll. */
  onRoll: int32;
}

/** The school's classrooms, by name. */
model SchoolClassrooms {
  items: SchoolClassroom[];
  nextCursor: string | null;
}

/**
 * The school's classrooms, open ones unless closed ones are asked for too. The principal reads
 * them all; a teacher reads their own through learning.classrooms.list. `unassigned` keeps only
 * classrooms nobody teaches.
 */
@capability("ops.institutions.classrooms")
@query
@requiresBond("SCHOOL", #["principal"])
@delegable("run")
@rate("read")
op classrooms(
  gradeLevelId?: Id,
  unassigned?: boolean,
  includeClosed?: boolean,
  @maxLength(200) cursor?: string,
  @minValue(1) @maxValue(100) limit?: int32,
): SchoolClassrooms;

/** A school as platform staff see it in the list of every school. */
model PlatformSchool {
  ...Institution;
  @maxLength(80) handle: string | null;

  /** When it closed, or null while it is open. */
  validTo: offsetDateTime | null;

  /** `customer`, `sample` or another kind of tenant. */
  tenantKind: string;
}

/** Every school, by name. */
model PlatformSchools {
  items: PlatformSchool[];
  nextCursor: string | null;
}

/** How big the platform is: open schools, people by their active bonds, open classrooms. */
model PlatformTotals {
  schools: int32;
  people: int32;
  students: int32;
  teachers: int32;
  principals: int32;
  classrooms: int32;
  countedAt: offsetDateTime;
}

/**
 * Platform staff (an active PLATFORM admin bond) read every school, by name; anyone else is
 * FORBIDDEN. No list of people: working default of 2 Jan 2027 (schools and counts only).
 */
@capability("ops.institutions.everySchool")
@query
@rate("read")
op everySchool(
  includeClosed?: boolean,
  @maxLength(200) cursor?: string,
  @minValue(1) @maxValue(100) limit?: int32,
): PlatformSchools | BadCursor;

/** Platform staff read how big the platform is; anyone else is FORBIDDEN. */
@capability("ops.institutions.totals")
@query
@rate("read")
op totals(): PlatformTotals;
