import * as oxigraph from 'oxigraph';
import { parse as parseYaml } from 'yaml';
import type {
  AgentQueryLogEntry,
  ArchitectureInventory,
  GraphEdge,
  KnowledgeGraphPort,
  ListInstancesFilter,
  NeighborhoodGraph,
  NeighborhoodOptions,
  OntologyClassSummary,
  OntologyDescriptor,
  OntologyLevel,
  OntologyNode,
  OntologyPropertyValue,
  OntologyScope,
  QueryActor,
  QueryResult,
  SavedQuery,
} from '../core/index.js';
import { BUILTIN_SAVED_QUERIES, renderSavedQuerySparql } from '../core/index.js';

const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const RDFS_LABEL = 'http://www.w3.org/2000/01/rdf-schema#label';
const SKOS_DEF = 'http://www.w3.org/2004/02/skos/core#definition';

export const ONTOLOGY_GRAPH_URIS = {
  'edlove-reality': 'urn:gurudevi:graph:edlove-reality',
  gurudevi: 'urn:gurudevi:graph:gurudevi',
  deps: 'urn:gurudevi:graph:deps',
  bridges: 'urn:gurudevi:graph:bridges',
} as const;

const ONTOLOGY_META: Array<{ id: Exclude<OntologyScope, 'all'>; label: string; description: string }> = [
  {
    id: 'edlove-reality',
    label: 'EdLove Reality',
    description: 'Persons, Bonds, RoleCapacities, WorldLaws, CausalLinks, and VSM InformationFlows.',
  },
  {
    id: 'gurudevi',
    label: 'Gurudevi System',
    description: 'Monorepo apps, packages, capabilities, and software system boundaries.',
  },
  {
    id: 'deps',
    label: 'Dependencies',
    description: 'Supply-chain npm/ecosystem dependencies and deprecation terrain.',
  },
];

export interface QueryLogSink {
  append(entry: AgentQueryLogEntry): Promise<void> | void;
  list(limit?: number): Promise<AgentQueryLogEntry[]> | AgentQueryLogEntry[];
}

export class InMemoryQueryLogSink implements QueryLogSink {
  private entries: AgentQueryLogEntry[] = [];

  append(entry: AgentQueryLogEntry): void {
    this.entries.unshift(entry);
    if (this.entries.length > 500) {
      this.entries.length = 500;
    }
  }

  list(limit = 50): AgentQueryLogEntry[] {
    return this.entries.slice(0, limit);
  }
}

function shortLabel(uri: string): string {
  const hashIdx = uri.lastIndexOf('#');
  const slashIdx = uri.lastIndexOf('/');
  const idx = Math.max(hashIdx, slashIdx);
  const raw = idx >= 0 && idx < uri.length - 1 ? uri.slice(idx + 1) : uri;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function classifyOntologyLevel(typeUris: string[], uri: string): OntologyLevel {
  const typeStr = typeUris.join(' ').toLowerCase();
  const joined = `${typeStr} ${uri}`.toLowerCase();
  if (uri.includes('/deps/')) {
    if (typeStr.includes('runtime')) return 'paradigm-laws'; // L0: Runtimes
    if (typeStr.includes('app')) return 'core-entities'; // L1: Apps & Surfaces
    if (typeStr.includes('package')) return 'flows-dynamics'; // L2: Workspace Packages
    if (typeStr.includes('dependency')) return 'engines-norms'; // L3: External Dependencies
    if (joined.includes('runtime')) return 'paradigm-laws';
    if (joined.includes('@repo/')) return 'flows-dynamics';
    return 'engines-norms';
  }
  if (
    joined.includes('paradigm') ||
    joined.includes('systemgoal') ||
    joined.includes('worldlaw') ||
    joined.includes('law-') ||
    joined.includes('boundary') ||
    joined.includes('invariant') ||
    joined.includes('principle') ||
    joined.includes('runtime')
  ) {
    return 'paradigm-laws';
  }
  if (
    joined.includes('person') ||
    joined.includes('bond') ||
    joined.includes('rolecapacity') ||
    joined.includes('organization') ||
    joined.includes('endeavor') ||
    joined.includes('resource') ||
    joined.includes('app') ||
    joined.includes('surface') ||
    joined.includes('channel')
  ) {
    return 'core-entities';
  }
  if (
    joined.includes('flow') ||
    joined.includes('causallink') ||
    joined.includes('exchange') ||
    joined.includes('temporal') ||
    joined.includes('spatial') ||
    joined.includes('package') ||
    joined.includes('domain') ||
    joined.includes('module')
  ) {
    return 'flows-dynamics';
  }
  if (
    joined.includes('knowledgesystem') ||
    joined.includes('normative') ||
    joined.includes('trust') ||
    joined.includes('capability') ||
    joined.includes('engine') ||
    joined.includes('driver') ||
    joined.includes('mcp') ||
    joined.includes('service') ||
    joined.includes('tool')
  ) {
    return 'engines-norms';
  }
  return 'system-other';
}

function assertReadOnlySparql(sparql: string): void {
  const normalized = sparql
    .replace(/#.*$/gm, '')
    .trim()
    .toUpperCase();
  const forbidden = ['INSERT', 'DELETE', 'LOAD', 'CLEAR', 'CREATE', 'DROP', 'COPY', 'MOVE', 'ADD'];
  for (const kw of forbidden) {
    if (new RegExp(`(^|\\s)${kw}(\\s|\\{)`).test(normalized)) {
      throw new Error(`Read-only SPARQL guard rejected keyword "${kw}".`);
    }
  }
}

function toCamelClassName(collectionKey: string): string {
  const singular = collectionKey.endsWith('ies')
    ? `${collectionKey.slice(0, -3)}y`
    : collectionKey.endsWith('s')
      ? collectionKey.slice(0, -1)
      : collectionKey;
  return singular.charAt(0).toUpperCase() + singular.slice(1);
}

export class OxigraphKnowledgeAdapter implements KnowledgeGraphPort {
  private readonly store = new oxigraph.Store();
  private readonly savedQueries: SavedQuery[];
  private readonly logSink: QueryLogSink;
  private architectureInventory: ArchitectureInventory = {
    runtimes: [],
    layers: [],
    apps: [],
    packages: [],
    dependencies: [],
  };

  constructor(options?: { savedQueries?: SavedQuery[]; logSink?: QueryLogSink }) {
    this.savedQueries = options?.savedQueries ?? BUILTIN_SAVED_QUERIES;
    this.logSink = options?.logSink ?? new InMemoryQueryLogSink();
  }

  get tripleCount(): number {
    return this.store.size;
  }

  private resolveDefaultGraphs(scope: OntologyScope = 'edlove-reality', includeBridges = false): oxigraph.NamedNode[] {
    const uris: string[] =
      scope === 'all'
        ? [
            ONTOLOGY_GRAPH_URIS['edlove-reality'],
            ONTOLOGY_GRAPH_URIS.gurudevi,
            ONTOLOGY_GRAPH_URIS.deps,
          ]
        : [ONTOLOGY_GRAPH_URIS[scope]];
    if (includeBridges || scope === 'all') {
      uris.push(ONTOLOGY_GRAPH_URIS.bridges);
    }
    return uris.map((u) => oxigraph.namedNode(u));
  }

  loadTurtle(turtle: string, options?: { graphUri?: string; baseIri?: string }): void {
    this.store.load(turtle, {
      format: 'text/turtle',
      base_iri: options?.baseIri,
      to_graph_name: options?.graphUri ? oxigraph.namedNode(options.graphUri) : undefined,
      unchecked: true,
    });
  }

  addBridge(subjectUri: string, predicateUri: string, objectUri: string): void {
    this.store.add(
      oxigraph.quad(
        oxigraph.namedNode(subjectUri),
        oxigraph.namedNode(predicateUri),
        oxigraph.namedNode(objectUri),
        oxigraph.namedNode(ONTOLOGY_GRAPH_URIS.bridges),
      ),
    );
  }

  loadYamlInstances(
    yamlText: string,
    options: { baseUri: string; graphUri?: string },
  ): number {
    const parsed = parseYaml(yamlText);
    if (!parsed || typeof parsed !== 'object') return 0;

    const graph = options.graphUri ? oxigraph.namedNode(options.graphUri) : undefined;
    const base = options.baseUri.endsWith('/') ? options.baseUri : `${options.baseUri}/`;
    let added = 0;

    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(value)) continue;
      const className = toCamelClassName(key);
      const classNode = oxigraph.namedNode(`${base}${className}`);

      for (const item of value) {
        if (!item || typeof item !== 'object') continue;
        const record = item as Record<string, unknown>;
        const rawId = typeof record.id === 'string' ? record.id : undefined;
        if (!rawId) continue;

        const subject = oxigraph.namedNode(`${base}instance/${encodeURIComponent(rawId)}`);
        this.store.add(oxigraph.quad(subject, oxigraph.namedNode(RDF_TYPE), classNode, graph));
        this.store.add(
          oxigraph.quad(
            subject,
            oxigraph.namedNode(RDFS_LABEL),
            oxigraph.literal(typeof record.name === 'string' ? record.name : rawId),
            graph,
          ),
        );
        added += 2;

        if (typeof record.description === 'string' && record.description.trim()) {
          this.store.add(
            oxigraph.quad(
              subject,
              oxigraph.namedNode(SKOS_DEF),
              oxigraph.literal(record.description.trim()),
              graph,
            ),
          );
          added += 1;
        }

        for (const [propKey, propVal] of Object.entries(record)) {
          if (propKey === 'id' || propKey === 'name' || propKey === 'description') continue;
          if (propVal === null || propVal === undefined) continue;
          const pred = oxigraph.namedNode(`${base}${propKey}`);

          const values = Array.isArray(propVal) ? propVal : [propVal];
          for (const v of values) {
            if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
              const str = String(v);
              const obj =
                typeof v === 'string' && /^[a-z]+-[a-z0-9-]+$/i.test(str)
                  ? oxigraph.namedNode(`${base}instance/${encodeURIComponent(str)}`)
                  : oxigraph.literal(str);
              this.store.add(oxigraph.quad(subject, pred, obj, graph));
              added += 1;
            }
          }
        }
      }
    }
    return added;
  }

  setArchitectureInventory(inventory: ArchitectureInventory): void {
    this.architectureInventory = inventory;
  }

  async getArchitectureInventory(): Promise<ArchitectureInventory> {
    return this.architectureInventory;
  }

  async listOntologies(): Promise<OntologyDescriptor[]> {
    return ONTOLOGY_META.map((meta) => {
      const graphUri = ONTOLOGY_GRAPH_URIS[meta.id];
      const count = this.store.match(null, null, null, oxigraph.namedNode(graphUri)).length;
      return {
        id: meta.id,
        label: meta.label,
        description: meta.description,
        graphUri,
        tripleCount: count,
      };
    });
  }

  async listClasses(scope: OntologyScope = 'edlove-reality'): Promise<OntologyClassSummary[]> {
    const sparql = `
PREFIX owl: <http://www.w3.org/2002/07/owl#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>

SELECT ?class ?label ?definition (COUNT(DISTINCT ?inst) AS ?count) WHERE {
  {
    ?class a owl:Class .
  } UNION {
    ?inst a ?class .
  }
  FILTER(!isBlank(?class))
  OPTIONAL { ?class rdfs:label ?label . }
  OPTIONAL { ?class skos:definition ?definition . }
  OPTIONAL { ?inst a ?class . FILTER(!isBlank(?inst)) }
}
GROUP BY ?class ?label ?definition
ORDER BY ?label ?class
`;
    const bindings = this.store.query(sparql, {
      default_graph: this.resolveDefaultGraphs(scope, false),
    }) as Map<string, oxigraph.Term>[];

    const byUri = new Map<string, OntologyClassSummary>();
    for (const row of bindings) {
      const uri = row.get('class')?.value;
      if (!uri) continue;
      const existing = byUri.get(uri);
      const count = Number.parseInt(row.get('count')?.value ?? '0', 10) || 0;
      if (!existing) {
        byUri.set(uri, {
          uri,
          label: row.get('label')?.value || shortLabel(uri),
          definition: row.get('definition')?.value,
          parentUris: [],
          instanceCount: count,
          sourceGraph: scope,
        });
      } else {
        existing.instanceCount = Math.max(existing.instanceCount, count);
      }
    }
    return Array.from(byUri.values()).sort((a, b) => a.label.localeCompare(b.label));
  }

  async listInstances(filter?: ListInstancesFilter): Promise<OntologyNode[]> {
    const scope = filter?.scope ?? 'edlove-reality';
    const limit = filter?.limit ?? 100;
    const sparqlLimit = filter?.search?.trim() ? 500 : Math.min(Math.max(limit, 1), 500);
    const classClause = filter?.classUri ? `?s a <${filter.classUri}> .` : '?s a ?type .';
    const sparql = `
PREFIX owl: <http://www.w3.org/2002/07/owl#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>

SELECT DISTINCT ?s ?label ?definition WHERE {
  ${classClause}
  FILTER(!isBlank(?s))
  FILTER NOT EXISTS { ?s a owl:DatatypeProperty }
  FILTER NOT EXISTS { ?s a owl:ObjectProperty }
  FILTER NOT EXISTS { ?s a owl:AnnotationProperty }
  FILTER NOT EXISTS { ?s a owl:Ontology }
  ${filter?.classUri ? '' : 'FILTER NOT EXISTS { ?s a owl:Class }'}
  OPTIONAL { ?s rdfs:label ?label . }
  OPTIONAL { ?s skos:definition ?definition . }
}
ORDER BY ?label ?s
LIMIT ${sparqlLimit}
`;
    const graphs = this.resolveDefaultGraphs(scope, false);
    const bindings = this.store.query(sparql, {
      default_graph: graphs,
    }) as Map<string, oxigraph.Term>[];

    const search = filter?.search?.trim().toLowerCase();
    const nodes: OntologyNode[] = [];

    for (const row of bindings) {
      const uri = row.get('s')?.value;
      if (!uri) continue;
      const label = row.get('label')?.value || shortLabel(uri);
      const definition = row.get('definition')?.value;

      if (
        search &&
        !label.toLowerCase().includes(search) &&
        !uri.toLowerCase().includes(search) &&
        !(definition?.toLowerCase().includes(search) ?? false)
      ) {
        continue;
      }

      nodes.push(this.readNode(uri, graphs, label, definition, scope));
    }
    return nodes;
  }

  async getOverviewGraph(options?: NeighborhoodOptions): Promise<NeighborhoodGraph> {
    const scope = options?.scope ?? 'edlove-reality';
    const includeBridges = options?.includeBridges ?? false;
    const graphs = this.resolveDefaultGraphs(scope, includeBridges);

    const sparql = `
PREFIX owl: <http://www.w3.org/2002/07/owl#>
SELECT ?s ?p ?o WHERE {
  ?s ?p ?o .
  FILTER(!isBlank(?s) && !isBlank(?o))
  FILTER(isIRI(?o))
  FILTER(?p != <${RDF_TYPE}>)
  FILTER NOT EXISTS { ?s a owl:Class }
  FILTER NOT EXISTS { ?s a owl:DatatypeProperty }
  FILTER NOT EXISTS { ?s a owl:ObjectProperty }
  FILTER NOT EXISTS { ?s a owl:Ontology }
}
LIMIT 120
`;
    const bindings = this.store.query(sparql, {
      default_graph: graphs,
    }) as Map<string, oxigraph.Term>[];

    const nodeUris = new Set<string>();
    const edges: GraphEdge[] = [];
    for (const row of bindings) {
      const s = row.get('s')?.value;
      const p = row.get('p')?.value;
      const o = row.get('o')?.value;
      if (!s || !p || !o) continue;
      if (nodeUris.size < 45 || (nodeUris.has(s) && nodeUris.has(o))) {
        nodeUris.add(s);
        nodeUris.add(o);
        edges.push({
          sourceUri: s,
          predicateUri: p,
          predicateLabel: shortLabel(p),
          targetUri: o,
        });
      }
    }

    if (nodeUris.size === 0) {
      const fallback = await this.listInstances({ scope, limit: 25 });
      return {
        centerUri: fallback[0]?.uri ?? '',
        nodes: fallback,
        edges: [],
      };
    }

    const nodes = Array.from(nodeUris).map((uri) =>
      this.readNode(uri, graphs, undefined, undefined, scope),
    );
    return {
      centerUri: nodes[0]?.uri ?? '',
      nodes,
      edges,
    };
  }

  async getNeighborhood(uri: string, options?: NeighborhoodOptions): Promise<NeighborhoodGraph> {
    const scope = options?.scope ?? 'edlove-reality';
    const includeBridges = options?.includeBridges ?? false;
    const graphs = this.resolveDefaultGraphs(scope, includeBridges);

    const visited = new Set<string>([uri]);
    const edges: GraphEdge[] = [];
    const frontier = [uri];
    const maxDepth = Math.min(Math.max(options?.depth ?? 1, 1), 2);

    for (let d = 0; d < maxDepth; d++) {
      const nextFrontier: string[] = [];
      for (const current of frontier) {
        const currentNode = oxigraph.namedNode(current);
        for (const g of graphs) {
          const outgoing = this.store.match(currentNode, null, null, g);
          for (const q of outgoing) {
            if (q.object.termType === 'NamedNode' && q.predicate.value !== RDF_TYPE) {
              edges.push({
                sourceUri: current,
                predicateUri: q.predicate.value,
                predicateLabel: shortLabel(q.predicate.value),
                targetUri: q.object.value,
              });
              if (!visited.has(q.object.value) && visited.size < 45) {
                visited.add(q.object.value);
                nextFrontier.push(q.object.value);
              }
            }
          }
          const incoming = this.store.match(null, null, currentNode, g);
          for (const q of incoming) {
            if (q.subject.termType === 'NamedNode' && q.predicate.value !== RDF_TYPE) {
              edges.push({
                sourceUri: q.subject.value,
                predicateUri: q.predicate.value,
                predicateLabel: shortLabel(q.predicate.value),
                targetUri: current,
              });
              if (!visited.has(q.subject.value) && visited.size < 45) {
                visited.add(q.subject.value);
                nextFrontier.push(q.subject.value);
              }
            }
          }
        }
      }
      frontier.splice(0, frontier.length, ...nextFrontier);
    }

    const nodes = Array.from(visited).map((nodeUri) =>
      this.readNode(nodeUri, graphs, undefined, undefined, scope),
    );
    return { centerUri: uri, nodes, edges };
  }

  async runRawQuery(
    sparql: string,
    actor: QueryActor = { id: 'local-user', kind: 'human' },
    scope: OntologyScope = 'edlove-reality',
  ): Promise<QueryResult> {
    return this.executeAndLog(sparql, actor, scope);
  }

  async listSavedQueries(): Promise<SavedQuery[]> {
    return this.savedQueries;
  }

  async runSavedQuery(
    id: string,
    params: Record<string, string> = {},
    actor: QueryActor = { id: 'local-user', kind: 'human' },
    scope: OntologyScope = 'edlove-reality',
  ): Promise<QueryResult> {
    const query = this.savedQueries.find((q) => q.id === id);
    if (!query) {
      throw new Error(`Saved query "${id}" not found.`);
    }
    const rendered = renderSavedQuerySparql(query, params);
    return this.executeAndLog(rendered, actor, scope, id, params);
  }

  async getAgentQueryLog(limit = 50): Promise<AgentQueryLogEntry[]> {
    return await this.logSink.list(limit);
  }

  private async executeAndLog(
    sparql: string,
    actor: QueryActor,
    scope: OntologyScope,
    savedQueryId?: string,
    params?: Record<string, string>,
  ): Promise<QueryResult> {
    const start = performance.now();
    try {
      assertReadOnlySparql(sparql);
      const raw = this.store.query(sparql, {
        default_graph: this.resolveDefaultGraphs(scope, false),
      });
      const durationMs = Math.round((performance.now() - start) * 100) / 100;

      if (typeof raw === 'boolean') {
        await this.logSink.append({
          id: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          actor,
          savedQueryId,
          sparql,
          params,
          rowCount: 1,
          durationMs,
          status: 'ok',
        });
        return { columns: ['result'], rows: [], booleanResult: raw, durationMs, savedQueryId };
      }

      if (Array.isArray(raw)) {
        const rows: Record<string, string>[] = [];
        const colSet = new Set<string>();
        for (const item of raw) {
          if (item instanceof Map) {
            const record: Record<string, string> = {};
            for (const [k, term] of item.entries()) {
              colSet.add(k);
              record[k] = term.value;
            }
            rows.push(record);
          }
        }
        const result: QueryResult = {
          columns: Array.from(colSet),
          rows,
          durationMs,
          savedQueryId,
        };
        await this.logSink.append({
          id: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          actor,
          savedQueryId,
          sparql,
          params,
          rowCount: rows.length,
          durationMs,
          status: 'ok',
        });
        return result;
      }

      return { columns: [], rows: [], durationMs, savedQueryId };
    } catch (err) {
      const durationMs = Math.round((performance.now() - start) * 100) / 100;
      const errorMessage = err instanceof Error ? err.message : String(err);
      await this.logSink.append({
        id: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        actor,
        savedQueryId,
        sparql,
        params,
        rowCount: 0,
        durationMs,
        status: 'error',
        errorMessage,
      });
      throw err;
    }
  }

  private readNode(
    uri: string,
    graphs: oxigraph.NamedNode[],
    knownLabel?: string,
    knownDef?: string,
    ontologyId?: OntologyScope,
  ): OntologyNode {
    const subject = oxigraph.namedNode(uri);
    const typeUris: string[] = [];
    const properties: OntologyPropertyValue[] = [];
    let label = knownLabel;
    let definition = knownDef;

    for (const g of graphs) {
      const quads = this.store.match(subject, null, null, g);
      for (const q of quads) {
        if (q.predicate.value === RDF_TYPE && q.object.termType === 'NamedNode') {
          if (!typeUris.includes(q.object.value)) typeUris.push(q.object.value);
          continue;
        }
        if (q.predicate.value === RDFS_LABEL && !label) {
          label = q.object.value;
          continue;
        }
        if (q.predicate.value === SKOS_DEF && !definition) {
          definition = q.object.value;
          continue;
        }
        properties.push({
          predicateUri: q.predicate.value,
          predicateLabel: shortLabel(q.predicate.value),
          value: q.object.value,
          isUri: q.object.termType === 'NamedNode',
        });
      }
    }

    return {
      uri,
      label: label || shortLabel(uri),
      typeUris,
      definition,
      ontologyId,
      level: classifyOntologyLevel(typeUris, uri),
      properties,
    };
  }
}
