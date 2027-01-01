// ops.staff (docs/architecture/domains/ops/staff.md).
// The school's principal keeps their own logbook for it, through their school bond.
permit (
  principal,
  action in [
    Ops::Action::"staff.writeNote",
    Ops::Action::"staff.pinNote",
    Ops::Action::"staff.checkNote",
    Ops::Action::"staff.withdrawNote",
    Ops::Action::"staff.notes"
  ],
  resource is Ops::School
)
when {
  context.bond.capacity == "principal" &&
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId == context.bond.entityId
};

// Presence and leave: a teacher or the principal of the school, through their own bond.
permit (
  principal,
  action in [
    Ops::Action::"staff.checkIn",
    Ops::Action::"staff.checkOut",
    Ops::Action::"staff.myPresence",
    Ops::Action::"staff.requestLeave",
    Ops::Action::"staff.withdrawLeave",
    Ops::Action::"staff.myLeaves"
  ],
  resource is Ops::School
)
when {
  (context.bond.capacity == "teacher" || context.bond.capacity == "principal") &&
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId == context.bond.entityId
};

// The school's principal decides leave and reads the school's day.
permit (
  principal,
  action in [
    Ops::Action::"staff.grantLeave",
    Ops::Action::"staff.refuseLeave",
    Ops::Action::"staff.schoolLeaves",
    Ops::Action::"staff.today"
  ],
  resource is Ops::School
)
when {
  context.bond.capacity == "principal" &&
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId == context.bond.entityId
};
