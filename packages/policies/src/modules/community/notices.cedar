// community.notices (docs/architecture/domains/community/notices.md). A school tells its
// families through notices, decided through the actor's own first-class bond with the school.

// The principal writes to the whole school or any class, oversees every notice, and sets the
// quiet hours.
permit (
  principal,
  action in [
    Community::Action::"notices.classes",
    Community::Action::"notices.settings",
    Community::Action::"notices.preview",
    Community::Action::"notices.list",
    Community::Action::"notices.board",
    Community::Action::"notices.schedule",
    Community::Action::"notices.reschedule",
    Community::Action::"notices.cancel",
    Community::Action::"notices.setQuietHours"
  ],
  resource is Community::Notice
)
when {
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  context.bond.capacity == "principal" &&
  resource.schoolId == context.bond.entityId
};

// A teacher sees the classes they may write to, the settings, the notices of their classes,
// and the notices sent to them.
permit (
  principal,
  action in [
    Community::Action::"notices.classes",
    Community::Action::"notices.settings",
    Community::Action::"notices.list",
    Community::Action::"notices.board"
  ],
  resource is Community::Notice
)
when {
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  context.bond.capacity == "teacher" &&
  resource.schoolId == context.bond.entityId
};

// A teacher writes only to a class they teach now, never to the whole school.
permit (
  principal,
  action in [Community::Action::"notices.preview", Community::Action::"notices.schedule"],
  resource is Community::Notice
)
when {
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  context.bond.capacity == "teacher" &&
  resource.schoolId == context.bond.entityId &&
  !resource.schoolWide &&
  resource.teachesClass
};

// A teacher moves or calls off their own waiting notice while they still teach its class.
permit (
  principal,
  action in [Community::Action::"notices.reschedule", Community::Action::"notices.cancel"],
  resource is Community::Notice
)
when {
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  context.bond.capacity == "teacher" &&
  resource.schoolId == context.bond.entityId &&
  resource.authorActor &&
  resource.teachesClass
};

// A student reads the notices sent to them.
permit (
  principal,
  action == Community::Action::"notices.board",
  resource is Community::Notice
)
when {
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  context.bond.capacity == "student" &&
  resource.schoolId == context.bond.entityId
};
