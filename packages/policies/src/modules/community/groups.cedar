// community.groups (docs/architecture/domains/community/groups.md). Everyone acts through their
// own first-class bond with the group's school.

// Anyone in the school sees a group they may see, may start a group or ask to join one, and
// may leave a group or take back a request (the command finds which, or NOT_MEMBER).
permit (
  principal,
  action in [
    Community::Action::"groups.get",
    Community::Action::"groups.create",
    Community::Action::"groups.join",
    Community::Action::"groups.leave"
  ],
  resource is Community::Group
)
when {
  (context.bond.capacity == "student" ||
   context.bond.capacity == "teacher" ||
   context.bond.capacity == "principal") &&
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId == context.bond.entityId &&
  resource.visibleToActor
};

// A member sees who else is in the group; its admins also see the requests waiting.
permit (
  principal,
  action == Community::Action::"groups.members",
  resource is Community::Group
)
when {
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId == context.bond.entityId &&
  resource.memberActor
};

// A group's admins run it: its details, its requests, its roles and its members.
permit (
  principal,
  action in [
    Community::Action::"groups.update",
    Community::Action::"groups.decide",
    Community::Action::"groups.acceptAll",
    Community::Action::"groups.setRole",
    Community::Action::"groups.remove"
  ],
  resource is Community::Group
)
when {
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId == context.bond.entityId &&
  resource.adminActor
};
