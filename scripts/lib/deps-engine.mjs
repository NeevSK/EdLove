/**
 * scripts/lib/deps-engine.mjs
 *
 * Unified Dependency & Ecosystem Intelligence Engine.
 * Powers both CLI (`scripts/deps-cli.mjs`) and the Sovereign Portal (`/api/deps/*`).
 */

import { execFileSync, execSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import semver from 'semver';
import { clearDepsOntologyCache, getCohortLookup, getCohortsRecord, getWaiversRecord } from './ontology-deps.mjs';
import { fastScanFiles } from './fast-scan.mjs';
import {
  appendHistoryEvent,
  buildPackageLinks,
  loadDecisionsLedger,
  loadTerrainProfilesMap,
} from './deps-ledger.mjs';
import { collectGovernanceInventory } from './deps-inventory.mjs';
import { parseYaml, toYaml, updateYamlOverrideEntries } from './structured-parsers.mjs';

const DEFAULT_ROOT = process.cwd();

/** Parse minimumReleaseAge and minimumReleaseAgeExclude from pnpm-workspace.yaml using YAML AST. */
export function parseMinimumReleaseAgeConfig(wsYamlText) {
  let doc = {};
  try {
    doc = parseYaml(wsYamlText);
  } catch {
    doc = {};
  }
  const minimumReleaseAgeMinutes = Number.isFinite(Number(doc.minimumReleaseAge))
    ? Number(doc.minimumReleaseAge)
    : 1440;
  const excludePatterns = Array.isArray(doc.minimumReleaseAgeExclude)
    ? doc.minimumReleaseAgeExclude.map((v) => String(v).trim()).filter(Boolean)
    : [];
  return { minimumReleaseAgeMinutes, excludePatterns };
}

/** Check if a package name matches any pattern in minimumReleaseAgeExclude. */
export function isExcludedFromReleaseAge(pkgName, excludePatterns = []) {
  for (const pat of excludePatterns) {
    const base = pat.includes('@') && !pat.startsWith('@') ? pat.split('@')[0] : pat;
    if (base === pkgName) return true;
    if (base.endsWith('*') && pkgName.startsWith(base.slice(0, -1))) return true;
  }
  return false;
}

/**
 * Update matching package entries (and npm:<name>@ aliases) strictly inside
 * the `overrides:` block of pnpm-workspace.yaml using the comment-preserving `yaml` Document AST.
 */
export function updateWorkspaceOverrides(wsYamlText, pkgName, target) {
  return updateYamlOverrideEntries(wsYamlText, pkgName, target);
}

/** Extract JSON array from taze stdout (ignoring preamble/warnings). */
export function parseTazeJson(rawOutput) {
  if (!rawOutput) return [];
  const start = rawOutput.indexOf('[');
  const end = rawOutput.lastIndexOf(']');
  if (start === -1 || end === -1 || end <= start) return [];
  try {
    return JSON.parse(rawOutput.slice(start, end + 1));
  } catch {
    return [];
  }
}

/**
 * Classify a single upgrade candidate into a deterministic actionability bucket.
 */
export function classifyCandidate({
  name,
  current,
  target,
  diff,
  publishedAt,
  provenanceDowngraded = false,
  cohortInfo = null,
  waiver = null,
  is24hExcluded = false,
  minimumReleaseAgeMinutes = 1440,
  nowMs = Date.now(),
}) {
  if (provenanceDowngraded) {
    return { bucket: 'UNTRUSTED_PROVENANCE', safeToAutoApply: false, reason: 'npm provenance downgraded' };
  }
  if (waiver) {
    return { bucket: 'HELD_OR_SACRED', safeToAutoApply: false, reason: waiver.reason || 'Waived in dependency-cohorts.mjs' };
  }
  if (cohortInfo?.governance === 'SACRED_INVIOLABLE') {
    return { bucket: 'HELD_OR_SACRED', safeToAutoApply: false, reason: 'Sacred Tier 1 pin (requires explicit approval)' };
  }
  if (publishedAt && !is24hExcluded) {
    const ageMin = (nowMs - new Date(publishedAt).getTime()) / 60000;
    if (Number.isFinite(ageMin) && ageMin < minimumReleaseAgeMinutes) {
      return {
        bucket: 'BLOCKED_24H',
        safeToAutoApply: false,
        reason: `Published ${Math.max(0, Math.round(ageMin / 60))}h ago (< ${Math.round(minimumReleaseAgeMinutes / 60)}h policy)`,
      };
    }
  }
  if (diff === 'major') {
    return { bucket: 'MAJOR_REVIEW', safeToAutoApply: false, reason: 'Major version bump' };
  }
  if (cohortInfo) {
    return { bucket: 'COHORT_SYNC', safeToAutoApply: true, reason: `Cohort: ${cohortInfo.cohortName}` };
  }
  return { bucket: 'SAFE_PATCH_MINOR', safeToAutoApply: true, reason: `Safe ${diff || 'minor/patch'} update` };
}

function runTazeScan(rootDir, mode = 'default') {
  const args = [
    'pnpm',
    'dlx',
    'taze',
    ...(mode === 'major' ? ['major'] : []),
    '-r',
    '-l',
    '--json',
    '--no-node-version',
    '--ignore-paths',
    process.platform === 'win32'
      ? '"**/.tmp-worktrees/**,**/native-capabilities/**"'
      : '**/.tmp-worktrees/**,**/native-capabilities/**',
  ];
  try {
    const out = execSync(args.join(' '), {
      cwd: rootDir,
      encoding: 'utf8',
      maxBuffer: 50 * 1024 * 1024,
      shell: process.platform === 'win32',
      timeout: 120000,
    });
    return parseTazeJson(out);
  } catch (err) {
    return parseTazeJson(err.stdout || '');
  }
}

async function fetchNpmDistTags(pkgName) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(`https://registry.npmjs.org/${pkgName}`, {
      headers: { Accept: 'application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = await res.json();
    return { distTags: data['dist-tags'] || {}, modified: data.time || {} };
  } catch {
    return null;
  }
}

/** Collect all workspace package.json declarations for radar scanning. */
function collectWorkspacePackages(rootDir) {
  const files = fastScanFiles(['apps', 'packages', 'tooling'], {
    extensions: ['json'],
    excludes: ['node_modules', 'dist', 'build', '.turbo', '.next', '.expo'],
    absolute: true,
  }).filter((f) => path.basename(f) === 'package.json');
  const rootPkg = path.join(rootDir, 'package.json');
  if (existsSync(rootPkg) && !files.includes(rootPkg)) files.unshift(rootPkg);

  const pkgMap = new Map();
  for (const file of files) {
    try {
      const json = JSON.parse(readFileSync(file, 'utf8'));
      const rel = path.relative(rootDir, file).replace(/\\/g, '/');
      for (const section of ['dependencies', 'devDependencies']) {
        for (const [name, ver] of Object.entries(json[section] || {})) {
          if (ver.startsWith('workspace:') || ver.startsWith('link:')) continue;
          if (!pkgMap.has(name)) pkgMap.set(name, []);
          pkgMap.get(name).push({ file: rel, pkgName: json.name || rel, section, version: ver });
        }
      }
    } catch {}
  }
  return pkgMap;
}

/**
 * Full consolidated scan: taze (minor/patch + major), cohorts, 24h guard, toolchain, and prerelease radar.
 */
export async function scanDependencies({ rootDir = DEFAULT_ROOT, includePrerelease = true, config = null } = {}) {
  const startedAt = Date.now();
  const hasPkgJson = existsSync(path.join(rootDir, 'package.json'));
  const hasWsYaml = existsSync(path.join(rootDir, 'pnpm-workspace.yaml'));
  const ontologyEnabled = config?.enrichers?.ontology?.enabled !== false;
  let cohortLookup = new Map();
  let cohortsRecord = {};
  let waiversRecord = {};
  if (ontologyEnabled) {
    try {
      cohortLookup = getCohortLookup(rootDir);
      cohortsRecord = getCohortsRecord(rootDir);
      waiversRecord = getWaiversRecord(rootDir);
    } catch {}
  }
  const wsYamlPath = path.join(rootDir, 'pnpm-workspace.yaml');
  const wsYamlText = hasWsYaml ? readFileSync(wsYamlPath, 'utf8') : '';
  const { minimumReleaseAgeMinutes, excludePatterns } = parseMinimumReleaseAgeConfig(wsYamlText);
  const terrainMap = loadTerrainProfilesMap(rootDir, { config });
  const ledger = loadDecisionsLedger(rootDir, { config });
  const inventory = collectGovernanceInventory(rootDir, { config });
  const overrideMismatches = inventory.overrideMismatches;

  const [minorPatchScan, majorScan] = hasPkgJson || hasWsYaml
    ? [runTazeScan(rootDir, 'default'), runTazeScan(rootDir, 'major')]
    : [[], []];
  const mergedMap = new Map();

  const ingest = (scanList) => {
    for (const pkg of scanList) {
      const rel = (pkg.relative || '').replace(/\\/g, '/');
      if (rel.startsWith('.tmp-worktrees/') || rel.startsWith('native-capabilities/')) continue;
      for (const dep of pkg.resolved || []) {
        if (!dep.targetVersion || dep.currentVersion === dep.targetVersion) continue;
        const curSem = semver.coerce(dep.currentVersion, { includePrerelease: true });
        const tgtSem = semver.coerce(dep.targetVersion, { includePrerelease: true });
        if (curSem && tgtSem && semver.lt(tgtSem, curSem)) continue;
        const existing = mergedMap.get(dep.name) || {
          name: dep.name,
          current: dep.currentVersion,
          target: dep.targetVersion,
          diff: dep.diff,
          publishedAt: dep.publishedAt || null,
          provenanceDowngraded: Boolean(dep.provenance && String(dep.provenance).includes('untrusted')),
          sources: [],
        };
        // Prefer higher target if major scan found a newer version
        if (semver.valid(semver.coerce(dep.targetVersion)) && semver.valid(semver.coerce(existing.target))) {
          if (semver.gt(semver.coerce(dep.targetVersion), semver.coerce(existing.target))) {
            existing.target = dep.targetVersion;
            existing.diff = dep.diff;
            existing.publishedAt = dep.publishedAt || existing.publishedAt;
          }
        }
        existing.sources.push({ file: rel, pkgName: pkg.name || rel, current: dep.currentVersion });
        mergedMap.set(dep.name, existing);
      }
    }
  };

  ingest(minorPatchScan);
  ingest(majorScan);

  const candidates = [];
  for (const item of mergedMap.values()) {
    const cohortInfo = cohortLookup.get(item.name) || null;
    const waiver = waiversRecord[item.name] || null;
    const is24hExcluded = isExcludedFromReleaseAge(item.name, excludePatterns);
    const classification = classifyCandidate({
      name: item.name,
      current: item.current,
      target: item.target,
      diff: item.diff,
      publishedAt: item.publishedAt,
      provenanceDowngraded: item.provenanceDowngraded,
      cohortInfo,
      waiver,
      is24hExcluded,
      minimumReleaseAgeMinutes,
    });
    const terrainProfile = terrainMap[item.name] || null;
    candidates.push({
      ...item,
      cohortId: cohortInfo?.cohortId || null,
      cohortName: cohortInfo?.cohortName || null,
      is24hExcluded,
      stackLayer: terrainProfile?.stack_layer || null,
      isNative: Boolean(terrainProfile?.is_native),
      ghStars: terrainProfile?.gh_stars || null,
      sourceCount: item.sources.length,
      ecosystem: 'npm',
      links: buildPackageLinks({ name: item.name, target: item.target, terrainProfile, ecosystem: 'npm' }),
      decision: ledger.decisions[item.name] || null,
      ...classification,
    });
  }

  // Prerelease radar for key workspace & cohort packages (catches next/beta/canary like @swmansion/argent)
  const prereleases = [];
  if (includePrerelease) {
    const workspacePkgs = collectWorkspacePackages(rootDir);
    const probeSet = new Set([
      ...Object.keys(cohortsRecord.SACRED_NATIVE?.packages || {}),
      ...Object.keys(cohortsRecord.ORPC_FOUNDATION?.packages || {}),
      '@swmansion/argent',
      'xstate',
      'drizzle-orm',
      'expo',
      'react-native',
      'react-native-screens',
    ]);
    const probes = Array.from(probeSet).filter((n) => workspacePkgs.has(n));
    await Promise.all(
      probes.map(async (name) => {
        const info = await fetchNpmDistTags(name);
        if (!info) return;
        const { distTags } = info;
        const latest = distTags.latest;
        const current = workspacePkgs.get(name)?.[0]?.version || '';
        const coercedCur = semver.coerce(current);
        for (const tag of ['next', 'beta', 'rc', 'canary']) {
          const cand = distTags[tag];
          if (!cand || !semver.valid(cand)) continue;
          if ((latest && semver.valid(latest) && semver.gt(cand, latest)) || (coercedCur && semver.gt(cand, coercedCur))) {
            const terrainProfile = terrainMap[name] || null;
            prereleases.push({
              name,
              current,
              latest: latest || 'n/a',
              preview: cand,
              previewTag: tag,
              stackLayer: terrainProfile?.stack_layer || null,
              isNative: Boolean(terrainProfile?.is_native),
              links: buildPackageLinks({ name, target: cand, terrainProfile }),
              decision: ledger.decisions[name] || null,
              sources: workspacePkgs.get(name),
            });
            break;
          }
        }
      })
    );
  }

  // Toolchain summary
  const nvmrcPath = path.join(rootDir, '.nvmrc');
  const rootPkgPath = path.join(rootDir, 'package.json');
  const rootPkg = existsSync(rootPkgPath) ? JSON.parse(readFileSync(rootPkgPath, 'utf8')) : {};
  const toolchain = {
    node: existsSync(nvmrcPath) ? readFileSync(nvmrcPath, 'utf8').trim() : null,
    pnpm: rootPkg.packageManager || null,
  };

  return {
    generatedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    minimumReleaseAgeMinutes,
    toolchain,
    summary: {
      totalUpdates: candidates.length,
      safeCount: candidates.filter((c) => c.safeToAutoApply).length,
      heldOrSacredCount: candidates.filter((c) => c.bucket === 'HELD_OR_SACRED').length,
      blocked24hCount: candidates.filter((c) => c.bucket === 'BLOCKED_24H').length,
      majorCount: candidates.filter((c) => c.bucket === 'MAJOR_REVIEW').length,
      untrustedCount: candidates.filter((c) => c.bucket === 'UNTRUSTED_PROVENANCE').length,
      prereleaseCount: prereleases.length,
      overrideMismatchCount: overrideMismatches.length,
      staleExcludeCount: inventory.summary.staleExcludeCount,
      patchMismatchCount: inventory.summary.patchMismatchCount,
      staleOntologyPinCount: inventory.summary.staleOntologyPinCount,
      decidedCount: Object.keys(ledger.decisions || {}).length,
    },
    overrideMismatches,
    inventorySummary: inventory.summary,
    candidates,
    prereleases,
  };
}

function runCommandAsync(cmd, args, cwd, onLog) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, shell: process.platform === 'win32' });
    child.stdout.on('data', (d) => onLog?.(d.toString()));
    child.stderr.on('data', (d) => onLog?.(d.toString()));
    child.on('close', (code) => resolve(code === 0));
  });
}

/**
 * Apply approved package selections, update cohorts & 24h exclusions, then run harmonize + install + checks.
 */
export async function applyUpgrades({
  rootDir = DEFAULT_ROOT,
  selections = [],
  exclude24h = [],
  dryRun = false,
  config = null,
  onProgress = () => {},
} = {}) {
  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      planned: selections.map((s) => ({ name: s.name, from: s.current || '', to: s.target, files: (s.sources || []).map((x) => x.file) })),
      exclude24h,
    };
  }
  const ontologyEnabled = config?.enrichers?.ontology?.enabled !== false;
  let cohortLookup = new Map();
  if (ontologyEnabled) {
    try {
      cohortLookup = getCohortLookup(rootDir);
    } catch {}
  }
  const depsMapYamlPath = path.join(rootDir, config?.enrichers?.ontology?.yamlPath || path.join('docs', 'architecture', 'ontology', 'instances', 'deps-map.yaml'));
  const depsMapJsonPath = path.join(rootDir, config?.enrichers?.ontology?.jsonPath || path.join('docs', 'architecture', 'ontology', 'generated', 'deps-map.json'));
  const depsModel = ontologyEnabled && existsSync(depsMapYamlPath)
    ? parseYaml(readFileSync(depsMapYamlPath, 'utf8'))
    : null;
  let ontologyChanged = false;

  const wsYamlPath = path.join(rootDir, 'pnpm-workspace.yaml');
  const hasWsYaml = existsSync(wsYamlPath);
  let wsYamlText = hasWsYaml ? readFileSync(wsYamlPath, 'utf8') : '';
  let wsChanged = false;

  // 1. Add requested 24h exclusions to pnpm-workspace.yaml (only when workspace yaml exists)
  if (hasWsYaml) {
    for (const pkgName of exclude24h) {
      if (!wsYamlText.includes(`'${pkgName}'`) && !wsYamlText.includes(`"${pkgName}"`)) {
        wsYamlText = wsYamlText.replace(
          /^minimumReleaseAgeExclude:\s*\r?\n/m,
          `minimumReleaseAgeExclude:\n  - '${pkgName}'\n`
        );
        wsChanged = true;
      }
    }
  }

  // 2. Apply package version updates (batched per manifest to avoid repeated file writes)
  const manifestCache = new Map();
  const dirtyManifests = new Set();
  const getManifest = (manifestPath) => {
    if (!manifestCache.has(manifestPath)) {
      manifestCache.set(manifestPath, JSON.parse(readFileSync(manifestPath, 'utf8')));
    }
    return manifestCache.get(manifestPath);
  };

  for (const sel of selections) {
    const { name, target, sources = [] } = sel;
    if (!name || !target) continue;

    // Handle toolchain SSoT updates dynamically (.nvmrc / packageManager / mise.toml)
    if (name === 'node') {
      const clean = target.replace(/^v/, '').replace(/^[\^~]/, '');
      writeFileSync(path.join(rootDir, '.nvmrc'), `${clean}\n`, 'utf8');
      const misePath = path.join(rootDir, 'mise.toml');
      if (existsSync(misePath)) {
        const miseText = readFileSync(misePath, 'utf8');
        writeFileSync(misePath, miseText.replace(/^node\s*=\s*"[^"]+"/m, `node = "${clean}"`), 'utf8');
      }
      continue;
    }
    if (name === 'pnpm') {
      const clean = target.replace(/^[\^~]/, '');
      const rootPkgPath = path.join(rootDir, 'package.json');
      const rootPkg = getManifest(rootPkgPath);
      rootPkg.packageManager = `pnpm@${clean}`;
      dirtyManifests.add(rootPkgPath);
      const misePath = path.join(rootDir, 'mise.toml');
      if (existsSync(misePath)) {
        const miseText = readFileSync(misePath, 'utf8');
        writeFileSync(misePath, miseText.replace(/^pnpm\s*=\s*"[^"]+"/m, `pnpm = "${clean}"`), 'utf8');
      }
      continue;
    }

    if (cohortLookup.has(name) && depsModel) {
      const depNode = (depsModel.dependencies || []).find((d) => d.id === name);
      if (depNode && depNode.pinnedVersion !== target) {
        depNode.pinnedVersion = target;
        ontologyChanged = true;
      }
    }

    // Also update matching pnpm-workspace.yaml overrides (scoped strictly to overrides: block)
    const nextWsText = updateWorkspaceOverrides(wsYamlText, name, target);
    if (nextWsText !== wsYamlText) {
      wsYamlText = nextWsText;
      wsChanged = true;
    }

    for (const src of sources) {
      if (!src.file || src.file === 'pnpm-workspace.yaml') continue;
      const manifestPath = path.join(rootDir, src.file);
      if (!existsSync(manifestPath)) continue;
      const manifest = getManifest(manifestPath);
      let touched = false;
      for (const sec of ['dependencies', 'devDependencies', 'peerDependencies']) {
        if (manifest[sec]?.[name]) {
          manifest[sec][name] = target;
          touched = true;
        }
      }
      if (touched) dirtyManifests.add(manifestPath);
    }
  }

  for (const manifestPath of dirtyManifests) {
    writeFileSync(manifestPath, JSON.stringify(manifestCache.get(manifestPath), null, 2) + '\n', 'utf8');
  }

  if (ontologyChanged && depsModel) {
    depsModel.updatedAt = new Date().toISOString().slice(0, 10);
    const yamlOut = toYaml(depsModel);
    writeFileSync(depsMapYamlPath, '# yaml-language-server: $schema=../generated/deps.schema.json\n' + yamlOut, 'utf8');
    if (existsSync(path.dirname(depsMapJsonPath))) {
      writeFileSync(depsMapJsonPath, JSON.stringify(depsModel, null, 2) + '\n', 'utf8');
    }
    clearDepsOntologyCache();
  }
  if (wsChanged && hasWsYaml) writeFileSync(wsYamlPath, wsYamlText, 'utf8');

  const steps = Array.isArray(config?.verifySteps) && config.verifySteps.length > 0
    ? config.verifySteps
    : [
        { label: 'Install lockfile', cmd: 'pnpm', args: ['install', '--no-frozen-lockfile'] },
      ];

  const historyPackages = selections.map((s) => ({
    name: s.name,
    from: s.current || '',
    to: s.target,
  }));

  for (const step of steps) {
    onProgress({ step: step.label, status: 'running' });
    const ok = await runCommandAsync(step.cmd, step.args, rootDir, (line) => onProgress({ log: line }));
    if (!ok) {
      onProgress({ step: step.label, status: 'failed' });
      appendHistoryEvent(rootDir, {
        source: 'portal',
        status: 'failed',
        failedStep: step.label,
        summary: `Failed at "${step.label}" while applying ${selections.length} package(s).`,
        packages: historyPackages,
      }, { config });
      return { ok: false, failedStep: step.label };
    }
    onProgress({ step: step.label, status: 'done' });
  }

  appendHistoryEvent(rootDir, {
    source: 'portal',
    status: 'passed',
    summary: `Applied ${selections.length} package upgrade(s) and verified harmony & toolchain.`,
    packages: historyPackages,
  }, { config });

  return { ok: true };
}
