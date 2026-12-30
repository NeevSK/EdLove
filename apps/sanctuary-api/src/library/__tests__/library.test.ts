import { ORPCError } from '@orpc/server';
import { describe, expect, it, vi } from 'vitest';
import { capabilityTag } from '../../conformance/evidence';
import type { DbClient } from '../../core/dbPort';
import {
  engageLibraryResource,
  getLibraryCollection,
  getLibraryResource,
  listLibraryCollections,
  listLibraryResources,
} from '../library';

const ACCOUNT_ID = '00000000-0000-8000-8000-000000000001';
const RESOURCE_ID = '00000000-0000-4000-8000-000000000010';
const COLLECTION_ID = '00000000-0000-4000-8000-000000000020';

function mockResourceRow(overrides: Record<string, unknown> = {}) {
  return {
    id: RESOURCE_ID,
    title: 'Grade 10 Physics Notes',
    description: 'Mechanics overview',
    type: 'document',
    format: 'pdf',
    url: 'https://example.com/physics.pdf',
    thumbnail_url: null,
    subjects: ['physics'],
    topics: ['mechanics'],
    grades: [10],
    verified: true,
    visibility: 'public',
    creator_name: 'Teacher',
    views: 5,
    uses_count: 2,
    endorsements: 1,
    bookmarks: 3,
    ...overrides,
  };
}

function mockCollectionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: COLLECTION_ID,
    name: 'O/L Science Pack',
    description: 'Core pack',
    thumbnail_url: null,
    visibility: 'public',
    subjects: ['science'],
    grades: [10, 11],
    is_official: true,
    resource_ids: [RESOURCE_ID],
    forks: 1,
    used_by_count: 4,
    endorsements: 2,
    ...overrides,
  };
}

describe('library v1 handlers', () => {
  it(`lists resources with visibility filtering and parameterized filters ${capabilityTag('library.resources.list')}`, async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ count: '1' }] })
      .mockResolvedValueOnce({ rows: [mockResourceRow()] });
    const db = { query } as unknown as DbClient;

    const result = await listLibraryResources(db, ACCOUNT_ID, {
      query: 'Physics',
      subject: 'physics',
      grade: 10,
      limit: 12,
      offset: 0,
    });

    expect(result.total).toBe(1);
    expect(result.items[0]?.id).toBe(RESOURCE_ID);
    expect(result.items[0]?.thumbnailUrl).toBeNull();
    expect(query).toHaveBeenCalledTimes(2);
    expect(String(query.mock.calls[0]?.[0])).toContain("visibility = 'public' OR creator_id = $1");
    expect(query.mock.calls[0]?.[1]).toEqual([ACCOUNT_ID, '%Physics%', 'physics', 10]);
  });

  it(`throws NOT_FOUND when resource is missing or private to another user ${capabilityTag('library.resources.get')}`, async () => {
    const query = vi.fn().mockResolvedValueOnce({ rows: [] });
    const db = { query } as unknown as DbClient;

    await expect(getLibraryResource(db, ACCOUNT_ID, { id: RESOURCE_ID })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it(`records engagement and increments the corresponding counter ${capabilityTag('library.resources.engage')}`, async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ id: RESOURCE_ID }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    const db = { query } as unknown as DbClient;

    const result = await engageLibraryResource(db, ACCOUNT_ID, {
      resourceId: RESOURCE_ID,
      engagementType: 'bookmark',
    });

    expect(result).toEqual({ success: true });
    expect(query).toHaveBeenCalledTimes(3);
    expect(String(query.mock.calls[1]?.[0])).toContain('INSERT INTO public.resource_engagements');
    expect(String(query.mock.calls[2]?.[0])).toContain('bookmarks = COALESCE(bookmarks, 0) + 1');
  });

  it(`rejects engagement on non-visible resource with NOT_FOUND ${capabilityTag('library.resources.engage')}`, async () => {
    const query = vi.fn().mockResolvedValueOnce({ rows: [] });
    const db = { query } as unknown as DbClient;

    await expect(
      engageLibraryResource(db, ACCOUNT_ID, { resourceId: RESOURCE_ID, engagementType: 'view' }),
    ).rejects.toBeInstanceOf(ORPCError);
  });

  it(`replays committed operation_receipts when idempotencyKey matches ${capabilityTag('library.resources.engage')}`, async () => {
    const idempotencyKey = '00000000-0000-4000-8000-000000000099';
    const query = vi.fn().mockResolvedValueOnce({ rows: [{ result: { success: true } }] });
    const db = { query } as unknown as DbClient;

    const result = await engageLibraryResource(db, ACCOUNT_ID, {
      resourceId: RESOURCE_ID,
      engagementType: 'endorse',
      idempotencyKey,
    });

    expect(result).toEqual({ success: true });
    expect(query).toHaveBeenCalledTimes(1);
    expect(String(query.mock.calls[0]?.[0])).toContain('FROM public.operation_receipts');
  });

  it(`lists collections and returns ordered collection detail resources ${capabilityTag('library.collections.list', 'library.collections.get')}`, async () => {
    const listQuery = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ count: '1' }] })
      .mockResolvedValueOnce({ rows: [mockCollectionRow()] });
    const listResult = await listLibraryCollections(
      { query: listQuery } as unknown as DbClient,
      ACCOUNT_ID,
      { limit: 10, offset: 0 },
    );
    expect(listResult.total).toBe(1);
    expect(listResult.items[0]?.isOfficial).toBe(true);

    const getQuery = vi
      .fn()
      .mockResolvedValueOnce({ rows: [mockCollectionRow()] })
      .mockResolvedValueOnce({ rows: [mockResourceRow()] });
    const detail = await getLibraryCollection(
      { query: getQuery } as unknown as DbClient,
      ACCOUNT_ID,
      { id: COLLECTION_ID },
    );
    expect(detail.resources).toHaveLength(1);
    expect(detail.resources[0]?.id).toBe(RESOURCE_ID);
    expect(String(getQuery.mock.calls[1]?.[0])).toContain('ORDER BY cn.position ASC');
  });
});
