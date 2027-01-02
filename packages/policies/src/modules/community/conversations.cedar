// community.conversations (docs/architecture/domains/community/conversations.md). People write
// to each other through their own first-class bond with a school: directly only while both hold
// an active bond with it, and in a group's chat only as its active members.

// Anyone lists their own conversations, and opens or writes in one with someone who is at
// their school too (who is blocked is checked by the command, to answer BLOCKED).
permit (
  principal,
  action in [
    Community::Action::"conversations.list",
    Community::Action::"conversations.open",
    Community::Action::"conversations.messages",
    Community::Action::"conversations.send"
  ],
  resource is Community::Conversation
)
when {
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId == context.bond.entityId &&
  resource.participantActor &&
  resource.otherInSchool
};

// A group's active members read and write its chat.
permit (
  principal,
  action in [
    Community::Action::"conversations.groupMessages",
    Community::Action::"conversations.sendToGroup"
  ],
  resource is Community::Group
)
when {
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId == context.bond.entityId &&
  resource.memberActor
};

// Its author takes a direct message back.
permit (
  principal,
  action == Community::Action::"conversations.unsend",
  resource is Community::Message
)
when {
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId == context.bond.entityId &&
  resource.readerActor &&
  resource.authorActor
};

// Its author, or an admin of the group, takes a group message back.
permit (
  principal,
  action == Community::Action::"conversations.unsendInGroup",
  resource is Community::Message
)
when {
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId == context.bond.entityId &&
  resource.readerActor &&
  (resource.authorActor || resource.adminActor)
};
