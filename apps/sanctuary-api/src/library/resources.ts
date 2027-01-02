// library.resources writes and search, on today's flat nodes rows. Spec:
// ontology/api/library/resources.tsp. Card: docs/architecture/domains/library/resources.md.
// Before 6 Nov the screens called library.createResource, updateResource, deleteResource,
// verifyResource, reportBrokenLink and searchLibrary. Every operation runs as the account, under
// RLS (migration 20270102040000): a resource is its maker's, and someone else's reads as not
// there. The creator's role is stored as 'member': a resource is a person's, not their bond's.
// Platform staff's two marks go through security-definer functions that check the bond.
import { ORPCError } from '@orpc/server';
import {
  LibraryMap,
  ResourceResults,
  ResourceView,
  type ResourcesAddInput,
  type ResourcesMapInput,
  type ResourcesRelatedInput,
  type ResourcesReportBrokenLinkInput,
  type ResourcesSearchInput,
  type ResourcesUpdateInput,
  type ResourcesVerifyInput,
  type ResourcesWithdrawInput,
} from '@repo/core/api/v1/generated/library.resources';
import type { DbClient } from '../core/dbPort';

interface Row {
  id: string;
  title: string;
  creator_id: string | null;
  school_id: string | null;
  withdrawn_at: Date | null;
  created_at: Date;
  description: string | null;
  type: string;
  format: string;
  url: string | null;
  subjects: string[] | null;
  topics: string[] | null;
  grades: number[] | null;
  language: string[] | null;
  visibility: string;
  verified: boolean;
  link_status: string | null;
}

const COLUMNS = `id::text, title, creator_id::text, school_id::text, withdrawn_at, created_at, description, type,
    format, url, subjects, topics, grades, language, visibility, verified, link_status`;

const toView = (r: Row) =>
  ResourceView.parse({
    id: r.id,
    title: r.title,
    authorId: r.creator_id,
    institutionId: r.school_id,
    state: r.withdrawn_at ? 'ended' : 'published',
    validFrom: r.created_at.toISOString(),
    description: r.description,
    kind: r.type,
    format: r.format,
    url: r.url,
    subjects: r.subjects ?? [],
    topics: r.topics ?? [],
    grades: r.grades ?? [],
    languages: r.language ?? [],
    visibility: r.visibility,
    verified: r.verified,
    linkStatus: r.link_status ?? 'unknown',
  });

/** A web address, or BAD_LINK. Empty means no link. */
function link(url: string | null | undefined) {
  if (url === undefined || url === null) return url;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ORPCError('BAD_LINK');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new ORPCError('BAD_LINK');
  return parsed.toString();
}

async function readOne(db: DbClient, id: string) {
  const row = await db.query<Row>(`select ${COLUMNS} from public.nodes where id = $1`, [id]);
  const found = row.rows[0];
  if (!found) throw new ORPCError('NOT_FOUND', { message: 'Library resource not found.' });
  return toView(found);
}

/** The caller's own resource, locked for the change, or NOT_FOUND / WITHDRAWN. */
async function mine(db: DbClient, id: string) {
  const row = await db.query<Row>(
    `select ${COLUMNS} from public.nodes where id = $1 and creator_id = public.get_my_id() for update`,
    [id],
  );
  const found = row.rows[0];
  if (!found) throw new ORPCError('NOT_FOUND', { message: 'Library resource not found.' });
  if (found.withdrawn_at) throw new ORPCError('WITHDRAWN');
  return found;
}

/** library.resources.add: a new resource of the caller's, public unless kept private. */
export async function addResource(db: DbClient, input: ResourcesAddInput) {
  const url = link(input.url);
  const made = await db.query<Row>(
    `insert into public.nodes (creator_id, creator_role, title, description, type, format, url, subjects, topics,
                               grades, language, visibility, is_community)
     values (public.get_my_id(), 'member', $1, $2, $3, $4, $5, $6, $7, $8, coalesce($9, array['si']), $10, true)
     returning ${COLUMNS}`,
    [
      input.title,
      input.description ?? null,
      input.kind,
      input.format,
      url ?? null,
      input.subjects ?? [],
      input.topics ?? [],
      input.grades ?? [],
      input.languages && input.languages.length > 0 ? input.languages : null,
      input.visibility ?? 'public',
    ],
  );
  const row = made.rows[0];
  if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
  return toView(row);
}

/** library.resources.update: the maker changes what a maker decides. */
export async function updateResource(db: DbClient, input: ResourcesUpdateInput) {
  const url = link(input.url);
  await mine(db, input.resourceId);
  const done = await db.query<Row>(
    `update public.nodes
        set title = coalesce($2, title),
            description = case when $3::boolean then $4 else description end,
            type = coalesce($5, type),
            format = coalesce($6, format),
            url = case when $7::boolean then $8 else url end,
            subjects = coalesce($9, subjects),
            topics = coalesce($10, topics),
            grades = coalesce($11, grades),
            language = coalesce($12, language),
            visibility = coalesce($13, visibility),
            updated_at = now()
      where id = $1
      returning ${COLUMNS}`,
    [
      input.resourceId,
      input.title ?? null,
      input.description !== undefined,
      input.description ?? null,
      input.kind ?? null,
      input.format ?? null,
      input.url !== undefined,
      url ?? null,
      input.subjects ?? null,
      input.topics ?? null,
      input.grades ?? null,
      input.languages && input.languages.length > 0 ? input.languages : null,
      input.visibility ?? null,
    ],
  );
  const row = done.rows[0];
  if (!row) throw new ORPCError('NOT_FOUND', { message: 'Library resource not found.' });
  return toView(row);
}

/** library.resources.withdraw: the maker takes it back; it is kept, and uses made of it stay. */
export async function withdrawResource(db: DbClient, input: ResourcesWithdrawInput) {
  await mine(db, input.resourceId);
  const done = await db.query<Row>(
    `update public.nodes set withdrawn_at = now(), updated_at = now() where id = $1 returning ${COLUMNS}`,
    [input.resourceId],
  );
  const row = done.rows[0];
  if (!row) throw new ORPCError('NOT_FOUND', { message: 'Library resource not found.' });
  return toView(row);
}

/** Runs one of platform staff's marks; anyone else is FORBIDDEN, a missing resource NOT_FOUND. */
async function staffMark(db: DbClient, fn: 'verify_library_resource' | 'mark_library_link_broken', id: string) {
  const staff = await db.query<{ ok: boolean }>('select public.is_platform_admin() as ok');
  if (!staff.rows[0]?.ok) throw new ORPCError('FORBIDDEN');
  const done = await db.query<{ found: boolean }>(`select public.${fn}($1) as found`, [id]);
  if (!done.rows[0]?.found) throw new ORPCError('NOT_FOUND', { message: 'Library resource not found.' });
  return readOne(db, id);
}

/** library.resources.verify: platform staff mark a resource checked. */
export const verifyResource = (db: DbClient, input: ResourcesVerifyInput) =>
  staffMark(db, 'verify_library_resource', input.resourceId);

/** library.resources.reportBrokenLink: platform staff mark its link broken, counting the failure. */
export const reportBrokenLink = (db: DbClient, input: ResourcesReportBrokenLinkInput) =>
  staffMark(db, 'mark_library_link_broken', input.resourceId);

/** library.resources.search: resources the caller can see whose title or description holds the words. */
export async function searchResources(db: DbClient, input: ResourcesSearchInput) {
  const pattern = `%${input.query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await db.query<Row>(
    `select ${COLUMNS} from public.nodes
      where withdrawn_at is null
        and (title ilike $1 or description ilike $1)
        and ($2::text is null or type = $2)
        and ($3::text is null or $3 = any(subjects))
      order by verified desc, (title ilike $1) desc, endorsements desc, created_at desc, id
      limit $4`,
    [pattern, input.kind ?? null, input.subject ?? null, input.limit ?? 20],
  );
  return ResourceResults.parse({ items: rows.rows.map(toView) });
}

const MAP_RELATIONSHIPS = new Set(['prerequisite', 'related', 'leads_to', 'part_of', 'example']);

/**
 * library.resources.map: public resources, the topics they share, the links between them, and the
 * steps official collections draw. RLS decides what the caller sees; the map shows only shared
 * resources, never someone's private ones, even their own.
 */
export async function libraryMap(db: DbClient, input: ResourcesMapInput) {
  const subject = input.subject ?? null;
  const [resources, edges, paths] = await Promise.all([
    db.query<{
      id: string;
      title: string;
      type: string;
      thumbnail_url: string | null;
      subjects: string[] | null;
      topics: string[] | null;
      is_ministry_official: boolean | null;
    }>(
      `select id::text, title, type, thumbnail_url, subjects, topics, is_ministry_official from public.nodes
        where visibility = 'public' and withdrawn_at is null and ($1::text is null or $1 = any(subjects))
        order by created_at, id`,
      [subject],
    ),
    db.query<{ source: string; target: string; relationship: string; weight: number | null }>(
      `select e.from_node_id::text as source, e.to_node_id::text as target, e.relationship::text, e.weight
         from public.edges e
         join public.nodes a on a.id = e.from_node_id and a.visibility = 'public' and a.withdrawn_at is null
         join public.nodes b on b.id = e.to_node_id and b.visibility = 'public' and b.withdrawn_at is null
        where $1::text is null or ($1 = any(a.subjects) and $1 = any(b.subjects))`,
      [subject],
    ),
    db.query<{ ids: string[] }>(
      `select array(select cn.node_id::text from public.collection_nodes cn where cn.collection_id = c.id
                     order by cn.position, cn.added_at, cn.id) as ids
         from public.collections c
        where c.is_official and c.visibility = 'public' and c.withdrawn_at is null`,
    ),
  ]);
  const onMap = new Set(resources.rows.map((r) => r.id));
  const points = [];
  const lines = [];
  const topics = new Set<string>();
  for (const r of resources.rows) {
    points.push({
      id: r.id,
      label: r.title,
      kind: 'resource',
      group: r.type,
      thumbnailUrl: r.thumbnail_url,
      subjects: r.subjects ?? [],
      topics: r.topics ?? [],
      official: Boolean(r.is_ministry_official),
    });
    for (const topic of r.topics ?? []) {
      const id = `topic:${topic}`;
      if (!topics.has(id)) {
        topics.add(id);
        points.push({ id, label: topic, kind: 'topic', group: 'curiosity', thumbnailUrl: null, subjects: [], topics: [], official: false });
      }
      lines.push({ source: r.id, target: id, weight: 1, relationship: 'topic' });
    }
  }
  for (const e of edges.rows) {
    lines.push({
      source: e.source,
      target: e.target,
      weight: e.weight ?? 1,
      relationship: MAP_RELATIONSHIPS.has(e.relationship) ? e.relationship : 'related',
    });
  }
  for (const path of paths.rows) {
    const steps = path.ids.filter((id) => onMap.has(id));
    for (let i = 0; i < steps.length - 1; i += 1) {
      lines.push({ source: steps[i] as string, target: steps[i + 1] as string, weight: 2, relationship: 'path' });
    }
  }
  return LibraryMap.parse({ points, lines });
}

/** library.resources.related: resources near one the caller can see, by subject, topics or tags. */
export async function relatedResources(db: DbClient, input: ResourcesRelatedInput) {
  const seed = await db.query<{ subjects: string[]; topics: string[]; tags: string[] | null }>(
    'select subjects, topics, tags from public.nodes where id = $1',
    [input.resourceId],
  );
  const found = seed.rows[0];
  if (!found) throw new ORPCError('NOT_FOUND', { message: 'Library resource not found.' });
  const rows = await db.query<Row>(
    `select ${COLUMNS} from public.nodes
      where id <> $1 and withdrawn_at is null
        and (subjects && $2::text[] or topics && $3::text[] or tags && $4::text[])
      order by (cardinality(array(select unnest(topics) intersect select unnest($3::text[])))
                + cardinality(array(select unnest(coalesce(tags, '{}')) intersect select unnest($4::text[])))) desc,
               verified desc, endorsements desc, created_at desc, id
      limit $5`,
    [input.resourceId, found.subjects ?? [], found.topics ?? [], found.tags ?? [], input.limit ?? 5],
  );
  return ResourceResults.parse({ items: rows.rows.map(toView) });
}
