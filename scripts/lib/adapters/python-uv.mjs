/**
 * scripts/lib/adapters/python-uv.mjs
 *
 * Read-only Python / uv ecosystem adapter.
 * Parses `pyproject.toml` via `smol-toml` (PEP 621 `[project.dependencies]`,
 * `[project.optional-dependencies]`, `[dependency-groups]`) and `requirements.txt`,
 * both at repo root and inside discovered workspace packages (e.g. `placid/services/engine-py`).
 */

import fs from 'node:fs';
import path from 'node:path';
import { buildPackageLinks } from '../deps-ledger.mjs';
import { parseToml, parseYaml } from '../structured-parsers.mjs';

/** Parse a PEP 508 dependency specifier like "pydantic>=2.0,<3" -> { name, spec }. */
export function parsePep508(rawSpec) {
  const cleaned = String(rawSpec || '').split(';')[0].trim();
  if (!cleaned || cleaned.startsWith('#') || cleaned.startsWith('-')) return null;
  const m = cleaned.match(/^([A-Za-z0-9_.-]+)(?:\[[^\]]+\])?\s*(.*)$/);
  if (!m) return null;
  return { name: m[1], spec: (m[2] || '*').trim() || '*' };
}

/** Parse pyproject.toml text cleanly using `smol-toml`. */
export function parsePyprojectToml(tomlText = '') {
  const out = {
    name: null,
    version: null,
    requiresPython: null,
    dependencies: {},
    optionalDependencies: {},
    dependencyGroups: {},
  };
  let data;
  try {
    data = parseToml(tomlText);
  } catch {
    return out;
  }

  out.name = data.project?.name || data.tool?.poetry?.name || null;
  out.version = data.project?.version || data.tool?.poetry?.version || null;
  out.requiresPython = data.project?.['requires-python'] || null;

  for (const raw of Array.isArray(data.project?.dependencies) ? data.project.dependencies : []) {
    const parsed = parsePep508(raw);
    if (parsed) out.dependencies[parsed.name] = parsed.spec;
  }

  if (data.project?.['optional-dependencies'] && typeof data.project['optional-dependencies'] === 'object') {
    for (const [group, list] of Object.entries(data.project['optional-dependencies'])) {
      if (!Array.isArray(list)) continue;
      out.optionalDependencies[group] = {};
      for (const raw of list) {
        const parsed = parsePep508(raw);
        if (parsed) out.optionalDependencies[group][parsed.name] = parsed.spec;
      }
    }
  }

  if (data['dependency-groups'] && typeof data['dependency-groups'] === 'object') {
    for (const [group, list] of Object.entries(data['dependency-groups'])) {
      if (!Array.isArray(list)) continue;
      out.dependencyGroups[group] = {};
      for (const raw of list) {
        if (typeof raw !== 'string') continue;
        const parsed = parsePep508(raw);
        if (parsed) out.dependencyGroups[group][parsed.name] = parsed.spec;
      }
    }
  }

  // Fallback for Poetry-style projects
  if (Object.keys(out.dependencies).length === 0 && data.tool?.poetry?.dependencies) {
    for (const [name, val] of Object.entries(data.tool.poetry.dependencies)) {
      if (name.toLowerCase() === 'python') {
        out.requiresPython = typeof val === 'string' ? val : null;
        continue;
      }
      out.dependencies[name] = typeof val === 'string' ? val : (val?.version || '*');
    }
  }

  return out;
}

/** Parse requirements.txt lines cleanly. */
export function parseRequirementsTxt(text = '') {
  const deps = {};
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.replace(/\s+#.*$/, '').trim();
    if (!line || line.startsWith('#') || line.startsWith('-')) continue;
    const parsed = parsePep508(line);
    if (parsed) deps[parsed.name] = parsed.spec;
  }
  return deps;
}

function findPythonManifests(rootDir, workspaceDirs = []) {
  const found = new Set();
  const candidates = new Set([rootDir]);
  for (const wd of workspaceDirs) {
    if (wd) candidates.add(path.resolve(rootDir, wd));
  }
  // Check common shallow Python dirs when not already covered by pnpm workspace discovery
  for (const sub of ['services', 'packages', 'apps', 'backend', 'python']) {
    const abs = path.join(rootDir, sub);
    if (!fs.existsSync(abs)) continue;
    try {
      for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
        if (entry.isDirectory()) candidates.add(path.join(abs, entry.name));
      }
    } catch {}
  }

  for (const dir of candidates) {
    for (const file of ['pyproject.toml', 'requirements.txt']) {
      const full = path.join(dir, file);
      if (fs.existsSync(full)) {
        found.add(path.relative(rootDir, full).replace(/\\/g, '/'));
      }
    }
  }
  return [...found].sort();
}

export const pythonUvAdapter = {
  id: 'python-uv',
  label: 'Python / uv',
  ecosystem: 'pypi',
  capabilities: {
    inventory: true,
    scan: false, // Read-only metadata & links in v1
    apply: false,
    dossier: false,
  },

  detect(rootDir, config) {
    const wsDirs = (config?.apps || []).map((a) => (a.path ? path.dirname(a.path) : ''));
    return findPythonManifests(rootDir, wsDirs).length > 0;
  },

  getInventory(rootDir, config) {
    const wsDirs = (config?.apps || []).map((a) => (a.path ? path.dirname(a.path) : ''));
    const manifests = findPythonManifests(rootDir, wsDirs);
    const items = [];
    let totalDeps = 0;

    for (const rel of manifests) {
      const abs = path.join(rootDir, rel);
      const raw = fs.readFileSync(abs, 'utf8');
      if (rel.endsWith('pyproject.toml')) {
        const parsed = parsePyprojectToml(raw);
        const count = Object.keys(parsed.dependencies).length;
        totalDeps += count;
        items.push({
          file: rel,
          kind: 'pyproject',
          name: parsed.name || path.basename(path.dirname(abs)),
          version: parsed.version,
          requiresPython: parsed.requiresPython,
          dependencyCount: count,
          dependencies: parsed.dependencies,
          optionalDependencies: parsed.optionalDependencies,
          dependencyGroups: parsed.dependencyGroups,
        });
      } else {
        const deps = parseRequirementsTxt(raw);
        const count = Object.keys(deps).length;
        totalDeps += count;
        items.push({
          file: rel,
          kind: 'requirements',
          name: path.basename(path.dirname(abs)),
          dependencyCount: count,
          dependencies: deps,
        });
      }
    }

    const hasPnpmPython = (() => {
      try {
        const wsPath = path.join(rootDir, 'pnpm-workspace.yaml');
        if (!fs.existsSync(wsPath)) return false;
        return Boolean(parseYaml(fs.readFileSync(wsPath, 'utf8'))?.python?.enabled);
      } catch {
        return false;
      }
    })();

    return {
      adapterId: hasPnpmPython ? 'pnpm-python' : 'python-uv',
      manager: hasPnpmPython ? 'pnpm-v12' : 'uv',
      requiresUv: !hasPnpmPython,
      manifestCount: items.length,
      dependencyCount: totalDeps,
      hasPylock: fs.existsSync(path.join(rootDir, 'pylock.toml')),
      hasUvLock: fs.existsSync(path.join(rootDir, 'uv.lock')),
      manifests: items,
    };
  },

  buildLinks(pkgName, target) {
    return buildPackageLinks({ name: pkgName, target, ecosystem: 'pypi' });
  },
};
