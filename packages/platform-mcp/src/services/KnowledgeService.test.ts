import os from 'node:os';
import path from 'node:path';
import { createWorkspaceKnowledgeAdapter } from '@repo/knowledge/node';
import { describe, expect, it } from 'vitest';
import { ROOT_DIR } from '../utils/constants.js';
import { KnowledgeService } from './KnowledgeService.js';

describe('KnowledgeService', () => {
  it('describes schema, runs saved queries, and exposes query logs', async () => {
    const tmpLog = path.join(os.tmpdir(), `mcp-knowledge-log-${Date.now()}.jsonl`);
    const adapter = createWorkspaceKnowledgeAdapter({
      rootDir: ROOT_DIR,
      logFilePath: tmpLog,
    });
    const service = new KnowledgeService(adapter);

    const schemaRes = await service.execute({ action: 'describe_schema' });
    expect(schemaRes.isError).toBe(false);
    const schemaJson = JSON.parse(schemaRes.content[0]?.text ?? '{}') as { count: number };
    expect(schemaJson.count).toBeGreaterThan(5);

    const runRes = await service.execute({
      action: 'run_saved_query',
      queryId: 'bond-and-roles',
      actorId: 'vitest-agent',
    });
    expect(runRes.isError).toBe(false);
    const runJson = JSON.parse(runRes.content[0]?.text ?? '{}') as { rows: unknown[] };
    expect(runJson.rows.length).toBeGreaterThan(0);

    const logRes = await service.execute({ action: 'query_log', limit: 10 });
    expect(logRes.isError).toBe(false);
    const logJson = JSON.parse(logRes.content[0]?.text ?? '{}') as {
      logs: Array<{ actor: { id: string } }>;
    };
    expect(logJson.logs[0]?.actor.id).toBe('vitest-agent');
  });
});
