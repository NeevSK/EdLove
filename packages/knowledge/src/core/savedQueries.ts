import type { SavedQuery } from './knowledge.schema.js';

export const BUILTIN_SAVED_QUERIES: SavedQuery[] = [
  {
    id: 'ontology-classes',
    name: 'All Ontology Classes & Definitions',
    description: 'Lists OWL classes loaded from LinkML ontologies with labels and SKOS definitions.',
    tags: ['schema', 'ontology'],
    params: [
      {
        name: 'filter',
        label: 'Label contains',
        description: 'Optional case-insensitive substring filter',
        required: false,
        defaultValue: '',
      },
    ],
    sparql: `PREFIX owl: <http://www.w3.org/2002/07/owl#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>

SELECT DISTINCT ?class ?label ?definition WHERE {
  ?class a owl:Class .
  OPTIONAL { ?class rdfs:label ?label . }
  OPTIONAL { ?class skos:definition ?definition . }
  FILTER(!isBlank(?class))
  FILTER(CONTAINS(LCASE(COALESCE(STR(?label), STR(?class))), LCASE({{filter}})))
}
ORDER BY ?label
LIMIT 150`,
  },
  {
    id: 'search-entities',
    name: 'Search Entities by Keyword',
    description: 'Finds classes or instances whose label, URI, or description matches a keyword.',
    tags: ['explore', 'search'],
    params: [
      {
        name: 'keyword',
        label: 'Keyword',
        description: 'Text to match across labels and definitions',
        required: true,
        defaultValue: 'Bond',
      },
    ],
    sparql: `PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>

SELECT DISTINCT ?entity ?type ?label ?definition WHERE {
  ?entity a ?type .
  OPTIONAL { ?entity rdfs:label ?label . }
  OPTIONAL { ?entity skos:definition ?definition . }
  FILTER(!isBlank(?entity))
  FILTER(
    CONTAINS(LCASE(STR(?entity)), LCASE({{keyword}})) ||
    CONTAINS(LCASE(COALESCE(STR(?label), "")), LCASE({{keyword}})) ||
    CONTAINS(LCASE(COALESCE(STR(?definition), "")), LCASE({{keyword}}))
  )
}
ORDER BY ?label
LIMIT 100`,
  },
  {
    id: 'bond-and-roles',
    name: 'Bond Archetypes & Role Capacities',
    description: 'Inspects all BondArchetype and RoleCapacity instances and their descriptions.',
    tags: ['edlove-reality', 'bonds'],
    params: [],
    sparql: `PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>

SELECT DISTINCT ?entity ?type ?label ?definition WHERE {
  ?entity a ?type .
  OPTIONAL { ?entity rdfs:label ?label . }
  OPTIONAL { ?entity skos:definition ?definition . }
  FILTER(CONTAINS(STR(?type), "Bond") || CONTAINS(STR(?type), "RoleCapacity"))
}
ORDER BY ?type ?label
LIMIT 100`,
  },
  {
    id: 'world-laws',
    name: 'World Laws & Non-Negotiable Invariants',
    description: 'Lists WorldLaw instances and their normative definitions.',
    tags: ['edlove-reality', 'governance'],
    params: [],
    sparql: `PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>

SELECT DISTINCT ?law ?label ?definition WHERE {
  ?law a ?type .
  OPTIONAL { ?law rdfs:label ?label . }
  OPTIONAL { ?law skos:definition ?definition . }
  FILTER(CONTAINS(STR(?type), "WorldLaw") || CONTAINS(STR(?law), "law-"))
}
ORDER BY ?label
LIMIT 100`,
  },
];

export function escapeSparqlStringLiteral(value: string): string {
  const escaped = value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n');
  return `"${escaped}"`;
}

export function renderSavedQuerySparql(
  query: SavedQuery,
  params: Record<string, string> = {},
): string {
  let rendered = query.sparql;
  for (const paramDef of query.params) {
    const raw = params[paramDef.name] ?? paramDef.defaultValue ?? '';
    if (paramDef.required && !raw.trim()) {
      throw new Error(`Missing required query parameter "${paramDef.name}" for "${query.id}".`);
    }
    const literal = escapeSparqlStringLiteral(raw);
    rendered = rendered.replaceAll(`{{${paramDef.name}}}`, literal);
  }
  return rendered;
}
