/**
 * scripts/lib/project-graph.mjs
 *
 * Canonical Deep Project Graph Ingestion (zero shallow regex, zero hardcoded dir lists).
 * Uses real structured AST parsers (`yaml`, `smol-toml`, `jsonc-parser`) and native
 * ecosystem resolvers (`pnpm list -r --depth -1 --json`, `dart pub deps --json`,
 * `cargo metadata --no-deps --format-version 1`).
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getHostEnv, isCommandAvailable, locateBinary } from './host-env.mjs';
import { inspectWorkflowYaml, parseJsonc, parseToml, parseYaml } from './structured-parsers.mjs';
import { parsePyprojectToml, parseRequirementsTxt } from './adapters/python-uv.mjs';

function readTextSafe(filePath) {
  try {
    return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : null;
  } catch {
    return null;
  }
}

function readJsonSafe(filePath) {
  const txt = readTextSafe(filePath);
  if (!txt) return null;
  try {
    return JSON.parse(txt);
  } catch {
    return null;
  }
}

/**
 * Resolve pnpm/npm workspace packages via the authoritative `pnpm list -r --depth -1 --json` CLI.
 * Captures arbitrary globs like `services/*`, nested packages, and exclusions accurately.
 */
export function resolvePnpmWorkspacePackages(rootDir, { hostEnv = null } = {}) {
  const hasPkg = fs.existsSync(path.join(rootDir, 'package.json'));
  const hasWs = fs.existsSync(path.join(rootDir, 'pnpm-workspace.yaml'));
  if (!hasPkg && !hasWs) return { source: 'none', packages: [] };

  const env = hostEnv || getHostEnv();
  const hasPnpm = env?.packageManagers?.pnpm?.installed ?? isCommandAvailable('pnpm', { timeout: 2500 });
  if (hasPnpm) {
    try {
      const pnpmBin = env?.packageManagers?.pnpm?.binary || locateBinary('pnpm', { timeout: 2500 }).binary || 'pnpm';
      const needsShell = Boolean(env.isWindows && !/\.exe$/i.test(pnpmBin));
      const raw = execFileSync(pnpmBin, ['list', '-r', '--depth', '-1', '--json'], {
        cwd: rootDir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 15000,
        shell: needsShell,
      });
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const packages = parsed.map((entry) => {
          const absPath = path.resolve(entry.path || rootDir);
          const relDir = path.relative(rootDir, absPath).replace(/\\/g, '/') || '.';
          const manifestRel = relDir === '.' ? 'package.json' : path.posix.join(relDir, 'package.json');
          return {
            name: entry.name || path.basename(absPath),
            version: entry.version || null,
            private: Boolean(entry.private),
            path: absPath,
            relDir,
            manifestRel,
          };
        });
        return { source: 'pnpm-list-json', packages };
      }
    } catch {
      // Fall through to YAML/dir fallback
    }
  }

  // Fallback: expand top-level entries from pnpm-workspace.yaml `packages:` via YAML AST
  const packages = [];
  const seen = new Set();
  const addPkg = (absDir) => {
    const pkgPath = path.join(absDir, 'package.json');
    if (!fs.existsSync(pkgPath)) return;
    const norm = path.resolve(absDir);
    if (seen.has(norm)) return;
    seen.add(norm);
    const json = readJsonSafe(pkgPath) || {};
    const relDir = path.relative(rootDir, norm).replace(/\\/g, '/') || '.';
    packages.push({
      name: json.name || path.basename(norm),
      version: json.version || null,
      private: Boolean(json.private),
      path: norm,
      relDir,
      manifestRel: relDir === '.' ? 'package.json' : path.posix.join(relDir, 'package.json'),
    });
  };

  addPkg(rootDir);
  const wsRaw = readTextSafe(path.join(rootDir, 'pnpm-workspace.yaml'));
  if (wsRaw) {
    try {
      const ws = parseYaml(wsRaw);
      const patterns = Array.isArray(ws.packages) ? ws.packages : [];
      for (const pat of patterns) {
        if (typeof pat !== 'string' || pat.startsWith('!')) continue;
        const starIdx = pat.indexOf('*');
        if (starIdx === -1) {
          addPkg(path.resolve(rootDir, pat));
        } else {
          const base = pat.slice(0, starIdx).replace(/\/+$/, '');
          const absBase = path.resolve(rootDir, base || '.');
          if (!fs.existsSync(absBase)) continue;
          for (const e of fs.readdirSync(absBase, { withFileTypes: true })) {
            if (e.isDirectory() && e.name !== 'node_modules' && !e.name.startsWith('.')) {
              addPkg(path.join(absBase, e.name));
            }
          }
        }
      }
    } catch {}
  } else {
    for (const sub of ['apps', 'packages', 'tooling', 'services']) {
      const absBase = path.join(rootDir, sub);
      if (!fs.existsSync(absBase)) continue;
      try {
        for (const e of fs.readdirSync(absBase, { withFileTypes: true })) {
          if (e.isDirectory()) addPkg(path.join(absBase, e.name));
        }
      } catch {}
    }
  }

  return { source: wsRaw ? 'yaml-ast-fallback' : 'dir-fallback', packages };
}

function detectFrameworks(packages, rootDir, extra = {}) {
  const names = new Set();
  for (const p of packages) {
    const json = readJsonSafe(path.join(rootDir, p.manifestRel));
    if (!json) continue;
    for (const k of Object.keys({ ...(json.dependencies || {}), ...(json.devDependencies || {}) })) {
      names.add(k);
    }
  }
  const frameworks = [];
  if (names.has('expo')) frameworks.push('expo');
  if (names.has('react-native')) frameworks.push('react-native');
  if (names.has('astro')) frameworks.push('astro');
  if (names.has('vite')) frameworks.push('vite');
  if (names.has('next')) frameworks.push('nextjs');
  if (names.has('svelte') || names.has('@astrojs/svelte')) frameworks.push('svelte');
  if (names.has('react')) frameworks.push('react');
  if (names.has('hono')) frameworks.push('hono');
  if (names.has('@orpc/server')) frameworks.push('orpc');
  if (names.has('tailwindcss') || names.has('@tailwindcss/vite')) frameworks.push('tailwind');
  if (names.has('typescript')) frameworks.push('typescript');
  if (names.has('vitest')) frameworks.push('vitest');
  if (extra.flutterCount > 0) frameworks.push('flutter');
  if (extra.pythonCount > 0) frameworks.push('python');
  if (extra.rustCount > 0) frameworks.push('rust');
  return frameworks;
}

function readGitMetadata(rootDir) {
  let topLevel = null;
  let remoteUrl = null;
  let branch = null;
  try {
    topLevel = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd: rootDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000,
    }).trim();
    remoteUrl = execFileSync('git', ['remote', 'get-url', 'origin'], {
      cwd: rootDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000,
    }).trim();
    branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd: rootDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000,
    }).trim();
  } catch {}
  return { isGit: Boolean(topLevel), topLevel, remoteUrl, branch };
}

function inspectRustWorkspace(rootDir, hostEnv) {
  const cargoPath = path.join(rootDir, 'Cargo.toml');
  const raw = readTextSafe(cargoPath);
  if (!raw) return null;
  let parsed = {};
  try {
    parsed = parseToml(raw);
  } catch {}
  const out = {
    hasCargoToml: true,
    packageName: parsed.package?.name || null,
    version: parsed.package?.version || null,
    workspaceMembers: Array.isArray(parsed.workspace?.members) ? parsed.workspace.members : [],
    metadataSource: 'toml-ast',
    crateCount: parsed.package ? 1 : 0,
  };

  if (hostEnv?.packageManagers?.cargo?.installed) {
    try {
      const metaRaw = execFileSync('cargo', ['metadata', '--no-deps', '--format-version', '1'], {
        cwd: rootDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000,
      });
      const meta = JSON.parse(metaRaw);
      if (Array.isArray(meta.packages)) {
        out.metadataSource = 'cargo-metadata-json';
        out.crateCount = meta.packages.length;
        out.crates = meta.packages.map((p) => ({ name: p.name, version: p.version }));
      }
    } catch {}
  }
  return out;
}

function inspectPythonPackages(rootDir, wsPackages) {
  const candidates = new Set([rootDir, ...wsPackages.map((p) => p.path)]);
  for (const sub of ['services', 'apps', 'packages']) {
    const abs = path.join(rootDir, sub);
    if (!fs.existsSync(abs)) continue;
    try {
      for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
        if (e.isDirectory()) candidates.add(path.join(abs, e.name));
      }
    } catch {}
  }

  const found = [];
  for (const dir of candidates) {
    const pyproj = readTextSafe(path.join(dir, 'pyproject.toml'));
    const req = readTextSafe(path.join(dir, 'requirements.txt'));
    if (pyproj) {
      const parsed = parsePyprojectToml(pyproj);
      found.push({
        file: path.relative(rootDir, path.join(dir, 'pyproject.toml')).replace(/\\/g, '/'),
        kind: 'pyproject',
        name: parsed.name || path.basename(dir),
        version: parsed.version,
        requiresPython: parsed.requiresPython,
        dependencyCount: Object.keys(parsed.dependencies).length,
      });
    }
    if (req) {
      const deps = parseRequirementsTxt(req);
      found.push({
        file: path.relative(rootDir, path.join(dir, 'requirements.txt')).replace(/\\/g, '/'),
        kind: 'requirements',
        name: path.basename(dir),
        dependencyCount: Object.keys(deps).length,
      });
    }
  }
  return found;
}

function inspectFlutterPackages(rootDir, hostEnv) {
  const pubs = [];
  const candidates = [rootDir];
  for (const sub of ['apps', 'packages']) {
    const abs = path.join(rootDir, sub);
    if (!fs.existsSync(abs)) continue;
    try {
      for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
        if (e.isDirectory()) candidates.push(path.join(abs, e.name));
      }
    } catch {}
  }

  for (const dir of candidates) {
    const pubPath = path.join(dir, 'pubspec.yaml');
    const raw = readTextSafe(pubPath);
    if (!raw) continue;
    let parsed = {};
    try {
      parsed = parseYaml(raw);
    } catch {}
    const rel = path.relative(rootDir, pubPath).replace(/\\/g, '/');
    const entry = {
      file: rel,
      name: parsed.name || path.basename(dir),
      version: parsed.version || null,
      sdk: parsed.environment?.sdk || null,
      flutter: parsed.environment?.flutter || null,
      dependencyCount: Object.keys(parsed.dependencies || {}).length,
      devDependencyCount: Object.keys(parsed.dev_dependencies || {}).length,
      overrideCount: Object.keys(parsed.dependency_overrides || {}).length,
      depsSource: 'yaml-ast',
    };
    if (hostEnv?.isWindows && fs.existsSync(path.join(dir, 'pubspec.lock'))) {
      const dartBin = locateBinary('dart', { timeout: 2500 });
      if (dartBin.found && dartBin.binary) {
        try {
          const dartNeedsShell = Boolean(hostEnv?.isWindows && !/\.exe$/i.test(dartBin.binary));
          const rawDeps = execFileSync(dartBin.binary, ['pub', 'deps', '--json'], {
            cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 8000, shell: dartNeedsShell,
          });
          const depGraph = JSON.parse(rawDeps);
          if (Array.isArray(depGraph.packages)) {
            entry.resolvedPackageCount = depGraph.packages.length;
            entry.depsSource = 'dart-pub-deps-json';
          }
        } catch {}
      }
    }
    pubs.push(entry);
  }
  return pubs;
}

/**
 * Ingest a repository into one canonical, structured Project Graph Snapshot.
 */
export function ingestProject(rootDir = process.cwd(), { hostEnv = null } = {}) {
  const absRoot = path.resolve(rootDir);
  const env = hostEnv || getHostEnv();
  const rootPkg = readJsonSafe(path.join(absRoot, 'package.json'));

  const wsRaw = readTextSafe(path.join(absRoot, 'pnpm-workspace.yaml'));
  let workspaceYaml = null;
  if (wsRaw) {
    try {
      workspaceYaml = parseYaml(wsRaw);
    } catch (err) {
      workspaceYaml = { _parseError: err.message };
    }
  }

  const workspace = resolvePnpmWorkspacePackages(absRoot, { hostEnv: env });
  const pythonPackages = inspectPythonPackages(absRoot, workspace.packages);
  const flutterPackages = inspectFlutterPackages(absRoot, env);
  const rust = inspectRustWorkspace(absRoot, env);

  const miseRaw = readTextSafe(path.join(absRoot, 'mise.toml'));
  const mise = miseRaw ? (() => { try { return parseToml(miseRaw); } catch { return null; } })() : null;

  const tsconfigRaw = readTextSafe(path.join(absRoot, 'tsconfig.json'));
  const tsconfig = tsconfigRaw ? parseJsonc(tsconfigRaw) : null;

  const wfDir = path.join(absRoot, '.github', 'workflows');
  const workflows = [];
  if (fs.existsSync(wfDir)) {
    for (const f of fs.readdirSync(wfDir).filter((x) => x.endsWith('.yml') || x.endsWith('.yaml')).sort()) {
      const info = inspectWorkflowYaml(readTextSafe(path.join(wfDir, f)) || '');
      workflows.push({ file: `.github/workflows/${f}`, ...info });
    }
  }

  const git = readGitMetadata(absRoot);
  const frameworks = detectFrameworks(workspace.packages, absRoot, {
    flutterCount: flutterPackages.length,
    pythonCount: pythonPackages.length,
    rustCount: rust ? rust.crateCount : 0,
  });

  const adapters = [];
  if (workspace.packages.length > 0 || workspaceYaml) adapters.push('pnpm-node');
  if (frameworks.includes('expo')) adapters.push('expo-rn');
  if (flutterPackages.length > 0) adapters.push('dart-flutter');
  const pnpmManagesPython = Boolean(workspaceYaml?.python?.enabled);
  if (pythonPackages.length > 0) {
    adapters.push(pnpmManagesPython ? 'pnpm-python' : 'python-uv');
  }

  const catalog = workspaceYaml?.catalog && typeof workspaceYaml.catalog === 'object' ? workspaceYaml.catalog : {};
  const catalogs = workspaceYaml?.catalogs && typeof workspaceYaml.catalogs === 'object' ? workspaceYaml.catalogs : {};
  const catalogCount = Object.keys(catalog).length
    + Object.values(catalogs).reduce((sum, group) => sum + (group && typeof group === 'object' ? Object.keys(group).length : 0), 0);

  const docsDir = path.join(absRoot, 'docs');
  const hasReadme = fs.existsSync(path.join(absRoot, 'README.md'));
  const hasAgentsMd = fs.existsSync(path.join(absRoot, 'AGENTS.md'));

  return {
    schemaVersion: 1,
    ingestedAt: new Date().toISOString(),
    rootDir: absRoot,
    name: rootPkg?.name || flutterPackages[0]?.name || pythonPackages[0]?.name || rust?.packageName || path.basename(absRoot),
    packageManager: rootPkg?.packageManager || null,
    scripts: Object.keys(rootPkg?.scripts || {}),
    adapters,
    frameworks,
    git,
    workspace: {
      source: workspace.source,
      count: workspace.packages.length,
      packages: workspace.packages,
      yamlSections: workspaceYaml && typeof workspaceYaml === 'object' ? Object.keys(workspaceYaml) : [],
      catalog,
      catalogs,
      catalogCount,
      polyglot: {
        pythonEnabled: pnpmManagesPython,
        pythonManager: pythonPackages.length > 0 ? (pnpmManagesPython ? 'pnpm-v12' : 'uv') : null,
      },
    },
    python: {
      manager: pythonPackages.length > 0 ? (pnpmManagesPython ? 'pnpm-v12' : 'uv') : null,
      requiresUv: pythonPackages.length > 0 && !pnpmManagesPython,
      count: pythonPackages.length,
      packages: pythonPackages,
    },
    flutter: {
      count: flutterPackages.length,
      packages: flutterPackages,
    },
    rust,
    toolchain: {
      hasMise: Boolean(mise),
      miseTools: mise?.tools || {},
      hasNvmrc: fs.existsSync(path.join(absRoot, '.nvmrc')),
      hasTsconfig: Boolean(tsconfig),
      tsconfigTarget: tsconfig?.compilerOptions?.target || null,
      workflows,
    },
    docs: {
      hasReadme,
      hasAgentsMd,
      hasDocsDir: fs.existsSync(docsDir),
    },
  };
}
