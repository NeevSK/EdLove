/**
 * scripts/lib/door-ledger.mjs
 *
 * The door ledger: every file that still opens a side door, by name, with how many times.
 *
 * The ratchet's counts stop a door count from rising, but a count lets one file fix a door
 * while another opens a new one. The ledger closes that gap: a file not named in
 * tooling/door-ledger.json may not open any door at all, and a named file may not open more
 * than it does now. Fixing a door lowers its file's number; `ratchet --update` writes the lower
 * number and drops files that reach zero. It never adds a file or raises a number: opening a
 * new door means editing the ledger by hand, in a diff a reviewer sees.
 *
 * Doors (non-test sources under apps/ and packages/):
 *  - tableRead: a Supabase table read or write, `.from('table')`
 *  - databaseFunction: a Supabase database function call, `.rpc('name')`
 *  - supabaseClient: a file importing the Supabase client
 *  - legacyApiCall: a file importing a pre-v1 core API module that calls a server nobody serves
 *  - legacyApiHelper: a file importing only types, helpers or sample data from a pre-v1 module
 *  - wireInScreen: a screen importing the v1 client or contract; the seam (spa/surface) is exempt
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { RG_REFERENCE_ARGS } from '../../tooling/reference-only.mjs';
import { APP_ENTRY_ROOTS } from './reachability.mjs';

/** Pre-v1 modules that make no call: URL checks, token wiring, sample data, shared types. */
const LEGACY_HELPERS = ['transportSecurity', 'sandboxDataset', 'clientRuntime', 'mockData'];

// One import or re-export statement of a pre-v1 module; group 1 marks `import type`.
const legacyModule =
  /(?:import|export)\s+(type\s+)?(?:[^'";]*?\sfrom\s*)?['"]@repo\/core\/api(?:\/((?!v1\/)[^'"]*))?['"]/g;

/** Where screens live: each app's entry roots, minus the seam that adapts the wire for them. */
const SCREEN_ROOTS = Object.values(APP_ENTRY_ROOTS).flatMap(({ roots }) =>
  roots.map((d) => `${d}/`),
);
const SEAM = 'apps/gurudevi-web/spa/surface/';

export const DOORS = {
  tableRead: {
    label: 'Supabase table reads (.from)',
    count: (text) => text.match(/\.from\(\s*['"`][a-z_][a-z0-9_]*['"`]\s*\)/g)?.length ?? 0,
  },
  databaseFunction: {
    label: 'Supabase database function calls (.rpc)',
    count: (text) => text.match(/\.rpc\(\s*['"`]/g)?.length ?? 0,
  },
  supabaseClient: {
    label: 'Files importing the Supabase client',
    count: (text) =>
      /['"](?:@supabase\/supabase-js|[^'"]*adapters\/supabaseClient)['"]/.test(text) ? 1 : 0,
  },
  legacyApiCall: {
    label: 'Files calling the pre-v1 API (nobody serves it)',
    count: (text, file) => (file.startsWith('packages/core/src/api/') ? 0 : legacyHits(text).calls),
  },
  legacyApiHelper: {
    label: 'Files using pre-v1 helpers or samples',
    count: (text, file) =>
      file.startsWith('packages/core/src/api/') ? 0 : legacyHits(text).helpers,
  },
  wireInScreen: {
    label: 'Screens importing the v1 client or contract',
    count: (text, file) =>
      file.endsWith('.tsx') &&
      !file.startsWith(SEAM) &&
      SCREEN_ROOTS.some((root) => file.startsWith(root)) &&
      /['"][^'"]*(?:v1Client|api\/v1\/(?:client|contract))['"]/.test(text)
        ? 1
        : 0,
  },
};

function legacyHits(text) {
  let calls = 0;
  let helpers = 0;
  for (const [, typeOnly, path = ''] of text.matchAll(legacyModule)) {
    const module = path.split('/')[0];
    // A type is erased at build time, so it calls nothing; it still ties the file to the old API.
    if (typeOnly || LEGACY_HELPERS.includes(module)) helpers = 1;
    else calls = 1;
  }
  return { calls, helpers };
}

function sourceFiles(root) {
  const args = [
    '--files',
    'apps',
    'packages',
    '-g',
    '*.ts',
    '-g',
    '*.tsx',
    '-g',
    '!**/__tests__/**',
    '-g',
    '!**/*.test.*',
    '-g',
    '!**/*.integration.*',
    '-g',
    '!**/*.stories.*',
    '-g',
    '!**/dist/**',
    '-g',
    '!**/generated/**',
    '-g',
    '!**/node_modules/**',
    '-g',
    '!**/NUL',
    '-g',
    '!**/NUL/**',
    ...RG_REFERENCE_ARGS,
  ];
  const out = execFileSync('rg', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  return out
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((f) => f.replace(/\\/g, '/'))
    .sort();
}

/** { door: { file: count } } for the tree as it is now. */
export function measureDoors(root) {
  const measured = Object.fromEntries(Object.keys(DOORS).map((door) => [door, {}]));
  for (const file of sourceFiles(root)) {
    const text = readFileSync(resolve(root, file), 'utf8');
    for (const [door, { count }] of Object.entries(DOORS)) {
      const n = count(text, file);
      if (n > 0) measured[door][file] = n;
    }
  }
  return measured;
}

/**
 * Compares the tree with the ledger. Returns the lines to print, whether anything opened a door,
 * and the lowered ledger to write on --update (never higher, never a new file).
 */
export function checkDoors(root, ledgerFile) {
  const measured = measureDoors(root);
  const ledger = existsSync(ledgerFile) ? JSON.parse(readFileSync(ledgerFile, 'utf8')) : null;
  if (!ledger) return { first: true, measured };

  const opened = [];
  const closed = [];
  const lowered = { why: ledger.why, doors: {} };
  for (const door of Object.keys(DOORS)) {
    const allowed = ledger.doors?.[door] ?? {};
    const now = measured[door];
    lowered.doors[door] = {};
    for (const [file, n] of Object.entries(now)) {
      const limit = allowed[file] ?? 0;
      if (n > limit) opened.push(`${door}: ${file} has ${n}, the ledger allows ${limit}`);
    }
    for (const [file, limit] of Object.entries(allowed)) {
      const n = now[file] ?? 0;
      if (n < limit) closed.push(`${door}: ${file} ${limit} → ${n}`);
      const kept = Math.min(n, limit);
      if (kept > 0) lowered.doors[door][file] = kept;
    }
  }
  const totals = Object.fromEntries(
    Object.keys(DOORS).map((door) => [
      door,
      Object.values(measured[door]).reduce((a, b) => a + b, 0),
    ]),
  );
  return { first: false, opened, closed, lowered, totals };
}

export function writeLedger(ledgerFile, ledger) {
  writeFileSync(ledgerFile, `${JSON.stringify(ledger, null, 2)}\n`);
}
