// community.moderation (docs/architecture/domains/community/moderation.md). Anyone at a school,
// through their own first-class bond with it, blocks people and lifts their blocks, and reports
// what worries them. Nothing here lets anyone read another person's blocks or reports.

permit (
  principal,
  action in [
    Community::Action::"moderation.block",
    Community::Action::"moderation.unblock",
    Community::Action::"moderation.blocked",
    Community::Action::"moderation.blockStatus",
    Community::Action::"moderation.report",
    Community::Action::"moderation.reports"
  ],
  resource is Community::Safety
)
when {
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  ["student", "teacher", "principal"].contains(context.bond.capacity) &&
  resource.schoolId == context.bond.entityId
};
