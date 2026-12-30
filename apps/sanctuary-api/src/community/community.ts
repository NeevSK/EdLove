import type { CommunityGroupListInput, CommunityGroupListResult } from '@repo/core/api/v1/contract';
import type { DbClient } from '../core/dbPort';

interface GroupRow {
  id: string;
  school_id: string;
  name: string;
  description: string | null;
  group_type: string | null;
  join_policy: string | null;
  is_public: boolean | null;
}

export async function listCommunityGroups(
  db: DbClient,
  accountId: string,
  input: CommunityGroupListInput,
): Promise<CommunityGroupListResult> {
  const params: unknown[] = [accountId];
  const conditions = [`(COALESCE(is_public, true) = true OR created_by = $1)`];

  if (input.schoolId) {
    params.push(input.schoolId);
    conditions.push(`school_id = $${params.length}`);
  }

  params.push(input.limit);
  const res = await db.query<GroupRow>(
    `SELECT id, school_id, name, description, group_type, join_policy, is_public
     FROM public.community_groups
     WHERE ${conditions.join(' AND ')}
     ORDER BY created_at DESC
     LIMIT $${params.length}`,
    params,
  );

  return {
    items: res.rows.map((row) => ({
      id: row.id,
      schoolId: row.school_id,
      name: row.name,
      description: row.description ?? null,
      groupType: row.group_type ?? null,
      joinPolicy: row.join_policy ?? null,
      isPublic: row.is_public ?? true,
    })),
  };
}
