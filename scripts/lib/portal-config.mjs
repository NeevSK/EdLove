/**
 * scripts/lib/portal-config.mjs
 *
 * Repo-Agnostic Configuration Loader & Auto-Detector.
 * Separates core portal/deps engine from repo-specific identity (apps, ontology,
 * verify scripts, CI files, external enrichers like rn-terrain).
 *
 * Resolution order:
 *   1. Explicit configPath / rootDir (--root, --config)
 *   2. <rootDir>/portal.config.json
 *   3. <rootDir>/docs/infra/portal.config.json
 *   4. Auto-detected defaults from repo marker files
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const CONFIG_CANDIDATES = ['portal.config.json', path.join('docs', 'infra', 'portal.config.json')];

function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function detectGitHubRepo(rootDir) {
  try {
    const raw = execFileSync('git', ['remote', 'get-url', 'origin'], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000,
    }).trim();
    const m = raw.match(/github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/i);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

function detectFlutterManifests(rootDir) {
  const found = [];
  if (fs.existsSync(path.join(rootDir, 'pubspec.yaml'))) {
    found.push('pubspec.yaml');
  }
  for (const parent of ['apps', 'packages']) {
    const dir = path.join(rootDir, parent);
    if (!fs.existsSync(dir)) continue;
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const rel = path.posix.join(parent, entry.name, 'pubspec.yaml');
        if (fs.existsSync(path.join(rootDir, rel))) found.push(rel);
      }
    } catch {}
  }
  return found;
}

function detectExpoManifests(rootDir) {
  const found = [];
  const candidates = [];
  if (fs.existsSync(path.join(rootDir, 'package.json'))) candidates.push('package.json');
  for (const parent of ['apps', 'packages']) {
    const dir = path.join(rootDir, parent);
    if (!fs.existsSync(dir)) continue;
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const rel = path.posix.join(parent, entry.name, 'package.json');
        if (fs.existsSync(path.join(rootDir, rel))) candidates.push(rel);
      }
    } catch {}
  }
  for (const rel of candidates) {
    const pkg = readJsonSafe(path.join(rootDir, rel));
    if (!pkg) continue;
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    if (pkg.expo || deps.expo) found.push(rel);
  }
  return found;
}

function autoDiscoverApps(rootDir) {
  const apps = [];
  const appsDir = path.join(rootDir, 'apps');
  if (fs.existsSync(appsDir)) {
    try {
      for (const entry of fs.readdirSync(appsDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const pkgRel = path.posix.join('apps', entry.name, 'package.json');
        const pubRel = path.posix.join('apps', entry.name, 'pubspec.yaml');
        const hasPkg = fs.existsSync(path.join(rootDir, pkgRel));
        const hasPub = fs.existsSync(path.join(rootDir, pubRel));
        if (!hasPkg && !hasPub) continue;
        const pkg = hasPkg ? readJsonSafe(path.join(rootDir, pkgRel)) : null;
        apps.push({
          id: entry.name,
          name: pkg?.name || entry.name,
          path: hasPkg ? pkgRel : pubRel,
          ecosystem: hasPub && !(pkg && (Object.keys(pkg.dependencies || {}).length || Object.keys(pkg.devDependencies || {}).length))
            ? 'pub'
            : 'npm',
          desc: pkg?.description || (hasPub ? 'Flutter / Dart application' : 'Workspace application'),
        });
      }
    } catch {}
  }
  if (fs.existsSync(path.join(rootDir, 'package.json'))) {
    const rootPkg = readJsonSafe(path.join(rootDir, 'package.json'));
    apps.push({
      id: 'root',
      name: rootPkg?.name || path.basename(rootDir),
      path: 'package.json',
      ecosystem: 'npm',
      desc: rootPkg?.description || 'Root package manifest',
    });
  } else if (fs.existsSync(path.join(rootDir, 'pubspec.yaml'))) {
    apps.push({
      id: 'root',
      name: path.basename(rootDir),
      path: 'pubspec.yaml',
      ecosystem: 'pub',
      desc: 'Root Flutter / Dart package manifest',
    });
  }
  return apps;
}

/** Detect repository ecosystem signals without requiring any config file. */
export function detectRepoSignals(rootDir = process.cwd()) {
  const absRoot = path.resolve(rootDir);
  const flutterManifests = detectFlutterManifests(absRoot);
  const expoManifests = detectExpoManifests(absRoot);
  const hasPackageJson = fs.existsSync(path.join(absRoot, 'package.json'));
  const hasPnpmWorkspace = fs.existsSync(path.join(absRoot, 'pnpm-workspace.yaml'));
  const hasPython = fs.existsSync(path.join(absRoot, 'pyproject.toml'));
  const hasMise = fs.existsSync(path.join(absRoot, 'mise.toml'));
  const hasNvmrc = fs.existsSync(path.join(absRoot, '.nvmrc'));
  const hasRustToolchain = fs.existsSync(path.join(absRoot, 'rust-toolchain.toml'));
  const hasFvmrc = fs.existsSync(path.join(absRoot, '.fvmrc'));
  const hasGitHubActions = fs.existsSync(path.join(absRoot, '.github', 'workflows'));
  const ontologyYaml = path.join(absRoot, 'docs', 'architecture', 'ontology', 'instances', 'deps-map.yaml');
  const ontologyJson = path.join(absRoot, 'docs', 'architecture', 'ontology', 'generated', 'deps-map.json');
  const hasOntology = fs.existsSync(ontologyYaml) || fs.existsSync(ontologyJson);

  return {
    hasPackageJson,
    hasPnpmWorkspace,
    hasExpo: expoManifests.length > 0,
    expoManifests,
    hasFlutter: flutterManifests.length > 0,
    flutterManifests,
    hasPython,
    hasMise,
    hasNvmrc,
    hasRustToolchain,
    hasFvmrc,
    hasGitHubActions,
    hasOntology,
  };
}

/**
 * Load normalized portal configuration for a target repository.
 * Works cleanly with zero config file on any Node, pnpm, Flutter, or hybrid repo.
 */
export function loadPortalConfig(rootDir = process.cwd(), { configPath = null } = {}) {
  const absRoot = path.resolve(rootDir);
  const signals = detectRepoSignals(absRoot);

  let resolvedConfigPath = null;
  let raw = {};
  const candidates = configPath
    ? [path.resolve(absRoot, configPath)]
    : CONFIG_CANDIDATES.map((rel) => path.join(absRoot, rel));

  for (const cand of candidates) {
    if (fs.existsSync(cand)) {
      const parsed = readJsonSafe(cand);
      if (parsed && typeof parsed === 'object') {
        resolvedConfigPath = cand;
        raw = parsed;
        break;
      }
    }
  }

  // Auto-detect active ecosystem adapters
  const autoAdapters = [];
  if (signals.hasPackageJson || signals.hasPnpmWorkspace) autoAdapters.push('pnpm-node');
  if (signals.hasExpo) autoAdapters.push('expo-rn');
  if (signals.hasFlutter) autoAdapters.push('dart-flutter');
  if (signals.hasPython) autoAdapters.push('python-uv');

  const adapters = Array.isArray(raw.adapters) && raw.adapters.length > 0 ? raw.adapters : autoAdapters;

  // Ledger path: honor config, reuse docs/infra/deps-decisions.json if it exists, else .portal/deps-decisions.json
  const defaultLedger = fs.existsSync(path.join(absRoot, 'docs', 'infra', 'deps-decisions.json')) || fs.existsSync(path.join(absRoot, 'docs', 'infra'))
    ? 'docs/infra/deps-decisions.json'
    : '.portal/deps-decisions.json';

  // Optional RN Terrain enricher (env var always wins over config)
  const envTerrainRoot = process.env.RN_TERRAIN_ROOT || null;
  const rawTerrain = raw.enrichers?.rnTerrain || {};
  const terrainRoot = envTerrainRoot || rawTerrain.root || null;
  const rnTerrain = {
    enabled: Boolean(rawTerrain.enabled || envTerrainRoot),
    root: terrainRoot,
    profilesPath: rawTerrain.profilesPath || (fs.existsSync(path.join(absRoot, 'reports', 'rn-terrain-profiles.json')) ? 'reports/rn-terrain-profiles.json' : null),
    packagesDbPath: rawTerrain.packagesDbPath || (terrainRoot ? path.join(terrainRoot, 'data', 'packages', 'rn_packages.db') : null),
    canonicalDbPath: rawTerrain.canonicalDbPath || (terrainRoot ? path.join(terrainRoot, 'packages', 'core', 'data', 'rn-terrain-canonical.db') : null),
    cliPath: rawTerrain.cliPath || (terrainRoot ? path.join(terrainRoot, 'packages', 'rn-terrain', 'bin', 'rn-terrain.js') : null),
  };

  // Optional Ontology enricher
  const rawOnt = raw.enrichers?.ontology || {};
  const ontology = {
    enabled: rawOnt.enabled !== undefined ? Boolean(rawOnt.enabled) : signals.hasOntology,
    yamlPath: rawOnt.yamlPath || 'docs/architecture/ontology/instances/deps-map.yaml',
    jsonPath: rawOnt.jsonPath || 'docs/architecture/ontology/generated/deps-map.json',
  };

  // Optional tool categories to probe (keeps non-RN repos focused)
  const defaultToolCategories = adapters.includes('expo-rn')
    ? ['rust', 'runtime', 'cloud']
    : ['rust', 'runtime'];

  const repoPkg = signals.hasPackageJson ? readJsonSafe(path.join(absRoot, 'package.json')) : null;
  const apps = Array.isArray(raw.apps) && raw.apps.length > 0 ? raw.apps : autoDiscoverApps(absRoot);

  const rawData = raw.data && typeof raw.data === 'object' ? raw.data : {};
  const resolveDataFile = (key) => {
    const rel = rawData[key];
    if (typeof rel !== 'string' || !rel.trim()) return null;
    const abs = path.resolve(absRoot, rel);
    if (!abs.startsWith(absRoot) || !fs.existsSync(abs)) return null;
    return rel.replace(/\\/g, '/');
  };
  const data = {
    architecture: resolveDataFile('architecture'),
    docs: resolveDataFile('docs'),
    sdlc: resolveDataFile('sdlc'),
    driftRules: resolveDataFile('driftRules'),
  };

  const hasGitNexus = fs.existsSync(path.join(absRoot, '.gitnexus', 'lbug'));
  const hasPermissionReport = fs.existsSync(path.join(absRoot, 'reports', 'permission-ecosystem-graph.json'));
  const hasWebStateReport = fs.existsSync(path.join(absRoot, 'reports', 'web-state-graph.json'));

  const defaultTabs = ['walkthrough', 'deps', 'drift', 'docs', 'dag', 'erd', 'intel'];
  if (data.sdlc) defaultTabs.push('matrix');
  if (hasPermissionReport) defaultTabs.push('permissions');
  if (hasWebStateReport) defaultTabs.push('web-state');

  return {
    rootDir: absRoot,
    configPath: resolvedConfigPath ? path.relative(absRoot, resolvedConfigPath).replace(/\\/g, '/') : null,
    name: raw.name || repoPkg?.name || path.basename(absRoot),
    port: Number(raw.port || process.env.PORTAL_PORT || 4242),
    adapters,
    signals,
    apps,
    ledgerPath: raw.ledgerPath || defaultLedger,
    expoManifestPaths: Array.isArray(raw.expoManifestPaths) ? raw.expoManifestPaths : signals.expoManifests,
    flutterManifestPaths: Array.isArray(raw.flutterManifestPaths) ? raw.flutterManifestPaths : signals.flutterManifests,
    ciTargets: Array.isArray(raw.ciTargets) ? raw.ciTargets : [],
    toolchainStreams: raw.toolchainStreams || null,
    toolCategories: Array.isArray(raw.toolCategories) ? raw.toolCategories : defaultToolCategories,
    verifySteps: Array.isArray(raw.verifySteps) ? raw.verifySteps : null,
    legacyScripts: Array.isArray(raw.legacyScripts) ? raw.legacyScripts : [],
    githubRepo: raw.githubRepo || detectGitHubRepo(absRoot),
    data,
    runtimeFlags: {
      hasGitNexus,
      hasPermissionReport,
      hasWebStateReport,
    },
    enrichers: {
      rnTerrain,
      ontology,
      antigravityBrains: {
        enabled: Boolean(raw.enrichers?.antigravityBrains?.enabled),
      },
    },
    tabs: Array.isArray(raw.tabs)
      ? raw.tabs.map((t) => (t === 'topological' ? 'dag' : t))
      : defaultTabs,
  };
}

/** Parse `--root`, `--port`, `--config` flags cleanly from argv. */
export function parsePortalArgs(argv = process.argv.slice(2)) {
  const getVal = (name) => {
    const eq = argv.find((a) => a.startsWith(`--${name}=`));
    if (eq) return eq.slice(name.length + 3);
    const idx = argv.indexOf(`--${name}`);
    if (idx !== -1 && argv[idx + 1] && !argv[idx + 1].startsWith('--')) return argv[idx + 1];
    return null;
  };
  const rootArg = getVal('root') || process.env.PORTAL_ROOT || null;
  const portArg = getVal('port') || process.env.PORTAL_PORT || null;
  const configArg = getVal('config') || process.env.PORTAL_CONFIG || null;
  return {
    rootDir: rootArg ? path.resolve(rootArg) : process.cwd(),
    port: portArg ? Number(portArg) : null,
    configPath: configArg || null,
  };
}
