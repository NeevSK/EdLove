/**
 * scripts/lib/deps-inventory.mjs
 *
 * Atomic, read-only Governance & Exclusion Inventory (Layer 1).
 * Single source of truth for parsing:
 *   - All workspace package.json manifests (dependencies, devDependencies, peerDependencies, engines.node)
 *   - pnpm-workspace.yaml sections: overrides (direct, selector `>`, alias `npm:`/`link:`, removed `-`),
 *     minimumReleaseAge, minimumReleaseAgeExclude, patchedDependencies (+ pnpm 12.30 configDependencies),
 *     allowUnusedPatches, packageExtensions, allowBuilds
 *   - Expo manifests (configured expoManifestPaths): expo.install.exclude & expo.doctor.reactNativeDirectoryCheck.exclude
 *   - Plane 1 Dependency Ontology (waivers, sacred pins, stale canonical pins)
 *   - Legacy script redundancy vs unique-capability matrix
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import semver from 'semver';
import { getCohortLookup, getWaiversRecord } from './ontology-deps.mjs';
import { parseYaml } from './structured-parsers.mjs';

/** Canonical map of legacy scripts -> atomic owner + unique capabilities still in legacy file. */
export const LEGACY_SCRIPT_MAP = [
  {
    script: 'scripts/harmonize-dependencies.mjs',
    atomicOwner: 'scripts/lib/deps-inventory.mjs + scripts/lib/deps-engine.mjs',
    status: 'shimmed_ready',
    uniqueCapabilities: [],
    note: 'Manifest cohort check/write only; did not inspect overrides:. Safe to retire after deps-cli drift/audit proves parity.',
  },
  {
    script: 'scripts/sync-toolchain.mjs',
    atomicOwner: 'scripts/lib/deps-toolchain.mjs',
    status: 'shimmed_ready',
    uniqueCapabilities: [],
    note: 'Now delegates to deps-toolchain.mjs which also covers CI pnpm/action-setup auto mode and engines.node.',
  },
  {
    script: 'scripts/check-toolchain.mjs',
    atomicOwner: 'scripts/lib/deps-toolchain.mjs',
    status: 'partial_unique',
    uniqueCapabilities: ['Doppler CLI presence check'],
    note: 'Keep until Doppler presence check is moved into deps-toolchain.mjs or kept in verify-doppler-config.mjs.',
  },
  {
    script: 'scripts/audit-ecosystem-radar.mjs',
    atomicOwner: 'scripts/lib/deps-engine.mjs + scripts/lib/deps-toolchain.mjs',
    status: 'partial_unique',
    uniqueCapabilities: ['Full winget upgrade scan across system tools', 'All-package nightly dist-tag sweep'],
    note: 'Keep --devtools / --all capabilities until needed in CLI/Portal; standard cohort radar is already in deps-engine.',
  },
  {
    script: 'scripts/sync-deps-ontology.mjs',
    atomicOwner: 'scripts/sync-deps-ontology.mjs (Plane 1 ontology generator)',
    status: 'distinct_keep',
    uniqueCapabilities: ['Rebuilds deps-map.yaml from rn_packages.db + registry.json + combos.json'],
    note: 'Not redundant — keep as the ontology compiler.',
  },
  {
    script: 'scripts/audit-version-drift.mjs',
    atomicOwner: 'scripts/audit-version-drift.mjs (AST dialect linter)',
    status: 'distinct_keep',
    uniqueCapabilities: ['Code-level deprecated symbol & dialect AST checks (React 19 / RN / Worklets)'],
    note: 'Manifest drift overlaps deps-cli; code-level dialect AST check is unique — keep.',
  },
  {
    script: 'scripts/check-shiny-tools.mjs',
    atomicOwner: 'scripts/lib/shiny-tools.mjs + scripts/lib/deps-toolchain.mjs',
    status: 'partial_unique',
    uniqueCapabilities: ['Interactive CLI auto-install prompts for missing Rust tools'],
    note: 'Read-only detection is now inside deps-toolchain.mjs; keep interactive installer for onboarding.',
  },
  {
    script: 'scripts/serve-dashboard.mjs',
    atomicOwner: 'scripts/deps-cli.mjs ui -> tooling/portal/server/portalServer.mjs',
    status: 'wrapper_redundant',
    uniqueCapabilities: [],
    note: 'Pure 17-line forwarding wrapper. Safe to retire once callers use `pnpm run deps`.',
  },
];

/** Collect all workspace package.json paths (reads pnpm-workspace.yaml `packages:` globs via YAML AST). */
export function listWorkspaceManifestPaths(rootDir = process.cwd(), { resolvedPackages = null } = {}) {
  if (Array.isArray(resolvedPackages) && resolvedPackages.length > 0) {
    return [...new Set(resolvedPackages.map((p) => p.manifestRel).filter((rel) => existsSync(path.join(rootDir, rel))))];
  }
  const files = new Set();
  if (existsSync(path.join(rootDir, 'package.json'))) files.add('package.json');

  const wsPath = path.join(rootDir, 'pnpm-workspace.yaml');
  let expandedFromWs = false;
  if (existsSync(wsPath)) {
    try {
      const ws = parseYaml(readFileSync(wsPath, 'utf8'));
      if (Array.isArray(ws.packages) && ws.packages.length > 0) {
        expandedFromWs = true;
        for (const pat of ws.packages) {
          if (typeof pat !== 'string' || pat.startsWith('!')) continue;
          const starIdx = pat.indexOf('*');
          if (starIdx === -1) {
            const rel = path.posix.join(pat.replace(/\\/g, '/'), 'package.json');
            if (existsSync(path.join(rootDir, rel))) files.add(rel);
          } else {
            const base = pat.slice(0, starIdx).replace(/\/+$/, '');
            const absBase = path.join(rootDir, base || '.');
            if (!existsSync(absBase)) continue;
            for (const entry of readdirSync(absBase, { withFileTypes: true })) {
              if (!entry.isDirectory() || entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
              const rel = path.posix.join(base, entry.name, 'package.json');
              if (existsSync(path.join(rootDir, rel))) files.add(rel);
            }
          }
        }
      }
    } catch {}
  }

  if (!expandedFromWs) {
    for (const dir of ['apps', 'packages', 'tooling', 'services']) {
      const abs = path.join(rootDir, dir);
      if (!existsSync(abs)) continue;
      for (const entry of readdirSync(abs)) {
        const rel = path.posix.join(dir, entry, 'package.json');
        if (existsSync(path.join(rootDir, rel))) files.add(rel);
      }
    }
  }
  return [...files];
}

/** Parse pnpm-workspace.yaml governance sections using the real `yaml` AST parser. */
export function parseWorkspaceYamlGovernance(wsYamlText = '') {
  let doc = {};
  try {
    doc = parseYaml(wsYamlText);
  } catch {
    doc = {};
  }

  const minimumReleaseAgeMinutes = Number.isFinite(Number(doc.minimumReleaseAge))
    ? Number(doc.minimumReleaseAge)
    : 1440;
  const allowUnusedPatches = typeof doc.allowUnusedPatches === 'boolean' ? doc.allowUnusedPatches : null;
  const minimumReleaseAgeExclude = Array.isArray(doc.minimumReleaseAgeExclude)
    ? doc.minimumReleaseAgeExclude.map((v) => String(v).trim()).filter(Boolean)
    : [];

  const directOverrides = {};
  const selectorOverrides = [];
  const aliasOverrides = {};
  const removedOverrides = [];

  if (doc.overrides && typeof doc.overrides === 'object') {
    for (const [key, rawVal] of Object.entries(doc.overrides)) {
      const value = String(rawVal ?? '').trim();
      if (key.includes('>')) {
        selectorOverrides.push({ selector: key, value });
      } else if (value === '-') {
        removedOverrides.push(key);
      } else if (value.startsWith('npm:') || value.startsWith('link:')) {
        aliasOverrides[key] = value;
      } else {
        directOverrides[key] = value;
      }
    }
  }

  const patchedDependencies = [];
  if (doc.patchedDependencies && typeof doc.patchedDependencies === 'object') {
    for (const [spec, rawPath] of Object.entries(doc.patchedDependencies)) {
      const patchPath = String(rawPath ?? '').trim();
      const atIdx = spec.lastIndexOf('@');
      const hasVer = atIdx > 0;
      const pkgName = hasVer ? spec.slice(0, atIdx) : spec;
      const targetVersion = hasVer ? spec.slice(atIdx + 1) : null;
      const fileVerMatch = patchPath.match(/@(\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9.-]+)?)\.patch$/);
      const patchFileVersion = fileVerMatch ? fileVerMatch[1] : null;
      const isConfigDep = patchPath.includes('.pnpm-config/') || patchPath.startsWith('config:');
      patchedDependencies.push({
        spec,
        pkgName,
        targetVersion,
        patchPath,
        patchFileVersion,
        source: isConfigDep ? 'configDependency' : 'local',
        versionMismatch: Boolean(targetVersion && patchFileVersion && targetVersion !== patchFileVersion),
      });
    }
  }

  const configDependencies = [];
  if (doc.configDependencies && typeof doc.configDependencies === 'object') {
    for (const [name, spec] of Object.entries(doc.configDependencies)) {
      configDependencies.push({ name, spec: String(spec ?? '').trim() });
    }
  }

  const allowBuilds = [];
  if (doc.allowBuilds && typeof doc.allowBuilds === 'object') {
    for (const [name, allowed] of Object.entries(doc.allowBuilds)) {
      allowBuilds.push({ name, allowed: Boolean(allowed) });
    }
  }

  const packageExtensions = doc.packageExtensions && typeof doc.packageExtensions === 'object'
    ? Object.keys(doc.packageExtensions)
    : [];

  const knownKeys = new Set([
    'packages', 'overrides', 'minimumReleaseAge', 'minimumReleaseAgeExclude',
    'allowUnusedPatches', 'patchedDependencies', 'configDependencies', 'allowBuilds', 'packageExtensions',
    'catalog', 'catalogs', 'python',
  ]);
  const extraSections = {};
  for (const [k, v] of Object.entries(doc)) {
    if (!knownKeys.has(k)) extraSections[k] = v;
  }
  const catalog = doc.catalog && typeof doc.catalog === 'object' ? doc.catalog : {};
  const catalogs = doc.catalogs && typeof doc.catalogs === 'object' ? doc.catalogs : {};
  const pnpmPythonEnabled = Boolean(doc.python?.enabled);

  return {
    minimumReleaseAgeMinutes,
    minimumReleaseAgeExclude,
    allowUnusedPatches,
    directOverrides,
    selectorOverrides,
    aliasOverrides,
    removedOverrides,
    patchedDependencies,
    configDependencies,
    allowBuilds,
    packageExtensions,
    catalog,
    catalogs,
    pnpmPythonEnabled,
    extraSections,
  };
}

/** Strict override parser returning only direct pkg -> version entries (compat helper). */
export function parseWorkspaceOverrides(wsYamlText) {
  return parseWorkspaceYamlGovernance(wsYamlText).directOverrides;
}

/** Compare direct overrides against all workspace manifest sections (including peerDependencies). */
export function detectOverrideMismatches(rootDir = process.cwd(), preParsed = null) {
  const wsPath = path.join(rootDir, 'pnpm-workspace.yaml');
  if (!preParsed && !existsSync(wsPath)) return [];
  const overrides = preParsed || parseWorkspaceOverrides(readFileSync(wsPath, 'utf8'));
  const mismatches = [];
  for (const rel of listWorkspaceManifestPaths(rootDir)) {
    try {
      const json = JSON.parse(readFileSync(path.join(rootDir, rel), 'utf8'));
      for (const section of ['dependencies', 'devDependencies', 'peerDependencies']) {
        const deps = json[section] || {};
        for (const [name, declared] of Object.entries(deps)) {
          if (!Object.hasOwn(overrides, name)) continue;
          const overrideVal = overrides[name];
          if (overrideVal === '-' || overrideVal === '*' || overrideVal.startsWith('link:') || overrideVal.startsWith('npm:')) {
            continue;
          }
          if (declared !== overrideVal && !declared.startsWith('workspace:')) {
            mismatches.push({ name, override: overrideVal, declared, file: rel, section });
          }
        }
      }
    } catch {}
  }
  return mismatches;
}

/** Full read-only governance & blind-spot inventory (zero network calls, <300ms). */
export function collectGovernanceInventory(rootDir = process.cwd(), { config = null } = {}) {
  const wsPath = path.join(rootDir, 'pnpm-workspace.yaml');
  const hasPnpmWorkspace = existsSync(wsPath);
  const wsText = hasPnpmWorkspace ? readFileSync(wsPath, 'utf8') : '';
  const ws = parseWorkspaceYamlGovernance(wsText);

  const manifestEntries = [];
  const installedDeclared = new Map();
  const engineMismatches = [];
  let rootNodeEngine = null;

  for (const rel of listWorkspaceManifestPaths(rootDir)) {
    try {
      const json = JSON.parse(readFileSync(path.join(rootDir, rel), 'utf8'));
      if (rel === 'package.json') rootNodeEngine = json.engines?.node || null;
      manifestEntries.push({
        file: rel,
        name: json.name || rel,
        enginesNode: json.engines?.node || null,
        expo: json.expo || null,
      });
      for (const section of ['dependencies', 'devDependencies', 'peerDependencies']) {
        for (const [pkg, ver] of Object.entries(json[section] || {})) {
          if (!installedDeclared.has(pkg)) installedDeclared.set(pkg, []);
          installedDeclared.get(pkg).push({ file: rel, section, version: ver });
        }
      }
    } catch {}
  }

  for (const m of manifestEntries) {
    if (m.file !== 'package.json' && m.enginesNode && rootNodeEngine && m.enginesNode !== rootNodeEngine) {
      engineMismatches.push({ file: m.file, name: m.name, declared: m.enginesNode, rootExpected: rootNodeEngine });
    }
  }

  const overrideMismatches = detectOverrideMismatches(rootDir, ws.directOverrides);

  // Enrich minimumReleaseAgeExclude entries with staleness classification
  const releaseAgeExclusions = ws.minimumReleaseAgeExclude.map((pattern) => {
    const isWildcard = pattern.includes('*');
    const atIdx = pattern.lastIndexOf('@');
    const hasExactPin = !isWildcard && atIdx > 0;
    const pkgName = hasExactPin ? pattern.slice(0, atIdx) : pattern;
    const pinnedVer = hasExactPin ? pattern.slice(atIdx + 1) : null;
    let status = isWildcard ? 'wildcard' : 'active';
    if (hasExactPin && semver.valid(pinnedVer)) {
      const usages = installedDeclared.get(pkgName) || [];
      const current = usages.map((u) => semver.coerce(u.version)?.version).find(Boolean);
      if (current && semver.gt(current, pinnedVer)) status = 'stale_exact_pin';
    }
    return { pattern, pkgName, pinnedVer, status };
  });

  // Enrich patchedDependencies with disk existence & pnpm 12.30 readiness metadata
  const patchedDependencies = ws.patchedDependencies.map((p) => {
    const absPatch = path.resolve(rootDir, p.patchPath);
    const fileExists = p.source === 'configDependency' ? true : existsSync(absPatch);
    return { ...p, fileExists };
  });

  // Expo exclusions (config-driven or auto-detected across any manifest with `expo.install` / `expo.doctor`)
  const configuredExpoPaths = Array.isArray(config?.expoManifestPaths) && config.expoManifestPaths.length > 0
    ? config.expoManifestPaths
    : null;
  const expoManifests = configuredExpoPaths
    ? manifestEntries.filter((m) => configuredExpoPaths.includes(m.file))
    : manifestEntries.filter((m) => Boolean(m.expo?.install?.exclude || m.expo?.doctor?.reactNativeDirectoryCheck?.exclude));

  const expoInstallExclude = [];
  const expoDoctorExclude = [];
  for (const em of expoManifests) {
    let pkgDeps = new Set();
    try {
      const j = JSON.parse(readFileSync(path.join(rootDir, em.file), 'utf8'));
      pkgDeps = new Set([...Object.keys(j.dependencies || {}), ...Object.keys(j.devDependencies || {})]);
    } catch {}
    for (const name of em.expo?.install?.exclude || []) {
      expoInstallExclude.push({ name, file: em.file, stillInstalled: pkgDeps.has(name) });
    }
    for (const name of em.expo?.doctor?.reactNativeDirectoryCheck?.exclude || []) {
      expoDoctorExclude.push({ name, file: em.file, stillInstalled: pkgDeps.has(name) });
    }
  }

  // Ontology waivers, sacred pins, and stale canonical pins (skipped cleanly when disabled/absent)
  let ontologyWaivers = [];
  let sacredPins = [];
  let staleOntologyPins = [];
  const ontologyEnabled = config?.enrichers?.ontology?.enabled !== false;
  let hasOntology = false;
  if (ontologyEnabled) {
    try {
      const waiversRecord = getWaiversRecord(rootDir);
      hasOntology = true;
      ontologyWaivers = Object.entries(waiversRecord).map(([name, info]) => ({ name, ...info }));
      const cohortLookup = getCohortLookup(rootDir);
      for (const [pkg, info] of cohortLookup.entries()) {
        if (info.governance === 'SACRED_INVIOLABLE') {
          sacredPins.push({ name: pkg, canonical: info.canonical, cohortId: info.cohortId, cohortName: info.cohortName });
        }
        const usages = installedDeclared.get(pkg) || [];
        const canonSem = semver.coerce(info.canonical, { includePrerelease: true });
        for (const u of usages) {
          if (u.version.startsWith('workspace:')) continue;
          const decSem = semver.coerce(u.version, { includePrerelease: true });
          if (canonSem && decSem && semver.gt(decSem, canonSem)) {
            staleOntologyPins.push({
              name: pkg,
              ontologyCanonical: info.canonical,
              manifestVersion: u.version,
              file: u.file,
              section: u.section,
              cohortId: info.cohortId,
            });
            break;
          }
        }
      }
    } catch {}
  }

  // Include legacyScriptOverlap only for scripts that actually exist in this repo (or explicitly configured)
  const legacyScriptOverlap = Array.isArray(config?.legacyScripts) && config.legacyScripts.length > 0
    ? config.legacyScripts
    : LEGACY_SCRIPT_MAP.filter((l) => existsSync(path.join(rootDir, l.script)));

  const summary = {
    manifestCount: manifestEntries.length,
    directOverrideCount: Object.keys(ws.directOverrides).length,
    selectorOverrideCount: ws.selectorOverrides.length,
    aliasOverrideCount: Object.keys(ws.aliasOverrides).length,
    removedOverrideCount: ws.removedOverrides.length,
    overrideMismatchCount: overrideMismatches.length,
    engineMismatchCount: engineMismatches.length,
    releaseAgeExcludeCount: releaseAgeExclusions.length,
    staleExcludeCount: releaseAgeExclusions.filter((e) => e.status === 'stale_exact_pin').length,
    patchCount: patchedDependencies.length,
    patchMismatchCount: patchedDependencies.filter((p) => p.versionMismatch || !p.fileExists).length,
    configDependencyCount: ws.configDependencies.length,
    allowBuildsCount: ws.allowBuilds.length,
    allowBuildsDeniedCount: ws.allowBuilds.filter((b) => !b.allowed).length,
    packageExtensionCount: ws.packageExtensions.length,
    catalogCount: Object.keys(ws.catalog || {}).length,
    pnpmPythonEnabled: Boolean(ws.pnpmPythonEnabled),
    expoInstallExcludeCount: expoInstallExclude.length,
    expoDoctorExcludeCount: expoDoctorExclude.length,
    unusedDoctorExcludeCount: expoDoctorExclude.filter((e) => !e.stillInstalled).length,
    ontologyWaiverCount: ontologyWaivers.length,
    sacredPinCount: sacredPins.length,
    staleOntologyPinCount: staleOntologyPins.length,
  };

  return {
    generatedAt: new Date().toISOString(),
    available: {
      pnpmWorkspace: hasPnpmWorkspace,
      ontology: hasOntology,
      expo: expoManifests.length > 0,
    },
    summary,
    rootNodeEngine,
    engineMismatches,
    overrides: {
      direct: ws.directOverrides,
      selectors: ws.selectorOverrides,
      aliases: ws.aliasOverrides,
      removed: ws.removedOverrides,
    },
    overrideMismatches,
    exclusions: {
      minimumReleaseAgeMinutes: ws.minimumReleaseAgeMinutes,
      minimumReleaseAgeExclude: releaseAgeExclusions,
      allowUnusedPatches: ws.allowUnusedPatches,
      patchedDependencies,
      configDependencies: ws.configDependencies,
      allowBuilds: ws.allowBuilds,
      packageExtensions: ws.packageExtensions,
      catalog: ws.catalog,
      catalogs: ws.catalogs,
      pnpmPythonEnabled: ws.pnpmPythonEnabled,
      extraSections: ws.extraSections,
      expoInstallExclude,
      expoDoctorExclude,
      ontologyWaivers,
      sacredPins,
      staleOntologyPins,
    },
    pnpm1230PatchNote: hasPnpmWorkspace
      ? 'pnpm 12.30 allows distributing patchedDependencies + allowUnusedPatches via configDependencies (node_modules/.pnpm-config/...). Keep single-repo patches local until shared across multiple repos.'
      : 'No pnpm-workspace.yaml detected in this repository.',
    legacyScriptOverlap,
  };
}
