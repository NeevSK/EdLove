#!/usr/bin/env node
/**
 * Temporal Half-Brain Auditor
 *
 * Detects competing / duplicated capabilities across the monorepo and over time:
 *   1. WORKBENCH_SHADOW           — workbench drafts shadowing live files
 *   2. STUB_VS_BRANCH_IMPL        — HEAD stubs matched to newer code on --compare-ref
 *   3. DUPLICATE_NAME_ACROSS_ROOTS — identical non-generic module names across roots
 *   4. CAPABILITY_OVERLAP         — differently named files sharing tables/RPCs/oRPC/ports
 *   5. FUNCTION_OVERLAP           — differently named functions doing the same data job
 *                                   (table operations, RPCs, oRPC procedures, v1 capabilities)
 *
 * Usage:
 *   node scripts/audit-half-brains.mjs
 *   node scripts/audit-half-brains.mjs --json
 *   node scripts/audit-half-brains.mjs --out-dir reports
 *   node scripts/audit-half-brains.mjs --compare-ref refs/remotes/origin/claude/project-thread-g4vy3a
 *   node scripts/audit-half-brains.mjs --min-score 0.6 --fail-on-findings
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  extractFingerprint,
  extractFunctionUnits,
  findFunctionOverlaps,
  propagateDataCalls,
  findHalfBrainClusters,
  findHistoryRegressions,
  formatMarkdownReport,
  normalizePath,
} from './lib/half-brain-engine.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIVE_WEB_FILE = path.join(ROOT, 'tooling', 'live-web-files.json');

const SCAN_ROOTS = [
  'apps/gurudevi-mobile/app',
  'apps/gurudevi-mobile/src',
  'apps/gurudevi-web/spa',
  'apps/gurudevi-web/app',
  'apps/gurudevi-web/lib',
  'apps/sanctuary-api/src',
  'apps/edlove-web/app',
  'apps/edlove-web/lib',
  'apps/edlove-web/src',
  'apps/gurudevi-public/src',
  'packages',
];

const EXCLUDED_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  '.turbo',
  '.next',
  '.astro',
  '.expo',
  'coverage',
  '__tests__',
  '__mocks__',
  'test-shims',
  'tests',
  'scratch',
  'fixtures',
  'runtime-fixtures',
  'scripts',
  'plugins',
  'public',
  'supabase',
  'android',
  'ios',
  'generated',
  'archive',
  '.wrangler',
  '.vercel',
  '.cloudflare',
]);

const EXCLUDED_PACKAGES = new Set([
  'eslint-config',
  'typescript-config',
  'types-shim',
  'scripts',
]);

const CODE_EXT_RE = /\.(?:ts|tsx|js|jsx|mjs|cjs|css)$/;
const IGNORED_FILE_RE =
  /\.(?:test|spec|stories)\.[^.]+$|\.d\.ts$|^routeTree\.gen\.ts$|\.generated\.|\.config\.[^.]+$/;

function parseArgs(argv) {
  const opts = {
    json: false,
    outDir: null,
    compareRef: null,
    minScore: 0.6,
    history: false,
    functions: true,
    failOnFindings: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') opts.json = true;
    else if (arg === '--history') opts.history = true;
    else if (arg === '--fail-on-findings') opts.failOnFindings = true;
    else if (arg === '--no-functions') opts.functions = false;
    else if (arg === '--ratchet') opts.ratchet = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--out-dir') opts.outDir = argv[++i] ?? null;
    else if (arg.startsWith('--out-dir=')) opts.outDir = arg.slice('--out-dir='.length);
    else if (arg === '--compare-ref') opts.compareRef = argv[++i] ?? null;
    else if (arg.startsWith('--compare-ref=')) opts.compareRef = arg.slice('--compare-ref='.length);
    else if (arg === '--min-score') opts.minScore = Number(argv[++i]);
    else if (arg.startsWith('--min-score=')) opts.minScore = Number(arg.slice('--min-score='.length));
  }
  return opts;
}

function loadLiveWebFiles() {
  if (!fs.existsSync(LIVE_WEB_FILE)) return new Set();
  const parsed = JSON.parse(fs.readFileSync(LIVE_WEB_FILE, 'utf8'));
  const list = Array.isArray(parsed) ? parsed : parsed.files || [];
  return new Set(list.map(normalizePath));
}

function shouldIncludeFile(relPath, liveWebFiles) {
  const norm = normalizePath(relPath);
  if (!CODE_EXT_RE.test(norm)) return false;

  const segments = norm.split('/');
  const baseName = segments[segments.length - 1];
  if (IGNORED_FILE_RE.test(baseName)) return false;

  if (segments[0] === 'packages') {
    if (segments.length < 4 || segments[2] !== 'src') return false;
    if (EXCLUDED_PACKAGES.has(segments[1])) return false;
  }

  for (let i = 0; i < segments.length - 1; i++) {
    if (EXCLUDED_DIRS.has(segments[i])) return false;
  }

  // Skip reference-only *.web.ts(x) outside apps/gurudevi-web
  const isOutsideWeb = !norm.startsWith('apps/gurudevi-web/');
  if (isOutsideWeb && /\.web\.(?:ts|tsx|js|jsx)$/.test(baseName) && !liveWebFiles.has(norm)) {
    return false;
  }
  return true;
}

function listFilesAtRef(ref, liveWebFiles) {
  const args =
    ref === 'HEAD'
      ? ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...SCAN_ROOTS]
      : ['ls-tree', '-r', '-z', '--name-only', ref, '--', ...SCAN_ROOTS];
  const raw = execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 25 * 1024 * 1024 });
  return raw
    .split('\0')
    .filter(Boolean)
    .map(normalizePath)
    .filter((f) => shouldIncludeFile(f, liveWebFiles));
}

/**
 * Single batched `git log` pass to collect (firstDate, lastDate, lastSha, lastSubject)
 * for every file at a ref without spawning git per file.
 */
function loadGitLineage(ref, maxCommits = 400) {
  const map = new Map();
  let raw = '';
  try {
    raw = execFileSync(
      'git',
      [
        'log',
        '-n',
        String(maxCommits),
        '--name-only',
        '--date=short',
        '--format=__COMMIT__%H%x09%ad%x09%s',
        ref,
        '--',
        ...SCAN_ROOTS,
      ],
      { cwd: ROOT, encoding: 'utf8', maxBuffer: 40 * 1024 * 1024 },
    );
  } catch {
    return map;
  }

  let current = null;
  for (const line of raw.split('\n')) {
    if (!line) continue;
    if (line.startsWith('__COMMIT__')) {
      const [sha, date, ...subjectParts] = line.slice('__COMMIT__'.length).split('\t');
      current = { sha, date, subject: subjectParts.join('\t') };
      continue;
    }
    if (!current) continue;
    const norm = normalizePath(line);
    const existing = map.get(norm);
    if (!existing) {
      map.set(norm, {
        firstDate: current.date,
        lastDate: current.date,
        lastSha: current.sha,
        lastSubject: current.subject,
      });
    } else {
      existing.firstDate = current.date;
    }
  }
  return map;
}

function readFilesFromRef(ref, paths) {
  if (paths.length === 0) return new Map();
  const contents = new Map();
  if (ref === 'HEAD') {
    for (const rel of paths) {
      const abs = path.join(ROOT, rel);
      try {
        contents.set(rel, fs.readFileSync(abs, 'utf8'));
      } catch {
        // Skip unreadable or deleted files
      }
    }
    return contents;
  }

  // Batch read from git object database via `git cat-file --batch`
  const input = paths.map((p) => `${ref}:${p}`).join('\n') + '\n';
  const buf = execFileSync('git', ['cat-file', '--batch'], {
    cwd: ROOT,
    input,
    maxBuffer: 80 * 1024 * 1024,
  });

  let offset = 0;
  let idx = 0;
  while (offset < buf.length && idx < paths.length) {
    const nl = buf.indexOf(10, offset);
    if (nl === -1) break;
    const header = buf.slice(offset, nl).toString('utf8');
    offset = nl + 1;
    const rel = paths[idx++];
    if (header.endsWith(' missing')) continue;
    const parts = header.split(' ');
    const size = Number(parts[2]);
    if (!Number.isFinite(size)) break;
    contents.set(rel, buf.slice(offset, offset + size).toString('utf8'));
    offset += size + 1; // trailing LF
  }
  return contents;
}

function loadDeletedHistory(headAllPathsSet) {
  const raw = execFileSync(
    'git',
    [
      'log',
      '--diff-filter=AD',
      '--name-status',
      '--date=short',
      '--format=__COMMIT__%H%x09%ad%x09%s',
      'HEAD',
      '--',
      'apps',
      'packages',
    ],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 60 * 1024 * 1024 },
  );

  let commitsScanned = 0;
  let oldestDate = null;
  let current = null;
  const deletedByPath = new Map();
  const firstSeen = new Map();

  for (const line of raw.split('\n')) {
    if (!line) continue;
    if (line.startsWith('__COMMIT__')) {
      commitsScanned++;
      const [sha, date, ...subjectParts] = line.slice('__COMMIT__'.length).split('\t');
      current = { sha, date, subject: subjectParts.join('\t') };
      if (date && (!oldestDate || date < oldestDate)) oldestDate = date;
      continue;
    }
    if (!current) continue;
    const [status, rawPath] = line.split('\t');
    if (!rawPath) continue;
    const norm = normalizePath(rawPath);
    if (!CODE_EXT_RE.test(norm)) continue;
    const segments = norm.split('/');
    const baseName = segments[segments.length - 1];
    if (IGNORED_FILE_RE.test(baseName)) continue;
    if (segments.some((s) => EXCLUDED_DIRS.has(s))) continue;

    // Record earliest seen date (log runs newest -> oldest)
    firstSeen.set(norm, current.date);

    if (status === 'D' && !headAllPathsSet.has(norm) && !deletedByPath.has(norm)) {
      deletedByPath.set(norm, {
        path: norm,
        deletedDate: current.date,
        deletedSha: current.sha,
        deletedSubject: current.subject,
        firstDate: current.date,
      });
    }
  }

  for (const [norm, entry] of deletedByPath) {
    if (firstSeen.has(norm)) entry.firstDate = firstSeen.get(norm);
  }
  return {
    commitsScanned,
    oldestDate,
    deletedEntries: [...deletedByPath.values()],
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(
      [
        'Usage: node scripts/audit-half-brains.mjs [options]',
        '',
        'Options:',
        '  --json                  Print JSON report to stdout',
        '  --out-dir <dir>         Write half-brains.json and half-brains.md to <dir>',
        '  --compare-ref <ref>     Compare HEAD stubs against a git ref (e.g. origin/pr-branch)',
        '  --history               Scan full reachable git history for deleted/missing files',
        '  --min-score <0..1>      Minimum Jaccard score for CAPABILITY_OVERLAP (default 0.6)',
        '  --fail-on-findings      Exit with code 1 when high/warn clusters exist',
        '  --no-functions          Skip FUNCTION_OVERLAP (function-level repeats, needs oxc-parser)',
        '  --ratchet               Fail when a kind has more clusters than its ceiling in',
        '                          tooling/ratchet.json (halfBrainClusters); lower ceilings by hand',
      ].join('\n'),
    );
    return;
  }

  const liveWebFiles = loadLiveWebFiles();
  const headPaths = listFilesAtRef('HEAD', liveWebFiles);
  const headContents = readFilesFromRef('HEAD', headPaths);
  const headLineage = loadGitLineage('HEAD');

  const headFingerprints = [];
  for (const rel of headPaths) {
    const content = headContents.get(rel);
    if (content === undefined) continue;
    const fp = extractFingerprint(rel, content, 'head');
    const meta = headLineage.get(rel);
    if (meta) Object.assign(fp, meta);
    headFingerprints.push(fp);
  }

  let compareFingerprints = [];
  if (opts.compareRef) {
    const compareAll = listFilesAtRef(opts.compareRef, liveWebFiles);
    const headSet = new Set(headPaths);
    const uniqueCompare = compareAll.filter((p) => !headSet.has(p));
    const compareContents = readFilesFromRef(opts.compareRef, uniqueCompare);
    const compareLineage = loadGitLineage(opts.compareRef, 200);
    compareFingerprints = uniqueCompare
      .map((rel) => {
        const content = compareContents.get(rel);
        if (content === undefined) return null;
        const fp = extractFingerprint(rel, content, 'compare');
        const meta = compareLineage.get(rel);
        if (meta) Object.assign(fp, meta);
        return fp;
      })
      .filter(Boolean);
  }

  const clusters = findHalfBrainClusters(headFingerprints, {
    compareFiles: compareFingerprints,
    minOverlapScore: opts.minScore,
  });

  let functionUnits = 0;
  if (opts.functions) {
    let parseSync = null;
    try {
      ({ parseSync } = await import('oxc-parser'));
    } catch {
      console.error('audit-half-brains: oxc-parser is not installed, skipping FUNCTION_OVERLAP');
    }
    if (parseSync) {
      const parse = (file, source) => parseSync(file, source).program;
      const units = [];
      for (const rel of headPaths) {
        if (!/\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(rel)) continue;
        const content = headContents.get(rel);
        if (content === undefined) continue;
        units.push(...extractFunctionUnits(rel, content, parse));
      }
      const withData = propagateDataCalls(units);
      functionUnits = withData.length;
      clusters.push(...findFunctionOverlaps(withData, { minScore: opts.minScore }));
    }
  }

  let history = null;
  if (opts.history) {
    const allHeadRaw = execFileSync(
      'git',
      ['ls-files', '-z', '--cached', '--', 'apps', 'packages'],
      { cwd: ROOT, encoding: 'utf8', maxBuffer: 25 * 1024 * 1024 },
    );
    const allHeadSet = new Set(allHeadRaw.split('\0').filter(Boolean).map(normalizePath));
    const { commitsScanned, oldestDate, deletedEntries } = loadDeletedHistory(allHeadSet);
    const { missing, migrated, missingByBucket } = findHistoryRegressions(
      deletedEntries,
      headFingerprints,
    );
    history = {
      commitsScanned,
      oldestDate,
      deletedFilesChecked: deletedEntries.length,
      missingCount: missing.length,
      migratedCount: migrated.length,
      missingByBucket,
      missing,
      migrated,
    };
  }

  const byKind = {};
  for (const c of clusters) {
    byKind[c.kind] = (byKind[c.kind] || 0) + 1;
  }

  const report = {
    generatedAt: new Date().toISOString(),
    compareRef: opts.compareRef,
    summary: {
      filesScanned: headFingerprints.length,
      stubs: headFingerprints.filter((f) => f.status === 'stub').length,
      workbenchFiles: headFingerprints.filter((f) => f.status === 'workbench').length,
      compareOnlyFiles: compareFingerprints.length,
      functionsWithDataCalls: functionUnits,
      totalClusters: clusters.length,
      byKind,
    },
    clusters,
    ...(history ? { history } : {}),
  };

  if (opts.outDir) {
    const outAbs = path.resolve(ROOT, opts.outDir);
    fs.mkdirSync(outAbs, { recursive: true });
    fs.writeFileSync(path.join(outAbs, 'half-brains.json'), `${JSON.stringify(report, null, 2)}\n`);
    fs.writeFileSync(path.join(outAbs, 'half-brains.md'), formatMarkdownReport(report));
  }

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log('======================================================================');
    console.log('  TEMPORAL HALF-BRAIN AUDIT');
    console.log('======================================================================');
    console.log(`Files scanned (HEAD): ${report.summary.filesScanned}`);
    console.log(`Stubs detected:       ${report.summary.stubs}`);
    console.log(`Workbench files:      ${report.summary.workbenchFiles}`);
    if (opts.compareRef) {
      console.log(`Compare ref:          ${opts.compareRef} (${report.summary.compareOnlyFiles} unique files)`);
    }
    console.log(`Total clusters:       ${report.summary.totalClusters}`);
    for (const [kind, count] of Object.entries(byKind)) {
      console.log(`  - ${kind}: ${count}`);
    }
    if (history) {
      console.log(`History scanned:      ${history.oldestDate || 'unknown'} → HEAD (${history.commitsScanned} commits)`);
      console.log(`  - MISSING/STUBBED:  ${history.missingCount}`);
      console.log(`  - MIGRATED/RENAMED: ${history.migratedCount}`);
    }
    const highlights = clusters.filter((c) => c.severity === 'high' || c.severity === 'warn').slice(0, 12);
    if (highlights.length > 0) {
      console.log('\nTop findings:');
      for (const h of highlights) {
        console.log(`  [${h.severity.toUpperCase()}] ${h.kind} :: ${h.key} — ${h.reason}`);
        for (const f of h.files) {
          console.log(`      ${f.lastDate || 'unknown'}  ${f.status.padEnd(11)} ${f.path}`);
        }
        for (const fn of h.functions || []) {
          console.log(`      ${fn.id.padEnd(40)} ${fn.path}`);
        }
      }
    }
    if (history && history.missing.length > 0) {
      console.log('\nMost recent deleted files with NO live counterpart in HEAD (top 20):');
      for (const m of history.missing.slice(0, 20)) {
        console.log(`  [${m.kind}] ${m.deletedDate || 'unknown'}  ${m.path}`);
      }
    }
    if (opts.outDir) {
      console.log(`\nReports written to ${path.join(opts.outDir, 'half-brains.{json,md}')}`);
    }
    console.log('======================================================================');
  }

  const actionable = clusters.some((c) => c.severity === 'high' || c.severity === 'warn');
  if (opts.failOnFindings && actionable) {
    process.exitCode = 1;
  }

  // Today's repeats are the starting count; a new one (same job under another name, or a new
  // copy of a file name) fails until it is merged into its survivor or the ceiling is argued up.
  if (opts.ratchet) {
    if (opts.functions && functionUnits === 0) {
      console.error('audit-half-brains --ratchet: FUNCTION_OVERLAP was not measured (oxc-parser missing)');
      process.exitCode = 1;
      return;
    }
    const ceilings = JSON.parse(fs.readFileSync(path.join(ROOT, 'tooling/ratchet.json'), 'utf8')).halfBrainClusters ?? {};
    for (const [kind, count] of Object.entries(byKind)) {
      const ceiling = ceilings[kind] ?? 0;
      if (count > ceiling) {
        console.error(`FAIL ${kind}: ${count} above ceiling ${ceiling}`);
        process.exitCode = 1;
      } else if (count < ceiling) {
        console.error(`LOWER ${kind}: ${count} below ceiling ${ceiling}; lower it in tooling/ratchet.json`);
      }
    }
  }
}

await main();
