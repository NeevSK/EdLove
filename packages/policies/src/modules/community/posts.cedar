// community.posts (docs/architecture/domains/community/posts.md). Only a group's active members
// read and write in it, through their own first-class bond with the group's school.

// A member reads the group's feed and writes to it.
permit (
  principal,
  action in [Community::Action::"posts.feed", Community::Action::"posts.write"],
  resource is Community::Group
)
when {
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId == context.bond.entityId &&
  resource.memberActor
};

// A member reads a post's comments, answers it, reacts and votes.
permit (
  principal,
  action in [
    Community::Action::"posts.comments",
    Community::Action::"posts.comment",
    Community::Action::"posts.react",
    Community::Action::"posts.unreact",
    Community::Action::"posts.vote"
  ],
  resource is Community::Post
)
when {
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId == context.bond.entityId &&
  resource.memberActor
};

// Only its author changes a post's words.
permit (
  principal,
  action == Community::Action::"posts.edit",
  resource is Community::Post
)
when {
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId == context.bond.entityId &&
  resource.memberActor &&
  resource.authorActor
};

// Its author, or an admin of the group, takes a post or a comment down.
permit (
  principal,
  action in [Community::Action::"posts.remove", Community::Action::"posts.removeComment"],
  resource is Community::Post
)
when {
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId == context.bond.entityId &&
  resource.memberActor &&
  (resource.authorActor || resource.adminActor)
};

// Everyone at the school reads its missions, stands behind them, and sees how people answered
// their own posts.
permit (
  principal,
  action in [
    Community::Action::"posts.missions",
    Community::Action::"posts.endorse",
    Community::Action::"posts.unendorse",
    Community::Action::"posts.resonance"
  ],
  resource is Community::School
)
when {
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  ["student", "teacher", "principal"].contains(context.bond.capacity) &&
  resource.schoolId == context.bond.entityId
};

// The principal puts a mission to the school.
permit (
  principal,
  action == Community::Action::"posts.startMission",
  resource is Community::School
)
when {
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  context.bond.capacity == "principal" &&
  resource.schoolId == context.bond.entityId
};
