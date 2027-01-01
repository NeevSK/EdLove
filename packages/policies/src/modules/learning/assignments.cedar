// learning.assignments (docs/architecture/domains/learning/assignments.md).
// A school bond is FIRST_CLASS and a personal one SECOND_CLASS (docs/architecture/authority-model.md);
// a classroom outside a school is reached only through the person's personal bond.

// The classroom's own teacher sets, changes, closes, reopens and withdraws work, and reads it
// with the submissions.
permit (
  principal,
  action in [
    Learning::Action::"assignments.create",
    Learning::Action::"assignments.update",
    Learning::Action::"assignments.close",
    Learning::Action::"assignments.reopen",
    Learning::Action::"assignments.withdraw",
    Learning::Action::"assignments.list",
    Learning::Action::"assignments.get",
    Learning::Action::"assignments.submissions"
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

// A student on the classroom's roll reads its assignments and hands work in.
permit (
  principal,
  action in [
    Learning::Action::"assignments.submit",
    Learning::Action::"assignments.list",
    Learning::Action::"assignments.get"
  ],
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

// A principal reads the assignments of their school's classrooms, and changes nothing.
// Submissions stay with the student and the classroom's teachers.
permit (
  principal,
  action in [Learning::Action::"assignments.list", Learning::Action::"assignments.get"],
  resource is Learning::Classroom
)
when {
  context.bond.capacity == "principal" &&
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId != "" &&
  resource.schoolId == context.bond.entityId
};

// A student reads what is due next and the work they handed in, across their classrooms in the
// bond's circle.
permit (
  principal,
  action in [
    Learning::Action::"assignments.upcoming",
    Learning::Action::"assignments.handedIn"
  ],
  resource is Learning::Circle
)
when {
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
