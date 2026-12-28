import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createWorkspaceKnowledgeAdapter } from '../node/index.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..', '..', '..', '..');

describe('OxigraphKnowledgeAdapter over workspace ontology (Named Graphs)', () => {
  it('isolates edlove-reality from deps and gurudevi by default', async () => {
    const tmpLog = path.join(os.tmpdir(), `knowledge-log-${Date.now()}.jsonl`);
    const adapter = createWorkspaceKnowledgeAdapter({
      rootDir: ROOT_DIR,
      logFilePath: tmpLog,
    });

    const ontologies = await adapter.listOntologies();
    expect(ontologies.map((o) => o.id)).toEqual(['edlove-reality', 'gurudevi', 'deps']);

    const realityClasses = await adapter.listClasses('edlove-reality');
    expect(realityClasses.some((c) => c.label === 'BondArchetype')).toBe(true);
    expect(realityClasses.some((c) => c.uri.includes('/deps/'))).toBe(false);

    const depsClasses = await adapter.listClasses('deps');
    expect(depsClasses.length).toBeGreaterThan(0);
    expect(depsClasses.some((c) => c.label === 'BondArchetype')).toBe(false);

    const instances = await adapter.listInstances({
      scope: 'edlove-reality',
      search: 'bond',
      limit: 20,
    });
    const firstInstance = instances[0];
    expect(firstInstance).toBeDefined();
    if (!firstInstance) return;

    const neighborhood = await adapter.getNeighborhood(firstInstance.uri, {
      scope: 'edlove-reality',
      includeBridges: false,
      depth: 1,
    });
    expect(neighborhood.centerUri).toBe(firstInstance.uri);
    expect(neighborhood.nodes.length).toBeGreaterThanOrEqual(1);

    const result = await adapter.runSavedQuery(
      'bond-and-roles',
      {},
      { id: 'test-agent', kind: 'agent' },
      'edlove-reality',
    );
    expect(result.rows.length).toBeGreaterThan(0);

    const logs = await adapter.getAgentQueryLog(10);
    expect(logs.length).toBe(1);
    expect(logs[0]?.actor.id).toBe('test-agent');
    expect(logs[0]?.status).toBe('ok');
  });

  it('rejects mutating SPARQL updates in read-only mode', async () => {
    const tmpLog = path.join(os.tmpdir(), `knowledge-log-err-${Date.now()}.jsonl`);
    const adapter = createWorkspaceKnowledgeAdapter({
      rootDir: ROOT_DIR,
      logFilePath: tmpLog,
    });

    await expect(
      adapter.runRawQuery('DROP ALL', { id: 'rogue-agent', kind: 'agent' }),
    ).rejects.toThrow(/Read-only SPARQL guard/);

    const logs = await adapter.getAgentQueryLog(10);
    expect(logs[0]?.status).toBe('error');
  });
});
