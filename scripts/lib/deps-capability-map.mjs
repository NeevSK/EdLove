/**
 * scripts/lib/deps-capability-map.mjs
 *
 * Single-Source-of-Truth Day-1 Capability Map backed directly by the Plane 1
 * LinkML Dependency Ontology (`docs/architecture/ontology/instances/deps-map.yaml`
 * compiled to `generated/deps-map.json`) + live workspace package.json versions
 * + expanded CLI/Rust tool audit (`scripts/lib/shiny-tools.mjs`).
 *
 * Zero duplicate regex category tables live here.
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { listWorkspaceManifestPaths } from './deps-inventory.mjs';
import { clearDepsOntologyCache, loadDepsOntology } from './ontology-deps.mjs';
import { auditAllShinyTools } from './shiny-tools.mjs';

const ROLE_META = {
  lists: { label: 'Lists & Virtualization', summary: 'High-FPS scrolling lists for large datasets.' },
  ui_components: { label: 'UI Components', summary: 'Reusable widgets, charts, SVG, and Skia surfaces.' },
  ui_primitives: { label: 'UI Primitives', summary: 'Low-level layout, safe areas, screen containers, portals.' },
  styling: { label: 'Styling & Design System', summary: 'Tailwind, NativeWind, CSS engines, tokens, and icons.' },
  navigation: { label: 'Navigation & Routing', summary: 'File-based routes, deep links, and typed flow navigation.' },
  animation: { label: 'Animation & Worklets', summary: 'UI-thread motion engines and worklet runtimes.' },
  gesture: { label: 'Gestures & Touch', summary: 'Multi-touch gesture recognition and native pointers.' },
  runtime_substrate: { label: 'Runtime Substrate', summary: 'Core JS/native runtime (React, React Native, Hermes).' },
  native_bridge: { label: 'Native Bridge & JSI', summary: 'TurboModules, Nitro Modules, and native codegen.' },
  storage: { label: 'Local Storage', summary: 'Device persistence (MMKV, SQLite).' },
  data_sync_orm: { label: 'Data, Sync & ORM', summary: 'PowerSync, Drizzle, ZenStack, Postgres/Supabase.' },
  state: { label: 'State & Queries', summary: 'Zustand stores, XState machines, TanStack Query caches.' },
  validation_contracts: { label: 'Validation & Contracts', summary: 'Zod schemas, LinkML, and boundary contracts.' },
  api_transport: { label: 'API, RPC & Protocols', summary: 'Hono, oRPC v2, OpenAPI, and MCP transports.' },
  auth_security: { label: 'Auth & Security', summary: 'Identity, OAuth, JWT/JWKS, Cedar policy, crypto.' },
  ai_agent: { label: 'AI & Agents', summary: 'TanStack AI, MCP servers/clients, LLM SDKs.' },
  observability: { label: 'Observability & Logs', summary: 'Sentry, structured logging, analytics, telemetry.' },
  platform_services: { label: 'Device & Platform Services', summary: 'OS/hardware wrappers and Expo capabilities.' },
  testing: { label: 'Testing & Verification', summary: 'Unit, component, E2E, and accessibility verification.' },
  build_tooling: { label: 'Build, Compilers & Tooling', summary: 'Bundlers, TypeScript, linters, formatters, CLI tools.' },
};

function readJsonSafe(filePath) {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function collectLiveVersions(rootDir) {
  const byPkg = new Map();
  let manifests = [];
  try {
    manifests = listWorkspaceManifestPaths(rootDir);
  } catch {
    manifests = ['package.json'];
  }
  for (const rel of manifests) {
    const abs = path.join(rootDir, rel);
    const json = readJsonSafe(abs);
    if (!json) continue;
    const owner = rel === 'package.json' ? 'root' : path.dirname(rel).replace(/\\/g, '/');
    for (const field of ['dependencies', 'devDependencies']) {
      for (const [name, version] of Object.entries(json[field] || {})) {
        const cur = byPkg.get(name) || { versions: new Set(), owners: new Set(), isDevOnly: true };
        cur.versions.add(String(version));
        cur.owners.add(owner);
        if (field === 'dependencies') cur.isDevOnly = false;
        byPkg.set(name, cur);
      }
    }
  }
  return byPkg;
}

/** Collect ontology-backed capability map + live versions + cohorts + global/Rust CLIs. */
export async function collectCapabilityMap(rootDir = process.cwd(), { freshOntology = false, config = null } = {}) {
  if (freshOntology) clearDepsOntologyCache();
  let ontology = { dependencies: [], cohorts: [], runtimes: [], globalTools: [] };
  let ontologyAvailable = true;
  if (config?.enrichers?.ontology?.enabled === false) {
    ontologyAvailable = false;
  } else {
    try {
      ontology = loadDepsOntology(rootDir);
    } catch {
      ontologyAvailable = false;
    }
  }
  const liveMap = collectLiveVersions(rootDir);

  const cohortsById = new Map();
  for (const c of ontology.cohorts || []) {
    cohortsById.set(c.id, {
      id: c.id,
      name: c.name,
      governance: c.governance,
      guidance: c.guidance,
      runtimes: c.runtimes || [],
      count: 0,
    });
  }

  const byRole = new Map();
  for (const dep of ontology.dependencies || []) {
    const roleId = dep.role || 'build_tooling';
    const meta = ROLE_META[roleId] || { label: roleId, summary: '' };
    const live = liveMap.get(dep.id);
    const versions = live ? [...live.versions].sort() : (dep.declaredVersions || []).map(String);
    const owners = live ? [...live.owners].sort() : (dep.declaredIn || []).map(String);

    if (dep.cohort && cohortsById.has(dep.cohort)) {
      cohortsById.get(dep.cohort).count++;
    }

    if (!byRole.has(roleId)) {
      byRole.set(roleId, { id: roleId, label: meta.label, summary: meta.summary, count: 0, packages: [] });
    }
    byRole.get(roleId).packages.push({
      name: dep.id,
      role: roleId,
      versions,
      resolvedVersion: dep.resolvedVersion || null,
      versionDrift: versions.length > 1,
      owners,
      cohort: dep.cohort || null,
      governance: dep.governance || 'standard',
      stackLayer: dep.rnTerrain?.stackLayer || null,
      runtimes: dep.runtimes || [],
      waiver: dep.waiver || null,
      purpose: dep.purpose || null,
      isDevOnly: live ? live.isDevOnly : (dep.sections || []).every((s) => s === 'devDependencies'),
    });
  }

  // Preferred Day-1 ordering (feature capabilities first, tooling last)
  const roleOrder = Object.keys(ROLE_META);
  const capabilities = [...byRole.values()]
    .map((group) => ({
      ...group,
      count: group.packages.length,
      packages: group.packages.sort((a, b) => a.name.localeCompare(b.name)),
    }))
    .sort((a, b) => {
      const ia = roleOrder.indexOf(a.id);
      const ib = roleOrder.indexOf(b.id);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });

  const toolAudit = await auditAllShinyTools({
    autoPrompt: false,
    categories: config?.toolCategories || null,
  });
  if (config && !config.enrichers?.rnTerrain?.enabled) delete toolAudit['rn-eval'];
  const tools = Object.values(toolAudit);

  return {
    generatedAt: new Date().toISOString(),
    available: ontologyAvailable,
    source: ontologyAvailable ? 'docs/architecture/ontology/instances/deps-map.yaml' : 'unavailable',
    capabilityCount: capabilities.length,
    packageCount: (ontology.dependencies || []).length,
    capabilities,
    cohorts: [...cohortsById.values()],
    runtimes: (ontology.runtimes || []).map((r) => ({ id: r.id, description: r.description, appIds: r.appIds || [] })),
    globalToolsOntology: ontology.globalTools || [],
    tools: {
      total: tools.length,
      installedCount: tools.filter((t) => t.installed).length,
      missingCount: tools.filter((t) => !t.installed).length,
      byCategory: {
        rust: tools.filter((t) => t.category === 'rust'),
        runtime: tools.filter((t) => t.category === 'runtime'),
        cloud: tools.filter((t) => t.category === 'cloud'),
      },
    },
    // Backwards-compatible summary list for older consumers
    globalClis: tools.filter((t) => ['node', 'pnpm', 'mise', 'gh', 'git', 'turbo', 'eas'].includes(t.name)),
  };
}
