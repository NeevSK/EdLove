// learning.assignments (docs/architecture/domains/learning/assignments.md).

// learning.assignments.create: the teacher of the classroom sets work, acting through a
// first-class teacher bond to the classroom's school.
permit (
  principal,
  action == Learning::Action::"assignments.create",
  resource is Learning::Classroom
)
when {
  resource.taughtByActor &&
  context.bond.capacity == "teacher" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  context.bond.entityType == "SCHOOL" &&
  resource.schoolId == context.bond.entityId
};

// The same, for a classroom outside any school, through the teacher's personal bond.
permit (
  principal,
  action == Learning::Action::"assignments.create",
  resource is Learning::Classroom
)
when {
  resource.taughtByActor &&
  context.bond.capacity == "teacher" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  context.bond.entityType == "PERSONAL" &&
  resource.schoolId == ""
};
