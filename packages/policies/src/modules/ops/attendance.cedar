// ops.attendance (docs/architecture/domains/ops/attendance.md).
// A teacher or the principal of the school takes and reads the roll, through their own bond.
// Which grade classes a teacher may mark is checked by the command and kept by the data.
permit (
  principal,
  action in [
    Ops::Action::"attendance.myClasses",
    Ops::Action::"attendance.roll",
    Ops::Action::"attendance.markRoll",
    Ops::Action::"attendance.correctMark",
    Ops::Action::"attendance.history",
    Ops::Action::"attendance.report"
  ],
  resource is Ops::School
)
when {
  (context.bond.capacity == "teacher" || context.bond.capacity == "principal") &&
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId == context.bond.entityId
};

// The school's principal reads the whole school's day.
permit (
  principal,
  action == Ops::Action::"attendance.schoolDay",
  resource is Ops::School
)
when {
  context.bond.capacity == "principal" &&
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId == context.bond.entityId
};

// A student reads their own marks at their school.
permit (
  principal,
  action == Ops::Action::"attendance.mine",
  resource is Ops::School
)
when {
  context.bond.capacity == "student" &&
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId == context.bond.entityId
};
