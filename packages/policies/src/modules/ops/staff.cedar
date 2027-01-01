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
