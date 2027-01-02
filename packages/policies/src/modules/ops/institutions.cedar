// ops.institutions, the school's structure (docs/architecture/domains/ops/institutions.md).
// Any member of the school, through their own bond, reads how it is arranged.
permit (
  principal,
  action in [Ops::Action::"institutions.structure", Ops::Action::"institutions.school"],
  resource is Ops::School
)
when {
  (context.bond.capacity == "student" ||
   context.bond.capacity == "teacher" ||
   context.bond.capacity == "principal") &&
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId == context.bond.entityId
};

// The school's principal arranges it: sections, grades, cycles and grade classes.
permit (
  principal,
  action in [
    Ops::Action::"institutions.addSection",
    Ops::Action::"institutions.closeSection",
    Ops::Action::"institutions.addGrade",
    Ops::Action::"institutions.drawCycle",
    Ops::Action::"institutions.redrawCycle",
    Ops::Action::"institutions.openClass",
    Ops::Action::"institutions.closeClass"
  ],
  resource is Ops::School
)
when {
  context.bond.capacity == "principal" &&
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId == context.bond.entityId
};

// The principal reads every classroom of the school (teachers read their own in learning).
permit (
  principal,
  action == Ops::Action::"institutions.classrooms",
  resource is Ops::School
)
when {
  context.bond.capacity == "principal" &&
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId == context.bond.entityId
};
