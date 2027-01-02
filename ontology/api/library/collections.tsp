// library.collections writes, written top down from its card
// (docs/architecture/domains/library/collections.md): the maker's own collections, made, changed,
// filled and withdrawn. Each operation acts for the caller's own account (a collection is the
// person's, or public once they share it), so none needs a bond. The reads (list, get) and fork
// stay in the hand-written contract beside these.
import "../lib/gurudevi.tsp";
import "../../generated/models.tsp";

using Gurudevi;
using Gurudevi.Ontology;

/** The caller's own library collections. */
namespace Library.Collections;

/** The collection was withdrawn; it is kept, and nothing more changes in it. */
alias Withdrawn = Problem<"WITHDRAWN">;

/** Who sees a collection. */
enum CollectionVisibility {
  public,
  private,
}

/** A collection as its maker sees it: the ontology's LibraryCollection, with its resources in order. */
model CollectionView {
  ...LibraryCollection;
  description: string | null;

  /** Who sees it: public or private, or class, grade or school on collections made before these writes. */
  visibility: string;
  subjects: string[];
  grades: int32[];

  /** Its resources, in order. */
  resourceIds: Id[];
}

/** The caller puts resources together into a new collection, private until they share it. */
@capability("library.collections.make")
@step("collection.make")
@command
@rate("write")
op make(
  @minLength(1) @maxLength(120) name: string,
  @maxLength(2000) description?: string,
  visibility?: CollectionVisibility,
  subjects?: string[],
  grades?: int32[],

  /** Resources the caller can see, in order. */
  resourceIds?: Id[],
): CollectionView | NotFound;

/** The maker changes a collection's name, words, subjects, grades or who sees it. */
@capability("library.collections.update")
@edits("LibraryCollection")
@command
@rate("write")
op update(
  collectionId: Id,
  @minLength(1) @maxLength(120) name?: string,
  @maxLength(2000) description?: string | null,
  visibility?: CollectionVisibility,
  subjects?: string[],
  grades?: int32[],
): CollectionView | NotFound | Withdrawn;

/** The maker adds a resource they can see, at the end or at a place. Adding it again moves it. */
@capability("library.collections.add")
@edits("LibraryCollection")
@command
@rate("write")
op add(collectionId: Id, resourceId: Id, @minValue(0) position?: int32): CollectionView | NotFound | Withdrawn;

/** The maker takes a resource out. Taking out one that isn't there changes nothing. */
@capability("library.collections.remove")
@edits("LibraryCollection")
@command
@rate("write")
op remove(collectionId: Id, resourceId: Id): CollectionView | NotFound | Withdrawn;

/** The maker takes a collection back; it is kept, and forks made from it stay. */
@capability("library.collections.withdraw")
@step("collection.withdraw")
@command
@rate("write")
op withdraw(collectionId: Id): CollectionView | NotFound | Withdrawn;

/** A map the caller drew, in their list of maps. */
model MapSummary {
  id: Id;
  title: string;
  description: string | null;

  /** Anyone may open it. */
  isPublic: boolean;

  /** Until when its share link works; null when it has none. */
  sharedUntil: offsetDateTime | null;

  updatedAt: offsetDateTime;
}

/** The caller's maps, last changed first. */
model MapList {
  items: MapSummary[];
}

/** A map someone drew: the ontology's KnowledgeMap, with its points and lines as they saved them. */
model KnowledgeMapView {
  ...KnowledgeMap;
  description: string | null;

  /** The points, as the drawing screen saved them. */
  points: unknown[];

  /** The lines between points, as the drawing screen saved them. */
  lines: unknown[];

  /** The ways the screen may show it (network, tree, timeline...). */
  perspectives: string[];

  /** What the screen keeps beside the drawing (title, date, zoom). */
  context: unknown;

  isPublic: boolean;
  updatedAt: offsetDateTime;

  /** The caller drew it. */
  mine: boolean;

  /** Its share link and when it stops working, shown only to the one who drew it. */
  shareToken: string | null;

  sharedUntil: offsetDateTime | null;
}

/** A share link for a map, and when it stops working. */
model MapShareLink {
  token: string;
  expiresAt: offsetDateTime;
}

/** The maps the caller drew. */
@capability("library.collections.maps")
@query
@rate("read")
op maps(): MapList;

/** One map: the caller's own or a public one by its id, or anyone's through a share link that still works. */
@capability("library.collections.openMap")
@query
@rate("read")
op openMap(mapId?: Id, @minLength(32) @maxLength(64) @pattern("^[0-9a-f]+$") shareToken?: string): KnowledgeMapView | NotFound;

/**
 * The caller saves a map they drew: a new one (under an id they choose, so it can be drawn
 * offline) or a change to their own. A new map needs its points and lines.
 */
@capability("library.collections.saveMap")
@step("map.make")
@command
@rate("write")
op saveMap(
  mapId: Id,
  @minLength(1) @maxLength(120) title?: string,
  @maxLength(2000) description?: string | null,
  @maxItems(2000) points?: unknown[],
  @maxItems(4000) lines?: unknown[],
  @maxItems(12) perspectives?: string[],
  context?: unknown,
  isPublic?: boolean,
): KnowledgeMapView | NotFound;

/** The maker gives their map a new share link that works for some days; the old one stops. */
@capability("library.collections.shareMap")
@edits("KnowledgeMap")
@command
@rate("write")
op shareMap(mapId: Id, @minValue(1) @maxValue(30) days?: int32): MapShareLink | NotFound;

/** The maker stops their map's share link. */
@capability("library.collections.stopSharingMap")
@edits("KnowledgeMap")
@command
@rate("write")
op stopSharingMap(mapId: Id): KnowledgeMapView | NotFound;
