// The Gurudevi TypeSpec library: the decorators every operation carries and the shared types
// of the level 4 rules. Hand-written; ontology/api/emit.mjs reads the decorators back.
import "./decorators.js";

namespace Gurudevi;

/** Reads facts; changes nothing. */
extern dec query(target: Reflection.Operation);
/** Changes facts. */
extern dec command(target: Reflection.Operation);
/** The capability id, `area.module.verb` (or `module.verb` for a platform module). The join key across every layer. */
extern dec capability(target: Reflection.Operation, id: valueof string);
/** The ontology lifecycle step this command carries out. The emitter refuses an unknown step. */
extern dec step(target: Reflection.Operation, id: valueof string);
/** A command that changes a fact's fields without moving its state names the class it edits. */
extern dec edits(target: Reflection.Operation, className: valueof string);
/**
 * A command whose change is kept outside the world model (for example by the identity
 * provider) says where, instead of naming a step or a class. links.yaml anchors it the same way.
 */
extern dec outside(target: Reflection.Operation, why: valueof string);
/** Who may: a person holding an active bond in one of these capacities on the entity. */
extern dec requiresBond(target: Reflection.Operation, entity: valueof string, capacities: valueof string[]);
/** An agent acting for the person may call it ("run") or only prepare it for approval ("propose"). */
extern dec delegable(target: Reflection.Operation, mode: valueof "run" | "propose");
/** The phone may do it first and sync later. */
extern dec offline(target: Reflection.Operation);
/** Takes an idempotency key; the same key returns the first result. */
extern dec idempotent(target: Reflection.Operation);
/** read, write or bulk. */
extern dec rate(target: Reflection.Operation, rateClass: valueof "read" | "write" | "bulk");

/** A named failure. The person is told only its code; the phone words it. */
@error
model Problem<Code extends string> {
  code: Code;
}
alias NotFound = Problem<"NOT_FOUND">;
/** A cursor this list did not hand out. */
alias BadCursor = Problem<"BAD_CURSOR">;

@format("uuid")
scalar Id extends string;

/** Exact decimal carried as text, for example "87.50". Never floating point. */
@pattern("^-?[0-9]+(\\.[0-9]{1,4})?$")
scalar Decimal extends string;

/** A list page. An empty list is []; nextCursor is null on the last page. */
model Page<T> {
  items: T[];
  nextCursor: string | null;
}
