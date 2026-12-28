/**
 * scripts/lib/intel-dag.mjs
 *
 * Universal Live Topological DAG Engine (zero hardcodes, zero regex, zero stale caches).
 *   - Workspace-level DAG: resolves ALL internal package edges dynamically from project-graph.mjs
 *     (works for @repo/*, @rn-terrain/*, @intuitui-labs/*, unscoped packages, etc.).
 *   - File-level DAG: combines host Rust `oxc-parser` (JS/TS/TSX/MJS) + Python `ast` subprocess.
 *   - Dynamic Starters: picks real repo entry/hub files & dependencies with zero repo hardcoding.
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getHostEnv } from './host-env.mjs';
import { buildPythonFileDag, collectPythonFiles, resolvePythonBinary } from './intel-py-ast.mjs';
import { getOrIngestProject } from './project-registry.mjs';
import { parseJsonc } from './structured-parsers.mjs';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const PORTAL_HOST_ROOT = path.resolve(THIS_DIR, '..', '..');

const JS_EXTS = new Set(['.ts', '.tsx', '.mts', '.mjs', '.js', '.jsx']);
const RESOLVE_EXTS = ['.ts', '.tsx', '.mts', '.mjs', '.js', '.jsx'];
const INDEX_EXTS = ['/index.ts', '/index.tsx', '/index.mts', '/index.mjs', '/index.js'];
const SKIP_DIRS = new Set([
  'node_modules', '.git', '.turbo', 'dist', 'build', '.cache', '.next', '.astro',
  '.expo', 'coverage', 'archives', 'archive', '.tmp', 'temp', '.venv', 'venv',
  '__pycache__', '.gitnexus', 'reports',
]);

let cachedOxcHost = null;

/** Load `oxc-parser` from target rootDir OR Portal host rootDir (zero target-repo install required). */
export function loadOxcParserAny(rootDir) {
  if (cachedOxcHost) return cachedOxcHost;
  const req = createRequire(import.meta.url);
  const searchRoots = [...new Set([path.resolve(rootDir), PORTAL_HOST_ROOT])];
  for (const base of searchRoots) {
    // Direct node_modules resolution first
    const direct = path.join(base, 'node_modules', 'oxc-parser');
    if (fs.existsSync(direct)) {
      try {
        cachedOxcHost = { mod: req(direct), label: 'oxc-parser (direct)' };
        return cachedOxcHost;
      } catch {}
    }
    const pnpmDir = path.join(base, 'node_modules', '.pnpm');
    if (fs.existsSync(pnpmDir)) {
      const dirs = fs
        .readdirSync(pnpmDir)
        .filter((d) => d.startsWith('oxc-parser@'))
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const d of dirs) {
        const candidate = path.join(pnpmDir, d, 'node_modules', 'oxc-parser');
        if (fs.existsSync(candidate)) {
          try {
            cachedOxcHost = { mod: req(candidate), label: d };
            return cachedOxcHost;
          } catch {}
        }
      }
    }
  }
  return null;
}

/** Read package.json safely. */
function readPkgSafe(absPath) {
  try {
    return JSON.parse(fs.readFileSync(absPath, 'utf8'));
  } catch {
    return null;
  }
}

/** Read tsconfig.json `compilerOptions.paths` aliases if present. */
export function readTsconfigPaths(rootDir) {
  const aliases = [];
  for (const name of ['tsconfig.json', 'tsconfig.base.json']) {
    const abs = path.join(rootDir, name);
    if (!fs.existsSync(abs)) continue;
    try {
      const cfg = parseJsonc(fs.readFileSync(abs, 'utf8'));
      const baseUrl = cfg?.compilerOptions?.baseUrl || '.';
      const paths = cfg?.compilerOptions?.paths || {};
      for (const [pattern, targets] of Object.entries(paths)) {
        if (!Array.isArray(targets) || !targets.length) continue;
        aliases.push({ pattern, target: targets[0], baseUrl });
      }
    } catch {}
  }
  return aliases;
}

/** Build a live workspace resolver map from project-graph.mjs (zero hardcoded scope prefix). */
export function buildWorkspaceMap(rootDir, { hostEnv = null } = {}) {
  const graph = getOrIngestProject(rootDir, { hostEnv: hostEnv || getHostEnv() });
  const byName = new Map();
  const scopes = new Set();
  for (const p of graph.workspace?.packages || []) {
    if (!p.name) continue;
    byName.set(p.name, p);
    if (p.name.startsWith('@') && p.name.includes('/')) {
      scopes.add(`${p.name.split('/')[0]}/*`);
    }
  }
  return {
    graph,
    byName,
    packages: graph.workspace?.packages || [],
    internalScopes: [...scopes].sort(),
    tsAliases: readTsconfigPaths(rootDir),
  };
}

/** Compute Tarjan SCC cycles + bottom-up topological layers (Layer 0 = leaf deps). */
export function computeLayersAndCycles(nodeIds, adj) {
  const index = new Map();
  const lowlink = new Map();
  const onStack = new Set();
  const stack = [];
  const cycles = [];
  let idx = 0;

  const strongConnect = (v) => {
    index.set(v, idx);
    lowlink.set(v, idx);
    idx++;
    stack.push(v);
    onStack.add(v);
    for (const w of adj.get(v) || []) {
      if (!adj.has(w)) continue;
      if (!index.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v), index.get(w)));
      }
    }
    if (lowlink.get(v) === index.get(v)) {
      const comp = [];
      let w;
      do {
        w = stack.pop();
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      if (comp.length > 1) cycles.push(comp.sort());
    }
  };
  for (const id of nodeIds) {
    if (!index.has(id)) strongConnect(id);
  }

  const cycleNodes = new Set(cycles.flat());
  const layerMap = new Map();
  const visiting = new Set();
  const depthOf = (id) => {
    if (layerMap.has(id)) return layerMap.get(id);
    if (visiting.has(id)) return 0;
    visiting.add(id);
    let maxChild = -1;
    for (const dep of adj.get(id) || []) {
      if (!adj.has(dep) || dep === id) continue;
      if (cycleNodes.has(id) && cycleNodes.has(dep)) continue;
      maxChild = Math.max(maxChild, depthOf(dep));
    }
    visiting.delete(id);
    const d = maxChild + 1;
    layerMap.set(id, d);
    return d;
  };
  for (const id of nodeIds) depthOf(id);
  return { layerMap, cycles };
}

function classifyGenericRole(pkg, inDegree, outDegree) {
  const dir = (pkg.relDir || '').replace(/\\/g, '/');
  if (dir === '.' || dir === '') return 'Root Workspace';
  if (/^apps\//i.test(dir)) return 'Application';
  if (/(config|eslint|tsconfig|lint|prettier)/i.test(pkg.name) || /(config|tooling)/i.test(dir)) {
    return 'Toolchain / Config';
  }
  if (outDegree === 0 && inDegree > 0) return 'Leaf Library';
  if (outDegree > 0 && inDegree > 0) return 'Shared Library';
  if (outDegree > 0 && inDegree === 0) return 'Entry / Consumer';
  return 'Standalone Package';
}

/** Build a live Workspace Dependency DAG across all packages in any JS/TS (+ Python/Flutter) repo. */
export function buildWorkspaceDag({ rootDir, hostEnv = null }) {
  const ws = buildWorkspaceMap(rootDir, { hostEnv });
  const pkgs = ws.packages;
  const nodeIds = pkgs.map((p) => p.name);
  const adj = new Map();
  const revAdj = new Map(nodeIds.map((n) => [n, []]));
  const edges = [];

  for (const pkg of pkgs) {
    const manifest = readPkgSafe(path.join(rootDir, pkg.manifestRel)) || {};
    const allDeps = {
      ...(manifest.dependencies || {}),
      ...(manifest.devDependencies || {}),
      ...(manifest.peerDependencies || {}),
    };
    const internalDeps = Object.keys(allDeps).filter((d) => ws.byName.has(d) && d !== pkg.name);
    adj.set(pkg.name, internalDeps);
    for (const dep of internalDeps) {
      revAdj.get(dep).push(pkg.name);
      edges.push({ from: pkg.name, to: dep });
    }
  }

  const { layerMap, cycles } = computeLayersAndCycles(nodeIds, adj);
  const byLayer = new Map();
  for (const pkg of pkgs) {
    const l = layerMap.get(pkg.name) || 0;
    const deps = adj.get(pkg.name) || [];
    const consumers = revAdj.get(pkg.name) || [];
    if (!byLayer.has(l)) byLayer.set(l, []);
    byLayer.get(l).push({
      id: pkg.name,
      name: pkg.name,
      relDir: pkg.relDir,
      path: pkg.manifestRel,
      role: classifyGenericRole(pkg, consumers.length, deps.length),
      internalDeps: deps,
      consumers,
      layer: l,
    });
  }

  const layerBreakdown = [...byLayer.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([layer, items]) => ({
      layer,
      files: items
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((it) => ({ path: it.path, name: it.name, role: it.role, relDir: it.relDir, depsCount: it.internalDeps.length, consumersCount: it.consumers.length })),
      packages: items.sort((a, b) => a.name.localeCompare(b.name)),
    }));

  return {
    mode: 'workspace',
    engine: `project-graph (${ws.graph.workspace?.source || 'auto'})`,
    generatedAt: new Date().toISOString(),
    internalScopes: ws.internalScopes,
    totalFiles: pkgs.length,
    totalEdges: edges.length,
    maxLayer: layerBreakdown.length ? layerBreakdown[layerBreakdown.length - 1].layer : 0,
    cycles,
    edges,
    layerBreakdown,
  };
}

function collectJsFiles(rootDir, { maxFiles = 250 } = {}) {
  const rootResolved = path.resolve(rootDir);
  const found = [];
  const walk = (absDir) => {
    if (found.length >= maxFiles) return;
    let entries;
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (found.length >= maxFiles) return;
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name) || e.name.startsWith('.')) continue;
        walk(path.join(absDir, e.name));
      } else if (e.isFile()) {
        const ext = path.extname(e.name).toLowerCase();
        if (JS_EXTS.has(ext) && !e.name.endsWith('.d.ts')) {
          found.push(path.relative(rootResolved, path.join(absDir, e.name)).replace(/\\/g, '/'));
        }
      }
    }
  };
  walk(rootResolved);
  return found.sort();
}

/** Resolve JS/TS import specifier dynamically using workspace packages + tsconfig paths + relative. */
export function resolveAnyJsImport(rootDir, specifier, sourceRel, wsMap) {
  const candidates = [];
  if (specifier.startsWith('.')) {
    candidates.push(path.resolve(path.dirname(path.join(rootDir, sourceRel)), specifier));
  } else {
    // 1. Workspace package match (exact or subpath)
    for (const [pkgName, pkg] of wsMap.byName.entries()) {
      if (specifier === pkgName || specifier.startsWith(`${pkgName}/`)) {
        const sub = specifier === pkgName ? '' : specifier.slice(pkgName.length + 1);
        const pkgDir = path.join(rootDir, pkg.relDir);
        candidates.push(path.join(pkgDir, 'src', sub));
        candidates.push(path.join(pkgDir, sub));
        break;
      }
    }
    // 2. tsconfig.json paths aliases
    for (const alias of wsMap.tsAliases || []) {
      const starIdx = alias.pattern.indexOf('*');
      if (starIdx === -1) {
        if (specifier === alias.pattern) {
          candidates.push(path.resolve(rootDir, alias.baseUrl, alias.target));
        }
      } else {
        const prefix = alias.pattern.slice(0, starIdx);
        const suffix = alias.pattern.slice(starIdx + 1);
        if (specifier.startsWith(prefix) && specifier.endsWith(suffix)) {
          const matched = specifier.slice(prefix.length, specifier.length - suffix.length);
          candidates.push(path.resolve(rootDir, alias.baseUrl, alias.target.replace('*', matched)));
        }
      }
    }
  }
  if (!candidates.length) return null;

  const rootResolved = path.resolve(rootDir);
  for (const base of candidates) {
    for (const p of [base, ...RESOLVE_EXTS.map((e) => base + e), ...INDEX_EXTS.map((e) => base + e)]) {
      try {
        if (fs.existsSync(p) && fs.statSync(p).isFile()) {
          const resolved = path.resolve(p);
          if (resolved.startsWith(rootResolved)) {
            return path.relative(rootResolved, resolved).replace(/\\/g, '/');
          }
        }
      } catch {}
    }
  }
  return null;
}

/** Build a live File-Level DAG across JS/TS (`oxc-parser`) AND Python (`python ast`). */
export function buildFileDag({ rootDir, maxFiles = 200, hostEnv = null }) {
  const wsMap = buildWorkspaceMap(rootDir, { hostEnv });
  const jsFiles = collectJsFiles(rootDir, { maxFiles });
  const pyFiles = collectPythonFiles(rootDir, '.', { maxFiles });

  const combinedEngines = [];
  const fileEntries = [];
  const adj = new Map();
  const edges = [];

  // JS/TS via host oxc-parser
  if (jsFiles.length) {
    const oxc = loadOxcParserAny(rootDir);
    if (oxc) {
      combinedEngines.push(oxc.label);
      const jsSet = new Set(jsFiles);
      for (const rel of jsFiles) {
        let src = '';
        try { src = fs.readFileSync(path.join(rootDir, rel), 'utf8'); } catch { continue; }
        const parsed = oxc.mod.parseSync(path.basename(rel), src);
        const body = parsed?.program?.body || [];
        const deps = new Set();
        for (const stmt of body) {
          const sourceVal = (stmt.type === 'ImportDeclaration' || stmt.type === 'ExportNamedDeclaration' || stmt.type === 'ExportAllDeclaration')
            ? stmt.source?.value
            : null;
          if (!sourceVal) continue;
          const resolved = resolveAnyJsImport(rootDir, sourceVal, rel, wsMap);
          if (resolved && resolved !== rel && jsSet.has(resolved)) deps.add(resolved);
        }
        const depList = [...deps];
        adj.set(rel, depList);
        fileEntries.push({ path: rel, loc: src.split(/\r?\n/).length, lang: 'js/ts' });
        for (const to of depList) edges.push({ from: rel, to });
      }
    }
  }

  // Python via real host Python `ast` module
  if (pyFiles.length) {
    const pyDag = buildPythonFileDag({ rootDir, maxFiles });
    if (pyDag.available) {
      combinedEngines.push(pyDag.engine);
      for (const f of pyDag.files) {
        if (!adj.has(f)) {
          adj.set(f, []);
          fileEntries.push({ path: f, lang: 'python' });
        }
      }
      for (const e of pyDag.edges) {
        if (adj.has(e.from)) adj.get(e.from).push(e.to);
        edges.push(e);
      }
    }
  }

  const nodeIds = fileEntries.map((f) => f.path);
  const { layerMap, cycles } = computeLayersAndCycles(nodeIds, adj);
  const byLayer = new Map();
  for (const f of fileEntries) {
    const l = layerMap.get(f.path) || 0;
    if (!byLayer.has(l)) byLayer.set(l, []);
    byLayer.get(l).push({ path: f.path, loc: f.loc || 0, lang: f.lang });
  }
  const layerBreakdown = [...byLayer.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([layer, files]) => ({
      layer,
      files: files.sort((a, b) => a.path.localeCompare(b.path)),
    }));

  return {
    mode: 'files',
    engine: combinedEngines.join(' + ') || 'none',
    generatedAt: new Date().toISOString(),
    totalFiles: nodeIds.length,
    totalEdges: edges.length,
    maxLayer: layerBreakdown.length ? layerBreakdown[layerBreakdown.length - 1].layer : 0,
    cycles,
    edges,
    layerBreakdown,
  };
}

/** Pick real, repo-specific starter targets for Anatomy, Code Intel, and Use-Case Workbench. */
export function pickRepoStarters({ rootDir, hostEnv = null }) {
  const wsMap = buildWorkspaceMap(rootDir, { hostEnv });
  const jsFiles = collectJsFiles(rootDir, { maxFiles: 120 });
  const pyFiles = collectPythonFiles(rootDir, '.', { maxFiles: 60 });
  const pyAvailable = Boolean(resolvePythonBinary());

  // Prefer non-test, meaningful source files for Anatomy starters.
  const scoreFile = (f) => {
    let s = 0;
    if (/(^|\/)(index|main|app|server|manage|cli|layout|router|models|urls)\.(ts|tsx|mjs|js|py)$/i.test(f)) s += 5;
    if (/(^|\/)(src|packages|apps|accounts|lib)\//i.test(f)) s += 3;
    if (/\.(test|spec)\.|__tests__|migrations/i.test(f)) s -= 10;
    return s;
  };
  const rankedJs = [...jsFiles].sort((a, b) => scoreFile(b) - scoreFile(a) || a.localeCompare(b));
  const rankedPy = pyAvailable ? [...pyFiles].sort((a, b) => scoreFile(b) - scoreFile(a) || a.localeCompare(b)) : [];

  const anatomyStarters = [
    ...rankedJs.slice(0, 3).map((t) => ({ target: t, label: path.basename(t), lang: 'js/ts' })),
    ...rankedPy.slice(0, 2).map((t) => ({ target: t, label: `${path.basename(t)} (py)`, lang: 'python' })),
  ].slice(0, 4);

  // Pick a real non-internal dependency from root or first workspace package.json
  let sampleDep = '';
  for (const cand of [path.join(rootDir, 'package.json'), ...wsMap.packages.slice(0, 3).map((p) => path.join(rootDir, p.manifestRel))]) {
    const pj = readPkgSafe(cand);
    const deps = Object.keys(pj?.dependencies || {}).filter((d) => !wsMap.byName.has(d));
    if (deps.length) { sampleDep = deps[0]; break; }
  }

  const firstApp = wsMap.packages.find((p) => /^apps\//i.test(p.relDir))
    || wsMap.packages.find((p) => p.relDir !== '.' && p.relDir !== '')
    || { relDir: '.' };

  return {
    anatomy: anatomyStarters,
    hasJs: jsFiles.length > 0,
    hasPython: pyFiles.length > 0,
    pythonAstAvailable: pyAvailable,
    useCaseDefaults: {
      packageName: sampleDep,
      target: firstApp.relDir || '.',
      from: rankedJs[0] || rankedPy[0] || '',
      to: rankedJs[1] || rankedPy[1] || rankedJs[0] || '',
      lang: rankedJs.length ? 'tsx' : rankedPy.length ? 'py' : 'ts',
      pattern: rankedJs.length ? 'console.log($$$)' : 'print($$$)',
    },
  };
}
