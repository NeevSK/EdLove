// Knowledge maps: maps people draw of what they know, in library.collections. Spec:
// ontology/api/library/collections.tsp. Card: docs/architecture/domains/library/collections.md.
// Before 6 Nov the screens called mapping.getById and mapping.upsert (and the server's
// createShareLink). A map is its maker's alone unless they make it public or give out a link that
// stops working; everything runs as the account under RLS (migration 20270102050000), and a share
// link is opened only through open_shared_map, which never shows the token.
import { randomBytes } from 'node:crypto';
import { ORPCError } from '@orpc/server';
import {
  type CollectionsOpenMapInput,
  type CollectionsSaveMapInput,
  type CollectionsShareMapInput,
  type CollectionsStopSharingMapInput,
  KnowledgeMapView,
  MapList,
  MapShareLink,
} from '@repo/core/api/v1/generated/library.collections';
import type { DbClient } from '../core/dbPort';

interface Row {
  id: string;
  owner_id: string;
  name: string;
  description: string | null;
  nodes: unknown;
  links: unknown;
  supported_perspectives: string[] | null;
  context: unknown;
  is_public: boolean | null;
  created_at: Date;
  updated_at: Date;
  share_token?: string | null;
  share_token_expires_at?: Date | null;
}

const COLUMNS = `id::text, owner_id::text, name, description, nodes, links, supported_perspectives, context,
    is_public, created_at, updated_at, share_token, share_token_expires_at`;

const list = (v: unknown) => (Array.isArray(v) ? v : []);

async function me(db: DbClient) {
  const row = await db.query<{ id: string | null }>('select public.get_my_id()::text as id');
  return row.rows[0]?.id ?? null;
}

function toView(r: Row, caller: string | null) {
  const mine = r.owner_id === caller;
  // Only the maker sees a link that still works; an expired one reads as none.
  const live = mine && r.share_token && r.share_token_expires_at && r.share_token_expires_at > new Date();
  return KnowledgeMapView.parse({
    id: r.id,
    authorId: r.owner_id,
    title: r.name,
    validFrom: r.created_at.toISOString(),
    description: r.description,
    points: list(r.nodes),
    lines: list(r.links),
    perspectives: r.supported_perspectives ?? [],
    context: r.context ?? null,
    isPublic: Boolean(r.is_public),
    updatedAt: r.updated_at.toISOString(),
    mine,
    shareToken: live ? r.share_token : null,
    sharedUntil: live && r.share_token_expires_at ? r.share_token_expires_at.toISOString() : null,
  });
}

/** library.collections.maps: the maps the caller drew, last changed first. */
export async function listMaps(db: DbClient) {
  const rows = await db.query<Row>(
    `select ${COLUMNS} from public.mapping_topologies where owner_id = public.get_my_id()
      order by updated_at desc, id`,
  );
  return MapList.parse({
    items: rows.rows.map((r) => {
      const live = r.share_token && r.share_token_expires_at && r.share_token_expires_at > new Date();
      return {
        id: r.id,
        title: r.name,
        description: r.description,
        isPublic: Boolean(r.is_public),
        sharedUntil: live && r.share_token_expires_at ? r.share_token_expires_at.toISOString() : null,
        updatedAt: r.updated_at.toISOString(),
      };
    }),
  });
}

/** library.collections.openMap: the caller's own or a public map by id, or anyone's by a working link. */
export async function openMap(db: DbClient, input: CollectionsOpenMapInput) {
  if ((input.mapId === undefined) === (input.shareToken === undefined)) {
    throw new ORPCError('BAD_REQUEST', { message: 'Give a map id or a share link, not both.' });
  }
  const caller = await me(db);
  const row = input.shareToken
    ? await db.query<Row>(
        `select id::text, owner_id::text, name, description, nodes, links, supported_perspectives, context, is_public,
                created_at, updated_at
           from public.open_shared_map($1)`,
        [input.shareToken],
      )
    : await db.query<Row>(`select ${COLUMNS} from public.mapping_topologies where id = $1 and owner_id is not null`, [
        input.mapId,
      ]);
  const found = row.rows[0];
  if (!found) throw new ORPCError('NOT_FOUND', { message: 'Map not found.' });
  return toView(found, caller);
}

/** library.collections.saveMap: a new map under the caller's chosen id, or a change to their own. */
export async function saveMap(db: DbClient, input: CollectionsSaveMapInput) {
  const caller = await me(db);
  const existing = await db.query<Row>(
    `select ${COLUMNS} from public.mapping_topologies where id = $1 and owner_id = public.get_my_id() for update`,
    [input.mapId],
  );
  if (existing.rows[0]) {
    const done = await db.query<Row>(
      `update public.mapping_topologies
          set name = coalesce($2, name),
              description = case when $3::boolean then $4 else description end,
              nodes = coalesce($5::jsonb, nodes),
              links = coalesce($6::jsonb, links),
              supported_perspectives = coalesce($7, supported_perspectives),
              context = case when $8::boolean then $9::jsonb else context end,
              is_public = coalesce($10, is_public),
              updated_at = now()
        where id = $1
        returning ${COLUMNS}`,
      [
        input.mapId,
        input.title ?? null,
        input.description !== undefined,
        input.description ?? null,
        input.points === undefined ? null : JSON.stringify(input.points),
        input.lines === undefined ? null : JSON.stringify(input.lines),
        input.perspectives ?? null,
        input.context !== undefined,
        input.context === undefined ? null : JSON.stringify(input.context),
        input.isPublic ?? null,
      ],
    );
    const row = done.rows[0];
    if (!row) throw new ORPCError('NOT_FOUND', { message: 'Map not found.' });
    return toView(row, caller);
  }
  if (input.points === undefined || input.lines === undefined) {
    throw new ORPCError('BAD_REQUEST', { message: 'A new map needs its points and lines.' });
  }
  // An id that is someone else's map reads as not there, as if it were never drawn.
  const made = await db.query<Row>(
    `insert into public.mapping_topologies (id, owner_id, name, description, nodes, links, supported_perspectives,
                                            context, is_public)
     values ($1, public.get_my_id(), $2, $3, $4::jsonb, $5::jsonb, $6, $7::jsonb, $8)
     on conflict (id) do nothing
     returning ${COLUMNS}`,
    [
      input.mapId,
      input.title ?? 'Untitled map',
      input.description ?? null,
      JSON.stringify(input.points),
      JSON.stringify(input.lines),
      input.perspectives ?? [],
      JSON.stringify(input.context ?? {}),
      input.isPublic ?? false,
    ],
  );
  const row = made.rows[0];
  if (!row) throw new ORPCError('NOT_FOUND', { message: 'Map not found.' });
  return toView(row, caller);
}

/** library.collections.shareMap: a new link that works for some days; the old one stops. */
export async function shareMap(db: DbClient, input: CollectionsShareMapInput) {
  const token = randomBytes(16).toString('hex');
  const done = await db.query<{ share_token_expires_at: Date }>(
    `update public.mapping_topologies
        set share_token = $2, share_token_expires_at = now() + make_interval(days => $3), updated_at = now()
      where id = $1 and owner_id = public.get_my_id()
      returning share_token_expires_at`,
    [input.mapId, token, input.days ?? 7],
  );
  const row = done.rows[0];
  if (!row) throw new ORPCError('NOT_FOUND', { message: 'Map not found.' });
  return MapShareLink.parse({ token, expiresAt: row.share_token_expires_at.toISOString() });
}

/** library.collections.stopSharingMap: the map's link stops working. */
export async function stopSharingMap(db: DbClient, input: CollectionsStopSharingMapInput) {
  const caller = await me(db);
  const done = await db.query<Row>(
    `update public.mapping_topologies set share_token = null, share_token_expires_at = null, updated_at = now()
      where id = $1 and owner_id = public.get_my_id()
      returning ${COLUMNS}`,
    [input.mapId],
  );
  const row = done.rows[0];
  if (!row) throw new ORPCError('NOT_FOUND', { message: 'Map not found.' });
  return toView(row, caller);
}
