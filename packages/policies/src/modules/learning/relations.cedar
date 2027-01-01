// learning.relations, the moments built so far (docs/architecture/domains/learning/relations.md).
// Neev's rule (31 Dec 2026): a personal note is readable only by its writer unless they share it.
// These policies say who may ask at all; which observations each person reads is decided by
// the observation's visibility in the database (RLS). No principal reads observations: what the
// school officially needs is asked for, never read from notes.
// A school bond is FIRST_CLASS and a personal one SECOND_CLASS (docs/architecture/authority-model.md).

// The classroom's teacher notes, reveals, withdraws and lists moments about its students.
permit (
  principal,
  action in [
    Learning::Action::"relations.noteMoment",
    Learning::Action::"relations.reveal",
    Learning::Action::"relations.withdraw",
    Learning::Action::"relations.moments"
  ],
  resource is Learning::Classroom
)
when {
  resource.taughtByActor &&
  context.bond.capacity == "teacher" &&
  (
    (context.bond.entityType == "SCHOOL" &&
     context.bond.citizenship == "FIRST_CLASS" &&
     resource.schoolId == context.bond.entityId) ||
    (context.bond.entityType == "PERSONAL" &&
     context.bond.citizenship == "SECOND_CLASS" &&
     resource.schoolId == "")
  )
};

// A student on the roll lists what their teachers showed them there.
permit (
  principal,
  action == Learning::Action::"relations.moments",
  resource is Learning::Classroom
)
when {
  resource.enrolledActor &&
  context.bond.capacity == "student" &&
  (
    (context.bond.entityType == "SCHOOL" &&
     context.bond.citizenship == "FIRST_CLASS" &&
     resource.schoolId == context.bond.entityId) ||
    (context.bond.entityType == "PERSONAL" &&
     context.bond.citizenship == "SECOND_CLASS" &&
     resource.schoolId == "")
  )
};
