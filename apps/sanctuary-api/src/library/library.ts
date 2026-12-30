import { ORPCError } from '@orpc/server';
import type {
  LibraryCollectionDetail,
  LibraryCollectionGetInput,
  LibraryCollectionsListInput,
  LibraryCollectionsListResult,
  LibraryCollectionSummary,
  LibraryEngageInput,
  LibraryEngageResult,
  LibraryResourceGetInput,
  LibraryResourcesListInput,
  LibraryResourcesListResult,
  LibraryResourceSummary,
} from '@repo/core/api/v1/contract';
import { randomUUID } from 'node:crypto';
import type { DbClient } from '../core/dbPort';

interface ResourceRow {
  id: string;
  title: string;
  description: string | null;
  type: string;
  format: string;
  url: string | null;
  thumbnail_url: string | null;
  subjects: string[] | null;
  topics: string[] | null;
  grades: number[] | null;
  verified: boolean | null;
  visibility: string;
  creator_name: string | null;
  views: number | null;
  uses_count: number | null;
  endorsements: number | null;
  bookmarks: number | null;
}

interface CollectionRow {
  id: string;
  name: string;
  description: string | null;
  thumbnail_url: string | null;
  visibility: string;
  subjects: string[] | null;
  grades: number[] | null;
  is_official: boolean | null;
  resource_ids: string[] | null;
  forks: number | null;
  used_by_count: number | null;
  endorsements: number | null;
}

const RESOURCE_COLUMNS = `
  id, title, description, type, format, url, thumbnail_url,
  subjects, topics, grades, verified, visibility, creator_name,
  views, uses_count, endorsements, bookmarks
`;

const COLLECTION_COLUMNS = `
  id, name, description, thumbnail_url, visibility,
  subjects, grades, is_official, resource_ids,
  forks, used_by_count, endorsements
`;

function mapResource(row: ResourceRow): LibraryResourceSummary {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    type: row.type,
    format: row.format,
    url: row.url,
    thumbnailUrl: row.thumbnail_url,
    subjects: row.subjects ?? [],
    topics: row.topics ?? [],
    grades: row.grades ?? [],
    verified: Boolean(row.verified),
    visibility: row.visibility,
    creatorName: row.creator_name,
    views: row.views ?? 0,
    usesCount: row.uses_count ?? 0,
    endorsements: row.endorsements ?? 0,
    bookmarks: row.bookmarks ?? 0,
  };
}

function mapCollection(row: CollectionRow): LibraryCollectionSummary {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    thumbnailUrl: row.thumbnail_url,
    visibility: row.visibility,
    subjects: row.subjects ?? [],
    grades: row.grades ?? [],
    isOfficial: Boolean(row.is_official),
    resourceIds: row.resource_ids ?? [],
    forks: row.forks ?? 0,
    usedByCount: row.used_by_count ?? 0,
    endorsements: row.endorsements ?? 0,
  };
}

const ENGAGEMENT_COUNTER_COLUMN: Record<LibraryEngageInput['engagementType'], string> = {
  view: 'views',
  use: 'uses_count',
  endorse: 'endorsements',
  bookmark: 'bookmarks',
};

export async function listLibraryResources(
  db: DbClient,
  accountId: string,
  input: LibraryResourcesListInput,
): Promise<LibraryResourcesListResult> {
  const conditions = [`(visibility = 'public' OR creator_id = $1)`];
  const params: unknown[] = [accountId];

  if (input.query) {
    params.push(`%${input.query}%`);
    conditions.push(`(title ILIKE $${params.length} OR description ILIKE $${params.length})`);
  }
  if (input.subject) {
    params.push(input.subject);
    conditions.push(`$${params.length} = ANY(subjects)`);
  }
  if (input.type) {
    params.push(input.type);
    conditions.push(`type = $${params.length}`);
  }
  if (input.grade !== undefined) {
    params.push(input.grade);
    conditions.push(`$${params.length} = ANY(grades)`);
  }

  const where = conditions.join(' AND ');
  const countRes = await db.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM public.nodes WHERE ${where}`,
    [...params],
  );
  const total = Number(countRes.rows[0]?.count ?? '0');

  params.push(input.limit, input.offset);
  const listRes = await db.query<ResourceRow>(
    `SELECT ${RESOURCE_COLUMNS}
     FROM public.nodes
     WHERE ${where}
     ORDER BY verified DESC, views DESC, created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );

  return { items: listRes.rows.map(mapResource), total };
}

export async function getLibraryResource(
  db: DbClient,
  accountId: string,
  input: LibraryResourceGetInput,
): Promise<LibraryResourceSummary> {
  const res = await db.query<ResourceRow>(
    `SELECT ${RESOURCE_COLUMNS}
     FROM public.nodes
     WHERE id = $1 AND (visibility = 'public' OR creator_id = $2)`,
    [input.id, accountId],
  );
  const row = res.rows[0];
  if (!row) throw new ORPCError('NOT_FOUND', { message: 'Library resource not found.' });
  return mapResource(row);
}

export async function engageLibraryResource(
  db: DbClient,
  accountId: string,
  input: LibraryEngageInput,
): Promise<LibraryEngageResult> {
  if (input.idempotencyKey) {
    try {
      const existingReceipt = await db.query<{ result: LibraryEngageResult }>(
        `SELECT result FROM public.operation_receipts
         WHERE account_id = $1::uuid AND capability = 'library.resources.engage'
           AND idempotency_key = $2::uuid AND status = 'committed' LIMIT 1`,
        [accountId, input.idempotencyKey],
      );
      if (existingReceipt.rows[0]?.result) {
        return existingReceipt.rows[0].result;
      }
    } catch {
      // If operation_receipts check fails or table absent, proceed
    }
  }

  const visible = await db.query<{ id: string }>(
    `SELECT id FROM public.nodes WHERE id = $1 AND (visibility = 'public' OR creator_id = $2)`,
    [input.resourceId, accountId],
  );
  if (!visible.rows[0]) {
    throw new ORPCError('NOT_FOUND', { message: 'Library resource not found.' });
  }

  const operationId = randomUUID();
  await db.query(
    `INSERT INTO public.resource_engagements (id, resource_id, user_id, engagement_type, classroom_id)
     VALUES ($1, $2, $3, $4, $5)`,
    [operationId, input.resourceId, accountId, input.engagementType, input.classroomId ?? null],
  );

  const counterCol = ENGAGEMENT_COUNTER_COLUMN[input.engagementType];
  await db.query(
    `UPDATE public.nodes SET ${counterCol} = COALESCE(${counterCol}, 0) + 1 WHERE id = $1`,
    [input.resourceId],
  );

  const result: LibraryEngageResult = { success: true };

  if (input.idempotencyKey) {
    try {
      await db.query(
        `INSERT INTO public.operation_receipts
           (operation_id, account_id, capability, idempotency_key, payload_hash, scope, status, result)
         VALUES ($1, $2, 'library.resources.engage', $3, $4, $5, 'committed', $6)
         ON CONFLICT (account_id, capability, idempotency_key) DO UPDATE
         SET status = 'committed', result = $6`,
        [
          operationId,
          accountId,
          input.idempotencyKey,
          input.idempotencyKey,
          input.resourceId,
          JSON.stringify(result),
        ],
      );
    } catch {
      // Non-fatal if operation_receipts table absent in mock environments
    }
  }

  return result;
}

export async function listLibraryCollections(
  db: DbClient,
  accountId: string,
  input: LibraryCollectionsListInput,
): Promise<LibraryCollectionsListResult> {
  const conditions = [`(visibility = 'public' OR creator_id = $1)`];
  const params: unknown[] = [accountId];

  if (input.subject) {
    params.push(input.subject);
    conditions.push(`$${params.length} = ANY(subjects)`);
  }

  const where = conditions.join(' AND ');
  const countRes = await db.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM public.collections WHERE ${where}`,
    [...params],
  );
  const total = Number(countRes.rows[0]?.count ?? '0');

  params.push(input.limit, input.offset);
  const listRes = await db.query<CollectionRow>(
    `SELECT ${COLLECTION_COLUMNS}
     FROM public.collections
     WHERE ${where}
     ORDER BY is_official DESC, endorsements DESC, created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );

  return { items: listRes.rows.map(mapCollection), total };
}

export async function getLibraryCollection(
  db: DbClient,
  accountId: string,
  input: LibraryCollectionGetInput,
): Promise<LibraryCollectionDetail> {
  const res = await db.query<CollectionRow>(
    `SELECT ${COLLECTION_COLUMNS}
     FROM public.collections
     WHERE id = $1 AND (visibility = 'public' OR creator_id = $2)`,
    [input.id, accountId],
  );
  const row = res.rows[0];
  if (!row) throw new ORPCError('NOT_FOUND', { message: 'Library collection not found.' });

  const resourcesRes = await db.query<ResourceRow>(
    `SELECT ${RESOURCE_COLUMNS.split(',').map((c) => `n.${c.trim()}`).join(', ')}
     FROM public.collection_nodes cn
     JOIN public.nodes n ON n.id = cn.node_id
     WHERE cn.collection_id = $1
       AND (n.visibility = 'public' OR n.creator_id = $2)
     ORDER BY cn.position ASC, cn.added_at ASC NULLS LAST`,
    [input.id, accountId],
  );

  return {
    ...mapCollection(row),
    resources: resourcesRes.rows.map(mapResource),
  };
}
