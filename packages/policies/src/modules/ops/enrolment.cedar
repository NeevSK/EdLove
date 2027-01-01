// ops.enrolment, who is in which grade class (docs/architecture/domains/ops/enrolment.md).
// The school's principal places students in grade classes and assigns their teachers. Section
// and grade heads keep the rights the data gives them; the API admits the principal only so far.
permit (
  principal,
  action in [
    Ops::Action::"enrolment.classMembers",
    Ops::Action::"enrolment.unplaced",
    Ops::Action::"enrolment.place",
    Ops::Action::"enrolment.move",
    Ops::Action::"enrolment.endPlacement",
    Ops::Action::"enrolment.assignTeacher",
    Ops::Action::"enrolment.endAssignment"
  ],
  resource is Ops::School
)
when {
  context.bond.capacity == "principal" &&
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId == context.bond.entityId
};
