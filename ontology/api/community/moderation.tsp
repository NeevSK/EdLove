// community.moderation, keeping people safe from each other, written top down from its card
// (docs/architecture/domains/community/moderation.md): a person's blocks, which only they set
// and lift, and reports of a post, a group or a person to those who keep the school safe.
// Models come from the ontology through ontology/generated/models.tsp.
import "../lib/gurudevi.tsp";
import "../../generated/models.tsp";

using Gurudevi;
using Gurudevi.Ontology;

/** Blocks and reports. */
namespace Community.Moderation;

/** Nobody blocks or reports themselves. */
alias Self = Problem<"SELF">;
/** A report names exactly one of a post, a group or a person. */
alias BadTarget = Problem<"BAD_TARGET">;

/** A block as its maker sees it: the ontology's Block, with the other person's name. */
model BlockView {
  ...Block;

  /** The person kept away. */
  displayName: string;
}

/** The caller's blocks, newest first. */
model Blocks {
  items: BlockView[];
}

/** Whether a wall stands between the caller and one person, either way. */
model BlockStatus {
  personId: Id;

  /** A block stands, set by either of the two. */
  blocked: boolean;

  /** The caller set it (so the caller can lift it). */
  byMe: boolean;
}

/** What became of a report, as its maker sees it (the live status values). */
enum ReportStatus {
  pending,
  reviewing,
  resolved,
  dismissed,
}

/** A report as its maker sees it. */
model ReportView {
  ...Report;
  status: ReportStatus;
}

/** The caller's reports, newest first. */
model Reports {
  items: ReportView[];
  nextCursor: string | null;
}

/**
 * Stops someone reaching the caller: no conversation, no message, no post seen between them.
 * Blocking someone already blocked returns the block as it stands.
 */
@capability("community.moderation.block")
@step("block.set")
@command
@idempotent
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@rate("write")
op block(personId: Id): BlockView | Self | NotFound;

/** Lets someone reach the caller again. Lifting a block that isn't there changes nothing. */
@capability("community.moderation.unblock")
@step("block.lift")
@command
@idempotent
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@rate("write")
op unblock(personId: Id): BlockStatus;

/** The people the caller has blocked. */
@capability("community.moderation.blocked")
@query
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@delegable("run")
@offline
@rate("read")
op blocked(): Blocks;

/** Whether a block stands between the caller and one person, either way. */
@capability("community.moderation.blockStatus")
@query
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@delegable("run")
@rate("read")
op blockStatus(personId: Id): BlockStatus;

/**
 * Raises a worry about one post, group or person the caller can see, for a teacher, the
 * principal or the platform. Something the caller can't see reads as NOT_FOUND.
 */
@capability("community.moderation.report")
@step("report.make")
@command
@idempotent
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@rate("write")
op report(
  postId?: Id,
  groupId?: Id,
  personId?: Id,
  @minLength(10) @maxLength(1000) concern: string,
  sendTo: ReportTarget,
): ReportView | Self | BadTarget | NotFound;

/** The caller's own reports and what became of them. */
@capability("community.moderation.reports")
@query
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@delegable("run")
@rate("read")
op reports(cursor?: string, @minValue(1) @maxValue(50) limit?: int32): Reports | BadCursor;
