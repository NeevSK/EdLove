#!/usr/bin/env node
/**
 * scripts/sync-deps-ontology.mjs
 *
 * Idempotent synchronizer & bootstrapper for the Plane 1 Dependency Ontology:
 *   docs/architecture/ontology/instances/deps-map.yaml
 *
 * Combines:
 *   1. Live workspace package.json manifests (root, apps/*, packages/*, tooling/*)
 *   2. pnpm-workspace.yaml overrides & pnpm-lock.yaml resolved versions
 *   3. Existing curated deps-map.yaml (if present), or initial seed from:
 *      - scripts/lib/dependency-cohorts.mjs
 *      - tooling/architecture-tiers.mjs
 *      - docs/stack-map/landscape/dependency-annotations.yaml
 *      - docs/stack-map/landscape/dialect-annotations.yaml
 *   4. Optional local c:/projects/rn-terrain intelligence (rn_packages.db, registry.json, combos.json)
 *      — fails soft if rn-terrain is absent (CI-safe).
 *
 * Usage:
 *   node scripts/sync-deps-ontology.mjs [--dry-run] [--json]
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { buildDepsOntologyReceipt, readFlagValue, writeReceiptFile } from './lib/haha-receipt.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ONT_DIR = path.join(ROOT, 'docs', 'architecture', 'ontology');
const DEPS_MAP_PATH = path.join(ONT_DIR, 'instances', 'deps-map.yaml');
const MONOREPO_MAP_PATH = path.join(ONT_DIR, 'instances', 'monorepo-map.yaml');
const STACK_MAP_DIR = path.join(ROOT, 'docs', 'stack-map', 'landscape');
const DEPS_ANNOTATIONS_PATH = path.join(STACK_MAP_DIR, 'dependency-annotations.yaml');
const DIALECT_ANNOTATIONS_PATH = path.join(STACK_MAP_DIR, 'dialect-annotations.yaml');

const RN_TERRAIN_ROOT = 'c:/projects/rn-terrain';
const RN_TERRAIN_DB = path.join(RN_TERRAIN_ROOT, 'data', 'packages', 'rn_packages.db');
const RN_TERRAIN_REGISTRY = path.join(RN_TERRAIN_ROOT, 'docs', 'changelog-intelligence', 'registry.json');
const RN_TERRAIN_COMBOS = path.join(RN_TERRAIN_ROOT, 'docs', 'changelog-intelligence', 'data', 'compat', 'combos.json');

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const asJson = args.includes('--json');
const reseed = args.includes('--reseed');
const receiptPath = readFlagValue(args, '--receipt');

function parseMiniYamlFallback(filePath) {
  const source = fs.readFileSync(filePath, 'utf8');
  const root = {};
  const stack = [{ indent: -1, node: root }];
  for (const raw of source.replace(/\r\n/g, '\n').split('\n')) {
    const content = raw.replace(/^[ \t]*#.*$/, '').replace(/[ \t]#.*$/, '');
    if (!content.trim()) continue;
    const indent = content.match(/^ */)[0].length;
    const line = content.trim();
    if (!line.includes(':')) continue;
    const key = line.slice(0, line.indexOf(':')).trim().replace(/^"|"$/g, '');
    const value = line.slice(line.indexOf(':') + 1).trim();
    while (stack.length > 1 && stack[stack.length - 1].indent >= indent) stack.pop();
    if (value === '') {
      const parent = stack[stack.length - 1].node;
      const child = typeof parent[key] === 'object' && parent[key] !== null ? parent[key] : {};
      parent[key] = child;
      stack.push({ indent, node: child });
    } else {
      let v = value;
      if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
      stack[stack.length - 1].node[key] = v;
    }
  }
  return root;
}

function loadLegacyYaml(filePath) {
  try {
    const raw = execFileSync('yq', ['-o=json', filePath], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return JSON.parse(raw);
  } catch {
    return parseMiniYamlFallback(filePath);
  }
}

function loadYaml(filePath) {
  const raw = execFileSync('yq', ['-o=json', filePath], { cwd: ROOT, encoding: 'utf8' });
  return JSON.parse(raw);
}

function serializeYaml(obj) {
  return execFileSync('yq', ['-P', '-p=json', '-o=yaml'], {
    cwd: ROOT,
    input: JSON.stringify(obj),
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function collectManifests() {
  const paths = [path.join(ROOT, 'package.json')];
  for (const dir of ['apps', 'packages', 'tooling']) {
    const base = path.join(ROOT, dir);
    if (!fs.existsSync(base)) continue;
    for (const sub of fs.readdirSync(base, { withFileTypes: true })) {
      if (!sub.isDirectory()) continue;
      const pkgPath = path.join(base, sub.name, 'package.json');
      if (fs.existsSync(pkgPath)) paths.push(pkgPath);
    }
  }
  return paths.sort();
}

function parseWorkspaceOverrides() {
  const wsPath = path.join(ROOT, 'pnpm-workspace.yaml');
  const overrides = new Map();
  if (!fs.existsSync(wsPath)) return overrides;
  const lines = fs.readFileSync(wsPath, 'utf8').split(/\r?\n/);
  let inOverrides = false;
  for (const line of lines) {
    if (/^overrides:\s*$/.test(line.trimEnd())) {
      inOverrides = true;
      continue;
    }
    if (inOverrides && /^[a-zA-Z]/.test(line)) {
      inOverrides = false;
      continue;
    }
    if (!inOverrides) continue;
    const m = line.match(/^\s*(['"]?)([^'":\s]+)\1\s*:\s*(['"]?)([^'"\s#]+)\3/);
    if (!m) continue;
    const [, , name, , ver] = m;
    if (name.includes('>') || ver === '*' || ver.startsWith('link:') || ver.startsWith('npm:')) continue;
    overrides.set(name, ver);
  }
  return overrides;
}

function parseLockfileResolvedVersions() {
  const lockPath = path.join(ROOT, 'pnpm-lock.yaml');
  const resolved = new Map(); // npmName -> Set<version>
  if (!fs.existsSync(lockPath)) return resolved;
  const lines = fs.readFileSync(lockPath, 'utf8').split(/\r?\n/);
  let inPackages = false;
  for (const line of lines) {
    if (line === 'packages:') {
      inPackages = true;
      continue;
    }
    if (!inPackages) continue;
    if (line === 'snapshots:') {
      inPackages = false;
      continue;
    }
    const m = line.match(/^  (['"]?)((?:@[^/@'\s]+\/)?[^@'\s]+)@([^('":\s]+)\1:/);
    if (!m) continue;
    const [, , pkgName, ver] = m;
    if (!resolved.has(pkgName)) resolved.set(pkgName, new Set());
    resolved.get(pkgName).add(ver);
  }
  return resolved;
}

function parseRnTerrainIntelligence() {
  const byPkg = new Map();
  let combos = [];

  if (fs.existsSync(RN_TERRAIN_REGISTRY)) {
    try {
      const reg = readJson(RN_TERRAIN_REGISTRY);
      for (const [name, info] of Object.entries(reg.packages || {})) {
        byPkg.set(name, {
          primaryRole: info.primary_role || null,
          secondaryRole: info.secondary_role || null,
          tier: typeof info.tier === 'number' ? info.tier : null,
          tierScore: typeof info.tier_score === 'number' ? info.tier_score : null,
          auditStatus: info.audit_status || null,
          stackLayer: null,
          newArchReady: null,
        });
      }
    } catch {}
  }

  if (fs.existsSync(RN_TERRAIN_DB)) {
    try {
      const db = new DatabaseSync(RN_TERRAIN_DB, { readOnly: true });
      const rows = db
        .prepare(
          `SELECT p.name, p.role, pp.stack_layer, pp.is_native, pr.score
           FROM package p
           LEFT JOIN package_profile pp ON pp.package_id = p.id
           LEFT JOIN package_rank pr ON pr.package_id = p.id`
        )
        .all();
      for (const r of rows) {
        const prev = byPkg.get(r.name) || {};
        byPkg.set(r.name, {
          primaryRole: prev.primaryRole || r.role || null,
          secondaryRole: prev.secondaryRole || null,
          tier: prev.tier ?? null,
          tierScore: prev.tierScore ?? (typeof r.score === 'number' ? Number(r.score.toFixed(3)) : null),
          auditStatus: prev.auditStatus || null,
          stackLayer: r.stack_layer || null,
          newArchReady: r.is_native === 1 ? true : null,
        });
      }
      db.close();
    } catch {}
  }

  if (fs.existsSync(RN_TERRAIN_COMBOS)) {
    try {
      const raw = readJson(RN_TERRAIN_COMBOS);
      combos = (raw.combos || [])
        .filter((c) => c.status === 'BROKE' || c.package_a === 'Reanimated' || c.package_a === 'Expo')
        .map((c, idx) => {
          const slug = `${c.package_a}-${c.range_a}-${c.package_b}-${c.range_b}`
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '')
            .slice(0, 64);
          return {
            id: `combo-${idx + 1}-${slug}`,
            title: c.title,
            packageA: c.package_a,
            rangeA: String(c.range_a || ''),
            ...(c.package_b ? { packageB: String(c.package_b) } : {}),
            ...(c.range_b ? { rangeB: String(c.range_b) } : {}),
            status: c.status === 'BROKE' ? 'breaks' : 'compatible',
            ...(c.what_broke ? { whatBroke: c.what_broke } : {}),
            ...(c.forces_or_breaks ? { forcesOrBreaks: c.forces_or_breaks } : {}),
            ...(c.fixed_in ? { fixedIn: String(c.fixed_in) } : {}),
            ...(c.source_url ? { sourceUrl: c.source_url } : {}),
          };
        });
    } catch {}
  }

  return { byPkg, combos };
}

function mapRole(pkgName, annotationCategory, rnInfo, onlyDev) {
  const rnRoleMap = {
    RUNTIME_SUBSTRATE: 'runtime_substrate',
    NAVIGATION: 'navigation',
    ANIMATION: 'animation',
    GESTURE: 'gesture',
    NATIVE_BRIDGE: 'native_bridge',
    STORAGE: 'storage',
    STYLING: 'styling',
    UI_PRIMITIVES: 'ui_primitives',
    UI_COMPONENTS: 'ui_components',
    STATE: 'state',
    PLATFORM_SERVICES: 'platform_services',
    OBSERVABILITY: 'observability',
  };

  const catMap = {
    animation: 'animation',
    storage: 'storage',
    graphics: 'ui_components',
    resilience: 'validation_contracts',
    auth: 'auth_security',
    'data-sync': 'data_sync_orm',
    database: 'data_sync_orm',
    orm: 'data_sync_orm',
    state: 'state',
    'ui-kit': 'ui_components',
    styling: 'styling',
    navigation: 'navigation',
    observability: 'observability',
    logging: 'observability',
    ai: 'ai_agent',
    api: 'api_transport',
    rpc: 'api_transport',
    validation: 'validation_contracts',
    tooling: 'build_tooling',
    testing: 'build_tooling',
    lint: 'build_tooling',
    ci: 'build_tooling',
    mobile: 'platform_services',
    native: 'native_bridge',
    web: 'ui_components',
  };

  if (annotationCategory && catMap[annotationCategory]) {
    return { role: catMap[annotationCategory], secondaryRole: null };
  }

  if (rnInfo?.primaryRole && rnRoleMap[rnInfo.primaryRole]) {
    return {
      role: rnRoleMap[rnInfo.primaryRole],
      secondaryRole: rnInfo.secondaryRole ? rnRoleMap[rnInfo.secondaryRole] || null : null,
    };
  }

  if (onlyDev) return { role: 'build_tooling', secondaryRole: null };
  if (/^(react|react-dom|react-native)$/.test(pkgName)) return { role: 'runtime_substrate', secondaryRole: null };
  if (/router|navigation|linking/.test(pkgName)) return { role: 'navigation', secondaryRole: null };
  if (/reanimated|worklets|lottie|motion|canvas-confetti/.test(pkgName)) return { role: 'animation', secondaryRole: null };
  if (/gesture|haptics/.test(pkgName)) return { role: 'gesture', secondaryRole: null };
  if (/nitro|expo-modules-core/.test(pkgName)) return { role: 'native_bridge', secondaryRole: null };
  if (/mmkv|sqlite|async-storage|secure-store/.test(pkgName)) return { role: 'storage', secondaryRole: null };
  if (/tailwind|nativewind|react-native-css|postcss|lucide|clsx|class-variance|cva|font|icons/.test(pkgName)) return { role: 'styling', secondaryRole: null };
  if (/safe-area|screens|portal|radix|floating-ui/.test(pkgName)) return { role: 'ui_primitives', secondaryRole: null };
  if (/skia|svg|flash-list|bottom-sheet|gifted-charts|carousel|shimmer|sonner|webview|markdown|katex/.test(pkgName)) return { role: 'ui_components', secondaryRole: null };
  if (/zustand|xstate|tanstack\/react-query|tanstack\/query/.test(pkgName)) return { role: 'state', secondaryRole: null };
  if (/^(@?expo|react-native-)/.test(pkgName)) return { role: 'platform_services', secondaryRole: null };
  if (/sentry|posthog|pino|telemetry/.test(pkgName)) return { role: 'observability', secondaryRole: null };
  if (/^(@orpc|hono|@hono|@modelcontextprotocol|scalar|openapi)/.test(pkgName)) return { role: 'api_transport', secondaryRole: null };
  if (/^(zod|effect|@effect|linkml|ajv|yaml)/.test(pkgName)) return { role: 'validation_contracts', secondaryRole: null };
  if (/^(jose|@cedar-policy|@node-rs|@noble|otplib)/.test(pkgName)) return { role: 'auth_security', secondaryRole: null };
  if (/^(@supabase|@powersync|@zenstackhq|drizzle|kysely|pg$|postgres)/.test(pkgName)) return { role: 'data_sync_orm', secondaryRole: null };
  if (/^(@ai-sdk|@tanstack\/ai|ai$)/.test(pkgName)) return { role: 'ai_agent', secondaryRole: null };
  if (/^(typescript|eslint|@biomejs|vitest|jest|playwright|vite|astro|@vitejs|@astrojs|babel|@babel|metro|@types\/|turbo|tsx)/.test(pkgName)) {
    return { role: 'build_tooling', secondaryRole: null };
  }
  return { role: 'platform_services', secondaryRole: null };
}

function inferRuntimes(pkgName, declaredMeta, rnInfo) {
  const runtimes = new Set();
  const hasProd = declaredMeta.some((m) => m.section === 'dependencies' || m.section === 'peerDependencies');
  const hasDev = declaredMeta.some((m) => m.section === 'devDependencies');
  const hasOverride = declaredMeta.some((m) => m.section === 'overrides');

  // Strict platform-locked packages override broad inference
  const isStrictNative =
    /^(react-native|expo|@expo\/|expo-|@react-native|@shopify\/flash-list|@shopify\/react-native-|@swmansion\/|react-native-)/.test(
      pkgName
    ) && !/^(react-native-web|@expo\/html-elements)$/.test(pkgName);

  const isStrictWeb =
    /^(react-dom|@tanstack\/react-router|@powersync\/web|astro|@astrojs\/|next|dompurify|@radix-ui\/|lucide-react$|sonner|@tailwindcss\/vite)/.test(
      pkgName
    );

  const isStrictServer = /^(hono|@hono\/|@orpc\/server|@orpc\/openapi|@orpc\/mcp|pg$|postgres|@cedar-policy\/|pino-pretty|@sentry\/node)/.test(
    pkgName
  );

  for (const m of declaredMeta) {
    if (m.section === 'devDependencies') {
      runtimes.add('dev_tooling');
      continue;
    }
    if (m.relPath === 'apps/gurudevi-mobile/package.json' || m.relPath === 'packages/verger-android/package.json' || m.relPath === 'packages/verger-react-native/package.json') {
      runtimes.add('mobile_native');
    } else if (m.relPath === 'apps/gurudevi-web/package.json' || m.relPath === 'packages/verger-web/package.json') {
      runtimes.add('web_spa');
    } else if (
      m.relPath === 'apps/gurudevi-public/package.json' ||
      m.relPath === 'apps/edlove-web/package.json' ||
      m.relPath === 'apps/gurudevi-marketingWeb/package.json'
    ) {
      runtimes.add('web_public');
    } else if (m.relPath === 'apps/sanctuary-api/package.json') {
      runtimes.add('api_server');
    } else if (m.relPath === 'package.json' || m.relPath.startsWith('tooling/') || m.relPath.startsWith('packages/eslint-config') || m.relPath.startsWith('packages/typescript-config') || m.relPath.startsWith('packages/types-shim') || m.relPath.startsWith('packages/scripts') || m.relPath.startsWith('packages/platform-mcp')) {
      runtimes.add(m.relPath.startsWith('packages/platform-mcp') ? 'api_server' : 'dev_tooling');
    } else if (m.relPath.startsWith('packages/')) {
      if (isStrictNative) runtimes.add('mobile_native');
      else if (isStrictWeb) runtimes.add('web_spa');
      else if (isStrictServer) runtimes.add('api_server');
      else runtimes.add('shared_isomorphic');
    }
  }

  if (isStrictNative) {
    runtimes.delete('web_spa');
    runtimes.delete('web_public');
    runtimes.delete('api_server');
    runtimes.delete('shared_isomorphic');
    if (hasProd || rnInfo?.newArchReady) runtimes.add('mobile_native');
  }
  if (isStrictWeb) {
    runtimes.delete('mobile_native');
    runtimes.delete('api_server');
    if (!runtimes.has('web_spa') && !runtimes.has('web_public')) runtimes.add('web_spa');
  }
  if (isStrictServer) {
    runtimes.delete('mobile_native');
    runtimes.delete('web_spa');
    runtimes.delete('web_public');
    runtimes.add('api_server');
  }

  if (runtimes.size === 0 && (hasDev || hasOverride)) {
    runtimes.add('dev_tooling');
  }
  if (!hasProd && hasDev && runtimes.size === 0) {
    runtimes.add('dev_tooling');
  }

  return [...runtimes].sort();
}

function buildDefaultRuntimes() {
  return [
    {
      id: 'mobile_native',
      kind: 'mobile_native',
      description: 'Native Expo SDK / React Native New Architecture runtime (Hermes, Fabric, Nitro).',
      appIds: ['gurudevi-mobile'],
      forbiddenRoles: [],
    },
    {
      id: 'web_spa',
      kind: 'web_spa',
      description: 'Browser SPA runtime (Vite + React 19 + TanStack Router) deployed to Cloudflare Pages.',
      appIds: ['gurudevi-web'],
      forbiddenRoles: ['native_bridge', 'gesture'],
    },
    {
      id: 'web_public',
      kind: 'web_public',
      description: 'Static Astro public sites (gurudevi.app, edlove.org) with minimal islands.',
      appIds: ['apps-gurudevi-public', 'apps-edlove-web'],
      forbiddenRoles: ['native_bridge', 'gesture'],
    },
    {
      id: 'api_server',
      kind: 'api_server',
      description: 'Sanctuary Node.js/Hono/oRPC/Cedar WASM HTTP API server.',
      appIds: ['@repo/sanctuary-api'],
      forbiddenRoles: ['animation', 'gesture', 'native_bridge', 'ui_primitives', 'ui_components'],
    },
    {
      id: 'shared_isomorphic',
      kind: 'shared_isomorphic',
      description: 'Platform-neutral shared domain logic, contracts, policies, and theme engine.',
      appIds: [],
      forbiddenRoles: ['native_bridge'],
    },
    {
      id: 'dev_tooling',
      kind: 'dev_tooling',
      description: 'Build, lint, typecheck, test, CLI, and workspace orchestration tooling (non-production bundle).',
      appIds: [],
      forbiddenRoles: [],
    },
  ];
}

function buildCodeTiersFromLegacy(tiersObj, allowedObj, forbiddenObj, parseAllowedIn) {
  return Object.entries(tiersObj).map(([id, meta]) => ({
    id,
    rank: meta.rank,
    key: meta.key,
    name: meta.name,
    icon: meta.icon,
    allowedTierImports: allowedObj[id] || [],
    forbiddenDepPatterns: (forbiddenObj[id] || []).map((re) => re.source),
    parseAllowed: parseAllowedIn.includes(id),
  }));
}

async function main() {
  const existingDepsMap = fs.existsSync(DEPS_MAP_PATH) ? loadYaml(DEPS_MAP_PATH) : null;
  const monorepoMap = loadYaml(MONOREPO_MAP_PATH);

  // Load legacy sources when bootstrapping or when legacy files still hold raw data
  const legacyAnnotations = fs.existsSync(DEPS_ANNOTATIONS_PATH) ? loadLegacyYaml(DEPS_ANNOTATIONS_PATH) : {};
  const legacyDialects = fs.existsSync(DIALECT_ANNOTATIONS_PATH) ? loadLegacyYaml(DIALECT_ANNOTATIONS_PATH) : {};

  let legacyCohortsMod = null;
  let legacyTiersMod = null;
  if (!existingDepsMap) {
    legacyCohortsMod = await import('./lib/dependency-cohorts.mjs');
    legacyTiersMod = await import('../tooling/architecture-tiers.mjs');
  }

  const runtimes = existingDepsMap?.runtimes || buildDefaultRuntimes();
  const codeTiers =
    existingDepsMap?.codeTiers ||
    buildCodeTiersFromLegacy(
      legacyTiersMod.TIERS,
      legacyTiersMod.ALLOWED,
      legacyTiersMod.FORBIDDEN_PACKAGES,
      legacyTiersMod.PARSE_ALLOWED_IN
    );

  // Build cohorts + lookup
  const cohorts =
    existingDepsMap?.cohorts ||
    Object.values(legacyCohortsMod.DEPENDENCY_COHORTS).map((c) => ({
      id: c.id,
      name: c.name,
      governance: c.governance.toLowerCase(),
      guidance: c.guidance,
      runtimes:
        c.id === 'SACRED_NATIVE' || c.id === 'EXPO_SDK_59_MATRIX' || c.id === 'EXPO_SDK_58_MATRIX' || c.id === 'BEDROCK_BABEL_7'
          ? ['mobile_native']
          : c.id === 'CORE_TOOLING'
            ? ['dev_tooling']
            : c.id === 'ORPC_FOUNDATION'
              ? ['api_server', 'shared_isomorphic', 'web_spa', 'mobile_native']
              : ['shared_isomorphic', 'mobile_native', 'web_spa'],
    }));

  const legacyCohortPinByPkg = new Map();
  if (legacyCohortsMod) {
    for (const c of Object.values(legacyCohortsMod.DEPENDENCY_COHORTS)) {
      for (const [pkg, pin] of Object.entries(c.packages)) {
        legacyCohortPinByPkg.set(pkg, { cohortId: c.id, governance: c.governance.toLowerCase(), pin });
      }
    }
  }

  const legacyWaivers = legacyCohortsMod?.DEPENDENCY_WAIVERS || {};
  const legacyEntries = legacyAnnotations.dependency_entries || {};
  const globalTools =
    existingDepsMap?.globalTools ||
    Object.entries(legacyAnnotations.global_tools || {}).map(([id, t]) => ({
      id,
      category: t.category || 'tooling',
      purpose: t.purpose || '',
      ...(t.notes ? { notes: t.notes } : {}),
    }));

  const dialectRules =
    existingDepsMap?.dialectRules ||
    Object.entries(legacyDialects.dialect_rules || {}).map(([id, r]) => ({
      id,
      category: r.category,
      name: r.name,
      pattern: r.pattern,
      severity: r.severity,
      message: r.message,
    }));

  // Scan live manifests + overrides + lockfile
  const manifests = collectManifests();
  const overrides = parseWorkspaceOverrides();
  const lockResolved = parseLockfileResolvedVersions();
  const rnIntel = parseRnTerrainIntelligence();

  const liveByPkg = new Map();
  const recordPkg = (pkgName, versionSpec, relPath, pkgId, section) => {
    if (pkgName.startsWith('@repo/') || String(versionSpec).startsWith('workspace:') || String(versionSpec).startsWith('link:')) {
      return;
    }
    if (!liveByPkg.has(pkgName)) {
      liveByPkg.set(pkgName, {
        versions: new Set(),
        sections: new Set(),
        declaredIn: new Set(),
        manifestMeta: [],
      });
    }
    const entry = liveByPkg.get(pkgName);
    entry.versions.add(String(versionSpec));
    entry.sections.add(section);
    if (pkgId) entry.declaredIn.add(pkgId);
    entry.manifestMeta.push({ relPath, pkgId, section, versionSpec });
  };

  for (const manifestPath of manifests) {
    const relPath = path.relative(ROOT, manifestPath).replace(/\\/g, '/');
    const json = readJson(manifestPath);
    const pkgId = json.name || relPath;
    for (const sec of ['dependencies', 'devDependencies', 'peerDependencies']) {
      for (const [dep, ver] of Object.entries(json[sec] || {})) {
        recordPkg(dep, ver, relPath, pkgId, sec);
      }
    }
  }
  for (const [dep, ver] of overrides.entries()) {
    recordPkg(dep, ver, 'pnpm-workspace.yaml', 'pnpm-workspace:overrides', 'overrides');
  }

  const existingDepsById = new Map((existingDepsMap?.dependencies || []).map((d) => [d.id, d]));
  const tierRegexes = codeTiers.map((t) => ({
    id: t.id,
    regexes: (t.forbiddenDepPatterns || []).map((p) => new RegExp(p)),
  }));

  const dependencies = [];
  for (const pkgName of [...liveByPkg.keys()].sort()) {
    const live = liveByPkg.get(pkgName);
    const existing = existingDepsById.get(pkgName);
    const legacyCohort = legacyCohortPinByPkg.get(pkgName);
    const legacyAnn = legacyEntries[pkgName];
    const legacyWaiver = legacyWaivers[pkgName];
    const rnInfo = rnIntel.byPkg.get(pkgName);

    const onlyDev =
      [...live.sections].every((s) => s === 'devDependencies' || s === 'overrides') &&
      !live.sections.has('dependencies') &&
      !live.sections.has('peerDependencies');

    const mappedRoles = mapRole(pkgName, legacyAnn?.category, rnInfo, onlyDev);
    const role = !reseed && existing?.role ? existing.role : mappedRoles.role;
    const secondaryRole = (!reseed && existing?.secondaryRole) || mappedRoles.secondaryRole || undefined;
    const runtimesList = !reseed && existing?.runtimes?.length ? existing.runtimes : inferRuntimes(pkgName, live.manifestMeta, rnInfo);

    const cohort = existing?.cohort || legacyCohort?.cohortId || undefined;
    let governance = existing?.governance || legacyCohort?.governance || 'standard';
    if (!existing?.governance) {
      if (legacyAnn?.status === 'held') governance = 'held';
      if (legacyWaiver) governance = 'waived';
    }
    const pinnedVersion = existing?.pinnedVersion || legacyCohort?.pin || legacyWaiver?.pinnedVersion || undefined;

    const resolvedSet = lockResolved.get(pkgName);
    const resolvedVersion = resolvedSet && resolvedSet.size > 0 ? [...resolvedSet].sort()[0] : undefined;

    const forbiddenInTiers =
      existing?.forbiddenInTiers ||
      tierRegexes.filter((t) => t.regexes.some((re) => re.test(pkgName))).map((t) => t.id);

    const purpose = existing?.purpose || legacyAnn?.purpose || undefined;
    const notes = existing?.notes || legacyAnn?.notes || undefined;
    const waiver = existing?.waiver || legacyWaiver || undefined;
    const rnTerrain =
      rnInfo && (rnInfo.stackLayer || rnInfo.tierScore !== null || rnInfo.tier !== null || rnInfo.auditStatus || rnInfo.newArchReady !== null)
        ? {
            ...(rnInfo.stackLayer ? { stackLayer: rnInfo.stackLayer } : {}),
            ...(rnInfo.tierScore !== null ? { tierScore: rnInfo.tierScore } : {}),
            ...(rnInfo.tier !== null ? { tier: rnInfo.tier } : {}),
            ...(rnInfo.auditStatus ? { auditStatus: rnInfo.auditStatus } : {}),
            ...(rnInfo.newArchReady !== null ? { newArchReady: rnInfo.newArchReady } : {}),
          }
        : existing?.rnTerrain;

    dependencies.push({
      id: pkgName,
      role,
      ...(secondaryRole ? { secondaryRole } : {}),
      runtimes: runtimesList,
      ...(cohort ? { cohort } : {}),
      governance,
      ...(pinnedVersion ? { pinnedVersion } : {}),
      declaredVersions: [...live.versions].sort(),
      ...(resolvedVersion ? { resolvedVersion } : {}),
      sections: [...live.sections].sort(),
      declaredIn: [...live.declaredIn].sort(),
      ...(existing?.allowedInLayers ? { allowedInLayers: existing.allowedInLayers } : {}),
      ...(existing?.forbiddenInLayers ? { forbiddenInLayers: existing.forbiddenInLayers } : {}),
      ...(existing?.allowedInTiers ? { allowedInTiers: existing.allowedInTiers } : {}),
      ...(forbiddenInTiers.length > 0 ? { forbiddenInTiers } : {}),
      ...(existing?.dependsOnDeps ? { dependsOnDeps: existing.dependsOnDeps } : {}),
      ...(existing?.peerDeps ? { peerDeps: existing.peerDeps } : {}),
      ...(existing?.conflictsWith ? { conflictsWith: existing.conflictsWith } : {}),
      ...(existing?.composesWith ? { composesWith: existing.composesWith } : {}),
      ...(existing?.supersedes ? { supersedes: existing.supersedes } : {}),
      ...(purpose ? { purpose } : {}),
      ...(notes ? { notes } : {}),
      ...(waiver ? { waiver } : {}),
      ...(rnTerrain ? { rnTerrain } : {}),
    });
  }

  const compatibilityCombos =
    rnIntel.combos.length > 0 ? rnIntel.combos : existingDepsMap?.compatibilityCombos || [];

  const nextModel = {
    version: '1.0.0',
    updatedAt: new Date().toISOString().slice(0, 10),
    runtimes,
    codeTiers,
    cohorts,
    globalTools,
    dependencies,
    dialectRules,
    compatibilityCombos,
  };

  if (!dryRun) {
    const header = '# yaml-language-server: $schema=../generated/deps.schema.json\n';
    const yamlOut = serializeYaml(nextModel);
    fs.writeFileSync(DEPS_MAP_PATH, header + yamlOut, 'utf8');
  }

  let writtenReceipt = null;
  if (receiptPath) {
    writtenReceipt = writeReceiptFile(receiptPath, buildDepsOntologyReceipt(nextModel));
  }

  const summary = {
    dryRun,
    outputPath: path.relative(ROOT, DEPS_MAP_PATH).replace(/\\/g, '/'),
    ...(writtenReceipt ? { receiptPath: writtenReceipt.replace(/\\/g, '/') } : {}),
    counts: {
      runtimes: runtimes.length,
      codeTiers: codeTiers.length,
      cohorts: cohorts.length,
      globalTools: globalTools.length,
      dependencies: dependencies.length,
      dialectRules: dialectRules.length,
      compatibilityCombos: compatibilityCombos.length,
      monorepoApps: (monorepoMap.apps || []).length,
      monorepoPackages: (monorepoMap.packages || []).length,
    },
  };

  if (asJson) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(
      `Synced ${summary.counts.dependencies} external dependencies, ${summary.counts.cohorts} cohorts, ` +
        `${summary.counts.codeTiers} codeTiers, ${summary.counts.dialectRules} dialectRules, ` +
        `${summary.counts.compatibilityCombos} compatibilityCombos -> ${summary.outputPath}` +
        (dryRun ? ' (dry-run)' : '')
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
