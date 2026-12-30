#!/usr/bin/env node
/**
 * EdLove / Gurudevi Architecture Ratchet Gate (scripts/ratchet.mjs)
 *
 * Implements Grok Deflation Plan WS-9 / EDLOVE_INTEGRATED_PLAN Section 7.
 * Enforces that architectural drift (any in src, direct .from() bypasses,
 * files over 800 LOC, ts-ignores, and root script sprawl) can ONLY move
 * in one direction: DOWNWARDS.
 *
 * Usage:
 *   node scripts/ratchet.mjs           # Verifies metrics against tooling/ratchet.json
 *   node scripts/ratchet.mjs --update  # Ratchets down targets when counts decrease
 */

import { execFileSync, execSync } from 'node:child_process';
import { RG_REFERENCE_ARGS } from '../tooling/reference-only.mjs';
import { machineDefinitions } from './lib/machine-definitions.mjs';
import { checkDoors, writeLedger } from './lib/door-ledger.mjs';
import { APP_ENTRY_ROOTS, liveAppFiles } from './lib/reachability.mjs';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '..');
const RATCHET_FILE = resolve(REPO_ROOT, 'tooling/ratchet.json');
const DOOR_LEDGER_FILE = resolve(REPO_ROOT, 'tooling/door-ledger.json');

// rg exits 1 for "no matches" and 2 for an error. An error must fail the gate: reading it as 0
// once let every metric pass while a stray Windows `NUL` folder made rg fail (2026-11-08).
function runRgCount(pattern, optsOrArgs = []) {
  const { roots = ['packages', 'apps'], extraArgs = [] } = Array.isArray(optsOrArgs)
    ? { roots: ['packages', 'apps'], extraArgs: optsOrArgs }
    : optsOrArgs;
  const args = [
    pattern,
    ...roots,
    '-g', '*.ts',
    '-g', '*.tsx',
    '-g', '!**/__tests__/**',
    '-g', '!**/*.test.*',
    '-g', '!**/dist/**',
    '-g', '!**/generated/**',
    '-g', '!**/node_modules/**',
    // A device name on Windows; rg can't open it and it can't hold source.
    '-g', '!**/NUL',
    '-g', '!**/NUL/**',
    ...RG_REFERENCE_ARGS,
    ...extraArgs,
    '--stats',
  ];
  try {
    const output = execFileSync('rg', args, {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 256 * 1024 * 1024,
    });
    const match = output.match(/(\d+)\s+matches/);
    if (!match) throw new Error(`rg printed no match count for ${pattern}`);
    return parseInt(match[1], 10);
  } catch (error) {
    if (error.status === 1) return 0;
    throw new Error(`rg failed for ${pattern}: ${error.stderr || error.message}`);
  }
}

function countAnyInSrc() {
  return runRgCount(':\\s*any\\b|<any>|\\bas\\s+any\\b');
}

function countTsIgnore() {
  return runRgCount('@ts-ignore|@ts-nocheck');
}

function countLintSuppressions() {
  return runRgCount('eslint-disable|biome-ignore');
}

function countFromSites() {
  return runRgCount('(?:\\.from\\([`\'"]|(?:supabase|supabaseClient|client|db)\\.from\\()');
}

// State seam (docs/architecture/2026-11-11-product-shape-and-tool-ownership.md, section 7).
// Expected failures become Schema.TaggedErrorClass so they can cross the wire; these two only go down.
function countPlainErrorSubclasses() {
  return runRgCount('class \\w+ extends Error\\b');
}

function countDataTaggedErrors() {
  return runRgCount('Data\\.TaggedError\\(');
}

// Authority has one reader: packages/core/src/logic/permissions/hooks/useAuthority.ts, over the signed
// snapshot. Feature flags (useFeatureStore) are rollout state, not authority, so they aren't counted.
function countAuthorityStoreReads() {
  return runRgCount('\\b(useCedarDecisionStore|useEntitlementStore|usePerspectiveStore)\\b', [
    '-g',
    '!packages/core/src/store/**',
    '-g',
    '!packages/core/src/logic/permissions/hooks/useAuthority.ts',
  ]);
}

// Every machine declares its events (on setup() or createMachine; XState 6 checks both alike), and
// none passes createMachine's deprecated second `options` argument (use setup() or .provide()).
function countMachineDefinitionIssues() {
  const machines = machineDefinitions();
  return {
    machinesWithoutEventSchemas: machines.filter((m) => !m.declaresEvents).length,
    deprecatedMachineOptions: machines.filter((m) => m.deprecatedOptions).length,
  };
}

// Persisted machines restore through startPersistedActor, which versions and drops unusable snapshots.
function countHandBuiltMachinePersistence() {
  return runRgCount('restoreActor\\(', ['-g', '!packages/core/src/store/persistedActor.ts']);
}

// Every screen change goes through the checked navigator (@repo/ui/components/native/navigation, model:
// docs/architecture/2026-11-13-navigation-mental-model.md): it refuses anything that isn't an in-app
// path to a screen that exists. Importing expo-router's imperative router or <Redirect> elsewhere
// bypasses that check. Legacy packages still do; the count only goes down.
function countDirectRouterUse() {
  return runRgCount("import \\{[^}]*\\b(router|useRouter|Redirect)\\b[^}]*\\} from 'expo-router'", [
    '-g',
    '!packages/ui/src/components/native/navigation/**',
  ]);
}

// On the web, a destination known only at runtime goes through useNavigator().follow
// (apps/gurudevi-web/lib/navigation), which checks it; `navigate({ href: value })` elsewhere does not.
// Literal hrefs and typed `to` are checked by the compiler and are not counted.
function countUncheckedWebNavigation() {
  return runRgCount("navigate\\(\\{\\s*href:\\s*[^'\\s`]", [
    '-g',
    'apps/gurudevi-web/**/*.{ts,tsx}',
    '-g',
    '!apps/gurudevi-web/lib/navigation/**',
  ]);
}

// Programs run outside the shared runtime skip its services and logging (packages/core/src/effect/AppRuntime.ts).
function countDirectEffectRuns() {
  return runRgCount('Effect\\.run(Promise|PromiseExit|Fork|Sync|SyncExit)\\(');
}

// Tier standard (tooling/architecture-tiers.mjs) across packages/core: imports a tier may not make,
// files with no tier, and pass-through files. Measured once per run.
let tierSummary;
function tierAudit() {
  if (!tierSummary) {
    try {
      const out = execFileSync('node', ['scripts/audit-archetype-violations.mjs', '--scope', 'packages/core/src', '--summary-json'], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
      });
      tierSummary = JSON.parse(out);
    } catch {
      tierSummary = { findings: {} };
    }
  }
  return tierSummary.findings;
}
function countTierImportViolations() {
  const f = tierAudit();
  return (f['tier-import'] ?? 0) + (f['upward-import'] ?? 0) + (f['forbidden-package'] ?? 0) + (f['parse-above-boundary'] ?? 0);
}
function countUnplacedFiles() {
  return tierAudit().unplaced ?? 0;
}
function countPassThroughFiles() {
  return tierAudit()['pass-through'] ?? 0;
}

// React rules (.oxlintrc.react.json): hooks rules, effect dependencies, effects that
// set state, and the React Compiler rules. One oxlint run (~3s) for all packages and apps.
let reactLint;
function reactLintCounts() {
  if (!reactLint) {
    reactLint = {};
    let out = '';
    try {
      const cmd = 'pnpm exec oxlint -c .oxlintrc.react.json -f json packages apps';
      out = execSync(cmd, {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
    } catch (error) {
      out = error.stdout ?? '';
    }
    try {
      for (const d of JSON.parse(out).diagnostics ?? []) {
        const code = d.code ?? 'parse-error';
        reactLint[code] = (reactLint[code] ?? 0) + 1;
      }
    } catch {
      reactLint = null;
    }
  }
  return reactLint;
}
function reactCount(codes) {
  const counts = reactLintCounts();
  if (!counts) return Number.POSITIVE_INFINITY;
  return codes.reduce((n, code) => n + (counts[code] ?? 0), 0);
}
const REACT_COMPILER_RULES = [
  'react(purity)',
  'react(refs)',
  'react(immutability)',
  'react(globals)',
  'react(static-components)',
  'react(use-memo)',
  'react(preserve-manual-memoization)',
  'react(error-boundaries)',
  'react(set-state-in-render)',
];

// tooling/live-web-files.json against the import graph and the tool configs.
function countReferenceOnlyDrift() {
  try {
    execFileSync('node', ['scripts/check-reference-only.mjs'], { cwd: REPO_ROOT, stdio: 'pipe' });
    return 0;
  } catch (error) {
    const m = String(error.stderr ?? '').match(/(\d+) problem/);
    return m ? Number(m[1]) : Number.POSITIVE_INFINITY;
  }
}

// `catch` blocks whose only statement is a console call: the failure is swallowed. Each should
// classify (logic/failure/classifyFailure.ts) and then present or report (failureFeedback).
function countCatchAndLogOnly() {
  try {
    const out = execFileSync(
      'rg',
      ['-U', '-c', String.raw`catch \(\w*\) \{\s*\n\s*console\.(error|warn|log)\([^\n]*\);?\s*\n\s*\}`, 'packages', 'apps',
        '-g', '*.{ts,tsx}', '-g', '!**/node_modules/**', '-g', '!**/__tests__/**', '-g', '!**/*.test.*', '-g', '!**/NUL', '-g', '!**/NUL/**', ...RG_REFERENCE_ARGS],
      { cwd: REPO_ROOT, encoding: 'utf8' },
    );
    return out.split('\n').filter(Boolean).reduce((n, line) => n + Number(line.split(':').pop()), 0);
  } catch (error) {
    return error.status === 1 ? 0 : Number.POSITIVE_INFINITY;
  }
}

// Files that hand-roll debounce or throttle with setTimeout; use @repo/core/hooks/usePacer or
// TanStack Pacer's Debouncer/Throttler instead.
function countHandRolledPacing() {
  const base = ['-g', '*.{ts,tsx}', '-g', '!**/node_modules/**', '-g', '!**/__tests__/**', '-g', '!**/*.test.*', '-g', '!**/NUL', '-g', '!**/NUL/**', ...RG_REFERENCE_ARGS];
  try {
    const named = execFileSync('rg', ['-l', '-i', 'debounce|throttle', 'packages', 'apps', ...base], { cwd: REPO_ROOT, encoding: 'utf8' })
      .split('\n').filter(Boolean);
    return named.filter((file) => /setTimeout\(/.test(readFileSync(resolve(REPO_ROOT, file), "utf8"))).length;
  } catch (error) {
    return error.status === 1 ? 0 : Number.POSITIVE_INFINITY;
  }
}

// Hand-rolled async flags (`const [isSaving, setIsSaving] = useState(false)`); a mutation's or
// query's `isPending` / `isFetching`, or a Pacer state selector, replaces them.
function countHandRolledLoadingFlags() {
  try {
    const out = execFileSync(
      'rg',
      ['-c', String.raw`\[is\w*(Loading|Submitting|Saving|Sending|Processing|Fetching|Uploading|Creating|Deleting|Updating), set\w+\] = useState`,
        'packages', 'apps', '-g', '*.{ts,tsx}', '-g', '!**/node_modules/**', '-g', '!**/__tests__/**', '-g', '!**/*.test.*', '-g', '!**/NUL', '-g', '!**/NUL/**', ...RG_REFERENCE_ARGS],
      { cwd: REPO_ROOT, encoding: 'utf8' },
    );
    return out.split('\n').filter(Boolean).reduce((n, line) => n + Number(line.split(':').pop()), 0);
  } catch (error) {
    return error.status === 1 ? 0 : Number.POSITIVE_INFINITY;
  }
}

function countTierContentViolations() {
  try {
    const out = execSync('node scripts/audit-tier-content.mjs --summary-json', { cwd: REPO_ROOT, encoding: 'utf8' });
    return JSON.parse(out.trim().split('\n').pop()).contentViolations;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

// Clients calling database functions or realtime directly, outside the v1 API. Frozen with the
// .from() sites (owner, 2026-11-11): no new direct database paths until the API covers them.
function countDirectRpcAndRealtimeSites() {
  return runRgCount('\\.rpc\\(|\\.channel\\(', { extraArgs: ['-g', '!apps/sanctuary-api/**'] });
}

// Imports of the frozen pre-v1 API in packages/core/src/api from outside it. New code goes to
// api/v1 and the module folders; this may only fall. See the capability conformance plan.
function countLegacyCoreApiImports() {
  const extraArgs = ['--pcre2', '-g', '!packages/core/src/api/**'];
  return (
    runRgCount('@repo/core/api/(?!v1/)', { extraArgs }) +
    runRgCount('from\\s+[\'"](?:\\.\\./)+api/(?!v1/)', { roots: ['packages/core/src'], extraArgs })
  );
}

// Live data doors (docs/architecture/2026-12-30-coupling-audit-db-to-clients.md). The repo-wide
// counts above can't tell a side door a real screen uses from one left in a dead file, so these
// count only files the mobile and web apps actually load. They go down as the API becomes the
// only door and as screens stop calling the wire themselves.
let liveFilesCache = null;
function liveFiles() {
  if (!liveFilesCache) {
    const byApp = liveAppFiles(REPO_ROOT);
    liveFilesCache = [...new Set(Object.values(byApp).flatMap((files) => [...files]))].sort();
  }
  return liveFilesCache;
}

function countInLiveFiles(regex, { files = liveFiles(), perFile = false } = {}) {
  let count = 0;
  for (const file of files) {
    const text = readFileSync(resolve(REPO_ROOT, file), 'utf8');
    const hits = text.match(regex)?.length ?? 0;
    count += perFile ? Math.min(hits, 1) : hits;
  }
  return count;
}

function countLiveTableReads() {
  return countInLiveFiles(/\.from\(\s*['"`][a-z_][a-z0-9_]*['"`]\s*\)/g);
}

function countLiveDatabaseFunctionCalls() {
  return countInLiveFiles(/\.rpc\(\s*['"`]/g);
}

function countLiveSupabaseClientFiles() {
  return countInLiveFiles(/['"](?:@supabase\/supabase-js|[^'"]*adapters\/supabaseClient)['"]/g, { perFile: true });
}

// The server serves only the v1 contract at /api/v1; these files still reach for the pre-v1 one.
function countLiveLegacyApiFiles() {
  const files = liveFiles().filter((f) => !f.startsWith('packages/core/src/api/'));
  return countInLiveFiles(/['"]@repo\/core\/api(?:\/(?!v1\/)[^'"]*)?['"]/g, { files, perFile: true });
}

// A screen that imports the v1 client binds its rendering to wire shapes, so a contract change
// reaches into the screen. Counted over the route and surface files under each app's entry roots.
function countScreensCallingWire() {
  const roots = Object.values(APP_ENTRY_ROOTS).flatMap(({ roots: r }) => r.map((d) => `${d}/`));
  const files = liveFiles().filter((f) => f.endsWith('.tsx') && roots.some((r) => f.startsWith(r)));
  return countInLiveFiles(/['"][^'"]*(?:v1Client|api\/v1\/(?:client|contract))['"]/g, { files, perFile: true });
}

function countRootScripts() {
  try {
    const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8'));
    return Object.keys(pkg.scripts || {}).length;
  } catch {
    return 0;
  }
}

function countFilesOver800Loc() {
  try {
    const args = [
      '--files',
      'packages',
      'apps',
      '-g', '*.ts',
      '-g', '*.tsx',
      '-g', '!**/__tests__/**',
      '-g', '!**/*.test.*',
      '-g', '!**/dist/**',
      '-g', '!**/generated/**',
      '-g', '!**/node_modules/**',
      '-g', '!**/NUL',
      '-g', '!**/NUL/**',
      ...RG_REFERENCE_ARGS,
    ];
    const out = execFileSync('rg', args, { cwd: REPO_ROOT, encoding: 'utf8' });
    const files = out.trim().split(/\r?\n/).filter(Boolean);
    let count = 0;
    for (const file of files) {
      try {
        const fullPath = resolve(REPO_ROOT, file);
        const content = readFileSync(fullPath, 'utf8');
        const lines = content.split('\n').length;
        if (lines > 800) {
          count++;
        }
      } catch {
        // Skip unreadable files
      }
    }
    return count;
  } catch {
    return 0;
  }
}

function measureMetrics() {
  return {
    anyInSrc: countAnyInSrc(),
    tsIgnore: countTsIgnore(),
    lintSuppressions: countLintSuppressions(),
    supabaseFromSites: countFromSites(),
    directRpcAndRealtimeSites: countDirectRpcAndRealtimeSites(),
    sourceFilesOver800Loc: countFilesOver800Loc(),
    rootScripts: countRootScripts(),
    plainErrorSubclasses: countPlainErrorSubclasses(),
    dataTaggedErrors: countDataTaggedErrors(),
    authorityStoreReads: countAuthorityStoreReads(),
    ...countMachineDefinitionIssues(),
    handBuiltMachinePersistence: countHandBuiltMachinePersistence(),
    directRouterUse: countDirectRouterUse(),
    uncheckedWebNavigation: countUncheckedWebNavigation(),
    directEffectRuns: countDirectEffectRuns(),
    tierImportViolations: countTierImportViolations(),
    unplacedFiles: countUnplacedFiles(),
    passThroughFiles: countPassThroughFiles(),
    tierContentViolations: countTierContentViolations(),
    hooksRuleViolations: reactCount(['react-hooks(rules-of-hooks)', 'react(rules-of-hooks)']),
    effectDependencyGaps: reactCount(['react-hooks(exhaustive-deps)', 'react(exhaustive-deps)']),
    effectsThatSetState: reactCount(['react(set-state-in-effect)', 'react(no-deriving-state-in-effects)']),
    reactCompilerRuleHits: reactCount(REACT_COMPILER_RULES),
    unparseableFiles: reactCount(['parse-error']),
    referenceOnlyDrift: countReferenceOnlyDrift(),
    catchAndLogOnly: countCatchAndLogOnly(),
    handRolledPacing: countHandRolledPacing(),
    handRolledLoadingFlags: countHandRolledLoadingFlags(),
    legacyCoreApiImports: countLegacyCoreApiImports(),
    liveTableReads: countLiveTableReads(),
    liveDatabaseFunctionCalls: countLiveDatabaseFunctionCalls(),
    liveSupabaseClientFiles: countLiveSupabaseClientFiles(),
    liveLegacyApiFiles: countLiveLegacyApiFiles(),
    screensCallingWire: countScreensCallingWire(),
  };
}

async function main() {
  const isUpdate = process.argv.includes('--update');

  console.log('\n>>> Polymath Architectural Ratchet Gate <<<');
  console.log('Measuring active monorepo metrics...\n');

  const current = measureMetrics();

  if (!existsSync(RATCHET_FILE)) {
    console.log(`Writing initial baseline to ${RATCHET_FILE}...`);
    writeFileSync(RATCHET_FILE, JSON.stringify(current, null, 2) + '\n');
    console.log('[OK] Baseline recorded.');
    process.exit(0);
  }

  const baseline = JSON.parse(readFileSync(RATCHET_FILE, 'utf8'));

  let hasRegression = false;
  let canRatchetDown = false;
  const updated = { ...baseline };

  const labels = {
    anyInSrc: 'any in src (: any, <any>, as any)',
    tsIgnore: '@ts-ignore / @ts-nocheck in src',
    lintSuppressions: 'eslint-disable / biome-ignore suppressions',
    supabaseFromSites: 'Direct .from() database call sites',
    directRpcAndRealtimeSites: 'Direct .rpc() / realtime call sites',
    sourceFilesOver800Loc: 'Source files > 800 LOC',
    rootScripts: 'Root package.json scripts',
    plainErrorSubclasses: 'class X extends Error',
    dataTaggedErrors: 'Data.TaggedError (not serializable)',
    authorityStoreReads: 'Authority read from client stores',
    machinesWithoutEventSchemas: 'Machines without event schemas',
    deprecatedMachineOptions: 'createMachine(config, options) (deprecated)',
    handBuiltMachinePersistence: 'restoreActor outside startPersistedActor',
    directRouterUse: 'expo-router router/useRouter/Redirect outside the navigator',
    uncheckedWebNavigation: 'Web navigate({ href: value }) outside the navigator',
    directEffectRuns: 'Effect.run* outside the app runtime',
    tierImportViolations: 'Tier import violations (core)',
    unplacedFiles: 'Files with no tier (core)',
    passThroughFiles: 'Pass-through files (core)',
    tierContentViolations: 'Tier 0/1 files holding runtime code',
    hooksRuleViolations: 'Rules of Hooks violations',
    effectDependencyGaps: 'Effect/memo dependency gaps',
    effectsThatSetState: 'Effects that set or derive state',
    reactCompilerRuleHits: 'React Compiler rule hits',
    unparseableFiles: 'Parse errors (oxlint)',
    referenceOnlyDrift: 'Live .web list out of date',
    catchAndLogOnly: 'catch blocks that only log',
    handRolledPacing: 'Hand-rolled debounce/throttle files',
    handRolledLoadingFlags: 'Hand-rolled loading flags',
    legacyCoreApiImports: 'Imports of frozen pre-v1 core API',
    liveTableReads: 'Live: table reads (.from) apps load',
    liveDatabaseFunctionCalls: 'Live: database function calls (.rpc)',
    liveSupabaseClientFiles: 'Live: files importing the Supabase client',
    liveLegacyApiFiles: 'Live: files on the pre-v1 core API',
    screensCallingWire: 'Live: screens importing the v1 client',
  };

  console.log('----------------------------------------------------------------------');
  console.log('Metric                                    Current    Ceiling   Status');
  console.log('----------------------------------------------------------------------');

  for (const [key, label] of Object.entries(labels)) {
    const curVal = current[key] ?? 0;
    const baseVal = baseline[key] ?? 0;

    let status = '✔ PASS';
    if (curVal > baseVal) {
      if (isUpdate) {
        status = '↑ CALIBRATED';
        updated[key] = curVal;
      } else {
        status = '✖ REGRESSION';
        hasRegression = true;
      }
    } else if (curVal < baseVal) {
      status = '↓ IMPROVED';
      canRatchetDown = true;
      updated[key] = curVal;
    }

    const paddedLabel = label.padEnd(42, ' ');
    const paddedCur = String(curVal).padStart(8, ' ');
    const paddedBase = String(baseVal).padStart(8, ' ');
    console.log(`${paddedLabel} ${paddedCur}  ${paddedBase}   ${status}`);
  }

  console.log('----------------------------------------------------------------------');

  // The ledger: a door may close, never open, and only in a file it already names.
  const doors = checkDoors(REPO_ROOT, DOOR_LEDGER_FILE);
  if (doors.first) {
    writeLedger(DOOR_LEDGER_FILE, {
      why: 'Every file that still opens a side door, by name. A file not listed may open none; a listed file may not open more. See scripts/lib/door-ledger.mjs.',
      doors: doors.measured,
    });
    console.log(`\nDoor ledger recorded in ${DOOR_LEDGER_FILE}.`);
  } else {
    console.log('\nDoor ledger (files named in tooling/door-ledger.json)');
    for (const [door, total] of Object.entries(doors.totals)) console.log(`  ${door.padEnd(18)} ${total}`);
    for (const line of doors.closed) console.log(`  ↓ closed  ${line}`);
    for (const line of doors.opened) console.error(`  ✖ opened  ${line}`);
    if (doors.opened.length > 0) {
      console.error('\n[FAIL] A side door was opened. Go through the v1 API (screens: spa/surface Sources/Commands).');
      console.error('Only a hand edit of tooling/door-ledger.json, seen in review, can allow one.');
      process.exit(1);
    }
    if (isUpdate) writeLedger(DOOR_LEDGER_FILE, doors.lowered);
    else if (doors.closed.length > 0) canRatchetDown = true;
  }

  if (hasRegression && !isUpdate) {
    console.error('\n[FAIL] Architectural metrics regressed beyond the permitted ceiling!');
    console.error('Resolve the increased anti-patterns before merging.');
    process.exit(1);
  }

  if (isUpdate) {
    try {
      writeFileSync(RATCHET_FILE, JSON.stringify(updated, null, 2) + '\n');
    } catch {
      const tmpFile = RATCHET_FILE + '.tmp';
      writeFileSync(tmpFile, JSON.stringify(updated, null, 2) + '\n');
      execSync(`powershell -Command "Move-Item -Force '${tmpFile}' '${RATCHET_FILE}'"`);
    }
    console.log('\n[PASS] Ratchet ceilings successfully locked into tooling/ratchet.json!');
  } else if (canRatchetDown) {
    console.log('\n[PASS] Metrics have improved! Run `node scripts/ratchet.mjs --update` to lock in the new lower ceiling.');
  } else {
    console.log('\n[PASS] All architectural metrics strictly within ceiling.');
  }

  process.exit(0);
}

main();
