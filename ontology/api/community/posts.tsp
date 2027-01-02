// community.posts, what members say to a group, written top down from its card
// (docs/architecture/domains/community/posts.md): posts (words, perhaps a poll), the comments
// that answer them, reactions and poll votes. Only a group's active members read and write in
// it. A post or comment taken down is kept, ended, and shown to no one.
// Models come from the ontology through ontology/generated/models.tsp.
import "../lib/gurudevi.tsp";
import "../../generated/models.tsp";

using Gurudevi;
using Gurudevi.Ontology;

/** Posts, comments, reactions and polls in a school's groups. */
namespace Community.Posts;

/** The post or comment was taken down. */
alias Removed = Problem<"REMOVED">;
/** The post has no poll. */
alias NotAPoll = Problem<"NOT_A_POLL">;
/** The poll's closing time has passed. */
alias PollClosed = Problem<"POLL_CLOSED">;
/** The choice is not one of the poll's answers. */
alias BadChoice = Problem<"BAD_CHOICE">;
/** A poll's answers need distinct ids, and its closing time must be ahead. */
alias BadPoll = Problem<"BAD_POLL">;
/** The caller has no reaction on this post. */
alias NoReaction = Problem<"NO_REACTION">;

/** One answer a poll offers. */
model PollOption {
  @minLength(1) @maxLength(40) id: string;
  @minLength(1) @maxLength(200) text: string;
}

/** How many chose one answer. */
model PollCount {
  choice: string;
  votes: int32;
}

/** A post's poll: one choice each, which a voter may change until it closes. */
model Poll {
  options: PollOption[];

  /** When the poll stops taking votes, or null for never. */
  endsAt: offsetDateTime | null;

  counts: PollCount[];
  total: int32;

  /** The caller's choice, or null. */
  myChoice: string | null;
}

/** A poll to put in a post. */
model PollInput {
  @minItems(2) @maxItems(10) options: PollOption[];
  endsAt?: offsetDateTime;
}

/** A post as a member sees it. */
model PostView {
  /** validFrom is when it was written. */
  ...Post;
  authorName: string;

  /** When its author last changed it, or null. */
  editedAt: offsetDateTime | null;

  /** A picture or file it carries, as stored (made before uploads came to this API). */
  mediaUrl: string | null;

  mediaType: string | null;
  comments: int32;
  reactions: int32;

  /** The caller's own reaction, or null. */
  myReaction: string | null;

  poll: Poll | null;
}

/** A group's posts, newest first. */
model Feed {
  items: PostView[];

  /** Pass back for the next page, or null at the end. */
  nextCursor: string | null;
}

/**
 * A comment as a member sees it: the ontology's Comment, except that its author is null once
 * their account is gone (the live key sets it null; the words stay).
 */
model CommentView {
  id: Id;
  postId: Id;
  authorId: Id | null;

  /** The words, or null once taken down. */
  content: string | null;

  /** When it was written. */
  validFrom: offsetDateTime;

  authorName: string;
  editedAt: offsetDateTime | null;
}

/** A post's comments, oldest first. */
model Comments {
  items: CommentView[];
  nextCursor: string | null;
}

/** A group's posts, for its members. */
@capability("community.posts.feed")
@query
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@delegable("run")
@offline
@rate("read")
op feed(
  groupId: Id,
  cursor?: string,
  @minValue(1) @maxValue(50) limit?: int32,
): Feed | BadCursor;

/** A member says something to the group, perhaps with a poll. */
@capability("community.posts.write")
@step("post.write")
@command
@idempotent
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@offline
@rate("write")
op write(
  groupId: Id,
  @minLength(1) @maxLength(5000) content: string,
  poll?: PollInput,
): PostView | BadPoll;

/** A post's author changes its words. */
@capability("community.posts.edit")
@edits("Post")
@command
@idempotent
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@rate("write")
op edit(postId: Id, @minLength(1) @maxLength(5000) content: string): PostView | Removed;

/** A post's author, or an admin of its group, takes it down; it is kept, ended. */
@capability("community.posts.remove")
@edits("Post")
@command
@idempotent
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@rate("write")
op remove(postId: Id): PostView | Removed;

/** A post's comments, for the group's members. */
@capability("community.posts.comments")
@query
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@delegable("run")
@offline
@rate("read")
op comments(postId: Id, cursor?: string, @minValue(1) @maxValue(100) limit?: int32): Comments | Removed | BadCursor;

/** A member answers a post. */
@capability("community.posts.comment")
@step("comment.write")
@command
@idempotent
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@offline
@rate("write")
op comment(postId: Id, @minLength(1) @maxLength(2000) content: string): CommentView | Removed;

/** A comment's author, or an admin of its group, takes it down; it is kept, ended. */
@capability("community.posts.removeComment")
@edits("Comment")
@command
@idempotent
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@rate("write")
op removeComment(commentId: Id): CommentView | Removed;

/** A member puts their one sign on a post, or changes it. */
@capability("community.posts.react")
@step("reaction.give")
@command
@idempotent
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@offline
@rate("write")
op react(postId: Id, @minLength(1) @maxLength(16) emoji: string): PostView | Removed;

/** A member takes back their sign. */
@capability("community.posts.unreact")
@edits("Reaction")
@command
@idempotent
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@rate("write")
op unreact(postId: Id): PostView | Removed | NoReaction;

/** A member picks one answer of a post's poll, or changes their pick while it is open. */
@capability("community.posts.vote")
@step("poll.vote")
@command
@idempotent
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@rate("write")
op vote(postId: Id, @minLength(1) @maxLength(40) choice: string): PostView | Removed | NotAPoll | PollClosed | BadChoice;

/** The feel a mission is put with (the live vibe values). */
enum Vibe {
  visionary,
  supportive,
  academic,
  wellbeing,
}

/** A school mission as someone at the school sees it: the ontology's Mission. */
model MissionView {
  ...Mission;
  vibe: Vibe;

  /** When the school hopes to have done it, or null. */
  targetDate: offsetDateTime | null;

  /** How many stand behind it. */
  endorsements: int32;

  /** Whether the caller stands behind it, and their words if they gave any. */
  endorsed: boolean;

  myCommitment: string | null;
}

/** The school's missions, newest first. */
model Missions {
  items: MissionView[];
}

/** How people answered the caller's own posts: signs and replies on posts not taken down. */
model Resonance {
  posts: int32;
  reactions: int32;
  comments: int32;
}

/** The missions of the caller's school, newest first. */
@capability("community.posts.missions")
@query
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@delegable("run")
@offline
@rate("read")
op missions(): Missions;

/** The principal puts a shared intention to the whole school. */
@capability("community.posts.startMission")
@step("mission.start")
@command
@idempotent
@requiresBond("SCHOOL", #["principal"])
@rate("write")
op startMission(
  @minLength(3) @maxLength(120) title: string,
  @minLength(1) @maxLength(4000) content: string,
  vibe?: Vibe,
  targetDate?: offsetDateTime,
): MissionView;

/** Someone at the school stands behind a mission, or changes their words. */
@capability("community.posts.endorse")
@step("mission.endorse")
@command
@idempotent
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@rate("write")
op endorse(missionId: Id, @maxLength(500) commitment?: string): MissionView;

/** Someone takes back their endorsement. Taking back one that isn't there changes nothing. */
@capability("community.posts.unendorse")
@edits("MissionEndorsement")
@command
@idempotent
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@rate("write")
op unendorse(missionId: Id): MissionView;

/** How people answered the caller's own posts in the school. */
@capability("community.posts.resonance")
@query
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@delegable("run")
@rate("read")
op resonance(): Resonance;
