import { z } from 'zod';

export const OntologyScopeSchema = z.enum(['edlove-reality', 'gurudevi', 'deps', 'all']);
export type OntologyScope = z.infer<typeof OntologyScopeSchema>;

export const OntologyDescriptorSchema = z.object({
  id: OntologyScopeSchema,
  label: z.string(),
  description: z.string(),
  graphUri: z.string(),
  tripleCount: z.number().int().nonnegative(),
});
export type OntologyDescriptor = z.infer<typeof OntologyDescriptorSchema>;

export const QueryActorSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['human', 'agent', 'system']),
});
export type QueryActor = z.infer<typeof QueryActorSchema>;

export const OntologyClassSummarySchema = z.object({
  uri: z.string(),
  label: z.string(),
  definition: z.string().optional(),
  parentUris: z.array(z.string()),
  instanceCount: z.number().int().nonnegative(),
  sourceGraph: z.string().optional(),
});
export type OntologyClassSummary = z.infer<typeof OntologyClassSummarySchema>;

export const OntologyPropertyValueSchema = z.object({
  predicateUri: z.string(),
  predicateLabel: z.string(),
  value: z.string(),
  isUri: z.boolean(),
});
export type OntologyPropertyValue = z.infer<typeof OntologyPropertyValueSchema>;

export const OntologyLevelSchema = z.enum([
  'paradigm-laws',
  'core-entities',
  'flows-dynamics',
  'engines-norms',
  'system-other',
]);
export type OntologyLevel = z.infer<typeof OntologyLevelSchema>;

export const OntologyNodeSchema = z.object({
  uri: z.string(),
  label: z.string(),
  typeUris: z.array(z.string()),
  definition: z.string().optional(),
  ontologyId: OntologyScopeSchema.optional(),
  level: OntologyLevelSchema.optional(),
  properties: z.array(OntologyPropertyValueSchema),
  ownerKind: z.enum(['Person', 'Institution', 'Shared', 'Public', 'Operational']).optional(),
  validFrom: z.string().optional(),
  validTo: z.string().optional(),
});
export type OntologyNode = z.infer<typeof OntologyNodeSchema>;

export const GraphEdgeSchema = z.object({
  sourceUri: z.string(),
  predicateUri: z.string(),
  predicateLabel: z.string(),
  targetUri: z.string(),
});
export type GraphEdge = z.infer<typeof GraphEdgeSchema>;

export const NeighborhoodGraphSchema = z.object({
  centerUri: z.string(),
  nodes: z.array(OntologyNodeSchema),
  edges: z.array(GraphEdgeSchema),
});
export type NeighborhoodGraph = z.infer<typeof NeighborhoodGraphSchema>;

export const SavedQueryParamSchema = z.object({
  name: z.string(),
  label: z.string(),
  description: z.string().optional(),
  required: z.boolean().default(false),
  defaultValue: z.string().optional(),
});
export type SavedQueryParam = z.infer<typeof SavedQueryParamSchema>;

export const SavedQuerySchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  sparql: z.string(),
  params: z.array(SavedQueryParamSchema),
  tags: z.array(z.string()),
});
export type SavedQuery = z.infer<typeof SavedQuerySchema>;

export const QueryResultSchema = z.object({
  columns: z.array(z.string()),
  rows: z.array(z.record(z.string(), z.string())),
  booleanResult: z.boolean().optional(),
  durationMs: z.number().nonnegative(),
  savedQueryId: z.string().optional(),
});
export type QueryResult = z.infer<typeof QueryResultSchema>;

export const AgentQueryLogEntrySchema = z.object({
  id: z.string(),
  timestamp: z.string(),
  actor: QueryActorSchema,
  savedQueryId: z.string().optional(),
  sparql: z.string(),
  params: z.record(z.string(), z.string()).optional(),
  rowCount: z.number().int().nonnegative(),
  durationMs: z.number().nonnegative(),
  status: z.enum(['ok', 'error']),
  errorMessage: z.string().optional(),
});
export type AgentQueryLogEntry = z.infer<typeof AgentQueryLogEntrySchema>;

export const ArchRuntimeSchema = z.object({
  id: z.string(),
  kind: z.string(),
  description: z.string().optional(),
  appIds: z.array(z.string()),
  forbiddenRoles: z.array(z.string()),
});
export type ArchRuntime = z.infer<typeof ArchRuntimeSchema>;

export const ArchLayerSchema = z.object({
  id: z.string(),
  kind: z.string(),
  plane: z.string().optional(),
  description: z.string().optional(),
  allowedDependencies: z.array(z.string()),
});
export type ArchLayer = z.infer<typeof ArchLayerSchema>;

export const ArchPackageSchema = z.object({
  id: z.string(),
  path: z.string(),
  layer: z.string(),
  lifecycleStatus: z.string().optional(),
  targetRuntimes: z.array(z.string()),
  dependsOn: z.array(z.string()),
  forbiddenNpmDeps: z.array(z.string()),
});
export type ArchPackage = z.infer<typeof ArchPackageSchema>;

export const ArchAppSchema = z.object({
  id: z.string(),
  path: z.string(),
  layer: z.string(),
  lifecycleStatus: z.string().optional(),
  targetRuntimes: z.array(z.string()),
  framework: z.string().optional(),
  dependsOn: z.array(z.string()),
  hostedOn: z.array(z.string()),
  forbiddenNpmDeps: z.array(z.string()),
});
export type ArchApp = z.infer<typeof ArchAppSchema>;

export const ArchDependencySchema = z.object({
  id: z.string(),
  role: z.string().optional(),
  runtimes: z.array(z.string()),
  governance: z.string().optional(),
  resolvedVersion: z.string().optional(),
  declaredVersions: z.array(z.string()),
  sections: z.array(z.string()),
  declaredIn: z.array(z.string()),
  stackLayer: z.string().optional(),
  tierScore: z.number().optional(),
});
export type ArchDependency = z.infer<typeof ArchDependencySchema>;

export const ArchitectureInventorySchema = z.object({
  runtimes: z.array(ArchRuntimeSchema),
  layers: z.array(ArchLayerSchema),
  apps: z.array(ArchAppSchema),
  packages: z.array(ArchPackageSchema),
  dependencies: z.array(ArchDependencySchema),
});
export type ArchitectureInventory = z.infer<typeof ArchitectureInventorySchema>;
