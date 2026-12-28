import fs from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { ArchitectureInventory } from '../core/index.js';
import { ONTOLOGY_GRAPH_URIS, OxigraphKnowledgeAdapter } from '../oxigraph/index.js';
import { JsonlQueryLogSink } from './queryLog.js';

const ONTOLOGY_FILE_MAP = [
  {
    owlFile: 'edlove-reality.owl.ttl',
    instanceFile: 'reality-domain.yaml',
    baseUri: 'https://edlove.org/ontology/reality/',
    graphUri: ONTOLOGY_GRAPH_URIS['edlove-reality'],
  },
  {
    owlFile: 'gurudevi.owl.ttl',
    instanceFile: 'monorepo-map.yaml',
    baseUri: 'https://gurudevi.app/ontology/system/',
    graphUri: ONTOLOGY_GRAPH_URIS.gurudevi,
  },
  {
    owlFile: 'deps.owl.ttl',
    instanceFile: 'deps-map.yaml',
    baseUri: 'https://gurudevi.app/ontology/deps/',
    graphUri: ONTOLOGY_GRAPH_URIS.deps,
  },
] as const;

export interface LoadWorkspaceOntologyOptions {
  rootDir: string;
  logFilePath?: string;
}

function asStringArray(val: unknown): string[] {
  return Array.isArray(val) ? val.map((v) => String(v)) : [];
}

function loadArchitectureInventory(instDir: string): ArchitectureInventory {
  const monorepoPath = path.join(instDir, 'monorepo-map.yaml');
  const depsPath = path.join(instDir, 'deps-map.yaml');

  const mono = fs.existsSync(monorepoPath)
    ? ((parseYaml(fs.readFileSync(monorepoPath, 'utf8')) as Record<string, unknown>) ?? {})
    : {};
  const deps = fs.existsSync(depsPath)
    ? ((parseYaml(fs.readFileSync(depsPath, 'utf8')) as Record<string, unknown>) ?? {})
    : {};

  const runtimes = (Array.isArray(deps.runtimes) ? deps.runtimes : []).map((r: any) => ({
    id: String(r.id ?? ''),
    kind: String(r.kind ?? r.id ?? ''),
    description: typeof r.description === 'string' ? r.description : undefined,
    appIds: asStringArray(r.appIds),
    forbiddenRoles: asStringArray(r.forbiddenRoles),
  }));

  const layers = (Array.isArray(mono.layers) ? mono.layers : []).map((l: any) => ({
    id: String(l.id ?? ''),
    kind: String(l.kind ?? l.id ?? ''),
    plane: typeof l.plane === 'string' ? l.plane : undefined,
    description: typeof l.description === 'string' ? l.description : undefined,
    allowedDependencies: asStringArray(l.allowedDependencies),
  }));

  const apps = (Array.isArray(mono.apps) ? mono.apps : []).map((a: any) => ({
    id: String(a.id ?? ''),
    path: String(a.path ?? ''),
    layer: String(a.layer ?? ''),
    lifecycleStatus: typeof a.lifecycleStatus === 'string' ? a.lifecycleStatus : undefined,
    targetRuntimes: asStringArray(a.targetRuntimes),
    framework: typeof a.framework === 'string' ? a.framework : undefined,
    dependsOn: asStringArray(a.dependsOn),
    hostedOn: asStringArray(a.hostedOn),
    forbiddenNpmDeps: asStringArray(a.forbiddenNpmDeps),
  }));

  const packages = (Array.isArray(mono.packages) ? mono.packages : []).map((p: any) => ({
    id: String(p.id ?? ''),
    path: String(p.path ?? ''),
    layer: String(p.layer ?? ''),
    lifecycleStatus: typeof p.lifecycleStatus === 'string' ? p.lifecycleStatus : undefined,
    targetRuntimes: asStringArray(p.targetRuntimes),
    dependsOn: asStringArray(p.dependsOn),
    forbiddenNpmDeps: asStringArray(p.forbiddenNpmDeps),
  }));

  const dependencies = (Array.isArray(deps.dependencies) ? deps.dependencies : []).map((d: any) => ({
    id: String(d.id ?? ''),
    role: typeof d.role === 'string' ? d.role : undefined,
    runtimes: asStringArray(d.runtimes),
    governance: typeof d.governance === 'string' ? d.governance : undefined,
    resolvedVersion: typeof d.resolvedVersion === 'string' ? d.resolvedVersion : undefined,
    declaredVersions: asStringArray(d.declaredVersions),
    sections: asStringArray(d.sections),
    declaredIn: asStringArray(d.declaredIn),
    stackLayer: typeof d.rnTerrain?.stackLayer === 'string' ? d.rnTerrain.stackLayer : undefined,
    tierScore: typeof d.rnTerrain?.tierScore === 'number' ? d.rnTerrain.tierScore : undefined,
  }));

  return { runtimes, layers, apps, packages, dependencies };
}

export function createWorkspaceKnowledgeAdapter(
  options: LoadWorkspaceOntologyOptions,
): OxigraphKnowledgeAdapter {
  const ontDir = path.join(options.rootDir, 'docs', 'architecture', 'ontology');
  const genDir = path.join(ontDir, 'generated');
  const instDir = path.join(ontDir, 'instances');
  const logFile =
    options.logFilePath ?? path.join(options.rootDir, 'reports', 'knowledge-query-log.jsonl');

  const adapter = new OxigraphKnowledgeAdapter({
    logSink: new JsonlQueryLogSink(logFile),
  });

  adapter.setArchitectureInventory(loadArchitectureInventory(instDir));

  for (const entry of ONTOLOGY_FILE_MAP) {
    const owlPath = path.join(genDir, entry.owlFile);
    if (fs.existsSync(owlPath)) {
      adapter.loadTurtle(fs.readFileSync(owlPath, 'utf8'), {
        graphUri: entry.graphUri,
      });
    }

    const instancesTtl = path.join(
      genDir,
      entry.instanceFile.replace(/\.yaml$/, '.instances.ttl'),
    );
    if (fs.existsSync(instancesTtl)) {
      adapter.loadTurtle(fs.readFileSync(instancesTtl, 'utf8'), {
        graphUri: entry.graphUri,
      });
    } else {
      const yamlPath = path.join(instDir, entry.instanceFile);
      if (fs.existsSync(yamlPath)) {
        adapter.loadYamlInstances(fs.readFileSync(yamlPath, 'utf8'), {
          baseUri: entry.baseUri,
          graphUri: entry.graphUri,
        });
      }
    }
  }

  return adapter;
}
