import type { ClassroomListInput, ClassroomListResult } from '@repo/core/api/v1/contract';
import type { DbClient } from '../core/dbPort';

interface ClassroomRow {
  id: string;
  school_id: string | null;
  teacher_id: string | null;
  name: string;
  handle: string | null;
  subject: string | null;
  description: string | null;
}

export async function listClassrooms(
  db: DbClient,
  accountId: string,
  input: ClassroomListInput,
): Promise<ClassroomListResult> {
  const params: unknown[] = [accountId];
  const conditions = [`teacher_id = $1`];

  if (input.schoolId) {
    params.push(input.schoolId);
    conditions.push(`school_id = $${params.length}`);
  }

  params.push(input.limit);
  const res = await db.query<ClassroomRow>(
    `SELECT id, school_id, teacher_id, name, handle, subject, description
     FROM public.classrooms
     WHERE ${conditions.join(' AND ')}
     ORDER BY name ASC
     LIMIT $${params.length}`,
    params,
  );

  return {
    items: res.rows.map((row) => ({
      id: row.id,
      schoolId: row.school_id ?? null,
      teacherId: row.teacher_id ?? null,
      name: row.name,
      handle: row.handle ?? null,
      subject: row.subject ?? null,
      description: row.description ?? null,
    })),
  };
}
