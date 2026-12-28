/**
 * scripts/lib/adapters/dart-flutter.mjs
 *
 * Read-only Dart / Flutter ecosystem adapter.
 * Parses `pubspec.yaml` (dependencies, dev_dependencies, dependency_overrides, environment.sdk),
 * reads `.fvmrc` when present, and optionally queries `dart pub outdated --json` when Dart is installed.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { buildPackageLinks, loadDecisionsLedger } from '../deps-ledger.mjs';
import { isCommandAvailable, resolveInstallPlan } from '../host-env.mjs';
import { SHINY_TOOLS } from '../shiny-tools.mjs';
import { parseYaml } from '../structured-parsers.mjs';

/** Parse key sections of a pubspec.yaml using the real `yaml` AST parser. */
export function parsePubspecYaml(yamlText = '') {
  const result = {
    name: null,
    version: null,
    sdk: null,
    flutter: null,
    dependencies: {},
    devDependencies: {},
    dependencyOverrides: {},
  };

  let doc = {};
  try {
    doc = parseYaml(yamlText);
  } catch {
    return result;
  }

  result.name = doc.name || null;
  result.version = doc.version || null;
  result.sdk = doc.environment?.sdk || null;
  result.flutter = doc.environment?.flutter || null;

  const normalizeMap = (obj) => {
    const out = {};
    if (!obj || typeof obj !== 'object') return out;
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === 'string') out[k] = v;
      else if (v && typeof v === 'object') {
        if (v.sdk) out[k] = `sdk:${v.sdk}`;
        else if (v.path) out[k] = `path:${v.path}`;
        else if (v.git) out[k] = typeof v.git === 'string' ? `git:${v.git}` : `git:${v.git.url || 'repo'}`;
        else if (v.version) out[k] = String(v.version);
        else out[k] = 'complex';
      } else {
        out[k] = 'any';
      }
    }
    return out;
  };

  result.dependencies = normalizeMap(doc.dependencies);
  result.devDependencies = normalizeMap(doc.dev_dependencies);
  result.dependencyOverrides = normalizeMap(doc.dependency_overrides);
  return result;
}

/** Normalize `dart pub outdated --json` output into portal upgrade candidate rows. */
export function parseDartOutdatedJson(rawJson, { manifestRel = 'pubspec.yaml', ledger = null } = {}) {
  let parsed;
  try {
    parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
  } catch {
    return [];
  }
  const packages = Array.isArray(parsed?.packages) ? parsed.packages : [];
  const candidates = [];

  for (const pkg of packages) {
    const name = pkg.package;
    const current = pkg.current?.version || null;
    const resolvable = pkg.resolvable?.version || null;
    const latest = pkg.latest?.version || null;
    const target = latest || resolvable;
    if (!name || !current || !target || current === target) continue;

    const curMajor = current.split('.')[0];
    const tgtMajor = target.split('.')[0];
    const isMajor = curMajor !== tgtMajor;
    const isTransitive = pkg.kind === 'transitive';
    if (isTransitive) continue; // Keep cockpit focused on direct dependencies

    const bucket = isMajor ? 'MAJOR_REVIEW' : 'SAFE_PATCH_MINOR';
    const isResolvableNow = Boolean(resolvable && resolvable === target);
    candidates.push({
      name,
      current,
      target,
      resolvable,
      latest,
      diff: isMajor ? 'major' : 'minor',
      bucket,
      safeToAutoApply: false, // Read-only adapter in v1
      reason: isResolvableNow
        ? `pub.dev ${isMajor ? 'major' : 'minor/patch'} update (read-only)`
        : `pub.dev latest ${target} (resolvable: ${resolvable || 'constrained'}, read-only)`,
      ecosystem: 'pub',
      isNative: false,
      stackLayer: pkg.kind === 'dev' ? 'D2-TEST' : 'L4-APP-INFRA',
      sourceCount: 1,
      sources: [{ file: manifestRel, pkgName: path.dirname(manifestRel) || name, current }],
      links: buildPackageLinks({ name, target, ecosystem: 'pub' }),
      decision: ledger?.decisions?.[name] || null,
    });
  }

  return candidates;
}

function findFlutterManifests(rootDir, config) {
  if (Array.isArray(config?.flutterManifestPaths) && config.flutterManifestPaths.length > 0) {
    return config.flutterManifestPaths.filter((rel) => fs.existsSync(path.join(rootDir, rel)));
  }
  const found = [];
  if (fs.existsSync(path.join(rootDir, 'pubspec.yaml'))) found.push('pubspec.yaml');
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

export const dartFlutterAdapter = {
  id: 'dart-flutter',
  label: 'Dart / Flutter',
  ecosystem: 'pub',
  capabilities: {
    inventory: true,
    scan: true,
    apply: false, // Read-only in v1
    dossier: false,
  },

  detect(rootDir, config) {
    return findFlutterManifests(rootDir, config).length > 0;
  },

  getInventory(rootDir, config) {
    const manifests = findFlutterManifests(rootDir, config);
    const items = manifests.map((rel) => {
      const abs = path.join(rootDir, rel);
      const raw = fs.readFileSync(abs, 'utf8');
      const parsed = parsePubspecYaml(raw);
      const dir = path.dirname(abs);
      let fvmVersion = null;
      const fvmPath = path.join(dir, '.fvmrc');
      if (fs.existsSync(fvmPath)) {
        try {
          fvmVersion = JSON.parse(fs.readFileSync(fvmPath, 'utf8')).flutter || null;
        } catch {}
      }
      return {
        file: rel,
        name: parsed.name || path.basename(dir),
        version: parsed.version,
        sdk: parsed.sdk,
        flutter: parsed.flutter,
        fvmVersion,
        dependencyCount: Object.keys(parsed.dependencies).length,
        devDependencyCount: Object.keys(parsed.devDependencies).length,
        overrideCount: Object.keys(parsed.dependencyOverrides).length,
        dependencyOverrides: parsed.dependencyOverrides,
        dependencies: parsed.dependencies,
        devDependencies: parsed.devDependencies,
      };
    });

    return {
      adapterId: 'dart-flutter',
      manifestCount: items.length,
      overrideCount: items.reduce((sum, i) => sum + i.overrideCount, 0),
      manifests: items,
    };
  },

  async scan(rootDir, config, hostEnv) {
    const manifests = findFlutterManifests(rootDir, config);
    if (manifests.length === 0) return { status: 'not_applicable', candidates: [] };

    const hasDart = hostEnv?.tools?.dart?.installed ?? isCommandAvailable('dart', { timeout: 2500 });
    if (!hasDart) {
      const installPlan = resolveInstallPlan(SHINY_TOOLS.dart, hostEnv);
      return {
        status: 'tool_missing',
        tool: 'dart',
        installHint: installPlan?.display || 'Install Dart / Flutter SDK',
        candidates: [],
      };
    }

    const ledger = loadDecisionsLedger(rootDir, { config });
    const allCandidates = [];
    const errors = [];

    for (const rel of manifests) {
      const pkgDir = path.dirname(path.join(rootDir, rel));
      if (!fs.existsSync(path.join(pkgDir, 'pubspec.lock'))) {
        errors.push(`${rel}: missing pubspec.lock (run flutter pub get)`);
        continue;
      }
      try {
        const raw = execFileSync('dart', ['pub', 'outdated', '--json'], {
          cwd: pkgDir,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: 30000,
          shell: process.platform === 'win32',
        });
        const rows = parseDartOutdatedJson(raw, { manifestRel: rel, ledger });
        allCandidates.push(...rows);
      } catch (err) {
        const stdout = err?.stdout?.toString?.() || '';
        const parsedRows = parseDartOutdatedJson(stdout, { manifestRel: rel, ledger });
        if (parsedRows.length > 0) allCandidates.push(...parsedRows);
        else errors.push(`${rel}: ${(err.message || 'dart pub outdated failed').split(/\r?\n/)[0]}`);
      }
    }

    return {
      status: errors.length > 0 && allCandidates.length === 0 ? 'partial' : 'ok',
      tool: 'dart',
      detail: errors.length ? errors.join('; ') : `${manifests.length} pubspec(s) scanned`,
      candidates: allCandidates,
    };
  },

  buildLinks(pkgName, target) {
    return buildPackageLinks({ name: pkgName, target, ecosystem: 'pub' });
  },
};
