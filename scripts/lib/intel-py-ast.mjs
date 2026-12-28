/**
 * scripts/lib/intel-py-ast.mjs
 *
 * Zero-dependency Python AST adapter powered by the host's real Python `ast` stdlib.
 * Parses `.py` files in a single batched subprocess (JSON over stdin/stdout, shell: false)
 * and resolves internal Python imports (relative + package/module paths) into live
 * anatomy cards, topological layers (Bedrock L0 -> Top), and circular dependency cycles.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.venv', 'venv', 'env', '__pycache__', '.mypy_cache',
  '.pytest_cache', '.ruff_cache', 'dist', 'build', '.tox', 'site-packages',
  'migrations', 'archives', 'archive', '.cache',
]);

let cachedPythonBin = undefined;

/** Locate a real Python 3 interpreter (avoiding the Windows Store python3 stub). */
export function resolvePythonBinary() {
  if (cachedPythonBin !== undefined) return cachedPythonBin;
  const candidates = process.platform === 'win32'
    ? [
        { cmd: 'python', args: [] },
        { cmd: 'py', args: ['-3'] },
        { cmd: 'python3', args: [] },
      ]
    : [
        { cmd: 'python3', args: [] },
        { cmd: 'python', args: [] },
      ];
  for (const c of candidates) {
    try {
      const res = spawnSync(c.cmd, [...c.args, '-c', 'import ast, json, sys; print(sys.version.split()[0])'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 4000,
        shell: false,
      });
      if (res.status === 0 && res.stdout.trim()) {
        cachedPythonBin = { cmd: c.cmd, prefix: c.args, version: res.stdout.trim() };
        return cachedPythonBin;
      }
    } catch {
      // try next
    }
  }
  cachedPythonBin = null;
  return null;
}

const PY_BATCH_SCRIPT = String.raw`
import ast, json, sys

payload = json.loads(sys.stdin.read())
files = payload.get("files", [])
out = {}

for item in files:
    rel = item["rel"]
    abs_path = item["abs"]
    try:
        with open(abs_path, "r", encoding="utf-8", errors="replace") as f:
            src = f.read()
        tree = ast.parse(src, filename=rel)
    except Exception as e:
        out[rel] = {"error": str(e)}
        continue

    loc = len(src.splitlines())
    functions, classes, constants, imports = [], [], [], []

    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            params = [a.arg for a in node.args.posonlyargs] + [a.arg for a in node.args.args]
            if node.args.vararg:
                params.append("*" + node.args.vararg.arg)
            params += [a.arg for a in node.args.kwonlyargs]
            if node.args.kwarg:
                params.append("**" + node.args.kwarg.arg)
            functions.append({
                "name": node.name,
                "isExported": not node.name.startswith("_"),
                "params": ", ".join(params),
                "line": node.lineno,
                "isAsync": isinstance(node, ast.AsyncFunctionDef),
            })
        elif isinstance(node, ast.ClassDef):
            methods = [
                m.name for m in node.body
                if isinstance(m, (ast.FunctionDef, ast.AsyncFunctionDef))
            ]
            classes.append({
                "name": node.name,
                "isExported": not node.name.startswith("_"),
                "methods": methods,
                "line": node.lineno,
            })
        elif isinstance(node, ast.Assign):
            for t in node.targets:
                if isinstance(t, ast.Name) and (t.id.isupper() or (t.id.startswith("_") and t.id[1:].isupper())):
                    constants.append({
                        "name": t.id,
                        "isExported": not t.id.startswith("_"),
                        "line": node.lineno,
                    })
        elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
            name = node.target.id
            if name.isupper() or name == "__all__":
                constants.append({
                    "name": name,
                    "isExported": not name.startswith("_"),
                    "line": node.lineno,
                })

    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                imports.append({"module": alias.name, "level": 0, "names": []})
        elif isinstance(node, ast.ImportFrom):
            imports.append({
                "module": node.module or "",
                "level": node.level or 0,
                "names": [a.name for a in node.names],
            })

    out[rel] = {
        "loc": loc,
        "functions": functions,
        "classes": classes,
        "interfaces": [],
        "types": [],
        "constants": constants,
        "imports": imports,
    }

sys.stdout.write(json.dumps(out))
`;

/** Parse a batch of Python files using the host Python `ast` module. */
export function parsePythonFilesBatch(rootDir, relPaths) {
  const py = resolvePythonBinary();
  if (!py) throw new Error('Python 3 interpreter not found on host.');
  if (!relPaths.length) return { pythonVersion: py.version, results: {} };
  const input = JSON.stringify({
    files: relPaths.map((rel) => ({ rel, abs: path.join(rootDir, rel) })),
  });
  const raw = execFileSync(py.cmd, [...py.prefix, '-c', PY_BATCH_SCRIPT], {
    input,
    encoding: 'utf8',
    maxBuffer: 25 * 1024 * 1024,
    timeout: 30_000,
    shell: false,
  });
  return { pythonVersion: py.version, results: JSON.parse(raw) };
}

/** Collect `.py` files under a directory (skipping venvs, caches, migrations, archives). */
export function collectPythonFiles(rootDir, dirRel = '.', { maxFiles = 200 } = {}) {
  const rootResolved = path.resolve(rootDir);
  const startAbs = path.resolve(rootDir, dirRel);
  if (!startAbs.startsWith(rootResolved) || !fs.existsSync(startAbs)) return [];
  const found = [];
  const walk = (absDir) => {
    if (found.length >= maxFiles) return;
    let entries;
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (found.length >= maxFiles) return;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
        walk(path.join(absDir, entry.name));
      } else if (entry.isFile() && entry.name.endsWith('.py')) {
        found.push(path.relative(rootResolved, path.join(absDir, entry.name)).replace(/\\/g, '/'));
      }
    }
  };
  walk(startAbs);
  return found.sort();
}

/** Resolve a Python import statement to an internal `.py` file inside rootDir. */
function resolvePythonImport(rootDir, sourceRel, imp, sourceRoots) {
  const rootResolved = path.resolve(rootDir);
  const tryBase = (baseAbs) => {
    for (const cand of [`${baseAbs}.py`, path.join(baseAbs, '__init__.py')]) {
      const resolved = path.resolve(cand);
      if (resolved.startsWith(rootResolved) && fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        return path.relative(rootResolved, resolved).replace(/\\/g, '/');
      }
    }
    return null;
  };

  if (imp.level > 0) {
    let dir = path.dirname(path.join(rootDir, sourceRel));
    for (let i = 1; i < imp.level; i++) dir = path.dirname(dir);
    if (imp.module) {
      const modRel = imp.module.split('.').join(path.sep);
      const hit = tryBase(path.join(dir, modRel));
      if (hit) return hit;
    }
    for (const name of imp.names || []) {
      if (name === '*') continue;
      const hit = tryBase(path.join(dir, name));
      if (hit) return hit;
    }
    return null;
  }

  if (!imp.module) return null;
  const modParts = imp.module.split('.');
  const modRel = path.join(...modParts);
  for (const sr of sourceRoots) {
    const hit = tryBase(path.join(sr, modRel));
    if (hit) return hit;
    for (const name of imp.names || []) {
      if (name === '*') continue;
      const subHit = tryBase(path.join(sr, modRel, name));
      if (subHit) return subHit;
    }
  }
  return null;
}

function getPythonSourceRoots(rootDir) {
  const roots = [path.resolve(rootDir)];
  for (const sub of ['src', 'app', 'backend', 'python']) {
    const cand = path.join(rootDir, sub);
    if (fs.existsSync(cand) && fs.statSync(cand).isDirectory()) roots.push(path.resolve(cand));
  }
  return roots;
}

function computeLayersAndCycles(nodeIds, adj) {
  // Kahn-inspired bottom-up layer assignment + Tarjan SCC cycle detection.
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

/** Build rooted Python AST anatomy matching intel-anatomy.mjs output shape. */
export function buildPythonAnatomy({ rootDir, target, maxFiles = 60 }) {
  const py = resolvePythonBinary();
  if (!py) {
    return {
      empty: true,
      language: 'python',
      reason: 'Python 3 interpreter not available on host.',
    };
  }
  const absTarget = path.resolve(rootDir, target);
  if (!absTarget.startsWith(path.resolve(rootDir)) || !fs.existsSync(absTarget)) {
    throw new Error(`Target not found inside repo: ${target}`);
  }

  const sourceRoots = getPythonSourceRoots(rootDir);
  const stat = fs.statSync(absTarget);
  const seedFiles = stat.isDirectory()
    ? collectPythonFiles(rootDir, target, { maxFiles })
    : [path.relative(rootDir, absTarget).replace(/\\/g, '/')];

  const seen = new Set();
  const queue = [...seedFiles];
  const parsedMap = new Map();
  const adj = new Map();

  while (queue.length && seen.size < maxFiles) {
    const batch = [];
    while (queue.length && batch.length < 30 && seen.size + batch.length < maxFiles) {
      const f = queue.shift();
      if (seen.has(f)) continue;
      seen.add(f);
      batch.push(f);
    }
    if (!batch.length) break;
    const { results } = parsePythonFilesBatch(rootDir, batch);
    for (const rel of batch) {
      const info = results[rel];
      if (!info || info.error) continue;
      parsedMap.set(rel, info);
      const deps = new Set();
      for (const imp of info.imports || []) {
        const resolved = resolvePythonImport(rootDir, rel, imp, sourceRoots);
        if (resolved && resolved !== rel) {
          deps.add(resolved);
          if (!seen.has(resolved) && !queue.includes(resolved) && seen.size + queue.length < maxFiles) {
            queue.push(resolved);
          }
        }
      }
      adj.set(rel, [...deps].filter((d) => d !== rel));
    }
  }

  const nodeIds = [...parsedMap.keys()];
  const filteredAdj = new Map(nodeIds.map((id) => [id, (adj.get(id) || []).filter((d) => parsedMap.has(d))]));
  const reverseAdj = new Map(nodeIds.map((id) => [id, []]));
  const edges = [];
  for (const [from, deps] of filteredAdj.entries()) {
    for (const to of deps) {
      reverseAdj.get(to).push(from);
      edges.push({ from, to });
    }
  }

  const { layerMap, cycles } = computeLayersAndCycles(nodeIds, filteredAdj);
  const byLayer = new Map();
  for (const id of nodeIds) {
    const info = parsedMap.get(id);
    const layer = layerMap.get(id) || 0;
    const fileCard = {
      path: id,
      name: path.basename(id),
      dir: path.dirname(id).replace(/\\/g, '/') === '.' ? '/' : path.dirname(id).replace(/\\/g, '/'),
      loc: info.loc || 0,
      layer,
      isBedrock: (filteredAdj.get(id) || []).length === 0,
      downstreamCount: (filteredAdj.get(id) || []).length,
      upstreamCount: (reverseAdj.get(id) || []).length,
      functions: info.functions || [],
      classes: info.classes || [],
      interfaces: [],
      types: [],
      constants: info.constants || [],
      downstream: filteredAdj.get(id) || [],
      upstream: reverseAdj.get(id) || [],
    };
    if (!byLayer.has(layer)) byLayer.set(layer, []);
    byLayer.get(layer).push(fileCard);
  }

  const layers = [...byLayer.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([layer, files]) => ({
      layer,
      isBedrock: layer === 0,
      files: files.sort((a, b) => a.path.localeCompare(b.path)),
    }));

  const allFiles = layers.flatMap((l) => l.files);
  return {
    target,
    language: 'python',
    engine: `Python AST (${py.version})`,
    truncated: queue.length > 0,
    stats: {
      files: nodeIds.length,
      edges: edges.length,
      layers: layers.length,
      bedrockCount: allFiles.filter((f) => f.isBedrock).length,
      totalLoc: allFiles.reduce((s, f) => s + (f.loc || 0), 0),
      cyclesCount: cycles.length,
    },
    cycles,
    layers,
    edges,
    generatedAt: new Date().toISOString(),
  };
}

/** Build a repo-wide Python file DAG (layers, edges, cycles) using Python `ast`. */
export function buildPythonFileDag({ rootDir, maxFiles = 200 }) {
  const py = resolvePythonBinary();
  if (!py) return { available: false, reason: 'Python 3 interpreter not available on host.', files: [], edges: [], cycles: [], layers: [] };
  const files = collectPythonFiles(rootDir, '.', { maxFiles });
  if (!files.length) return { available: true, engine: `python-ast (${py.version})`, files: [], edges: [], cycles: [], layers: [] };

  const sourceRoots = getPythonSourceRoots(rootDir);
  const { results } = parsePythonFilesBatch(rootDir, files);
  const fileSet = new Set(files);
  const adj = new Map();
  const edges = [];

  for (const rel of files) {
    const info = results[rel];
    const deps = new Set();
    if (info && !info.error) {
      for (const imp of info.imports || []) {
        const resolved = resolvePythonImport(rootDir, rel, imp, sourceRoots);
        if (resolved && resolved !== rel && fileSet.has(resolved)) {
          deps.add(resolved);
        }
      }
    }
    const list = [...deps];
    adj.set(rel, list);
    for (const to of list) edges.push({ from: rel, to });
  }

  const { layerMap, cycles } = computeLayersAndCycles(files, adj);
  const byLayer = new Map();
  for (const f of files) {
    const l = layerMap.get(f) || 0;
    if (!byLayer.has(l)) byLayer.set(l, []);
    byLayer.get(l).push({ path: f, loc: results[f]?.loc || 0, lang: 'python' });
  }
  const layers = [...byLayer.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([layer, list]) => ({ layer, files: list.sort((a, b) => a.path.localeCompare(b.path)) }));

  return {
    available: true,
    engine: `python-ast (${py.version})`,
    files,
    edges,
    cycles,
    layers,
    maxLayer: layers.length ? layers[layers.length - 1].layer : 0,
  };
}
