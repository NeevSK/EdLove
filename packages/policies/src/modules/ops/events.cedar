// ops.events (docs/architecture/domains/ops/events.md).
// Any member of the school reads its calendar, through their own bond; the live read policy
// decides which classes' events each one sees.
permit (
  principal,
  action == Ops::Action::"events.calendar",
  resource is Ops::School
)
when {
  (context.bond.capacity == "student" || context.bond.capacity == "teacher" || context.bond.capacity == "principal") &&
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId == context.bond.entityId
};

// Teachers and the principal plan, change and cancel events.
permit (
  principal,
  action in [Ops::Action::"events.plan", Ops::Action::"events.change", Ops::Action::"events.cancel"],
  resource is Ops::School
)
when {
  (context.bond.capacity == "teacher" || context.bond.capacity == "principal") &&
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId == context.bond.entityId
};
