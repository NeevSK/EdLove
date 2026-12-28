import type {
  AgentQueryLogEntry,
  ArchitectureInventory,
  NeighborhoodGraph,
  OntologyClassSummary,
  OntologyDescriptor,
  OntologyNode,
  OntologyScope,
  QueryActor,
  QueryResult,
  SavedQuery,
} from './knowledge.schema.js';

export interface ListInstancesFilter {
  scope?: OntologyScope;
  classUri?: string;
  search?: string;
  limit?: number;
}

export interface NeighborhoodOptions {
  scope?: OntologyScope;
  includeBridges?: boolean;
  depth?: number;
  asOf?: string;
}

/**
 * Reversible hexagonal port for querying the ontology & knowledge graph.
 * Implementations may back this with in-process Oxigraph WASM, an external
 * SPARQL endpoint, Apache Jena, Neo4j, or Postgres without changing UI/MCP callers.
 */
export interface KnowledgeGraphPort {
  listOntologies(): Promise<OntologyDescriptor[]>;
  getArchitectureInventory?(): Promise<ArchitectureInventory>;
  listClasses(scope?: OntologyScope): Promise<OntologyClassSummary[]>;
  listInstances(filter?: ListInstancesFilter): Promise<OntologyNode[]>;
  getOverviewGraph(options?: NeighborhoodOptions): Promise<NeighborhoodGraph>;
  getNeighborhood(uri: string, options?: NeighborhoodOptions): Promise<NeighborhoodGraph>;
  runRawQuery(sparql: string, actor?: QueryActor, scope?: OntologyScope): Promise<QueryResult>;
  listSavedQueries(): Promise<SavedQuery[]>;
  runSavedQuery(
    id: string,
    params?: Record<string, string>,
    actor?: QueryActor,
    scope?: OntologyScope,
  ): Promise<QueryResult>;
  getAgentQueryLog(limit?: number): Promise<AgentQueryLogEntry[]>;
}
