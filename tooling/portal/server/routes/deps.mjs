/**
 * tooling/portal/server/routes/deps.mjs
 *
 * Atomic route module: /api/dep-profile, /api/dependencies, and all /api/deps/* endpoints.
 * Zero hardcoded app paths, zero fake RN/Expo fallback versions, zero hardcoded scope prefixes.
 */

import fs from 'node:fs';
import path from 'node:path';
import { collectEcosystemInventories, scanSupplementaryAdapters } from '../../../../scripts/lib/adapters/registry.mjs';
import { collectCapabilityMap } from '../../../../scripts/lib/deps-capability-map.mjs';
import { buildDeltaDossier, enrichDossierWithLocalDb } from '../../../../scripts/lib/deps-delta-dossier.mjs';
import { applyUpgrades, scanDependencies } from '../../../../scripts/lib/deps-engine.mjs';
import { collectGovernanceInventory } from '../../../../scripts/lib/deps-inventory.mjs';
import { appendHistoryEvent, loadDecisionsLedger, loadUpgradeContext, recordDecision } from '../../../../scripts/lib/deps-ledger.mjs';
import { applyToolchainSync, inspectToolchain } from '../../../../scripts/lib/deps-toolchain.mjs';
import { getHostEnv } from '../../../../scripts/lib/host-env.mjs';
import { buildWorkspaceMap } from '../../../../scripts/lib/intel-dag.mjs';
import { readBody, sendJson } from './http.mjs';

const CACHE_TTL_MS = 10 * 60 * 1000;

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

/** Read live versions strictly from the repo's configured Expo manifest (returns nulls when not Expo/RN). */
function readExpoManifestDeps(rootDir, portalConfig) {
  const rel = portalConfig.expoManifestPaths?.[0];
  if (!rel) return {};
  const m = readJsonSafe(path.resolve(rootDir, rel));
  if (!m) return {};
  return { ...(m.dependencies || {}), ...(m.devDependencies || {}) };
}

function buildStackLayersMap(rnVersion) {
  const engineDesc = rnVersion
    ? `JS engine & native runtime (React Native ${rnVersion}, Hermes, Node, Bun).`
    : 'JS engine & native runtime (Node, Bun, Deno, Hermes).';
  return {
    'L0-ENGINE': { title: 'L0 • Host & Native Runtime', desc: engineDesc },
    'L1-FRAMEWORK': { title: 'L1 • App Frameworks & SDKs', desc: 'Frameworks that own the app shape (React, Expo SDK, Vite, Astro, Svelte, Next).' },
    'L2-NATIVE-BRIDGE': { title: 'L2 • Native Bridge & Worklets', desc: 'Module systems, JSI & threading worklet runtimes (Worklets, Nitro Modules).' },
    'L3-UI-PRIMITIVES': { title: 'L3 • UI & Motion Primitives', desc: 'Rendering, animation, gesture & native canvas view primitives.' },
    'L4-APP-INFRA': { title: 'L4 • App Infrastructure & Sync', desc: 'Cross-cutting navigation, state, local-first sync, storage & validation.' },
    'L5-FEATURE': { title: 'L5 • Device Features & Capabilities', desc: 'Device capabilities (camera, maps, notifications, sensors, audio, documents).' },
    'L6-UI-KIT': { title: 'L6 • UI Kits & Styling Sugar', desc: 'UI kits and styling primitives (Tailwind, icons, toast, native UI).' },
    'S1-SERVER': { title: 'S1 • Server Gateway & Protocols', desc: 'Server frameworks, RPC routers, and protocol layers (Hono, oRPC, MCP).' },
    'D1-BUILD': { title: 'D1 • Compilers & Bundlers', desc: 'Compilers, bundlers, Babel/Metro/Vite plugins & build tools.' },
    'D2-TEST': { title: 'D2 • Test & E2E Verification', desc: 'Test runners, matchers, mocks, and E2E verification (Vitest, Playwright).' },
    'D3-QUALITY': { title: 'D3 • Static Analysis & Specs', desc: 'Linters, formatters, schema audits, Spectral & LikeC4.' },
    'D4-TYPES': { title: 'D4 • TypeScript Type Definitions', desc: 'Type definitions and compiler ambient declarations (@types/*).' },
    'D5-DEVOPS': { title: 'D5 • Monorepo & DevOps Tooling', desc: 'Turborepo, pnpm orchestration, git hooks & CI tooling.' },
    'D6-DEVTOOLS-AGENT': { title: 'D6 • Agent Tooling & MCP Controls', desc: 'Autonomous agent controls, MCP tools, and dev console.' },
  };
}

function loadCuratedDepProfiles(rootDir, portalConfig, manifestDeps) {
  const rel = portalConfig.data?.driftRules;
  if (!rel) return {};
  const rules = readJsonSafe(path.resolve(rootDir, rel));
  const raw = rules?.curatedDepProfiles || {};
  const resolved = {};
  for (const [pkgName, profile] of Object.entries(raw)) {
    const livePin = profile.versionFromManifest ? cleanVer(manifestDeps[profile.versionFromManifest]) : null;
    const coDepVer = profile.coDependency ? cleanVer(manifestDeps[profile.coDependency]) : null;
    resolved[pkgName] = {
      ...profile,
      sacredPin: livePin || profile.sacredPin || null,
      coDependency: profile.coDependency && coDepVer ? `${profile.coDependency}@${coDepVer}` : profile.coDependency || null,
    };
  }
  return resolved;
}

function resolveStackLayer(pkgName, rnTerrainData) {
  if (rnTerrainData.byName?.[pkgName]?.stack_layer) return rnTerrainData.byName[pkgName].stack_layer;
  if (pkgName.startsWith('@types/')) return 'D4-TYPES';
  if (/eslint|biome|spectral|likec4|oxlint/.test(pkgName)) return 'D3-QUALITY';
  if (/vitest|jest|playwright|testing-library/.test(pkgName)) return 'D2-TEST';
  if (/turbo|pnpm|changesets/.test(pkgName)) return 'D5-DEVOPS';
  if (/typescript|babel|postcss|metro|vite|rollup|esbuild/.test(pkgName)) return 'D1-BUILD';
  if (/hono|orpc|modelcontextprotocol|cedar|express|fastify/.test(pkgName)) return 'S1-SERVER';
  if (/reanimated|gesture|skia|framer-motion/.test(pkgName)) return 'L3-UI-PRIMITIVES';
  if (/worklet|nitro/.test(pkgName)) return 'L2-NATIVE-BRIDGE';
  if (/powersync|sqlite|drizzle|zustand|zod|effect|mmkv|router|navigation|tanstack/.test(pkgName)) return 'L4-APP-INFRA';
  if (/lucide|tailwind|nativewind|sonner/.test(pkgName) || pkgName === '@expo/ui') return 'L6-UI-KIT';
  if (/camera|audio|notifications|contacts|location/.test(pkgName)) return 'L5-FEATURE';
  if (['react', 'react-dom', 'expo', 'astro', 'svelte', 'next'].includes(pkgName)) return 'L1-FRAMEWORK';
  if (pkgName === 'react-native') return 'L0-ENGINE';
  return 'L4-APP-INFRA';
}

export async function handleDepsRoutes({ req, res, pathname, parsedUrl, state }) {
  if (!pathname.startsWith('/api/deps/') && pathname !== '/api/dep-profile' && pathname !== '/api/dependencies') {
    return false;
  }

  const { rootDir, reportsDir, portalConfig, npmVersionCache, depsApplyJobs } = state;
  const rnEnabled = Boolean(portalConfig.enrichers?.rnTerrain?.enabled);
  const expoDeps = readExpoManifestDeps(rootDir, portalConfig);
  const liveRnVersion = cleanVer(expoDeps['react-native']);
  const STACK_LAYERS_MAP = buildStackLayersMap(liveRnVersion);
  const curatedProfiles = loadCuratedDepProfiles(rootDir, portalConfig, expoDeps);
  const wsMap = buildWorkspaceMap(rootDir);

  let rnTerrainData = { layers: {}, byName: {} };
  if (rnEnabled) {
    const terrainFile = path.join(reportsDir, 'rn-terrain-profiles.json');
    const parsed = readJsonSafe(terrainFile);
    if (parsed) rnTerrainData = parsed;
  }

  if (pathname === '/api/dep-profile') {
    const depName = parsedUrl.searchParams.get('name');
    if (!depName) {
      sendJson(res, 400, { error: 'Missing ?name= parameter' });
      return true;
    }
    const depMap = readJsonSafe(path.join(reportsDir, 'live-deprecations.json')) || {};
    const liveDeprecations = depMap[depName] || [];

    const terrainProfile = rnEnabled ? (rnTerrainData.byName?.[depName] || null) : null;
    const curatedProfile = curatedProfiles[depName] || null;
    const substratePath = path.join(rootDir, 'node_modules', depName, 'package.json');
    const substrateExists = fs.existsSync(substratePath);
    let installedVersion = null;
    let installedLicense = null;
    if (substrateExists) {
      const installedPkg = readJsonSafe(substratePath);
      installedVersion = installedPkg?.version || null;
      installedLicense = installedPkg?.license || null;
    }

    let latestInfo = npmVersionCache.get(depName);
    if (!latestInfo || Date.now() - latestInfo.cachedAt > CACHE_TTL_MS) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 2000);
        const npmRes = await fetch(`https://registry.npmjs.org/${encodeURIComponent(depName)}/latest`, {
          signal: controller.signal,
          headers: { Accept: 'application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8, */*' },
        });
        clearTimeout(timeout);
        if (npmRes.ok) {
          const npmData = await npmRes.json();
          latestInfo = { latestVersion: npmData.version || null, latestLicense: npmData.license || null, description: npmData.description || null, publishedAt: npmData._time || null, homepage: npmData.homepage || null, cachedAt: Date.now() };
          npmVersionCache.set(depName, latestInfo);
        }
      } catch (err) {
        latestInfo = npmVersionCache.get(depName) || { latestVersion: null, error: err.message };
      }
    }

    const consumers = [];
    const scanPaths = [...new Set([...(portalConfig.apps || []).filter((a) => a.ecosystem !== 'pub').map((a) => a.path), 'package.json'])];
    for (const sp of scanPaths) {
      const pj = readJsonSafe(path.join(rootDir, sp));
      if (!pj) continue;
      const all = { ...(pj.dependencies || {}), ...(pj.devDependencies || {}) };
      if (all[depName]) consumers.push({ target: sp.replace('/package.json', ''), version: all[depName] });
    }

    const stackLayer = resolveStackLayer(depName, rnTerrainData);
    const declaredVersion = consumers.length > 0 ? consumers[0].version : null;
    const activeVersion = installedVersion || (declaredVersion || '').replace(/^[\^~>=<]+/, '');
    sendJson(res, 200, {
      name: depName,
      stackLayer,
      layerMeta: STACK_LAYERS_MAP[stackLayer] || { title: stackLayer, desc: '' },
      terrainProfile,
      curatedProfile,
      deprecationsCount: liveDeprecations.length,
      deprecations: liveDeprecations.slice(0, 20),
      consumers,
      substrateExists,
      substratePath: substrateExists ? `node_modules/${depName}/package.json` : null,
      declaredVersion,
      installedVersion,
      installedLicense,
      latestVersion: latestInfo?.latestVersion || null,
      latestLicense: latestInfo?.latestLicense || null,
      isUpToDate: latestInfo?.latestVersion && activeVersion ? activeVersion === latestInfo.latestVersion : null,
      publishedAt: latestInfo?.publishedAt || null,
    });
    return true;
  }

  if (pathname === '/api/dependencies') {
    const liveDeprecationsMap = readJsonSafe(path.join(reportsDir, 'live-deprecations.json')) || {};
    const apps = (portalConfig.apps || []).filter((a) => a.ecosystem !== 'pub').map((a) => ({
      id: a.id, name: a.name, path: a.path, icon: a.icon || '', desc: a.desc || 'Application manifest',
    }));

    const result = apps.map((app) => {
      const fullPath = path.join(rootDir, app.path);
      const layers = {};
      let totalDeps = 0;
      Object.keys(STACK_LAYERS_MAP).forEach((k) => {
        layers[k] = { code: k, title: STACK_LAYERS_MAP[k].title, desc: STACK_LAYERS_MAP[k].desc, packages: [] };
      });
      const pkg = readJsonSafe(fullPath);
      if (pkg) {
        const all = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
        for (const [name, version] of Object.entries(all)) {
          if (wsMap.byName.has(name)) continue;
          totalDeps++;
          const layerCode = resolveStackLayer(name, rnTerrainData);
          if (!layers[layerCode]) layers[layerCode] = { code: layerCode, title: layerCode, desc: '', packages: [] };
          const terrain = rnEnabled ? (rnTerrainData.byName?.[name] || null) : null;
          const curated = curatedProfiles[name] || null;
          layers[layerCode].packages.push({
            name, version, isDev: Boolean(pkg.devDependencies?.[name]), layerCode,
            category: terrain?.category || 'general',
            useCase: terrain?.use_case || curated?.role || terrain?.description || 'NPM Dependency',
            docsUrl: terrain?.docs_url || terrain?.homepage || null,
            repoUrl: terrain?.repository_url || null,
            githubRepo: terrain?.github_repo || null,
            ghStars: terrain?.gh_stars || null,
            ghOwner: terrain?.gh_owner || null,
            isNative: Boolean(terrain?.is_native || curated?.engine?.includes('Fabric') || curated?.engine?.includes('Nitro')),
            nativeKind: terrain?.native_kind || curated?.engine || null,
            hasTerrainProfile: Boolean(terrain),
            hasCuratedProfile: Boolean(curated),
            deprecationsCount: (liveDeprecationsMap[name] || []).length,
            substrateExists: fs.existsSync(path.join(rootDir, 'node_modules', name, 'package.json')),
          });
        }
      }
      const activeLayers = {};
      Object.keys(layers).forEach((k) => { if (layers[k].packages.length > 0) activeLayers[k] = layers[k]; });
      return { ...app, totalDeps, layers: activeLayers };
    });

    sendJson(res, 200, { apps: result, stackLayers: STACK_LAYERS_MAP, internalScopes: wsMap.internalScopes });
    return true;
  }

  if (pathname === '/api/deps/scan') {
    const refresh = parsedUrl.searchParams.get('refresh') === '1';
    if (!refresh && state.depsScanCache.data && Date.now() - state.depsScanCache.ts < CACHE_TTL_MS) {
      sendJson(res, 200, state.depsScanCache.data);
      return true;
    }
    try {
      const hostEnv = getHostEnv();
      const baseReport = await scanDependencies({ rootDir, includePrerelease: true, config: portalConfig });
      const supp = await scanSupplementaryAdapters(portalConfig, hostEnv, { includePrerelease: true });
      const candidates = [...baseReport.candidates, ...supp.candidates];
      const data = {
        ...baseReport,
        candidates,
        adapters: supp.reports,
        summary: {
          ...baseReport.summary,
          totalUpdates: candidates.length,
          majorCount: candidates.filter((c) => c.bucket === 'MAJOR_REVIEW').length,
          safeCount: candidates.filter((c) => c.safeToAutoApply).length,
          flutterUpdatesCount: supp.candidates.filter((c) => c.ecosystem === 'pub').length,
        },
      };
      state.depsScanCache = { data, ts: Date.now() };
      sendJson(res, 200, data);
    } catch (err) {
      sendJson(res, 500, { error: err.message });
    }
    return true;
  }

  if (pathname === '/api/deps/apply' && req.method === 'POST') {
    try {
      const payload = JSON.parse((await readBody(req)) || '{}');
      const jobId = `job_${Date.now()}`;
      const job = { id: jobId, status: 'running', currentStep: 'Queued', logs: [], ok: null };
      depsApplyJobs.set(jobId, job);
      applyUpgrades({
        rootDir,
        config: portalConfig,
        selections: (payload.selections || []).filter((s) => (s.ecosystem || 'npm') === 'npm'),
        exclude24h: payload.exclude24h || [],
        onProgress: (ev) => {
          if (ev.step) job.currentStep = `${ev.step} (${ev.status})`;
          if (ev.log) job.logs.push(ev.log);
        },
      }).then((result) => {
        job.status = result.ok ? 'passed' : 'failed';
        job.ok = result.ok;
        job.failedStep = result.failedStep || null;
        state.depsScanCache = { data: null, ts: 0 };
      }).catch((err) => {
        job.status = 'failed';
        job.ok = false;
        job.logs.push(err.message);
      });
      sendJson(res, 202, { jobId });
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  if (pathname === '/api/deps/decisions' && req.method === 'GET') {
    sendJson(res, 200, loadDecisionsLedger(rootDir, { config: portalConfig }));
    return true;
  }

  if (pathname === '/api/deps/decision' && req.method === 'POST') {
    try {
      const payload = JSON.parse((await readBody(req)) || '{}');
      const result = recordDecision(rootDir, {
        config: portalConfig,
        pkgName: payload.name,
        status: payload.status,
        scope: payload.scope,
        note: payload.note,
        comment: payload.comment,
        targetVersion: payload.targetVersion ?? null,
        author: payload.author || 'owner',
      });
      if (state.depsScanCache.data) {
        for (const list of [state.depsScanCache.data.candidates || [], state.depsScanCache.data.prereleases || []]) {
          const match = list.find((item) => item.name === result.pkgName);
          if (match) match.decision = result.decision;
        }
        const latestLedger = loadDecisionsLedger(rootDir, { config: portalConfig });
        if (state.depsScanCache.data.summary) state.depsScanCache.data.summary.decidedCount = Object.keys(latestLedger.decisions || {}).length;
      }
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  if (pathname === '/api/deps/history' && req.method === 'GET') {
    const ledger = loadDecisionsLedger(rootDir, { config: portalConfig });
    const context = loadUpgradeContext(rootDir, { config: portalConfig });
    sendJson(res, 200, { updatedAt: ledger.updatedAt, decisions: ledger.decisions, history: ledger.history, ...context });
    return true;
  }

  if (pathname === '/api/deps/inventory' && req.method === 'GET') {
    try {
      const inv = collectGovernanceInventory(rootDir, { config: portalConfig });
      const ecosystems = collectEcosystemInventories(portalConfig, getHostEnv());
      sendJson(res, 200, { ...inv, ecosystems });
    } catch (err) {
      sendJson(res, 500, { error: err.message });
    }
    return true;
  }

  if (pathname === '/api/deps/capabilities' && req.method === 'GET') {
    try {
      const freshOntology = parsedUrl.searchParams.get('refresh') === '1';
      sendJson(res, 200, await collectCapabilityMap(rootDir, { freshOntology, config: portalConfig }));
    } catch (err) {
      sendJson(res, 500, { error: err.message });
    }
    return true;
  }

  if (pathname === '/api/deps/dossier' && req.method === 'GET') {
    try {
      const name = parsedUrl.searchParams.get('name') || '';
      if (!name) {
        sendJson(res, 400, { error: 'Query param "name" is required' });
        return true;
      }
      const dossier = await enrichDossierWithLocalDb(
        buildDeltaDossier({
          name,
          fromVersion: parsedUrl.searchParams.get('from') || '',
          toVersion: parsedUrl.searchParams.get('to') || '',
          rootDir,
          fetchLive: parsedUrl.searchParams.get('live') === '1',
          refresh: parsedUrl.searchParams.get('refresh') === '1',
          ecosystem: parsedUrl.searchParams.get('eco') || 'npm',
          config: portalConfig,
        }),
        { config: portalConfig }
      );
      sendJson(res, 200, dossier);
    } catch (err) {
      sendJson(res, 500, { error: err.message });
    }
    return true;
  }

  if (pathname === '/api/deps/toolchain' && req.method === 'GET') {
    const refresh = parsedUrl.searchParams.get('refresh') === '1';
    if (!refresh && state.depsToolchainCache.data && Date.now() - state.depsToolchainCache.ts < CACHE_TTL_MS) {
      sendJson(res, 200, state.depsToolchainCache.data);
      return true;
    }
    try {
      const data = await inspectToolchain(rootDir, { checkRemote: true, config: portalConfig, hostEnv: getHostEnv({ refresh }) });
      state.depsToolchainCache = { data, ts: Date.now() };
      sendJson(res, 200, data);
    } catch (err) {
      sendJson(res, 500, { error: err.message });
    }
    return true;
  }

  if (pathname === '/api/deps/toolchain/apply' && req.method === 'POST') {
    try {
      const payload = JSON.parse((await readBody(req)) || '{}');
      const scope = payload.scope || 'local';
      const dryRun = Boolean(payload.dryRun);
      const result = applyToolchainSync(rootDir, { scope, targets: payload.targets || {}, dryRun, workflowMode: payload.workflowMode || 'auto' });
      if (!dryRun) {
        state.depsToolchainCache = { data: null, ts: 0 };
        appendHistoryEvent(rootDir, {
          source: `portal:${scope}`,
          status: result.ok ? 'passed' : 'failed',
          summary: `Toolchain sync (scope=${scope}): ${result.changedCount} change(s).`,
          packages: result.actions.filter((a) => a.changed).map((a) => ({ name: a.file || a.command, from: scope, to: a.label })),
        }, { config: portalConfig });
      }
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  if (pathname === '/api/deps/job') {
    const job = depsApplyJobs.get(parsedUrl.searchParams.get('id'));
    if (!job) {
      sendJson(res, 404, { error: 'Job not found' });
      return true;
    }
    sendJson(res, 200, { ...job, logs: job.logs.slice(-120).join('') });
    return true;
  }

  return false;
}
