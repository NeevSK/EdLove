// learning.classrooms (docs/architecture/domains/learning/classrooms.md).
// A school bond is FIRST_CLASS and a personal one SECOND_CLASS (docs/architecture/authority-model.md);
// a classroom outside a school is reached only through the person's personal bond.

// A teacher opens a classroom in their school, or their own through a personal bond. The
// resource is the classroom it would make, in the bond's school or in none.
permit (
  principal,
  action == Learning::Action::"classrooms.create",
  resource is Learning::Classroom
)
when {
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

// The classroom's teacher reads it and its roll, changes and closes it, and keeps its roll.
permit (
  principal,
  action in [
    Learning::Action::"classrooms.get",
    Learning::Action::"classrooms.roll",
    Learning::Action::"classrooms.update",
    Learning::Action::"classrooms.close",
    Learning::Action::"classrooms.place",
    Learning::Action::"classrooms.updatePlace",
    Learning::Action::"classrooms.endPlace"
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

// A principal opens classrooms in their school, reads them and their rolls, and changes and
// closes them. The roll itself is the teacher's to keep.
permit (
  principal,
  action in [
    Learning::Action::"classrooms.create",
    Learning::Action::"classrooms.get",
    Learning::Action::"classrooms.roll",
    Learning::Action::"classrooms.update",
    Learning::Action::"classrooms.close"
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

// A student on the roll reads the classroom.
permit (
  principal,
  action == Learning::Action::"classrooms.get",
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

// A student claims a place with its code, through a student bond of the classroom's school, or
// their personal bond for a classroom outside a school.
permit (
  principal,
  action == Learning::Action::"classrooms.claim",
  resource is Learning::Classroom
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
