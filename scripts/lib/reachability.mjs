/**
 * scripts/lib/reachability.mjs
 *
 * Call-Graph Reachability & Dependency Tier Classification Engine.
 *
 * Implements the "govulncheck" pattern for TypeScript/Node monorepos:
 * Distinguishes packages actually imported into production application bundles
 * (apps/gurudevi-mobile, apps/gurudevi-web, apps/sanctuary-api) from dev tooling,
 * linters, build scripts, and inert transitive dependencies.
 *
 * Optimizations:
 * Uses high-velocity Rust `rg` (ripgrep) when available for 150ms AST sweeps,
 * gracefully falling back to Node.js filesystem walks if missing.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { checkShinyTool } from './shiny-tools.mjs';

const ROOT_DIR = process.cwd();

const PRODUCTION_SEARCH_DIRS = [
  'apps/gurudevi-mobile/app',
  'apps/gurudevi-mobile/src',
  'apps/gurudevi-web/app',
  'apps/gurudevi-web/lib',
  'apps/gurudevi-web/components',
  'apps/sanctuary-api/src',
  'packages/core/src',
  'packages/ui/src',
  'packages/classroom/src',
];

const IGNORED_DIRS = new Set([
  'node_modules',
  'android',
  'ios',
  'generated',
  '.next',
  '.expo',
  'dist',
  'build',
  '.turbo',
  '__tests__',
  'coverage',
  '.git',
]);

const SOURCE_FILE_REGEX = /\.(tsx?|jsx?)$/;
const IMPORT_SPECIFIER_REGEX = /(?:import|export|from|require)\s*(?:\(\s*)?['"]([^'"]+)['"]/g;

let cachedProductionImports = null;

function extractRootPackage(spec) {
  if (spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('#')) return null;
  if (spec.startsWith('@')) {
    const parts = spec.split('/');
    return parts.slice(0, 2).join('/');
  }
  return spec.split('/')[0];
}

/**
 * Fast AST regex sweep across production app entrypoints.
 * Scans all source files in production roots and caches the imported root package names.
 */
export function getProductionImports() {
  if (cachedProductionImports) return cachedProductionImports;

  const imports = new Set();
  const rgStatus = checkShinyTool('rg');

  // Fast path: Use Rust ripgrep if available
  if (rgStatus.installed) {
    try {
      const existingDirs = PRODUCTION_SEARCH_DIRS
        .map((d) => path.join(ROOT_DIR, d))
        .filter((d) => fs.existsSync(d));

      if (existingDirs.length > 0) {
        const cmd = [
          'rg',
          '--no-config',
          '--no-filename',
          '-o',
          '-e',
          '"(?:import|export|from|require)\\s*(?:\\(\\s*)?[\'\\"][^\'\\"]+[\'\\"]"',
          ...existingDirs.map((d) => `"${d}"`),
          '-g', '"*.ts"',
          '-g', '"*.tsx"',
          '-g', '"*.js"',
          '-g', '"*.jsx"',
        ].join(' ');

        const output = execSync(cmd, {
          cwd: ROOT_DIR,
          encoding: 'utf8',
          stdio: ['pipe', 'pipe', 'ignore'],
          maxBuffer: 10 * 1024 * 1024,
        });

        let match;
        while ((match = IMPORT_SPECIFIER_REGEX.exec(output)) !== null) {
          const root = extractRootPackage(match[1]);
          if (root) imports.add(root);
        }

        cachedProductionImports = imports;
        return cachedProductionImports;
      }
    } catch {
      // Fall through to pure JS walk
    }
  }

  // Fallback path: Pure JS recursive filesystem walk
  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const ent of entries) {
        if (ent.isDirectory()) {
          if (!IGNORED_DIRS.has(ent.name) && !ent.name.startsWith('.')) {
            walk(path.join(dir, ent.name));
          }
        } else if (SOURCE_FILE_REGEX.test(ent.name)) {
          try {
            const content = fs.readFileSync(path.join(dir, ent.name), 'utf8');
            let match;
            while ((match = IMPORT_SPECIFIER_REGEX.exec(content)) !== null) {
              const root = extractRootPackage(match[1]);
              if (root) imports.add(root);
            }
          } catch {}
        }
      }
    } catch {}
  }

  for (const relDir of PRODUCTION_SEARCH_DIRS) {
    walk(path.join(ROOT_DIR, relDir));
  }

  cachedProductionImports = imports;
  return cachedProductionImports;
}

/**
 * Classifies a dependency into a Reachability Tier.
 *
 * @param {string} pkgName Canonical package name (e.g. 'oxlint', 'posthog-js')
 * @param {object} details Object from pnpm outdated / package manifests
 * @returns {{
 *   tier: 'PRODUCTION_RUNTIME' | 'BUILD_TOOLING' | 'INERT_TRANSITIVE',
 *   isReachable: boolean,
 *   isDevOnly: boolean,
 *   consumerApps: string[],
 *   reason: string
 * }}
 */
export function classifyDependencyReachability(pkgName, details = {}) {
  const productionImports = getProductionImports();
  const isImported = productionImports.has(pkgName);

  const dependentPackages = details.dependentPackages || [];
  const dependencyType = details.dependencyType || 'dependencies';

  const isDevOnly = dependencyType === 'devDependencies' &&
    dependentPackages.every((d) => d.dependencyType === 'devDependencies' || !d.dependencyType);

  const consumerApps = dependentPackages
    .map((d) => d.name || '')
    .filter((n) => n === 'gurudevi-mobile' || n === 'gurudevi-web' || n === 'sanctuary-api');

  // 1. Direct Production Import detected in AST
  if (isImported) {
    return {
      tier: 'PRODUCTION_RUNTIME',
      isReachable: true,
      isDevOnly: false,
      consumerApps,
      reason: `Direct AST import detected across ${PRODUCTION_SEARCH_DIRS.length} production roots.`,
    };
  }

  // 2. Declared in production dependencies of an app, even if not yet imported
  if (consumerApps.length > 0 && dependencyType === 'dependencies') {
    return {
      tier: 'PRODUCTION_RUNTIME',
      isReachable: true,
      isDevOnly: false,
      consumerApps,
      reason: `Declared in production dependencies of: ${consumerApps.join(', ')}.`,
    };
  }

  // 3. Known Linters, Test Runners, and Compilers
  const isKnownTooling =
    isDevOnly ||
    pkgName.includes('eslint') ||
    pkgName.includes('prettier') ||
    pkgName.includes('biome') ||
    pkgName.includes('oxlint') ||
    pkgName.includes('jest') ||
    pkgName.includes('vitest') ||
    pkgName.includes('mcp-server') ||
    pkgName.includes('typescript') ||
    pkgName.includes('tsup') ||
    pkgName.includes('turbo');

  if (isKnownTooling) {
    return {
      tier: 'BUILD_TOOLING',
      isReachable: false,
      isDevOnly: true,
      consumerApps,
      reason: 'Build, lint, test, or developer tooling only (not shipped in app bundles).',
    };
  }

  // 4. Inert / Transitive / Orphaned
  return {
    tier: 'INERT_TRANSITIVE',
    isReachable: false,
    isDevOnly,
    consumerApps,
    reason: 'Zero AST import call sites found in production app trees.',
  };
}

// ---------------------------------------------------------------------------
// File-level reachability: which source files each app actually loads.
//
// getProductionImports() above answers "which npm packages ship"; this answers "which of our own
// files ship", by following imports out from each app's entry points. Counting a pattern only in
// these files tells a live side door (a screen really reads a table) from a dead file that merely
// still contains one. Coupling audit: docs/architecture/2026-12-30-coupling-audit-db-to-clients.md.
// ---------------------------------------------------------------------------

/** Entry points per app. Expo Router and the web app load every route file under these roots. */
export const APP_ENTRY_ROOTS = {
  mobile: { roots: ['apps/gurudevi-mobile/app'], alias: 'apps/gurudevi-mobile/src' },
  web: { roots: ['apps/gurudevi-web/spa', 'apps/gurudevi-web/app'], alias: 'apps/gurudevi-web' },
};

// Platform files first, so a `.native.tsx` beside a `.tsx` both count as loaded.
const RESOLVE_EXTENSIONS = [
  '.native.tsx', '.native.ts', '.ios.tsx', '.ios.ts', '.android.tsx', '.android.ts',
  '.web.tsx', '.web.ts', '.tsx', '.ts', '.jsx', '.js', '.mjs',
];
const FILE_IMPORT_REGEX =
  /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]|^\s*import\s+['"]([^'"]+)['"]/gm;

function isTestPath(file) {
  return /(^|[\\/])__tests__[\\/]|\.(test|spec)\.[cm]?[jt]sx?$/.test(file);
}

function sourceFilesUnder(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (IGNORED_DIRS.has(entry.name)) return [];
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFilesUnder(full);
    return SOURCE_FILE_REGEX.test(entry.name) && !isTestPath(full) ? [full] : [];
  });
}

function filesFor(base) {
  if (fs.existsSync(base) && fs.statSync(base).isFile()) return [base];
  const direct = RESOLVE_EXTENSIONS.map((ext) => base + ext).filter((p) => fs.existsSync(p));
  if (direct.length) return direct;
  return RESOLVE_EXTENSIONS.map((ext) => path.join(base, 'index' + ext)).filter((p) => fs.existsSync(p));
}

const packageExportsCache = new Map();
function packageExports(root, pkgDir) {
  if (packageExportsCache.has(pkgDir)) return packageExportsCache.get(pkgDir);
  let exportsMap = null;
  try {
    exportsMap = JSON.parse(fs.readFileSync(path.join(root, 'packages', pkgDir, 'package.json'), 'utf8')).exports ?? null;
  } catch {
    exportsMap = null;
  }
  packageExportsCache.set(pkgDir, exportsMap);
  return exportsMap;
}

function exportTargets(value) {
  if (typeof value === 'string') return [value];
  if (value && typeof value === 'object') return Object.values(value).flatMap(exportTargets);
  return [];
}

function resolveRepoPackage(root, pkgDir, sub) {
  const pkgRoot = path.join(root, 'packages', pkgDir);
  const key = sub ? `./${sub}` : '.';
  const exportsMap = packageExports(root, pkgDir);
  if (exportsMap && typeof exportsMap === 'object') {
    let targets = exportsMap[key] ? exportTargets(exportsMap[key]) : [];
    if (!targets.length) {
      for (const [pattern, value] of Object.entries(exportsMap)) {
        if (!pattern.endsWith('*')) continue;
        const prefix = pattern.slice(0, -1);
        if (key.startsWith(prefix)) {
          const rest = key.slice(prefix.length);
          targets = exportTargets(value).map((t) => t.replace('*', rest));
          break;
        }
      }
    }
    const found = [...new Set(targets)].flatMap((t) => filesFor(path.join(pkgRoot, t)));
    if (found.length) return found;
  }
  const src = fs.existsSync(path.join(pkgRoot, 'src')) ? path.join(pkgRoot, 'src') : pkgRoot;
  return filesFor(sub ? path.join(src, sub) : path.join(src, 'index'));
}

function resolveSpecifier(root, spec, fromFile, aliasDir) {
  if (spec.startsWith('.')) return filesFor(path.resolve(path.dirname(fromFile), spec));
  if (spec.startsWith('@/')) return aliasDir ? filesFor(path.join(root, aliasDir, spec.slice(2))) : [];
  const repo = spec.match(/^@repo\/([^/]+)(?:\/(.+))?$/);
  if (repo) return resolveRepoPackage(root, repo[1], repo[2]);
  return [];
}

/**
 * The repo-relative source files each app loads, following relative, `@/` and `@repo/*` imports
 * (package `exports` first) from its entry roots. Tests are left out.
 * @returns {Record<string, Set<string>>}
 */
export function liveAppFiles(root = ROOT_DIR) {
  const result = {};
  for (const [app, { roots, alias }] of Object.entries(APP_ENTRY_ROOTS)) {
    const seen = new Set();
    const stack = roots.flatMap((r) => sourceFilesUnder(path.join(root, r)));
    while (stack.length) {
      const file = stack.pop();
      if (seen.has(file)) continue;
      seen.add(file);
      let text;
      try {
        text = fs.readFileSync(file, 'utf8');
      } catch {
        continue;
      }
      for (const match of text.matchAll(FILE_IMPORT_REGEX)) {
        const spec = match[1] ?? match[2] ?? match[3] ?? match[4];
        for (const target of resolveSpecifier(root, spec, file, alias)) {
          if (!seen.has(target) && !isTestPath(target)) stack.push(target);
        }
      }
    }
    result[app] = new Set([...seen].map((f) => path.relative(root, f).split(path.sep).join('/')));
  }
  return result;
}
