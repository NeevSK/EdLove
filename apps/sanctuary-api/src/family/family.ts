import type { FamilyAccessListResult } from '@repo/core/api/v1/contract';
import type { DbClient } from '../core/dbPort';

interface FamilyLinkRow {
  id: string;
  student_id: string;
  guardian_id: string;
  relationship_type: string;
  verification_status: string;
  created_at: Date | string;
}

export async function listFamilyLinks(
  db: DbClient,
  accountId: string,
): Promise<FamilyAccessListResult> {
  const res = await db.query<FamilyLinkRow>(
    `SELECT id, student_id, guardian_id, relationship_type, verification_status, created_at
     FROM public.student_guardian_relationships
     WHERE guardian_id = $1 OR student_id = $1
     ORDER BY created_at DESC`,
    [accountId],
  );

  return {
    items: res.rows.map((row) => ({
      id: row.id,
      studentId: row.student_id,
      guardianId: row.guardian_id,
      relationshipType: row.relationship_type,
      verificationStatus: row.verification_status,
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    })),
  };
}
