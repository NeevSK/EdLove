/**
 * tooling/portal/server/routes/platform.mjs
 *
 * 100% repo-agnostic route module:
 *   - GET /api/walkthrough  (authored data.architecture OR live computed workspace DAG layers)
 *   - GET /api/crosswire    (authored traces OR honest empty array)
 *   - GET /api/drift        (live override/patch/CI/stale-pin + optional driftRules + reports)
 *   - GET /api/modules      (dynamic workspace package graph — zero hardcoded scope prefix)
 */

import fs from 'node:fs';
import path from 'node:path';
import { collectGovernanceInventory } from '../../../../scripts/lib/deps-inventory.mjs';
import { inspectToolchain } from '../../../../scripts/lib/deps-toolchain.mjs';
import { getHostEnv } from '../../../../scripts/lib/host-env.mjs';
import { buildWorkspaceDag, buildWorkspaceMap } from '../../../../scripts/lib/intel-dag.mjs';
import { getOrIngestProject } from '../../../../scripts/lib/project-registry.mjs';
import { sendJson } from './http.mjs';

function readJsonSafe(absPath) {
  try {
    return JSON.parse(fs.readFileSync(absPath, 'utf8'));
  } catch {
    return null;
  }
}

function cleanVer(v) {
  return String(v || '').replace(/^[~^>=<\s]+/, '') || null;
}

function interpolateTemplate(tpl, deps) {
  if (!tpl) return '';
  return String(tpl)
    .replace(/\{major:([^}]+)\}/g, (_, name) => {
      const v = cleanVer(deps[name]);
      return v ? v.split('.')[0] : '?';
    })
    .replace(/\{dep:([^}]+)\}/g, (_, name) => cleanVer(deps[name]) || 'unpinned');
}

function loadRepoDataFile(rootDir, portalConfig, key) {
  const rel = portalConfig.data?.[key];
  if (!rel) return null;
  return readJsonSafe(path.resolve(rootDir, rel));
}

function readExpoVersions(rootDir, portalConfig) {
  const rel = portalConfig.expoManifestPaths?.[0];
  if (!rel) return null;
  const pj = readJsonSafe(path.resolve(rootDir, rel));
  if (!pj) return null;
  const d = { ...(pj.dependencies || {}), ...(pj.devDependencies || {}) };
  const rn = cleanVer(d['react-native']);
  const react = cleanVer(d.react);
  const expo = cleanVer(d.expo);
  return {
    rn,
    react,
    reactMajor: react ? react.split('.')[0] : null,
    expo,
    expoMajor: expo ? expo.split('.')[0] : null,
  };
}

function buildAuthoredWalkthrough(rootDir, arch) {
  const apps = (arch.apps || []).map((a) => {
    const manifestDir = a.manifestDir || a.path || '';
    const pkg = manifestDir ? readJsonSafe(path.join(rootDir, manifestDir, 'package.json')) || {} : {};
    const allDeps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    return {
      id: a.id,
      name: a.name,
      purpose: a.purpose || '',
      framework: a.frameworkTemplate ? interpolateTemplate(a.frameworkTemplate, allDeps) : (a.framework || ''),
      styling: a.styling || null,
      motion: a.motionTemplate ? interpolateTemplate(a.motionTemplate, allDeps) : (a.motion || null),
      database: a.database || null,
      deployment: a.deployment || '',
      path: a.path || manifestDir,
      hosted: Array.isArray(a.hosted) ? a.hosted : [],
    };
  });

  return {
    mode: 'authored',
    overview: arch.overview || { title: 'Platform', vision: '' },
    metricSubtitles: arch.metricSubtitles || {
      apps: 'Configured apps',
      layers: 'Platform layers',
      tiers: 'Code tiers',
      traces: 'Authored traces',
    },
    apps,
    macroLayers: arch.macroLayers || [],
    microTiers: arch.microTiers || [],
    tracesNote: null,
  };
}

function buildComputedWalkthrough(rootDir) {
  const hostEnv = getHostEnv();
  const graph = getOrIngestProject(rootDir, { hostEnv });
  const wsDag = buildWorkspaceDag({ rootDir, hostEnv });

  const apps = (graph.workspace?.packages || []).map((p) => ({
    id: p.name,
    name: p.name,
    purpose: p.private ? 'Private workspace package' : 'Workspace package',
    framework: graph.frameworks.join(' · ') || 'JS/TS',
    deployment: p.relDir,
    path: p.manifestRel,
    hosted: [],
  }));
  for (const py of graph.python?.packages || []) {
    apps.push({
      id: py.name,
      name: py.name,
      purpose: `Python (${graph.python.manager}) · ${py.dependencyCount} deps`,
      framework: py.requiresPython ? `Python ${py.requiresPython}` : 'Python',
      deployment: path.dirname(py.file),
      path: py.file,
      hosted: [],
    });
  }
  for (const fl of graph.flutter?.packages || []) {
    apps.push({
      id: fl.name,
      name: fl.name,
      purpose: `Flutter / Dart · ${fl.dependencyCount} deps`,
      framework: fl.sdk ? `Dart ${fl.sdk}` : 'Flutter',
      deployment: path.dirname(fl.file),
      path: fl.file,
      hosted: [],
    });
  }

  // Real dependency-depth layers derived from live workspace graph (no fake metadata stubs)
  const macroLayers = wsDag.layerBreakdown.map((grp) => ({
    level: grp.layer,
    name: grp.layer === 0 ? 'Leaf Packages (L0)' : `Dependency Layer ${grp.layer}`,
    desc: grp.packages.map((p) => `${p.name} (${p.role})`).join(', '),
  }));

  // Real structural tiers detected in the repo
  const microTiers = [
    ...(wsDag.internalScopes.length
      ? [{ tier: 'WS', name: 'Workspace Scopes', desc: wsDag.internalScopes.join(', ') }]
      : []),
    { tier: 'AD', name: 'Adapters', desc: graph.adapters.join(', ') || 'None detected' },
    { tier: 'FW', name: 'Frameworks', desc: graph.frameworks.join(', ') || 'None detected' },
    ...(graph.toolchain?.hasMise || graph.packageManager
      ? [{ tier: 'TC', name: 'Toolchain', desc: [graph.packageManager, graph.toolchain?.hasMise ? 'mise.toml' : null, graph.toolchain?.hasTsconfig ? `TS ${graph.toolchain.tsconfigTarget || ''}`.trim() : null].filter(Boolean).join(' · ') }]
      : []),
    ...(graph.workspace?.catalogCount ? [{ tier: 'CAT', name: 'pnpm Catalog', desc: `${graph.workspace.catalogCount} catalog entry/entries` }] : []),
    ...(graph.python?.count ? [{ tier: 'PY', name: `Python (${graph.python.manager})`, desc: `${graph.python.count} package(s)` }] : []),
    ...(graph.flutter?.count ? [{ tier: 'PUB', name: 'Flutter / Dart', desc: `${graph.flutter.count} pubspec(s)` }] : []),
    ...(graph.rust ? [{ tier: 'RS', name: 'Rust Workspace', desc: `${graph.rust.crateCount} crate(s)` }] : []),
  ];

  const ecoLabel = graph.frameworks.slice(0, 3).join(' · ') || graph.adapters.join(' · ') || 'Detected packages';
  return {
    mode: 'computed',
    overview: {
      title: graph.name,
      vision: `Auto-computed from live workspace DAG (${wsDag.totalFiles} package(s), ${wsDag.totalEdges} internal edge(s), ${wsDag.cycles.length} cycle(s)).`,
    },
    metricSubtitles: {
      apps: ecoLabel,
      layers: 'Live dependency DAG',
      tiers: 'Detected stack facts',
      traces: 'Optional (unconfigured)',
    },
    apps,
    macroLayers,
    microTiers,
    tracesNote: 'No crosswire traces configured. Add data.architecture in portal.config.json to author end-to-end traces.',
  };
}

function fileAgeDays(absPath) {
  try {
    const stat = fs.statSync(absPath);
    return Math.max(0, Math.floor((Date.now() - stat.mtimeMs) / 86_400_000));
  } catch {
    return null;
  }
}

export async function handlePlatformRoutes({ res, pathname, rootDir, reportsDir, portalConfig }) {
  if (pathname === '/api/walkthrough') {
    const arch = loadRepoDataFile(rootDir, portalConfig, 'architecture');
    sendJson(res, 200, arch ? buildAuthoredWalkthrough(rootDir, arch) : buildComputedWalkthrough(rootDir));
    return true;
  }

  if (pathname === '/api/crosswire') {
    const arch = loadRepoDataFile(rootDir, portalConfig, 'architecture');
    sendJson(res, 200, Array.isArray(arch?.traces) ? arch.traces : []);
    return true;
  }

  if (pathname === '/api/drift') {
    const hostEnv = getHostEnv();
    const inv = collectGovernanceInventory(rootDir, { config: portalConfig });
    const tc = await inspectToolchain(rootDir, { checkRemote: false, config: portalConfig, hostEnv });

    const liveFindings = [
      ...inv.overrideMismatches.map((m) => ({ file: m.file, reason: `Override mismatch: ${m.name} (${m.declared} vs ${m.override})` })),
      ...inv.exclusions.patchedDependencies.filter((p) => p.versionMismatch || !p.fileExists).map((p) => ({ file: p.patchPath, reason: `Patch mismatch: ${p.spec}` })),
      ...tc.ci.targets.filter((t) => t.drifted).map((t) => ({ file: t.file, reason: `CI drift: ${t.detail}` })),
    ];
    const staleExcludes = inv.exclusions.minimumReleaseAgeExclude.filter((e) => e.status === 'stale_exact_pin');

    // Optional snapshot reports (honestly aged)
    let tierAuditFindings = [];
    let permPhantomEdges = [];
    let deprecationsCount = 0;
    let oldestReportAgeDays = null;
    const trackAge = (abs) => {
      const a = fileAgeDays(abs);
      if (a !== null) oldestReportAgeDays = oldestReportAgeDays === null ? a : Math.max(oldestReportAgeDays, a);
    };

    const tierFile = path.join(reportsDir, 'tier-audit.json');
    if (fs.existsSync(tierFile)) {
      trackAge(tierFile);
      const data = readJsonSafe(tierFile);
      tierAuditFindings = Array.isArray(data?.findings) ? data.findings : [];
    }
    const permFile = path.join(reportsDir, 'permission-ecosystem-graph.json');
    if (fs.existsSync(permFile)) {
      trackAge(permFile);
      const data = readJsonSafe(permFile);
      permPhantomEdges = Array.isArray(data?.phantomEdges) ? data.phantomEdges : [];
    }
    const depFile = path.join(reportsDir, 'live-deprecations.json');
    if (fs.existsSync(depFile)) {
      trackAge(depFile);
      const depData = readJsonSafe(depFile);
      if (depData) deprecationsCount = Array.isArray(depData) ? depData.length : Object.keys(depData).length;
    }

    // Optional repo-declared dialect checks (interpolated against live manifest versions)
    const driftRules = loadRepoDataFile(rootDir, portalConfig, 'driftRules');
    const mob = readExpoVersions(rootDir, portalConfig);
    const bannedDialectChecks = (driftRules?.bannedDialectChecks || []).map((b) => ({
      ...b,
      dialect: String(b.dialect || '')
        .replace(/\{rn\}/g, mob?.rn || 'RN')
        .replace(/\{reactMajor\}/g, mob?.reactMajor || '19')
        .replace(/\{expoMajor\}/g, mob?.expoMajor || 'Expo'),
    }));

    const tierFindings = [...liveFindings, ...tierAuditFindings];
    const phantomEdges = [
      ...staleExcludes.map((e) => ({ from: 'pnpm-workspace.yaml', to: e.pattern, symbols: ['stale_exact_pin'] })),
      ...permPhantomEdges,
    ];

    const hasAnyChecks = liveFindings.length > 0 || tierAuditFindings.length > 0 || bannedDialectChecks.length > 0 || inv.overrideMismatches.length === 0;
    const specPipelineStatus = tierFindings.length > 0 || phantomEdges.length > 0
      ? 'DRIFT'
      : oldestReportAgeDays !== null && oldestReportAgeDays > 7
        ? 'STALE'
        : hasAnyChecks
          ? 'GREEN'
          : 'UNCONFIGURED';

    sendJson(res, 200, {
      specPipelineStatus,
      oldestReportAgeDays,
      tierFindingsCount: tierFindings.length,
      tierFindings,
      phantomEdgesCount: phantomEdges.length,
      phantomEdges,
      liveDeprecationsPackageCount: deprecationsCount,
      bannedDialectChecks,
      driftRulesConfigured: Boolean(driftRules),
    });
    return true;
  }

  if (pathname === '/api/modules') {
    const wsMap = buildWorkspaceMap(rootDir);
    const pkgs = wsMap.packages.filter((p) => p.relDir !== '.' && p.relDir !== '');
    if (!pkgs.length) {
      sendJson(res, 200, []);
      return true;
    }

    const arch = loadRepoDataFile(rootDir, portalConfig, 'architecture');
    const modCfg = arch?.modules || null;
    const classifyArchetype = (dir, name, relDir, inDeg, outDeg) => {
      if (modCfg?.archetypeRules) {
        for (const rule of modCfg.archetypeRules) {
          if (rule.dirs?.includes(dir)) return rule.archetype;
          if (rule.prefixes?.some((pf) => dir.startsWith(pf))) return rule.archetype;
        }
        return modCfg.defaultArchetype || 'Package';
      }
      if (/^apps\//i.test(relDir)) return 'Application';
      if (/(config|eslint|tsconfig|lint|prettier)/i.test(name) || /(config|tooling)/i.test(relDir)) return 'Toolchain / Config';
      if (outDeg === 0 && inDeg > 0) return 'Leaf Library';
      if (outDeg > 0 && inDeg > 0) return 'Shared Library';
      return 'Package';
    };
    const getBoundaryRule = (dir, role) => {
      if (modCfg?.boundaryRules) {
        for (const r of modCfg.boundaryRules) {
          if (r.dir && r.dir === dir) return r.rule;
          if (r.prefix && dir.startsWith(r.prefix)) return r.rule;
        }
        return modCfg.defaultBoundaryRule || '';
      }
      return `Auto-detected role: ${role}`;
    };

    const manifests = pkgs.map((p) => {
      const data = readJsonSafe(path.join(rootDir, p.manifestRel)) || {};
      const dir = path.basename(p.relDir);
      const allDeps = { ...(data.dependencies || {}), ...(data.devDependencies || {}), ...(data.peerDependencies || {}) };
      const internalDeps = Object.keys(allDeps).filter((k) => wsMap.byName.has(k) && k !== p.name);
      return { p, data, dir, internalDeps };
    });

    const consumersByName = new Map(manifests.map((m) => [m.p.name, []]));
    for (const m of manifests) {
      for (const dep of m.internalDeps) {
        if (consumersByName.has(dep)) consumersByName.get(dep).push(m.p.relDir);
      }
    }

    const modules = manifests.map((m) => {
      const consumers = consumersByName.get(m.p.name) || [];
      const archetype = classifyArchetype(m.dir, m.p.name, m.p.relDir, consumers.length, m.internalDeps.length);
      return {
        id: m.dir,
        name: m.p.name,
        version: m.data.version || m.p.version || null,
        archetype,
        path: m.p.relDir,
        manifestPath: m.p.manifestRel,
        description: m.data.description || '',
        boundaryRule: getBoundaryRule(m.dir, archetype),
        internalDeps: m.internalDeps,
        consumers,
        consumerCount: consumers.length,
      };
    });

    const order = modCfg?.archetypeOrder || {
      'Shared Library': 1,
      'Leaf Library': 2,
      Application: 3,
      Package: 4,
      'Toolchain / Config': 5,
    };
    modules.sort((a, b) => ((order[a.archetype] || 99) - (order[b.archetype] || 99)) || a.name.localeCompare(b.name));
    sendJson(res, 200, modules);
    return true;
  }

  return false;
}
