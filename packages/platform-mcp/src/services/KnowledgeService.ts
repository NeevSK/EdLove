import type { KnowledgeGraphPort, OntologyScope, QueryActor } from '@repo/knowledge/core';
import { createWorkspaceKnowledgeAdapter } from '@repo/knowledge/node';
import { ROOT_DIR } from '../utils/constants.js';

export type KnowledgeAction =
  | 'describe_schema'
  | 'list_instances'
  | 'neighborhood'
  | 'list_saved_queries'
  | 'run_saved_query'
  | 'query_sparql'
  | 'query_log';

export interface KnowledgeServiceParams {
  action: KnowledgeAction;
  scope?: OntologyScope;
  includeBridges?: boolean;
  classUri?: string;
  search?: string;
  uri?: string;
  depth?: number;
  queryId?: string;
  params?: Record<string, string>;
  sparql?: string;
  limit?: number;
  actorId?: string;
}

function toJsonText(payload: unknown, isError = false) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
    isError,
  };
}

export class KnowledgeService {
  private adapter: KnowledgeGraphPort | null = null;

  constructor(private readonly customAdapter?: KnowledgeGraphPort) {}

  private getPort(): KnowledgeGraphPort {
    if (this.customAdapter) return this.customAdapter;
    if (!this.adapter) {
      this.adapter = createWorkspaceKnowledgeAdapter({ rootDir: ROOT_DIR });
    }
    return this.adapter;
  }

  async execute(input: KnowledgeServiceParams) {
    const port = this.getPort();
    const actor: QueryActor = {
      id: input.actorId || 'mcp-agent',
      kind: 'agent',
    };

    try {
      switch (input.action) {
        case 'describe_schema': {
          const classes = await port.listClasses(input.scope ?? 'edlove-reality');
          return toJsonText({ scope: input.scope ?? 'edlove-reality', count: classes.length, classes });
        }
        case 'list_instances': {
          const instances = await port.listInstances({
            scope: input.scope ?? 'edlove-reality',
            classUri: input.classUri,
            search: input.search,
            limit: input.limit ?? 50,
          });
          return toJsonText({ count: instances.length, instances });
        }
        case 'neighborhood': {
          if (!input.uri) {
            return toJsonText({ error: 'uri is required for action "neighborhood".' }, true);
          }
          const graph = await port.getNeighborhood(input.uri, {
            scope: input.scope ?? 'edlove-reality',
            includeBridges: input.includeBridges ?? false,
            depth: input.depth ?? 1,
          });
          return toJsonText(graph);
        }
        case 'list_saved_queries': {
          const queries = await port.listSavedQueries();
          return toJsonText({
            count: queries.length,
            queries: queries.map((q) => ({
              id: q.id,
              name: q.name,
              description: q.description,
              params: q.params,
              tags: q.tags,
            })),
          });
        }
        case 'run_saved_query': {
          if (!input.queryId) {
            return toJsonText({ error: 'queryId is required for action "run_saved_query".' }, true);
          }
          const result = await port.runSavedQuery(
            input.queryId,
            input.params ?? {},
            actor,
            input.scope ?? 'edlove-reality',
          );
          return toJsonText(result);
        }
        case 'query_sparql': {
          if (!input.sparql) {
            return toJsonText({ error: 'sparql is required for action "query_sparql".' }, true);
          }
          const result = await port.runRawQuery(
            input.sparql,
            actor,
            input.scope ?? 'edlove-reality',
          );
          return toJsonText(result);
        }
        case 'query_log': {
          const logs = await port.getAgentQueryLog(input.limit ?? 50);
          return toJsonText({ count: logs.length, logs });
        }
      }
    } catch (err) {
      return toJsonText(
        { error: err instanceof Error ? err.message : String(err) },
        true,
      );
    }
  }
}
