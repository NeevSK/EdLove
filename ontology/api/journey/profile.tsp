// journey.profile, written top down from its card (docs/architecture/domains/journey/profile.md):
// a person's own profile and the links they put on it, and the card others see. Each operation
// acts as the caller's own account, so none needs a bond; who may see someone else's card is the
// database's call (they share a school and keep their profile public).
import "../lib/gurudevi.tsp";
import "../../generated/models.tsp";

using Gurudevi;
using Gurudevi.Ontology;

/** A person's profile. */
namespace Journey.Profile;

/** The link is not a web address (http or https). */
alias BadLink = Problem<"BAD_LINK">;

/** The username is someone else's. */
alias Taken = Problem<"USERNAME_TAKEN">;

/** The caller's own profile, with what only they see. */
model MyProfile {
  ...Person;
  fullName: string;
  firstName: string | null;
  lastName: string | null;
  username: string | null;
  avatarUrl: string | null;
  bio: string | null;

  /** What they call their role, in their words. */
  roleLabel: string | null;

  /** Shown to people at their school. */
  publicProfile: boolean;

  experienceYears: int32 | null;
  subjectsTaught: string[];
  qualifications: string[];

  /** Only the person sees these. */
  phone: string | null;

  indexNumber: string | null;
  nicNumber: string | null;
  profileCompleted: boolean;
}

/** A link on a profile. */
model ProfileLinkView {
  ...ProfileLink;

  /** Where it goes: website, youtube, linkedin, github... */
  platform: string;

  /** Others may see it. */
  isPublic: boolean;

  position: int32;
}

/** Someone else's profile, as far as they show it. */
model PersonCard {
  id: Id;
  displayName: string;
  username: string | null;
  avatarUrl: string | null;
  bio: string | null;
  roleLabel: string | null;
  experienceYears: int32 | null;
  subjectsTaught: string[];
  qualifications: string[];

  /** The links they show. */
  links: ProfileLinkView[];
}

/** The caller's links, in order. */
model ProfileLinks {
  items: ProfileLinkView[];
}

/** The caller's own profile. */
@capability("journey.profile.me")
@query
@rate("read")
op me(): MyProfile;

/** Someone's card: the caller's own, or another person's if they share a school and keep their profile public. */
@capability("journey.profile.card")
@query
@rate("read")
op card(personId: Id): PersonCard | NotFound;

/** The caller changes their own profile. Their account, school, role and plan are never theirs to change here. */
@capability("journey.profile.update")
@edits("Person")
@command
@rate("write")
op update(
  @minLength(1) @maxLength(200) displayName?: string,
  @maxLength(100) firstName?: string | null,
  @maxLength(100) lastName?: string | null,
  @pattern("^[a-z0-9_-]{3,30}$") username?: string | null,
  @maxLength(2000) avatarUrl?: string | null,
  @maxLength(10000) bio?: string | null,
  @maxLength(200) roleLabel?: string | null,
  publicProfile?: boolean,
  @minValue(0) @maxValue(100) experienceYears?: int32 | null,
  @maxItems(100) subjectsTaught?: string[],
  @maxItems(100) qualifications?: string[],
  @maxLength(40) phone?: string | null,
  @maxLength(100) indexNumber?: string | null,
  @maxLength(100) nicNumber?: string | null,
): MyProfile | BadLink | Taken;

/** The links on the caller's profile, shown or not. */
@capability("journey.profile.links")
@query
@rate("read")
op links(): ProfileLinks;

/** The caller puts a link on their profile; one per platform, so setting it again changes it. */
@capability("journey.profile.setLink")
@step("profile_link.add")
@command
@rate("write")
op setLink(
  @minLength(1) @maxLength(40) platform: string,
  @maxLength(2000) url: string,
  isPublic?: boolean,
  @minValue(0) position?: int32,
): ProfileLinkView | BadLink;

/** The caller takes a link off their profile; it is forgotten. */
@capability("journey.profile.removeLink")
@step("profile_link.remove")
@command
@rate("write")
op removeLink(linkId: Id): ProfileLinks | NotFound;
