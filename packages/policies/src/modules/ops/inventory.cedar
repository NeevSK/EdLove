// ops.inventory (docs/architecture/domains/ops/inventory.md).
// The school's teachers and principal keep its stock, through their own bond.
permit (
  principal,
  action in [
    Ops::Action::"inventory.items",
    Ops::Action::"inventory.addItem",
    Ops::Action::"inventory.updateItem",
    Ops::Action::"inventory.retireItem"
  ],
  resource is Ops::School
)
when {
  (context.bond.capacity == "teacher" || context.bond.capacity == "principal") &&
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId == context.bond.entityId
};

// A teacher asks for what their class needs, takes a waiting request back, and reads their own.
permit (
  principal,
  action in [
    Ops::Action::"inventory.ask",
    Ops::Action::"inventory.withdrawRequest",
    Ops::Action::"inventory.myRequests"
  ],
  resource is Ops::School
)
when {
  context.bond.capacity == "teacher" &&
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId == context.bond.entityId
};

// The school's principal decides requests and reads them all.
permit (
  principal,
  action in [
    Ops::Action::"inventory.approve",
    Ops::Action::"inventory.refuse",
    Ops::Action::"inventory.deliver",
    Ops::Action::"inventory.schoolRequests"
  ],
  resource is Ops::School
)
when {
  context.bond.capacity == "principal" &&
  context.bond.entityType == "SCHOOL" &&
  context.bond.citizenship == "FIRST_CLASS" &&
  resource.schoolId == context.bond.entityId
};
