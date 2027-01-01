// community.groups, the groups of a school people join, written top down from its card
// (docs/architecture/domains/community/groups.md). A group is a circle inside a school; being in
// it is a bond (stored in community_group_members) that starts as a request or at once, as the
// group's join policy says, and ends when the person leaves or an admin removes them. The list
// of groups is the hand-written community.groups.list in packages/core/src/api/v1/contract.ts;
// both halves sit under community.groups.
// Models come from the ontology through ontology/generated/models.tsp.
import "../lib/gurudevi.tsp";
import "../../generated/models.tsp";

using Gurudevi;
using Gurudevi.Ontology;

/** A school's groups and who is in them. */
namespace Community.Groups;

/** Another group already has this handle. */
alias HandleTaken = Problem<"HANDLE_TAKEN">;
/** The caller is already in the group. */
alias AlreadyMember = Problem<"ALREADY_MEMBER">;
/** The caller has already asked to join; the group's admins have not answered yet. */
alias RequestPending = Problem<"REQUEST_PENDING">;
/** The person has no request waiting in this group. */
alias NoRequest = Problem<"NO_REQUEST">;
/** The person is not in the group. */
alias NotMember = Problem<"NOT_MEMBER">;
/** The group would be left without an admin: name another admin first. */
alias LastAdmin = Problem<"LAST_ADMIN">;

/** How a person comes into a group. Spelled as stored. */
enum JoinPolicy {
  /** Anyone in the school joins at once. */
  open,

  /** A request waits for an admin. */
  approval_required,

  /** The group is not offered; a request still waits for an admin. */
  invite_only,
}

/** What a member may do in the group. */
enum GroupRole {
  admin,
  member,
}

/** Where a person stands with a group. */
enum MembershipState {
  pending,
  active,
  declined,
  left,
}

/** A group, and where the caller stands with it. */
model GroupView {
  ...Group;
  @maxLength(2000) description: string | null;

  /** What kind of group it is, as stored (class, interest, staff, club and others). */
  groupType: string | null;

  joinPolicy: JoinPolicy;

  /** Shown to everyone in the school; a group that is not is seen only by its members. */
  isPublic: boolean;

  handle: string | null;
  memberCount: int32;

  /** The caller's role, or null when they are not in the group. */
  myRole: GroupRole | null;

  /** Where the caller stands, or null when they never asked. */
  myState: MembershipState | null;
}

/**
 * A person's membership of a group: the ontology's Bond with the group as its circle. A group
 * has no capacities of its own, so a member carries a role instead.
 */
model Member {
  id: Id;
  groupId: Id;
  personId: Id;
  displayName: string;
  role: GroupRole;
  membership: MembershipState;

  /** When they joined or asked, or null where the row never said. */
  since: offsetDateTime | null;

  /** When they left or were declined, or null. */
  endedAt: offsetDateTime | null;
}

/** The members of a group, or the requests waiting. */
model Members {
  groupId: Id;
  items: Member[];
}

/** A group and where the caller stands with it; anyone in the school sees a public group. */
@capability("community.groups.get")
@query
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@delegable("run")
@offline
@rate("read")
op get(groupId: Id): GroupView | NotFound;

/** A person starts a group in their school and becomes its first admin. */
@capability("community.groups.create")
@step("group.create")
@command
@idempotent
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@rate("write")
op create(
  @minLength(1) @maxLength(120) name: string,
  @maxLength(2000) description?: string,
  joinPolicy: JoinPolicy,
  isPublic: boolean,
  @pattern("^[a-z0-9_-]{3,30}$") handle?: string,
): GroupView | HandleTaken;

/** A group's admin changes its name, description, join policy or whether it is shown. */
@capability("community.groups.update")
@edits("Group")
@command
@idempotent
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@rate("write")
op update(
  groupId: Id,
  @minLength(1) @maxLength(120) name?: string,
  @maxLength(2000) description?: string | null,
  joinPolicy?: JoinPolicy,
  isPublic?: boolean,
): GroupView | NotFound;

/** The caller joins a group: at once if it is open, otherwise as a request its admins answer. */
@capability("community.groups.join")
@step("enrollment.start")
@command
@idempotent
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@rate("write")
op join(groupId: Id): GroupView | NotFound | AlreadyMember | RequestPending;

/** The caller leaves a group, or takes back their request. */
@capability("community.groups.leave")
@step("bond.end")
@command
@idempotent
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@rate("write")
op leave(groupId: Id): GroupView | NotFound | NotMember | LastAdmin;

/** A group's members; its admins also see the requests waiting. */
@capability("community.groups.members")
@query
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@delegable("run")
@rate("read")
op members(
  groupId: Id,

  /** pending: the requests waiting, for admins. Left out: the active members. */
  membership?: MembershipState,
): Members | NotFound;

/** A group's admin accepts or declines a request to join. */
@capability("community.groups.decide")
@step("enrollment.complete")
@command
@idempotent
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@rate("write")
op decide(groupId: Id, personId: Id, accept: boolean): Member | NotFound | NoRequest;

/** A group's admin accepts every request waiting. */
@capability("community.groups.acceptAll")
@step("enrollment.complete")
@command
@idempotent
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@rate("write")
op acceptAll(groupId: Id): Members | NotFound;

/** A group's admin makes a member an admin, or an admin a member. */
@capability("community.groups.setRole")
@edits("Bond")
@command
@idempotent
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@rate("write")
op setRole(groupId: Id, personId: Id, role: GroupRole): Member | NotFound | NotMember | LastAdmin;

/** A group's admin removes a member; the membership's history is kept. */
@capability("community.groups.remove")
@step("bond.end")
@command
@idempotent
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@rate("write")
op remove(groupId: Id, personId: Id): Member | NotFound | NotMember | LastAdmin;
