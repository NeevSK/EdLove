/**
 * scripts/lib/project-registry.mjs
 *
 * Auto-Discovery Multi-Project Registry & Central Snapshot Cache.
 * Discovers project roots across scan roots (e.g., C:\projects, C:\x), deduplicates
 * nested workspace members so monorepos appear once, and stores snapshots centrally
 * in ~/.cache/sovereign-portal/<slug-hash>/ (never pollutes target repos).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ingestProject } from './project-graph.mjs';

const DEFAULT_SNAPSHOT_TTL_MS = 10 * 60 * 1000;
const PROJECT_MARKERS = ['package.json', 'pnpm-workspace.yaml', 'pubspec.yaml', 'pyproject.toml', 'Cargo.toml'];

export function getPortalCacheRoot() {
  return process.env.PORTAL_CACHE_DIR || path.join(os.homedir(), '.cache', 'sovereign-portal');
}

export function getProjectId(rootDir) {
  const norm = path.resolve(rootDir).replace(/\\/g, '/').toLowerCase();
  const slug = path.basename(path.resolve(rootDir)).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-|-$/g, '') || 'project';
  const hash = crypto.createHash('sha1').update(norm).digest('hex').slice(0, 8);
  return `${slug}-${hash}`;
}

export function getProjectCacheDir(rootDir) {
  return path.join(getPortalCacheRoot(), getProjectId(rootDir));
}

export function getProjectGraphCachePath(rootDir) {
  return path.join(getProjectCacheDir(rootDir), 'project-graph.json');
}

export function getCentralLedgerPath(rootDir) {
  return path.join(getProjectCacheDir(rootDir), 'deps-decisions.json');
}

/** Return default scan roots from args/env, ~/.config/sovereign-portal/roots.json, or Windows C:\projects. */
export function resolveScanRoots({ explicitRoots = null, currentRoot = process.cwd() } = {}) {
  const roots = new Set();
  if (Array.isArray(explicitRoots) && explicitRoots.length > 0) {
    for (const r of explicitRoots) if (r && fs.existsSync(r)) roots.add(path.resolve(r));
    return [...roots];
  }

  const userConfig = path.join(os.homedir(), '.config', 'sovereign-portal', 'roots.json');
  if (fs.existsSync(userConfig)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(userConfig, 'utf8'));
      for (const r of Array.isArray(parsed.roots) ? parsed.roots : []) {
        if (r && fs.existsSync(r)) roots.add(path.resolve(r));
      }
    } catch {}
  }

  if (currentRoot && fs.existsSync(currentRoot)) roots.add(path.resolve(currentRoot));
  if (process.platform === 'win32' && fs.existsSync('C:\\projects')) {
    roots.add(path.resolve('C:\\projects'));
  }
  return [...roots];
}

function isProjectRoot(dir) {
  if (!fs.existsSync(dir)) return false;
  return PROJECT_MARKERS.some((m) => fs.existsSync(path.join(dir, m)));
}

/** Load cached project graph or ingest fresh when missing/stale/forced. */
export function getOrIngestProject(rootDir, { refresh = false, ttlMs = DEFAULT_SNAPSHOT_TTL_MS, hostEnv = null } = {}) {
  const cachePath = getProjectGraphCachePath(rootDir);
  if (!refresh && fs.existsSync(cachePath)) {
    try {
      const st = fs.statSync(cachePath);
      if (Date.now() - st.mtimeMs < ttlMs) {
        const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
        return { ...cached, _cache: { hit: true, path: cachePath } };
      }
    } catch {}
  }

  const graph = ingestProject(rootDir, { hostEnv });
  try {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    fs.writeFileSync(cachePath, JSON.stringify(graph, null, 2) + '\n', 'utf8');
  } catch {}
  return { ...graph, _cache: { hit: false, path: cachePath } };
}

/**
 * Discover top-level projects across scan roots and deduplicate nested workspace members.
 */
export function discoverProjects({ scanRoots = null, currentRoot = process.cwd(), refresh = false, hostEnv = null } = {}) {
  const roots = resolveScanRoots({ explicitRoots: scanRoots, currentRoot });
  const candidates = new Set();

  for (const root of roots) {
    if (isProjectRoot(root)) {
      candidates.add(path.resolve(root));
      continue;
    }
    try {
      for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
        const child = path.join(root, entry.name);
        if (isProjectRoot(child)) candidates.add(path.resolve(child));
      }
    } catch {}
  }

  // Ingest candidates and collect nested workspace member paths for deduplication
  const graphs = [...candidates].map((dir) => getOrIngestProject(dir, { refresh, hostEnv }));
  const nestedMembers = new Set();
  for (const g of graphs) {
    for (const pkg of g.workspace?.packages || []) {
      const absPkg = path.resolve(pkg.path);
      if (absPkg.toLowerCase() !== path.resolve(g.rootDir).toLowerCase()) {
        nestedMembers.add(absPkg.toLowerCase());
      }
    }
  }

  return graphs
    .filter((g) => !nestedMembers.has(path.resolve(g.rootDir).toLowerCase()))
    .map((g) => ({
      id: getProjectId(g.rootDir),
      name: g.name,
      rootDir: g.rootDir,
      adapters: g.adapters,
      frameworks: g.frameworks,
      workspaceCount: g.workspace?.count || 0,
      workspaceSource: g.workspace?.source || 'none',
      pythonCount: g.python?.count || 0,
      flutterCount: g.flutter?.count || 0,
      rustCrates: g.rust?.crateCount || 0,
      ingestedAt: g.ingestedAt,
      cacheHit: Boolean(g._cache?.hit),
      graph: g,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
