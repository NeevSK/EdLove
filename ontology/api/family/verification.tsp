// family.verification, written top down from its card
// (docs/architecture/domains/family/verification.md): a guardian says they look after a student,
// and the student's school confirms it before the guardian sees anything. Each operation acts as
// the caller's own account; who may confirm is the database's call (the principal of a school
// where the student holds an active student bond), so none takes a bond here.
import "../lib/gurudevi.tsp";
import "../../generated/models.tsp";

using Gurudevi;
using Gurudevi.Ontology;

/** Guardians and the students they look after. */
namespace Family.Verification;

/** A guardian can't claim themselves. */
alias Self = Problem<"SELF">;

/** The guardian already has a claim or link for this student that has not ended. */
alias AlreadyLinked = Problem<"ALREADY_LINKED">;

/** The link has ended; it is kept, and nothing more changes in it. */
alias Ended = Problem<"ENDED">;

/** How the guardian is related to the student. */
enum RelationshipKind {
  parent,
  legal_guardian,
  other,
}

/** A guardian link: the ontology's GuardianLink, with how they are related and who decided. */
model GuardianLinkView {
  ...GuardianLink;
  relationship: string;
  verifiedAt: offsetDateTime | null;
  endedAt: offsetDateTime | null;
}

/** A guardian link as the school sees it, with names. */
model SchoolGuardianLink {
  ...GuardianLinkView;
  studentName: string;
  guardianName: string;
}

/** Guardian links at the caller's schools, newest first. */
model SchoolGuardianLinks {
  items: SchoolGuardianLink[];
}

/** A guardian says they look after a student. Nothing about the student is shown until the school confirms it. */
@capability("family.verification.claim")
@step("guardian_link.claim")
@command
@rate("write")
op claim(studentId: Id, relationship?: RelationshipKind): GuardianLinkView | Self | AlreadyLinked | NotFound;

/** The principal of the student's school confirms a guardian. Nobody confirms their own claim. */
@capability("family.verification.verify")
@step("guardian_link.verify")
@command
@rate("write")
op verify(linkId: Id): GuardianLinkView | NotFound | Ended;

/** The guardian takes their claim or link back, or the principal turns it down or ends it. It is kept as ended. */
@capability("family.verification.end")
@step("guardian_link.end")
@command
@rate("write")
op end(linkId: Id): GuardianLinkView | NotFound | Ended;

/** Guardian links for students at the schools the caller leads as principal. */
@capability("family.verification.schoolLinks")
@query
@rate("read")
op schoolLinks(state?: GuardianLinkState): SchoolGuardianLinks;
