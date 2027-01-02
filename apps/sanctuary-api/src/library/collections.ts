// library.collections writes: the caller's own collections, made, changed, filled and withdrawn.
// Spec: ontology/api/library/collections.tsp. Card: docs/architecture/domains/library/collections.md.
// Before 6 Nov the screens called library.createCollection, updateCollection, addToCollection,
// removeFromCollection and deleteCollection. Every operation runs as the account, under RLS: a
// collection is its maker's, so the policies (migration 20270102030000) are the authority, and a
// collection someone else made reads as not there. Withdrawing keeps the collection and its forks;
// resources are read and written in collection_nodes, with resource_ids kept in step for older
// readers.
import { ORPCError } from '@orpc/server';
import {
  type CollectionsAddInput,
  type CollectionsMakeInput,
  type CollectionsRemoveInput,
  type CollectionsUpdateInput,
  type CollectionsWithdrawInput,
  CollectionView,
} from '@repo/core/api/v1/generated/library.collections';
import type { DbClient } from '../core/dbPort';

interface Row {
  id: string;
  name: string;
  creator_id: string | null;
  school_id: string | null;
  original_collection_id: string | null;
  withdrawn_at: Date | null;
  created_at: Date;
  description: string | null;
  visibility: string;
  subjects: string[] | null;
  grades: number[] | null;
}

const COLUMNS = `id::text, name, creator_id::text, school_id::text, original_collection_id::text, withdrawn_at,
    created_at, description, visibility, subjects, grades`;

/** The caller's own collection, locked for the change, or NOT_FOUND / WITHDRAWN. */
async function mine(db: DbClient, collectionId: string, { open }: { open: boolean }) {
  const row = await db.query<Row>(
    `select ${COLUMNS} from public.collections where id = $1 and creator_id = public.get_my_id() for update`,
    [collectionId],
  );
  const found = row.rows[0];
  if (!found) throw new ORPCError('NOT_FOUND', { message: 'Library collection not found.' });
  if (open && found.withdrawn_at) throw new ORPCError('WITHDRAWN');
  return found;
}

async function view(db: DbClient, row: Row) {
  const nodes = await db.query<{ node_id: string }>(
    `select node_id::text from public.collection_nodes where collection_id = $1
      order by position asc, added_at asc nulls last, id asc`,
    [row.id],
  );
  return CollectionView.parse({
    id: row.id,
    name: row.name,
    authorId: row.creator_id,
    institutionId: row.school_id,
    forkedFromId: row.original_collection_id,
    state: row.withdrawn_at ? 'ended' : 'published',
    validFrom: row.created_at.toISOString(),
    description: row.description,
    visibility: row.visibility,
    subjects: row.subjects ?? [],
    grades: row.grades ?? [],
    resourceIds: nodes.rows.map((n) => n.node_id),
  });
}

/** Keeps the old resource_ids list in step with collection_nodes, then reads the collection back. */
async function settle(db: DbClient, collectionId: string) {
  const row = await db.query<Row>(
    `update public.collections c
        set resource_ids = coalesce((select array_agg(cn.node_id order by cn.position, cn.added_at, cn.id)
                                       from public.collection_nodes cn where cn.collection_id = c.id), '{}'),
            updated_at = now()
      where c.id = $1
      returning ${COLUMNS}`,
    [collectionId],
  );
  const found = row.rows[0];
  if (!found) throw new ORPCError('NOT_FOUND', { message: 'Library collection not found.' });
  return view(db, found);
}

/** Resources the caller can see, in the order given, once each; any other reads as NOT_FOUND. */
async function visibleResources(db: DbClient, ids: readonly string[]) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return unique;
  const seen = await db.query<{ id: string }>('select id::text from public.nodes where id = any($1::uuid[])', [unique]);
  if (seen.rows.length !== unique.length) throw new ORPCError('NOT_FOUND', { message: 'Library resource not found.' });
  return unique;
}

/** library.collections.make: a new collection of the caller's, private unless they share it. */
export async function makeCollection(db: DbClient, input: CollectionsMakeInput) {
  const resources = await visibleResources(db, input.resourceIds ?? []);
  const visibility = input.visibility ?? 'private';
  const made = await db.query<{ id: string }>(
    `insert into public.collections (creator_id, name, description, visibility, is_public, subjects, grades)
     values (public.get_my_id(), $1, $2, $3, $3 = 'public', $4, $5)
     returning id::text`,
    [input.name, input.description ?? null, visibility, input.subjects ?? [], input.grades ?? []],
  );
  const id = made.rows[0]?.id;
  if (!id) throw new ORPCError('SERVICE_UNAVAILABLE');
  if (resources.length > 0) {
    await db.query(
      `insert into public.collection_nodes (collection_id, node_id, position, added_by)
       select $1, r.id, r.n - 1, public.get_my_id()
         from unnest($2::uuid[]) with ordinality as r(id, n)`,
      [id, resources],
    );
  }
  return settle(db, id);
}

/** library.collections.update: the maker changes what a maker decides; marks and counts stay. */
export async function updateCollection(db: DbClient, input: CollectionsUpdateInput) {
  await mine(db, input.collectionId, { open: true });
  await db.query(
    `update public.collections
        set name = coalesce($2, name),
            description = case when $3::boolean then $4 else description end,
            visibility = coalesce($5, visibility),
            is_public = case when $5::text is null then is_public else $5 = 'public' end,
            subjects = coalesce($6, subjects),
            grades = coalesce($7, grades)
      where id = $1`,
    [
      input.collectionId,
      input.name ?? null,
      input.description !== undefined,
      input.description ?? null,
      input.visibility ?? null,
      input.subjects ?? null,
      input.grades ?? null,
    ],
  );
  return settle(db, input.collectionId);
}

/** library.collections.add: at the end, or at a place; adding one that is there moves it. */
export async function addToCollection(db: DbClient, input: CollectionsAddInput) {
  await mine(db, input.collectionId, { open: true });
  await visibleResources(db, [input.resourceId]);
  const order = await db.query<{ node_id: string }>(
    `select node_id::text from public.collection_nodes where collection_id = $1 and node_id <> $2
      order by position asc, added_at asc nulls last, id asc`,
    [input.collectionId, input.resourceId],
  );
  const rest = order.rows.map((r) => r.node_id);
  const at = Math.min(input.position ?? rest.length, rest.length);
  const next = [...rest.slice(0, at), input.resourceId, ...rest.slice(at)];
  await db.query(
    `insert into public.collection_nodes (collection_id, node_id, position, added_by)
     values ($1, $2, $3, public.get_my_id())
     on conflict (collection_id, node_id) do nothing`,
    [input.collectionId, input.resourceId, at],
  );
  await db.query(
    `update public.collection_nodes cn set position = r.n - 1
       from unnest($2::uuid[]) with ordinality as r(id, n)
      where cn.collection_id = $1 and cn.node_id = r.id and cn.position <> r.n - 1`,
    [input.collectionId, next],
  );
  return settle(db, input.collectionId);
}

/** library.collections.remove: takes a resource out; one that is not there changes nothing. */
export async function removeFromCollection(db: DbClient, input: CollectionsRemoveInput) {
  await mine(db, input.collectionId, { open: true });
  await db.query('delete from public.collection_nodes where collection_id = $1 and node_id = $2', [
    input.collectionId,
    input.resourceId,
  ]);
  return settle(db, input.collectionId);
}

/** library.collections.withdraw: the maker takes it back; it is kept, and forks made from it stay. */
export async function withdrawCollection(db: DbClient, input: CollectionsWithdrawInput) {
  const row = await mine(db, input.collectionId, { open: true });
  const done = await db.query<Row>(
    `update public.collections set withdrawn_at = now(), updated_at = now() where id = $1 returning ${COLUMNS}`,
    [row.id],
  );
  const found = done.rows[0];
  if (!found) throw new ORPCError('NOT_FOUND', { message: 'Library collection not found.' });
  return view(db, found);
}
