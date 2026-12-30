import type { AgentMemoryListInput, AgentMemoryListResult } from '@repo/core/api/v1/contract';
import type { DbClient } from '../core/dbPort';

interface AiMessageRow {
  id: string;
  thread_id: string;
  role: string;
  content: string;
  privacy_mode: string;
  created_at: Date | string;
}

export async function listAgentMemory(
  db: DbClient,
  accountId: string,
  input: AgentMemoryListInput,
): Promise<AgentMemoryListResult> {
  const params: unknown[] = [accountId];
  const conditions = [`user_id = $1`];

  if (input.threadId) {
    params.push(input.threadId);
    conditions.push(`thread_id = $${params.length}`);
  }

  params.push(input.limit);
  const res = await db.query<AiMessageRow>(
    `SELECT id, thread_id, role, content, privacy_mode, created_at
     FROM public.ai_messages
     WHERE ${conditions.join(' AND ')}
     ORDER BY created_at DESC
     LIMIT $${params.length}`,
    params,
  );

  return {
    items: res.rows.map((row) => ({
      id: row.id,
      threadId: row.thread_id,
      role: row.role,
      content: row.content,
      privacyMode: row.privacy_mode,
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    })),
  };
}
