---
title: "Ops · Inventory"
status: "admitted"
owner: "Naveen"
created: 2027-01-02
updated: 2027-01-02
author: "Naveen"
scribe: "Claude"
tags: [architecture, domains, ops, inventory, card]
---

# Ops · Inventory

`ops.inventory` owns what a school keeps and counts (`public.inventory_items`, ontology
`InventoryItem`) and what its teachers ask for (`public.inventory_requests`, `SupplyRequest`).

Spec: `ontology/api/ops/inventory.tsp`. Before 6 Nov the classroom called
`inventory.getAll`, `update` and `createRequest`, and the principal `getSchoolRequests` and
`getSchoolResourceNeeds`, on a route nothing served.

## Facts it owns

- **Item**: the school, a name and category, how many and in what unit, its condition (good,
  fair, poor, broken), where it is kept, the classroom it belongs to if any, when it was last
  counted, and when it was retired.
- **Request**: the teacher, the school, what and how many, why, how soon (low, normal, high,
  urgent), the classroom, its state (asked, approved, delivered, ended), and who decided it and
  when.

## Invariants

1. **Staff keep the stock.** The school's teachers and principal, through an active bond, read,
   add, change and retire items (working default: as before 6 Nov; students no longer read it).
   Nothing is deleted: a retired item is kept with when it was retired. Changing the count marks
   when it was counted.
2. **Teachers ask; the principal decides.** A teacher asks and may take a waiting request back;
   the school's principal approves or refuses it and marks an approved one delivered. Every
   request is kept. A teacher sees their own requests; the principal sees the school's.
3. A classroom named on an item or a request is in the bond's school (`NOT_IN_SCHOOL`).

Migration `20270102090000_ops_inventory.sql` (not applied yet): live let any bond with the school,
ended ones too, read the stock, let any teacher or principal bond (ended or not) change or delete
any item, and let every platform admin write every school's stock; a teacher could mark their own
request approved or delivered, and the principal could not see requests at all.

## Commands

- `ops.inventory.addItem`
- `ops.inventory.updateItem`
- `ops.inventory.retireItem`
- `ops.inventory.ask`
- `ops.inventory.withdrawRequest`
- `ops.inventory.approve`
- `ops.inventory.refuse`
- `ops.inventory.deliver`

## Queries

- `ops.inventory.items`
- `ops.inventory.myRequests`
- `ops.inventory.schoolRequests`

## Not built

- **Stock movements** (`inventory_stock_movements`, dispatching consumables): designed next.
- `adminInventory.getResourceNeeds` read `school_inventory`, a table no live database has.
