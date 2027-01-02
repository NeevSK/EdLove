// learning.lessons, written top down from its card
// (docs/architecture/domains/learning/lessons.md). Models come from the ontology through
// ontology/generated/models.tsp; only the operations, and the views they answer with, are here.
import "../lib/gurudevi.tsp";
import "../../generated/models.tsp";

using Gurudevi;
using Gurudevi.Ontology;

/** What a teacher prepares for a classroom to learn from, with its materials. */
namespace Learning.Lessons;

alias ClassroomClosed = Problem<"CLASSROOM_CLOSED">;
/** The lesson was withdrawn; nothing more happens to it. */
alias LessonWithdrawn = Problem<"LESSON_WITHDRAWN">;
/** A link needs its address, a note its words. */
alias MaterialIncomplete = Problem<"MATERIAL_INCOMPLETE">;
/** The material was removed; it takes no changes. */
alias MaterialRemoved = Problem<"MATERIAL_REMOVED">;

/** What a material is. */
enum MaterialKind {
  pdf,
  link,
  note,
}

/** Something to learn from, on a lesson or on the classroom itself. */
model Material {
  id: Id;
  classroomId: Id;

  /** The lesson it belongs to, or null for the classroom's own. */
  lessonId: Id | null;

  title: string;
  kind: MaterialKind;
  url: string | null;
  content: string | null;
  pinned: boolean;
  validFrom: offsetDateTime;

  /** When it was removed, or null while it stands. */
  validTo: offsetDateTime | null;
}

/** A lesson, with where it sits in the classroom's order. */
model LessonView {
  ...Lesson;

  /** Lessons are shown in this order, lowest first. */
  position: int32;

  /** When it was published, or null while it is a draft. */
  publishedAt: offsetDateTime | null;

  /** When it was withdrawn, or null. */
  validTo: offsetDateTime | null;
}

/** A lesson and its materials. */
model LessonWithMaterials {
  lesson: LessonView;
  materials: Material[];
}

/** A page of lessons, in the classroom's order. */
model Lessons {
  items: LessonView[];
  nextCursor: string | null;
}

/** Materials, newest first, pinned ones first. */
model Materials {
  items: Material[];
}

/** A teacher writes a draft lesson. Only teachers see it until it is published. */
@capability("learning.lessons.write")
@step("lesson.write")
@command
@idempotent
@offline
@requiresBond("CLASSROOM", #["teacher"])
@delegable("propose")
@rate("write")
op write(
  classroomId: Id,
  @minLength(1) @maxLength(200) title: string,
  @maxLength(50000) content?: string,
  /** Left out: after the classroom's last lesson. */
  @minValue(0) @maxValue(100000) position?: int32,
): LessonView | NotFound | ClassroomClosed;

/** A teacher changes a lesson that is not withdrawn. Left out stays; null clears. */
@capability("learning.lessons.update")
@edits("Lesson")
@command
@idempotent
@offline
@requiresBond("CLASSROOM", #["teacher"])
@delegable("propose")
@rate("write")
op update(
  lessonId: Id,
  @minLength(1) @maxLength(200) title?: string,
  @maxLength(50000) content?: string | null,
  @minValue(0) @maxValue(100000) position?: int32,
): LessonView | NotFound | LessonWithdrawn;

/**
 * The classroom's students can now see the lesson. Publishing a published lesson changes
 * nothing. Event: lesson published.
 */
@capability("learning.lessons.publish")
@step("lesson.publish")
@command
@idempotent
@offline
@requiresBond("CLASSROOM", #["teacher"])
@delegable("propose")
@rate("write")
op publish(lessonId: Id): LessonView | NotFound | LessonWithdrawn;

/** A teacher takes a lesson back, draft or published; its history is kept. */
@capability("learning.lessons.withdraw")
@step("lesson.withdraw")
@command
@idempotent
@offline
@requiresBond("CLASSROOM", #["teacher"])
@delegable("propose")
@rate("write")
op withdraw(lessonId: Id): LessonView | NotFound;

/** The classroom's lessons. A teacher sees drafts too; others see published lessons only. */
@capability("learning.lessons.list")
@query
@requiresBond("CLASSROOM", #["teacher", "student", "principal"])
@delegable("run")
@rate("read")
op list(
  classroomId: Id,
  /** Withdrawn lessons too (the teacher's only). Left out: not. */
  withWithdrawn?: boolean,
  cursor?: string,
  @minValue(1) @maxValue(100) limit?: int32,
): Lessons | BadCursor;

/** One lesson and the materials on it. */
@capability("learning.lessons.get")
@query
@requiresBond("CLASSROOM", #["teacher", "student", "principal"])
@delegable("run")
@rate("read")
op get(lessonId: Id): LessonWithMaterials | NotFound;

/** The classroom's materials: its own and those on its lessons, as the caller may see them. */
@capability("learning.lessons.materials")
@query
@requiresBond("CLASSROOM", #["teacher", "student", "principal"])
@delegable("run")
@rate("read")
op materials(classroomId: Id): Materials;

/** A teacher adds a material to a lesson, or to the classroom itself. */
@capability("learning.lessons.addMaterial")
@edits("Lesson")
@command
@idempotent
@offline
@requiresBond("CLASSROOM", #["teacher"])
@delegable("propose")
@rate("write")
op addMaterial(
  classroomId: Id,
  /** Left out: the classroom's own material. */
  lessonId?: Id,
  @minLength(1) @maxLength(200) title: string,
  kind: MaterialKind,
  @maxLength(2000) url?: string,
  @maxLength(50000) content?: string,
  pinned?: boolean,
): Material | NotFound | ClassroomClosed | LessonWithdrawn | MaterialIncomplete;

/** A teacher changes a material. Left out stays; null clears. */
@capability("learning.lessons.updateMaterial")
@edits("Lesson")
@command
@idempotent
@requiresBond("CLASSROOM", #["teacher"])
@delegable("propose")
@rate("write")
op updateMaterial(
  materialId: Id,
  @minLength(1) @maxLength(200) title?: string,
  @maxLength(2000) url?: string | null,
  @maxLength(50000) content?: string | null,
  pinned?: boolean,
): Material | NotFound | MaterialRemoved | MaterialIncomplete;

/** A teacher removes a material. Its row is kept. Removing it again changes nothing. */
@capability("learning.lessons.removeMaterial")
@edits("Lesson")
@command
@idempotent
@requiresBond("CLASSROOM", #["teacher"])
@delegable("propose")
@rate("write")
op removeMaterial(materialId: Id): Material | NotFound;
