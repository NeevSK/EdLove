// ops.inventory, written top down from its card (docs/architecture/domains/ops/inventory.md): what
// a school keeps and counts, and what its teachers ask for. Before 6 Nov the classroom called
// inventory.getAll/update/createRequest and the principal getSchoolRequests and
// getSchoolResourceNeeds, on a route nothing served. Models come from the ontology.
import "../lib/gurudevi.tsp";
import "../../generated/models.tsp";

using Gurudevi;
using Gurudevi.Ontology;

/** A school's stock and what its teachers ask for. */
namespace Ops.Inventory;

/** The item was retired; nothing more changes in it. */
alias ItemRetired = Problem<"ITEM_RETIRED">;
/** The request was already decided, delivered or taken back. */
alias RequestDecided = Problem<"REQUEST_DECIDED">;
/** Only the teacher who asked may do this. */
alias NotTheAsker = Problem<"NOT_THE_ASKER">;
/** The classroom named is not in the bond's school. */
alias NotInSchool = Problem<"NOT_IN_SCHOOL">;

/** The condition something is in (the stored values). */
enum ItemCondition {
  good,
  fair,
  poor,
  broken,
}

/** How soon a request is needed. */
enum Priority {
  low,
  normal,
  high,
  urgent,
}

/** One thing the school keeps. */
model Item {
  ...InventoryItem;
  category: string;

  /** What it is counted in (pcs, boxes, reams). */
  unit: string | null;

  condition: ItemCondition;

  /** Where it is kept. */
  location: string | null;

  /** The classroom it belongs to, if it is a class's. */
  classroomId: Id | null;

  /** When it was last counted. */
  countedAt: offsetDateTime | null;

  /** When it was retired. */
  retiredAt: offsetDateTime | null;
}

/** The school's items, by name. */
model Items {
  items: Item[];
  nextCursor: string | null;
}

/** A teacher's request, as its reader sees it. */
model Request {
  ...SupplyRequest;
  priority: Priority;
  classroomId: Id | null;

  /** The asker's name (for the principal). */
  askerName: string;

  /** How many, as the teacher wrote it, when it is not a plain number (older requests). */
  quantityText: string | null;

  decidedAt: offsetDateTime | null;
}

/** Requests, newest first. */
model Requests {
  items: Request[];
  nextCursor: string | null;
}

/** The school's items, for its staff; retired ones only when asked. */
@capability("ops.inventory.items")
@query
@requiresBond("SCHOOL", #["teacher", "principal"])
@delegable("run")
@offline
@rate("read")
op items(
  classroomId?: Id,
  includeRetired?: boolean,
  cursor?: string,
  @minValue(1) @maxValue(100) limit?: int32,
): Items | BadCursor;

/** A teacher or the principal puts something the school keeps on its list. */
@capability("ops.inventory.addItem")
@step("item.add")
@command
@idempotent
@requiresBond("SCHOOL", #["teacher", "principal"])
@rate("write")
op addItem(
  @minLength(1) @maxLength(200) name: string,
  @minLength(1) @maxLength(100) category: string,
  @minValue(0) @maxValue(1000000) quantity: int32,
  @maxLength(40) unit?: string,
  condition?: ItemCondition,
  @maxLength(200) location?: string,
  classroomId?: Id,
): Item | NotInSchool;

/** Staff change an item's count, condition or place; a count marks when it was counted. */
@capability("ops.inventory.updateItem")
@edits("InventoryItem")
@command
@idempotent
@requiresBond("SCHOOL", #["teacher", "principal"])
@rate("write")
op updateItem(
  itemId: Id,
  @minLength(1) @maxLength(200) name?: string,
  @minLength(1) @maxLength(100) category?: string,
  @minValue(0) @maxValue(1000000) quantity?: int32,
  @maxLength(40) unit?: string | null,
  condition?: ItemCondition,
  @maxLength(200) location?: string | null,
): Item | NotFound | ItemRetired;

/** Staff retire an item that is gone or no longer counted. It is kept. */
@capability("ops.inventory.retireItem")
@step("item.retire")
@command
@idempotent
@requiresBond("SCHOOL", #["teacher", "principal"])
@rate("write")
op retireItem(itemId: Id): Item | NotFound | ItemRetired;

/** A teacher asks the school for something their class needs. */
@capability("ops.inventory.ask")
@step("supply.ask")
@command
@idempotent
@requiresBond("SCHOOL", #["teacher"])
@delegable("propose")
@rate("write")
op ask(
  @minLength(1) @maxLength(200) item: string,
  @minValue(1) @maxValue(1000000) quantity: int32,
  @maxLength(2000) reason?: string,
  priority?: Priority,
  classroomId?: Id,
): Request | NotInSchool;

/** The teacher takes back a request that still waits. It is kept, ended. */
@capability("ops.inventory.withdrawRequest")
@step("supply.withdraw")
@command
@idempotent
@requiresBond("SCHOOL", #["teacher"])
@rate("write")
op withdrawRequest(requestId: Id): Request | NotFound | NotTheAsker | RequestDecided;

/** The principal agrees to get what was asked for. */
@capability("ops.inventory.approve")
@step("supply.approve")
@command
@idempotent
@requiresBond("SCHOOL", #["principal"])
@rate("write")
op approve(requestId: Id): Request | NotFound | RequestDecided;

/** The principal says no. The request is kept. */
@capability("ops.inventory.refuse")
@step("supply.refuse")
@command
@idempotent
@requiresBond("SCHOOL", #["principal"])
@rate("write")
op refuse(requestId: Id): Request | NotFound | RequestDecided;

/** The principal marks an approved request as having reached the class. */
@capability("ops.inventory.deliver")
@step("supply.deliver")
@command
@idempotent
@requiresBond("SCHOOL", #["principal"])
@rate("write")
op deliver(requestId: Id): Request | NotFound | RequestDecided;

/** The caller's own requests at the bond's school. */
@capability("ops.inventory.myRequests")
@query
@requiresBond("SCHOOL", #["teacher"])
@delegable("run")
@rate("read")
op myRequests(
  state?: SupplyState,
  cursor?: string,
  @minValue(1) @maxValue(100) limit?: int32,
): Requests | BadCursor;

/** Every teacher's requests at the bond's school, for its principal. */
@capability("ops.inventory.schoolRequests")
@query
@requiresBond("SCHOOL", #["principal"])
@delegable("run")
@rate("read")
op schoolRequests(
  state?: SupplyState,
  cursor?: string,
  @minValue(1) @maxValue(100) limit?: int32,
): Requests | BadCursor;
