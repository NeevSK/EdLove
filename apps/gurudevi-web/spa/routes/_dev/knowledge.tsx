import type {
  AgentQueryLogEntry,
  ArchitectureInventory,
  KnowledgeCapacityId,
  KnowledgeGraphPort,
  ListInstancesFilter,
  NeighborhoodGraph,
  NeighborhoodOptions,
  OntologyClassSummary,
  OntologyDescriptor,
  OntologyNode,
  OntologyScope,
  QueryActor,
  QueryResult,
  SavedQuery,
} from '@repo/knowledge/core';
import { KnowledgeWorkbench } from '@repo/knowledge/ui';
import { createFileRoute } from '@tanstack/react-router';
import { useMemo } from 'react';

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error ?? `Request failed (${res.status})`);
  }
  return data;
}

function createDevKnowledgeHttpPort(): KnowledgeGraphPort {
  return {
    listOntologies: () => fetchJson<OntologyDescriptor[]>('/api/knowledge/ontologies'),
    getArchitectureInventory: () =>
      fetchJson<ArchitectureInventory>('/api/knowledge/architecture'),
    listClasses: (scope: OntologyScope = 'edlove-reality') =>
      fetchJson<OntologyClassSummary[]>(`/api/knowledge/classes?scope=${encodeURIComponent(scope)}`),
    listInstances: (filter?: ListInstancesFilter) => {
      const qs = new URLSearchParams();
      if (filter?.scope) qs.set('scope', filter.scope);
      if (filter?.classUri) qs.set('classUri', filter.classUri);
      if (filter?.search) qs.set('search', filter.search);
      if (filter?.limit) qs.set('limit', String(filter.limit));
      return fetchJson<OntologyNode[]>(`/api/knowledge/instances?${qs.toString()}`);
    },
    getOverviewGraph: (options?: NeighborhoodOptions) => {
      const qs = new URLSearchParams({
        scope: options?.scope ?? 'edlove-reality',
        includeBridges: String(Boolean(options?.includeBridges)),
      });
      return fetchJson<NeighborhoodGraph>(`/api/knowledge/overview?${qs.toString()}`);
    },
    getNeighborhood: (uri: string, options?: NeighborhoodOptions) => {
      const qs = new URLSearchParams({
        uri,
        depth: String(options?.depth ?? 1),
        scope: options?.scope ?? 'edlove-reality',
        includeBridges: String(Boolean(options?.includeBridges)),
      });
      return fetchJson<NeighborhoodGraph>(`/api/knowledge/neighborhood?${qs.toString()}`);
    },
    listSavedQueries: () => fetchJson<SavedQuery[]>('/api/knowledge/saved-queries'),
    getAgentQueryLog: (limit = 50) =>
      fetchJson<AgentQueryLogEntry[]>(`/api/knowledge/logs?limit=${limit}`),
    runSavedQuery: (
      id: string,
      params?: Record<string, string>,
      actor?: QueryActor,
      scope: OntologyScope = 'edlove-reality',
    ) =>
      fetchJson<QueryResult>('/api/knowledge/run-saved', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, params, actor, scope }),
      }),
    runRawQuery: (
      sparql: string,
      actor?: QueryActor,
      scope: OntologyScope = 'edlove-reality',
    ) =>
      fetchJson<QueryResult>('/api/knowledge/run-raw', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sparql, actor, scope }),
      }),
  };
}

export const Route = createFileRoute('/_dev/knowledge')({
  head: () => ({ meta: [{ title: 'EdLove Knowledge | Gurudevi' }] }),
  validateSearch: (search: Record<string, unknown>) => ({
    capacity:
      search.capacity === 'steward' ||
      search.capacity === 'researcher' ||
      search.capacity === 'architect'
        ? (search.capacity as KnowledgeCapacityId)
        : undefined,
    journey: typeof search.journey === 'string' ? search.journey : undefined,
  }),
  component: KnowledgeDevScreen,
});

function KnowledgeDevScreen() {
  const port = useMemo(() => createDevKnowledgeHttpPort(), []);
  const { capacity, journey } = Route.useSearch();
  const navigate = Route.useNavigate();

  return (
    <div style={{ width: '100vw', height: '100vh', overflow: 'hidden' }}>
      <KnowledgeWorkbench
        port={port}
        initialCapacity={capacity}
        initialJourneyId={journey}
        onStateChange={(next) => {
          void navigate({
            search: { capacity: next.capacity, journey: next.journeyId },
            replace: true,
          });
        }}
      />
    </div>
  );
}
