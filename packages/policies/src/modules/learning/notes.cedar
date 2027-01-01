// learning.notes (docs/architecture/domains/learning/notes.md).
// Neev's rule (31 Dec 2026): a personal note is readable only by its writer unless they share it.
// These policies say who may ask at all; which notes each person then reads is decided by the
// note's shares in the database (RLS), and only the writer changes a note or its shares.
// A school bond is FIRST_CLASS and a personal one SECOND_CLASS (docs/architecture/authority-model.md).

// The classroom's teacher writes notes, and keeps their own: pins, withdraws, shares, unshares.
permit (
  principal,
  action in [
    Learning::Action::"notes.write",
    Learning::Action::"notes.pin",
    Learning::Action::"notes.withdraw",
    Learning::Action::"notes.share",
    Learning::Action::"notes.unshare",
    Learning::Action::"notes.list"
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

// A student on the roll reads the notes shared with the classroom.
permit (
  principal,
  action == Learning::Action::"notes.list",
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

// The school's staff (its principal and teachers) read the notes shared with the school.
permit (
  principal,
  action == Learning::Action::"notes.list",
  resource is Learning::Classroom
)
when {
  (context.bond.capacity == "principal" || context.bond.capacity == "teacher") &&
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId != "" &&
  resource.schoolId == context.bond.entityId
};

// Official records: written openly about a student, for a reason the school needs. The
// classroom's teacher writes, corrects and makes a note official; the school's principal writes
// and corrects; the student answers; each reads the records the database lets them.
permit (
  principal,
  action in [
    Learning::Action::"notes.writeRecord",
    Learning::Action::"notes.makeOfficial",
    Learning::Action::"notes.correctRecord",
    Learning::Action::"notes.records"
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

permit (
  principal,
  action in [
    Learning::Action::"notes.writeRecord",
    Learning::Action::"notes.correctRecord",
    Learning::Action::"notes.records"
  ],
  resource is Learning::Classroom
)
when {
  context.bond.capacity == "principal" &&
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId != "" &&
  resource.schoolId == context.bond.entityId
};

permit (
  principal,
  action in [Learning::Action::"notes.respond", Learning::Action::"notes.records"],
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
