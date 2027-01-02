// ops.inventory (docs/architecture/domains/ops/inventory.md): what a school keeps and counts, and
// what its teachers ask for. Decided by the Ops Cedar policy on the bond's school, then run as the
// account under RLS; the migration's policies and guard keep the data the same way.
import { ORPCError } from '@orpc/server';
import {
  type InventoryAddItemInput,
  type InventoryApproveInput,
  type InventoryAskInput,
  type InventoryDeliverInput,
  type InventoryItemsInput,
  type InventoryMyRequestsInput,
  type InventoryRefuseInput,
  type InventoryRetireItemInput,
  type InventorySchoolRequestsInput,
  type InventoryUpdateItemInput,
  type InventoryWithdrawRequestInput,
  Item,
  Items,
  Request,
  Requests,
} from '@repo/core/api/v1/generated/ops.inventory';
import { decodeCursor, encodeCursor } from '../core/cursor';
import type { DbClient } from '../core/dbPort';
import { type Context, opsArea } from './school';

const { schoolCommand, schoolQuery } = opsArea('inventory');
const timeout = (signal?: AbortSignal) => signal ?? AbortSignal.timeout(5000);
const iso = (at: Date | null) => (at ? at.toISOString() : null);

interface ItemRow {
  id: string;
  school_id: string;
  name: string;
  category: string;
  quantity: number;
  unit: string | null;
  condition: string;
  location: string | null;
  classroom_id: string | null;
  last_audit_at: Date | null;
  valid_from: Date | null;
  valid_to: Date | null;
  created_at: Date;
}

const ITEM = `id::text, school_id::text, name, category, quantity, unit, condition, location,
  classroom_id::text, last_audit_at, valid_from, valid_to, created_at`;
const CONDITIONS = new Set(['good', 'fair', 'poor', 'broken']);

function toItem(row: ItemRow): Item {
  return Item.parse({
    id: row.id,
    institutionId: row.school_id,
    title: row.name,
    quantity: row.quantity,
    state: row.valid_to ? 'ended' : 'published',
    validFrom: (row.valid_from ?? row.created_at).toISOString(),
    category: row.category,
    unit: row.unit,
    // Older rows may hold other words; they read as the column's default.
    condition: CONDITIONS.has(row.condition) ? row.condition : 'good',
    location: row.location,
    classroomId: row.classroom_id,
    countedAt: iso(row.last_audit_at),
    retiredAt: iso(row.valid_to),
  });
}

async function readItem(db: DbClient, id: string, schoolId: string) {
  const row = (
    await db.query<ItemRow>(`select ${ITEM} from public.inventory_items where id = $1::uuid and school_id::text = $2`, [
      id,
      schoolId,
    ])
  ).rows[0];
  if (!row) throw new ORPCError('NOT_FOUND');
  return row;
}

/** A classroom named for an item or a request must be the bond's school's. */
async function classroomInSchool(db: DbClient, classroomId: string | undefined, schoolId: string) {
  if (!classroomId) return;
  const row = await db.query('select public.classroom_in_school($1::uuid, $2::uuid) as ok', [classroomId, schoolId]);
  if (!row.rows[0]?.ok) throw new ORPCError('NOT_IN_SCHOOL');
}

export function items(context: Context, input: InventoryItemsInput, signal?: AbortSignal) {
  return schoolQuery(context, timeout(signal), 'items', input.bondId, async (db, scope) => {
    const limit = input.limit ?? 50;
    const after = input.cursor ? decodeNameCursor(input.cursor) : null;
    const rows = (
      await db.query<ItemRow>(
        `select ${ITEM} from public.inventory_items
          where school_id::text = $1
            and ($2::uuid is null or classroom_id = $2::uuid)
            and ($3::boolean or valid_to is null)
            and ($4::text is null or (lower(name), id) > ($4::text, $5::uuid))
          order by lower(name), id limit $6`,
        [scope.entityId, input.classroomId ?? null, input.includeRetired ?? false, after?.[0] ?? null, after?.[1] ?? null, limit + 1],
      )
    ).rows;
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return Items.parse({
      items: page.map(toItem),
      nextCursor: rows.length > limit && last ? encodeNameCursor(last.name.toLowerCase(), last.id) : null,
    });
  });
}

/** Items page by name: the cursor is the last (lower(name), id). */
function encodeNameCursor(name: string, id: string) {
  return Buffer.from(JSON.stringify(['n', name, id])).toString('base64url');
}
function decodeNameCursor(cursor: string): [string, string] {
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (Array.isArray(value) && value[0] === 'n' && typeof value[1] === 'string' && typeof value[2] === 'string')
      return [value[1], value[2]];
  } catch {
    // fall through
  }
  throw new ORPCError('BAD_CURSOR');
}

export function addItem(context: Context, input: InventoryAddItemInput, signal?: AbortSignal) {
  const { bondId, idempotencyKey, ...fields } = input;
  return schoolCommand(context, timeout(signal), 'addItem', input, fields, (v) => Item.parse(v), async (db, scope) => {
    await classroomInSchool(db, fields.classroomId, scope.entityId);
    const made = await db.query<ItemRow>(
      `insert into public.inventory_items (school_id, name, category, quantity, unit, condition, location, classroom_id)
       values ($1::uuid, $2, $3, $4, coalesce($5, 'pcs'), coalesce($6, 'good'), $7, $8::uuid)
       returning ${ITEM}`,
      [
        scope.entityId,
        fields.name,
        fields.category,
        fields.quantity,
        fields.unit ?? null,
        fields.condition ?? null,
        fields.location ?? null,
        fields.classroomId ?? null,
      ],
    );
    const row = made.rows[0];
    if (!row) throw new ORPCError('FORBIDDEN');
    return toItem(row);
  });
}

export function updateItem(context: Context, input: InventoryUpdateItemInput, signal?: AbortSignal) {
  const { bondId, idempotencyKey, itemId, ...fields } = input;
  return schoolCommand(
    context,
    timeout(signal),
    'updateItem',
    input,
    { itemId, ...fields },
    (v) => Item.parse(v),
    async (db, scope) => {
      const before = await readItem(db, itemId, scope.entityId);
      if (before.valid_to) throw new ORPCError('ITEM_RETIRED');
      const sets: string[] = [];
      const values: unknown[] = [itemId];
      const put = (column: string, value: unknown) => {
        values.push(value);
        sets.push(`${column} = $${values.length}`);
      };
      if (fields.name !== undefined) put('name', fields.name);
      if (fields.category !== undefined) put('category', fields.category);
      if (fields.quantity !== undefined) {
        put('quantity', fields.quantity);
        sets.push('last_audit_at = now()');
      }
      if (fields.unit !== undefined) put('unit', fields.unit);
      if (fields.condition !== undefined) put('condition', fields.condition);
      if (fields.location !== undefined) put('location', fields.location);
      if (sets.length === 0) return toItem(before);
      const done = await db.query<ItemRow>(
        `update public.inventory_items set ${sets.join(', ')}, updated_at = now()
          where id = $1::uuid and valid_to is null returning ${ITEM}`,
        values,
      );
      const row = done.rows[0];
      if (!row) throw new ORPCError('ITEM_RETIRED');
      return toItem(row);
    },
  );
}

export function retireItem(context: Context, input: InventoryRetireItemInput, signal?: AbortSignal) {
  const { itemId } = input;
  return schoolCommand(context, timeout(signal), 'retireItem', input, { itemId }, (v) => Item.parse(v), async (db, scope) => {
    const before = await readItem(db, itemId, scope.entityId);
    if (before.valid_to) throw new ORPCError('ITEM_RETIRED');
    const done = await db.query<ItemRow>(
      `update public.inventory_items set valid_to = now(), updated_at = now()
        where id = $1::uuid and valid_to is null returning ${ITEM}`,
      [itemId],
    );
    const row = done.rows[0];
    if (!row) throw new ORPCError('ITEM_RETIRED');
    return toItem(row);
  });
}

interface RequestRow {
  id: string;
  school_id: string;
  teacher_id: string;
  item_name: string;
  quantity: string;
  reason: string | null;
  status: 'pending' | 'approved' | 'delivered' | 'rejected' | 'withdrawn';
  priority: string | null;
  classroom_id: string | null;
  decided_by: string | null;
  decided_at: Date | null;
  created_at: Date;
  asker_name: string | null;
}

const STATE: Record<RequestRow['status'], Request['state']> = {
  pending: 'asked',
  approved: 'approved',
  delivered: 'delivered',
  rejected: 'ended',
  withdrawn: 'ended',
};
const STORED: Record<Request['state'], RequestRow['status'][]> = {
  asked: ['pending'],
  approved: ['approved'],
  delivered: ['delivered'],
  ended: ['rejected', 'withdrawn'],
};
const PRIORITIES = new Set(['low', 'normal', 'high', 'urgent']);

function toRequest(row: RequestRow): Request {
  const whole = /^\d+$/.test(row.quantity.trim());
  return Request.parse({
    id: row.id,
    personId: row.teacher_id,
    institutionId: row.school_id,
    title: row.item_name,
    quantity: whole ? Number(row.quantity.trim()) : null,
    reason: row.reason,
    reviewedById: row.decided_by,
    state: STATE[row.status],
    validFrom: row.created_at.toISOString(),
    priority: row.priority && PRIORITIES.has(row.priority) ? row.priority : 'normal',
    classroomId: row.classroom_id,
    askerName: row.asker_name ?? 'Teacher',
    quantityText: whole ? null : row.quantity,
    decidedAt: iso(row.decided_at),
  });
}

/** Requests with the asker's name (definer school_supply_requests; RLS hides other users' rows). */
async function readRequests(
  db: DbClient,
  schoolId: string,
  filter: { id?: string; teacherId?: string; state?: Request['state']; cursor?: string; limit: number },
) {
  const at = decodeCursor(filter.cursor);
  return (
    await db.query<RequestRow>(
      `select * from public.school_supply_requests($1::uuid)
        where ($2::uuid is null or id = $2::uuid)
          and ($3::uuid is null or teacher_id = $3::uuid)
          and ($4::text[] is null or status = any($4::text[]))
          and ($5::timestamptz is null or (created_at, id) < ($5::timestamptz, $6::uuid))
        order by created_at desc, id desc limit $7`,
      [
        schoolId,
        filter.id ?? null,
        filter.teacherId ?? null,
        filter.state ? STORED[filter.state] : null,
        at?.[0] ?? null,
        at?.[1] ?? null,
        filter.limit,
      ],
    )
  ).rows;
}

async function readRequest(db: DbClient, schoolId: string, id: string) {
  const row = (await readRequests(db, schoolId, { id, limit: 1 }))[0];
  if (!row) throw new ORPCError('NOT_FOUND');
  return row;
}

export function ask(context: Context, input: InventoryAskInput, signal?: AbortSignal) {
  const { bondId, idempotencyKey, ...fields } = input;
  return schoolCommand(context, timeout(signal), 'ask', input, fields, (v) => Request.parse(v), async (db, scope) => {
    await classroomInSchool(db, fields.classroomId, scope.entityId);
    const made = await db.query<{ id: string }>(
      `insert into public.inventory_requests (school_id, classroom_id, teacher_id, item_name, quantity, reason, priority)
       values ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, coalesce($7, 'normal')) returning id::text`,
      [
        scope.entityId,
        fields.classroomId ?? null,
        scope.identity.accountId,
        fields.item,
        String(fields.quantity),
        fields.reason ?? null,
        fields.priority ?? null,
      ],
    );
    const id = made.rows[0]?.id;
    if (!id) throw new ORPCError('FORBIDDEN');
    return toRequest(await readRequest(db, scope.entityId, id));
  });
}

export function withdrawRequest(context: Context, input: InventoryWithdrawRequestInput, signal?: AbortSignal) {
  const { requestId } = input;
  return schoolCommand(
    context,
    timeout(signal),
    'withdrawRequest',
    input,
    { requestId },
    (v) => Request.parse(v),
    async (db, scope) => {
      const row = await readRequest(db, scope.entityId, requestId);
      if (row.teacher_id !== scope.identity.accountId) throw new ORPCError('NOT_THE_ASKER');
      if (row.status !== 'pending') throw new ORPCError('REQUEST_DECIDED');
      const changed = await db.query(
        `update public.inventory_requests set status = 'withdrawn', decided_at = now()
          where id = $1::uuid and status = 'pending'`,
        [requestId],
      );
      if (changed.rowCount === 0) throw new ORPCError('REQUEST_DECIDED');
      return toRequest(await readRequest(db, scope.entityId, requestId));
    },
  );
}

/** The principal moves a request on: pending to approved or rejected, approved to delivered. */
function decide(
  context: Context,
  signal: AbortSignal | undefined,
  verb: 'approve' | 'refuse' | 'deliver',
  input: InventoryApproveInput | InventoryRefuseInput | InventoryDeliverInput,
  from: RequestRow['status'],
  to: RequestRow['status'],
) {
  const { requestId } = input;
  return schoolCommand(context, timeout(signal), verb, input, { requestId }, (v) => Request.parse(v), async (db, scope) => {
    const row = await readRequest(db, scope.entityId, requestId);
    if (row.status !== from) throw new ORPCError('REQUEST_DECIDED');
    const changed = await db.query(
      `update public.inventory_requests set status = $2, decided_by = $3::uuid, decided_at = now()
        where id = $1::uuid and status = $4`,
      [requestId, to, scope.identity.accountId, from],
    );
    if (changed.rowCount === 0) throw new ORPCError('REQUEST_DECIDED');
    return toRequest(await readRequest(db, scope.entityId, requestId));
  });
}

export const approve = (context: Context, input: InventoryApproveInput, signal?: AbortSignal) =>
  decide(context, signal, 'approve', input, 'pending', 'approved');
export const refuse = (context: Context, input: InventoryRefuseInput, signal?: AbortSignal) =>
  decide(context, signal, 'refuse', input, 'pending', 'rejected');
export const deliver = (context: Context, input: InventoryDeliverInput, signal?: AbortSignal) =>
  decide(context, signal, 'deliver', input, 'approved', 'delivered');

function list(
  context: Context,
  signal: AbortSignal | undefined,
  verb: 'myRequests' | 'schoolRequests',
  input: InventoryMyRequestsInput | InventorySchoolRequestsInput,
) {
  return schoolQuery(context, timeout(signal), verb, input.bondId, async (db, scope) => {
    const limit = input.limit ?? 50;
    const rows = await readRequests(db, scope.entityId, {
      teacherId: verb === 'myRequests' ? scope.identity.accountId : undefined,
      state: input.state,
      cursor: input.cursor,
      limit: limit + 1,
    });
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return Requests.parse({
      items: page.map(toRequest),
      nextCursor: rows.length > limit && last ? encodeCursor(last.created_at, last.id) : null,
    });
  });
}

export const myRequests = (context: Context, input: InventoryMyRequestsInput, signal?: AbortSignal) =>
  list(context, signal, 'myRequests', input);
export const schoolRequests = (context: Context, input: InventorySchoolRequestsInput, signal?: AbortSignal) =>
  list(context, signal, 'schoolRequests', input);
