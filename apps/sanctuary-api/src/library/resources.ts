// library.resources writes and search, on today's flat nodes rows. Spec:
// ontology/api/library/resources.tsp. Card: docs/architecture/domains/library/resources.md.
// Before 6 Nov the screens called library.createResource, updateResource, deleteResource,
// verifyResource, reportBrokenLink and searchLibrary. Every operation runs as the account, under
// RLS (migration 20270102040000): a resource is its maker's, and someone else's reads as not
// there. The creator's role is stored as 'member': a resource is a person's, not their bond's.
// Platform staff's two marks go through security-definer functions that check the bond.
import { ORPCError } from '@orpc/server';
import {
  ResourceResults,
  ResourceView,
  type ResourcesAddInput,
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
