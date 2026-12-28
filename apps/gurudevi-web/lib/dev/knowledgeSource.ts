import type { IncomingMessage } from 'node:http';
import type { KnowledgeGraphPort, OntologyScope, QueryActor } from '@repo/knowledge/core';
import type { Plugin } from 'vite';
import { findRepoRoot } from './architectureSource.ts';

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  return JSON.parse(text) as Record<string, unknown>;
}

function parseScope(raw: string | null): OntologyScope {
  if (raw === 'gurudevi' || raw === 'deps' || raw === 'all' || raw === 'edlove-reality') {
    return raw;
  }
  return 'edlove-reality';
}

/**
 * Local-dev-only Vite middleware exposing `/api/knowledge/*` backed by the
 * workspace Oxigraph adapter (Named-Graph scoped) + shared JSONL agent query log.
 */
export function knowledgeSourcePlugin(): Plugin {
  let adapter: KnowledgeGraphPort | null = null;

  return {
    name: 'gurudevi-knowledge-source',
    apply: 'serve',
    configureServer(server) {
      const getPort = async (): Promise<KnowledgeGraphPort> => {
        if (!adapter) {
          const mod = (await server.ssrLoadModule('@repo/knowledge/node')) as {
            createWorkspaceKnowledgeAdapter: (opts: { rootDir: string }) => KnowledgeGraphPort;
          };
          adapter = mod.createWorkspaceKnowledgeAdapter({ rootDir: findRepoRoot() });
        }
        return adapter;
      };

      server.middlewares.use('/api/knowledge', async (req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        const pathname = url.pathname;
        res.setHeader('Content-Type', 'application/json');

        try {
          const port = await getPort();

          if (req.method === 'GET' && pathname === '/ontologies') {
            res.end(JSON.stringify(await port.listOntologies()));
            return;
          }
          if (req.method === 'GET' && pathname === '/architecture') {
            const data = port.getArchitectureInventory
              ? await port.getArchitectureInventory()
              : { runtimes: [], layers: [], apps: [], packages: [], dependencies: [] };
            res.end(JSON.stringify(data));
            return;
          }
          if (req.method === 'GET' && pathname === '/classes') {
            const scope = parseScope(url.searchParams.get('scope'));
            res.end(JSON.stringify(await port.listClasses(scope)));
            return;
          }
          if (req.method === 'GET' && pathname === '/instances') {
            const scope = parseScope(url.searchParams.get('scope'));
            const classUri = url.searchParams.get('classUri') ?? undefined;
            const search = url.searchParams.get('search') ?? undefined;
            const limit = Number(url.searchParams.get('limit') ?? '100');
            res.end(
              JSON.stringify(await port.listInstances({ scope, classUri, search, limit })),
            );
            return;
          }
          if (req.method === 'GET' && pathname === '/overview') {
            const scope = parseScope(url.searchParams.get('scope'));
            const includeBridges = url.searchParams.get('includeBridges') === 'true';
            res.end(
              JSON.stringify(await port.getOverviewGraph({ scope, includeBridges })),
            );
            return;
          }
          if (req.method === 'GET' && pathname === '/neighborhood') {
            const uri = url.searchParams.get('uri');
            if (!uri) {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: 'uri is required' }));
              return;
            }
            const scope = parseScope(url.searchParams.get('scope'));
            const includeBridges = url.searchParams.get('includeBridges') === 'true';
            const depth = Number(url.searchParams.get('depth') ?? '1');
            res.end(
              JSON.stringify(await port.getNeighborhood(uri, { scope, includeBridges, depth })),
            );
            return;
          }
          if (req.method === 'GET' && pathname === '/saved-queries') {
            res.end(JSON.stringify(await port.listSavedQueries()));
            return;
          }
          if (req.method === 'GET' && pathname === '/logs') {
            const limit = Number(url.searchParams.get('limit') ?? '50');
            res.end(JSON.stringify(await port.getAgentQueryLog(limit)));
            return;
          }
          if (req.method === 'POST' && pathname === '/run-saved') {
            const body = await readJsonBody(req);
            const id = String(body.id ?? '');
            const params = (body.params as Record<string, string> | undefined) ?? {};
            const actor = (body.actor as QueryActor | undefined) ?? {
              id: 'dev-workbench',
              kind: 'human',
            };
            const scope = parseScope(typeof body.scope === 'string' ? body.scope : null);
            res.end(JSON.stringify(await port.runSavedQuery(id, params, actor, scope)));
            return;
          }
          if (req.method === 'POST' && pathname === '/run-raw') {
            const body = await readJsonBody(req);
            const sparql = String(body.sparql ?? '');
            const actor = (body.actor as QueryActor | undefined) ?? {
              id: 'dev-workbench',
              kind: 'human',
            };
            const scope = parseScope(typeof body.scope === 'string' ? body.scope : null);
            res.end(JSON.stringify(await port.runRawQuery(sparql, actor, scope)));
            return;
          }
          next();
        } catch (err) {
          res.statusCode = 400;
          res.end(
            JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
          );
        }
      });
    },
  };
}
