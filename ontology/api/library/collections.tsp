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
