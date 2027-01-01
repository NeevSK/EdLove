// learning.lessons (docs/architecture/domains/learning/lessons.md).
// A school bond is FIRST_CLASS and a personal one SECOND_CLASS (docs/architecture/authority-model.md);
// a classroom outside a school is reached only through the person's personal bond.

// The classroom's teacher writes, publishes and withdraws its lessons and keeps its materials.
permit (
  principal,
  action in [
    Learning::Action::"lessons.write",
    Learning::Action::"lessons.update",
    Learning::Action::"lessons.publish",
    Learning::Action::"lessons.withdraw",
    Learning::Action::"lessons.list",
    Learning::Action::"lessons.get",
    Learning::Action::"lessons.materials",
    Learning::Action::"lessons.addMaterial",
    Learning::Action::"lessons.updateMaterial",
    Learning::Action::"lessons.removeMaterial"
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

// A student on the roll reads its published lessons and their materials.
permit (
  principal,
  action in [
    Learning::Action::"lessons.list",
    Learning::Action::"lessons.get",
    Learning::Action::"lessons.materials"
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

// A principal reads the published lessons and materials of their school's classrooms.
permit (
  principal,
  action in [
    Learning::Action::"lessons.list",
    Learning::Action::"lessons.get",
    Learning::Action::"lessons.materials"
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
