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
