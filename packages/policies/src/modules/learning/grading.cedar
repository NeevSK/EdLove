// learning.grading (docs/architecture/domains/learning/grading.md).
// A school bond is FIRST_CLASS and a personal one SECOND_CLASS (docs/architecture/authority-model.md);
// a classroom outside a school is reached only through the person's personal bond.
// The card's `mark` power is, until powers reach the policies, the classroom's own teacher.

// The classroom's teacher gives, publishes and withdraws marks, and reads the gradebook.
permit (
  principal,
  action in [
    Learning::Action::"grading.give",
    Learning::Action::"grading.publish",
    Learning::Action::"grading.withdraw",
    Learning::Action::"grading.gradebook"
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

// A principal reads the gradebook of their school's classrooms (published marks only) and may
// withdraw a published mark; the handler refuses a draft.
permit (
  principal,
  action in [Learning::Action::"grading.gradebook", Learning::Action::"grading.withdraw"],
  resource is Learning::Classroom
)
when {
  context.bond.capacity == "principal" &&
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId != "" &&
  resource.schoolId == context.bond.entityId
};

// A student on the roll reads their own published marks.
permit (
  principal,
  action == Learning::Action::"grading.mine",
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
