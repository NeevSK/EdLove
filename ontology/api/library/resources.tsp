// library.resources writes and search, written top down from its card
// (docs/architecture/domains/library/resources.md). A person adds, changes and withdraws their
// own resources; platform staff verify them and mark broken links. Each operation acts as the
// caller's own account (the database decides who is platform staff), so none needs a bond. The
// other reads (list, get, engage, bookmarked, counts) stay in the hand-written contract beside these.
import "../lib/gurudevi.tsp";
import "../../generated/models.tsp";

using Gurudevi;
using Gurudevi.Ontology;

/** Resources in the library: what people add, and the search over them. */
namespace Library.Resources;

/** The resource was withdrawn; it is kept, and nothing more changes in it. */
alias Withdrawn = Problem<"WITHDRAWN">;

/** The link is not a web address (http or https). */
alias BadLink = Problem<"BAD_LINK">;

/** Who sees a resource. */
enum ResourceVisibility {
  public,
  private,
}

/** A resource as the library shows it: the ontology's LibraryResource, with what it is about. */
model ResourceView {
  ...LibraryResource;
  description: string | null;
  kind: string;
  format: string;
  url: string | null;
  subjects: string[];
  topics: string[];
  grades: int32[];
  languages: string[];

  /** Who sees it: public or private, or another word on resources made before these writes. */
  visibility: string;

  /** Platform staff checked it. */
  verified: boolean;

  /** Whether its link still works: unknown, working or broken. */
  linkStatus: string;
}

/** Resources found, best first. */
model ResourceResults {
  items: ResourceView[];
}

/** A person adds a resource to the library; it is theirs, public unless they keep it private. */
@capability("library.resources.add")
@step("resource.add")
@command
@rate("write")
op add(
  @minLength(1) @maxLength(200) title: string,
  @maxLength(4000) description?: string,

  /** What it is: document, video, link, activity. */
  @minLength(1) @maxLength(40) kind: string,

  /** How it comes: text, pdf, video, audio, image, web. */
  @minLength(1) @maxLength(40) format: string,

  @maxLength(2000) url?: string,
  subjects?: string[],
  topics?: string[],
  grades?: int32[],

  /** Languages it is in: si, ta, en. */
  languages?: string[],

  visibility?: ResourceVisibility,
): ResourceView | BadLink;

/** The maker changes what a maker decides; verification and counts stay. */
@capability("library.resources.update")
@edits("LibraryResource")
@command
@rate("write")
op update(
  resourceId: Id,
  @minLength(1) @maxLength(200) title?: string,
  @maxLength(4000) description?: string | null,
  @minLength(1) @maxLength(40) kind?: string,
  @minLength(1) @maxLength(40) format?: string,
  @maxLength(2000) url?: string | null,
  subjects?: string[],
  topics?: string[],
  grades?: int32[],
  languages?: string[],
  visibility?: ResourceVisibility,
): ResourceView | NotFound | Withdrawn | BadLink;

/** The maker takes a resource back; it is kept, and uses already made of it stay. */
@capability("library.resources.withdraw")
@step("resource.withdraw")
@command
@rate("write")
op withdraw(resourceId: Id): ResourceView | NotFound | Withdrawn;

/** Platform staff mark a resource checked. Anyone else is refused. */
@capability("library.resources.verify")
@edits("LibraryResource")
@command
@rate("write")
op verify(resourceId: Id): ResourceView | NotFound;

/** Platform staff mark a resource's link broken, counting the failure. Anyone else is refused. */
@capability("library.resources.reportBrokenLink")
@edits("LibraryResource")
@command
@rate("write")
op reportBrokenLink(resourceId: Id): ResourceView | NotFound;

/** Resources the caller can see whose title or description holds the words. */
@capability("library.resources.search")
@query
@rate("read")
op search(
  @minLength(2) @maxLength(100) query: string,
  @maxLength(40) kind?: string,
  @maxLength(80) subject?: string,
  @minValue(1) @maxValue(50) limit?: int32,
): ResourceResults;

/** One point on the library map: a resource, or a topic resources share. */
model MapPoint {
  id: string;
  label: string;

  /** resource or topic. */
  kind: string;

  /** The resource's kind, or "curiosity" for a topic. */
  group: string;

  thumbnailUrl: string | null;
  subjects: string[];
  topics: string[];

  /** Marked official by the ministry. */
  official: boolean;
}

/** A line on the library map between two points. */
model MapLine {
  source: string;
  target: string;
  weight: float64;

  /** topic, prerequisite, related, leads_to, part_of, example, or path (one step of an official collection). */
  relationship: string;
}

/** The library map: public resources, the topics they share, the links between them, and the paths official collections draw. */
model LibraryMap {
  points: MapPoint[];
  lines: MapLine[];
}

/** The library map, over what the caller may see. */
@capability("library.resources.map")
@query
@rate("read")
op map(@maxLength(80) subject?: string): LibraryMap;

/** Resources near one the caller can see: the same subject, or topics or tags they share. */
@capability("library.resources.related")
@query
@rate("read")
op related(resourceId: Id, @minValue(1) @maxValue(20) limit?: int32): ResourceResults | NotFound;
