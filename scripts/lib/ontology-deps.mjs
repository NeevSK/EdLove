/**
 * scripts/lib/ontology-deps.mjs
 *
 * Pure Node loader for the Plane 1 Dependency Ontology (docs/architecture/ontology/).
 * Reads the compiled JSON cache (generated/deps-map.json) with yq fallback on
 * instances/deps-map.yaml, providing typed views for cohorts, code tiers,
 * stack annotations, dialect rules, and app/client runtime matrices.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseYaml } from './structured-parsers.mjs';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const cacheByRoot = new Map();

export function loadDepsOntology(rootDir = DEFAULT_ROOT) {
  const resolvedRoot = path.resolve(rootDir);
  if (cacheByRoot.has(resolvedRoot)) {
    return cacheByRoot.get(resolvedRoot);
  }

  const jsonPath = path.join(resolvedRoot, 'docs', 'architecture', 'ontology', 'generated', 'deps-map.json');
  const yamlPath = path.join(resolvedRoot, 'docs', 'architecture', 'ontology', 'instances', 'deps-map.yaml');

  let data;
  if (fs.existsSync(jsonPath)) {
    data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  } else if (fs.existsSync(yamlPath)) {
    data = parseYaml(fs.readFileSync(yamlPath, 'utf8'));
  } else {
    throw new Error(`Dependency ontology not found at ${jsonPath} or ${yamlPath}. Run: node scripts/sync-deps-ontology.mjs`);
  }

  cacheByRoot.set(resolvedRoot, data);
  return data;
}

export function clearDepsOntologyCache() {
  cacheByRoot.clear();
}

/** Map ExternalDependency.role back to legacy stack-map category slug */
const ROLE_TO_LEGACY_CATEGORY = {
  runtime_substrate: 'native',
  animation: 'animation',
  gesture: 'ui-kit',
  native_bridge: 'native',
  storage: 'storage',
  styling: 'styling',
  ui_primitives: 'ui-kit',
  ui_components: 'ui-kit',
  state: 'state',
  platform_services: 'mobile',
  observability: 'observability',
  api_transport: 'api',
  validation_contracts: 'validation',
  auth_security: 'auth',
  data_sync_orm: 'data-sync',
  ai_agent: 'ai',
  navigation: 'navigation',
  build_tooling: 'tooling',
};

export function getCohortsRecord(rootDir = DEFAULT_ROOT) {
  const model = loadDepsOntology(rootDir);
  const out = {};
  for (const c of model.cohorts || []) {
    out[c.id] = {
      id: c.id,
      name: c.name,
      governance: String(c.governance || 'standard').toUpperCase(),
      guidance: c.guidance,
      runtimes: c.runtimes || [],
      packages: {},
    };
  }
  for (const dep of model.dependencies || []) {
    if (dep.cohort && out[dep.cohort] && dep.pinnedVersion) {
      out[dep.cohort].packages[dep.id] = dep.pinnedVersion;
    }
  }
  return out;
}

export function getCohortLookup(rootDir = DEFAULT_ROOT) {
  const cohorts = getCohortsRecord(rootDir);
  const map = new Map();
  for (const cohort of Object.values(cohorts)) {
    for (const [pkg, canonical] of Object.entries(cohort.packages)) {
      map.set(pkg, {
        cohortId: cohort.id,
        cohortName: cohort.name,
        governance: cohort.governance,
        guidance: cohort.guidance,
        canonical,
      });
    }
  }
  return map;
}

export function getWaiversRecord(rootDir = DEFAULT_ROOT) {
  const model = loadDepsOntology(rootDir);
  const out = {};
  for (const dep of model.dependencies || []) {
    if (dep.waiver) {
      out[dep.id] = {
        pinnedVersion: dep.waiver.pinnedVersion,
        reason: dep.waiver.reason,
        milestone: dep.waiver.milestone,
      };
    }
  }
  return out;
}

export function getWaiver(pkgName, rootDir = DEFAULT_ROOT) {
  const waivers = getWaiversRecord(rootDir);
  return waivers[pkgName] || null;
}

export function getCodeTierStandard(rootDir = DEFAULT_ROOT) {
  const model = loadDepsOntology(rootDir);
  const TIERS = {};
  const ALLOWED = {};
  const FORBIDDEN_PACKAGES = {};
  const PARSE_ALLOWED_IN = [];

  for (const t of model.codeTiers || []) {
    TIERS[t.id] = {
      rank: t.rank,
      key: t.key,
      name: t.name,
      icon: t.icon,
    };
    if ((t.allowedTierImports || []).length > 0 || t.id !== 'UNPLACED') {
      if (t.id !== 'UNPLACED') {
        ALLOWED[t.id] = t.allowedTierImports || [];
      }
    }
    if ((t.forbiddenDepPatterns || []).length > 0) {
      FORBIDDEN_PACKAGES[t.id] = t.forbiddenDepPatterns.map((p) => new RegExp(p));
    }
    if (t.parseAllowed) {
      PARSE_ALLOWED_IN.push(t.id);
    }
  }

  return { TIERS, ALLOWED, FORBIDDEN_PACKAGES, PARSE_ALLOWED_IN };
}

export function getDependencyAnnotations(rootDir = DEFAULT_ROOT) {
  const model = loadDepsOntology(rootDir);
  const dependency_entries = {};
  for (const dep of model.dependencies || []) {
    const status = dep.governance === 'held' ? 'held' : undefined;
    dependency_entries[dep.id] = {
      category: ROLE_TO_LEGACY_CATEGORY[dep.role] || 'other',
      role: dep.role,
      runtimes: dep.runtimes || [],
      governance: dep.governance,
      ...(dep.cohort ? { cohort: dep.cohort } : {}),
      ...(status ? { status } : {}),
      ...(dep.purpose ? { purpose: dep.purpose } : {}),
      ...(dep.notes ? { notes: dep.notes } : {}),
    };
  }

  const global_tools = {};
  for (const tool of model.globalTools || []) {
    global_tools[tool.id] = {
      category: tool.category,
      purpose: tool.purpose,
      ...(tool.notes ? { notes: tool.notes } : {}),
    };
  }

  return { dependency_entries, global_tools };
}

export function getDialectRules(rootDir = DEFAULT_ROOT) {
  const model = loadDepsOntology(rootDir);
  return (model.dialectRules || []).map((r) => ({
    id: r.id,
    category: r.category,
    name: r.name,
    pattern: r.pattern,
    severity: r.severity,
    message: r.message,
    ...(r.packageRef ? { packageRef: r.packageRef } : {}),
  }));
}

export function getDepsByRuntime(rootDir = DEFAULT_ROOT) {
  const model = loadDepsOntology(rootDir);
  const byRuntime = new Map();
  for (const rt of model.runtimes || []) {
    byRuntime.set(rt.kind, []);
  }
  for (const dep of model.dependencies || []) {
    for (const rt of dep.runtimes || []) {
      if (!byRuntime.has(rt)) byRuntime.set(rt, []);
      byRuntime.get(rt).push(dep);
    }
  }
  return byRuntime;
}
