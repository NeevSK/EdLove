/**
 * Pure deterministic engine for the temporal half-brain audit.
 *
 * Zero filesystem/git I/O so fingerprinting, stub detection, temporal
 * classification, and cluster detection are 100% unit-testable.
 */

const GENERIC_BASENAMES = new Set([
  'index',
  'types',
  'schema',
  'schemas',
  'constants',
  'config',
  'utils',
  'helpers',
  'styles',
  'theme',
  'layout',
  'page',
  'route',
  'error',
  'loading',
  'not-found',
  '_layout',
  'client',
  'server',
  'store',
  'context',
  'provider',
  'hooks',
  'port',
  'adapter',
  'storage',
  'navigation',
  'readme',
]);

const STOP_TOKENS = new Set([
  'index',
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'css',
  'module',
  'use',
  'get',
  'set',
  'with',
  'from',
  'the',
  'and',
  'for',
  'app',
  'web',
  'native',
  'mobile',
  'shared',
  'base',
  'view',
  'screen',
  'page',
  'modal',
  'panel',
  'drawer',
  'sheet',
  'card',
  'list',
  'item',
  'row',
  'section',
  'floor',
  'room',
  'component',
  'components',
  'feature',
  'features',
  'hook',
  'hooks',
  'store',
  'data',
  'types',
  'type',
  'props',
  'state',
  'default',
  'main',
  'new',
  'old',
  'v1',
  'v2',
]);

const STUB_PATTERNS = [
  { kind: 'unbuilt-place', regex: /\bUnbuiltPlace\b/ },
  { kind: 'being-rebuilt', regex: /\bis being rebuilt\b/i },
  { kind: 'will-come-back', regex: /\bwill come back here\b/i },
  { kind: 'coming-soon', regex: /\bis coming soon\b/i },
  { kind: 'inert-stub', regex: /\binert stub\b/i },
  { kind: 'stub-header', regex: /\b(?:recognition|package|workspace|protocol|interop)\s+stub\b/i },
];

const NOISY_IMPORTS = new Set([
  'react',
  'react-native',
  'react-dom',
  'zod',
  'clsx',
  'lucide-react',
]);

const NOISY_PORT_PREFIXES = [
  '@repo/ui/components/',
  '@repo/ui/theme',
  '@repo/ui/tokens',
  '@repo/ui/icons',
  '@repo/ui/primitives',
  '@repo/core/logic/schemas',
  '@repo/core/types',
  '@repo/core/logic/i18n',
];

/** Normalize a path to POSIX forward slashes. */
export function normalizePath(p) {
  return String(p).replace(/\\/g, '/');
}

/** Extract basename without extension(s) (strips .module.css, .web.tsx, etc.). */
export function getStem(filePath) {
  const norm = normalizePath(filePath);
  const base = norm.slice(norm.lastIndexOf('/') + 1);
  return base
    .replace(/\.module\.css$/i, '')
    .replace(/\.(?:web|native|ios|android)\.(?:ts|tsx|js|jsx)$/i, '')
    .replace(/\.(?:ts|tsx|js|jsx|mjs|cjs|css)$/i, '');
}

/** Split an identifier/filename into meaningful lowercase domain tokens. */
export function tokenizeIdentifier(value) {
  if (!value) return [];
  const expanded = String(value)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase();
  return expanded
    .split(/[^a-z0-9]+/)
    .filter((tok) => tok.length >= 3 && !STOP_TOKENS.has(tok));
}

/** Detect stub/placeholder markers in source content (ignoring input placeholder= props). */
export function detectStubMarkers(content) {
  const hits = [];
  for (const { kind, regex } of STUB_PATTERNS) {
    if (regex.test(content)) hits.push(kind);
  }
  return hits;
}

/** Normalize dynamic route segments ([id], $bookId) to :param and strip /index suffixes. */
function normalizeRouteKey(raw) {
  return raw
    .replace(/\/index$/i, '')
    .split('/')
    .filter((seg) => seg && !/^\([^)]+\)$/.test(seg) && !seg.startsWith('_'))
    .map((seg) => (/^\[.*\]$/.test(seg) || seg.startsWith('$') ? ':param' : seg.toLowerCase()))
    .join('/');
}

/** Infer a normalized place/route key from route file paths (e.g. "community", "library/reader/:param"). */
export function extractRouteKey(filePath) {
  const norm = normalizePath(filePath);
  const mobileMatch = norm.match(/^apps\/gurudevi-mobile\/app\/(.+?)\.(?:ts|tsx)$/);
  if (mobileMatch) {
    return normalizeRouteKey(mobileMatch[1]);
  }
  const webMatch = norm.match(/^apps\/gurudevi-web\/spa\/routes\/(.+?)\.(?:ts|tsx)$/);
  if (webMatch) {
    return normalizeRouteKey(webMatch[1]);
  }
  const legacyNextMatch = norm.match(/^apps\/gurudevi-web\/app\/(.+?)\/page\.(?:ts|tsx)$/);
  if (legacyNextMatch) {
    return normalizeRouteKey(legacyNextMatch[1]);
  }
  return null;
}

/** Assign a high-level capability/place bucket for organizing findings instead of flat file lists. */
export function classifyCapabilityBucket(filePath) {
  const norm = normalizePath(filePath).toLowerCase();
  if (norm.includes('/community/')) return 'place:community';
  if (norm.includes('/library/')) return 'place:library';
  if (norm.includes('/workspace/') || norm.includes('/classroom/')) return 'place:workspace';
  if (norm.includes('/self/')) return 'place:self';
  if (norm.includes('/profile/') || norm.includes('/settings/')) return 'place:profile-settings';
  if (norm.includes('/admin/') || norm.includes('/founder/') || norm.includes('/principal/')) return 'place:leadership';
  if (norm.includes('/auth/') || norm.includes('/onboarding/') || norm.includes('/welcome/')) return 'journey:auth-onboarding';
  if (norm.includes('/notifications/') || norm.includes('/reminders/')) return 'capability:notifications';
  if (norm.includes('/school/')) return 'place:school-public';
  if (norm.includes('/adapters/') || norm.includes('/supabase/') || norm.includes('/powersync/')) return 'layer:data-adapters';
  if (norm.startsWith('packages/ui/') || norm.includes('/components/workbench/')) return 'layer:ui-kit';
  if (norm.startsWith('apps/sanctuary-api/')) return 'layer:api';
  if (norm.startsWith('apps/edlove-web/') || norm.startsWith('apps/gurudevi-public/')) return 'surface:public-sites';
  if (norm.startsWith('packages/core/')) return 'layer:core';
  return 'other';
}

/** Classify a file's lifecycle role on a given ref. */
export function classifyFileStatus(filePath, content, source = 'head') {
  const norm = normalizePath(filePath);
  if (norm.includes('/workbench/')) return 'workbench';
  const stubMarkers = detectStubMarkers(content);
  if (stubMarkers.length > 0) return 'stub';
  if (source === 'compare') return 'branch-only';
  return 'live';
}

/** Extract a deterministic I/O & capability fingerprint from a source file. */
export function extractFingerprint(filePath, content, source = 'head') {
  const norm = normalizePath(filePath);
  const stem = getStem(norm);
  const lowerStem = stem.toLowerCase();
  const baseName = norm.slice(norm.lastIndexOf('/') + 1);
  const stubMarkers = detectStubMarkers(content);
  const status = classifyFileStatus(norm, content, source);

  const imports = new Set();
  const domainPorts = new Set();
  const importRegex = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  let m;
  while ((m = importRegex.exec(content)) !== null) {
    const spec = m[1];
    if (spec.startsWith('.') || NOISY_IMPORTS.has(spec)) continue;
    if (spec.startsWith('@repo/')) {
      imports.add(spec);
      const isNoisy = NOISY_PORT_PREFIXES.some((prefix) => spec.startsWith(prefix));
      if (!isNoisy) domainPorts.add(spec);
    }
  }

  const tables = new Set();
  const fromRegex = /\.from\(\s*['"]([a-zA-Z0-9_]+)['"]\s*\)/g;
  while ((m = fromRegex.exec(content)) !== null) tables.add(m[1]);

  const rpcs = new Set();
  const rpcRegex = /\.rpc\(\s*['"]([a-zA-Z0-9_]+)['"]/g;
  while ((m = rpcRegex.exec(content)) !== null) rpcs.add(m[1]);

  const orpc = new Set();
  const orpcRegex = /\borpcClient\.([a-zA-Z0-9_]+)\.([a-zA-Z0-9_]+)/g;
  while ((m = orpcRegex.exec(content)) !== null) orpc.add(`${m[1]}.${m[2]}`);

  const placeRefs = new Set();
  const placeRegex = /\bPLACE_ROUTES\.([a-zA-Z0-9_]+)/g;
  while ((m = placeRegex.exec(content)) !== null) placeRefs.add(m[1].toLowerCase());

  const exports = new Set();
  const exportRegex = /\bexport\s+(?:async\s+)?(?:function|const|class|let)\s+([a-zA-Z0-9_$]+)/g;
  while ((m = exportRegex.exec(content)) !== null) exports.add(m[1]);

  const tokenSet = new Set(tokenizeIdentifier(stem));
  for (const exp of exports) {
    for (const tok of tokenizeIdentifier(exp)) tokenSet.add(tok);
  }
  const routeKey = extractRouteKey(norm);
  if (routeKey) {
    for (const tok of tokenizeIdentifier(routeKey)) tokenSet.add(tok);
  }

  const capabilitySignals = new Set([
    ...[...tables].map((t) => `table:${t}`),
    ...[...rpcs].map((r) => `rpc:${r}`),
    ...[...orpc].map((o) => `orpc:${o}`),
    ...[...domainPorts].map((p) => `port:${p}`),
  ]);

  return {
    path: norm,
    source,
    baseName,
    stem,
    lowerStem,
    isGenericName: GENERIC_BASENAMES.has(lowerStem),
    status,
    stubMarkers,
    routeKey,
    imports: [...imports].sort(),
    domainPorts: [...domainPorts].sort(),
    tables: [...tables].sort(),
    rpcs: [...rpcs].sort(),
    orpc: [...orpc].sort(),
    placeRefs: [...placeRefs].sort(),
    exports: [...exports].sort(),
    tokens: [...tokenSet].sort(),
    capabilitySignals: [...capabilitySignals].sort(),
    firstDate: null,
    lastDate: null,
    lastSha: null,
    lastSubject: null,
  };
}

/** Jaccard similarity between two arrays treated as sets. */
export function jaccard(a, b) {
  if (!a.length || !b.length) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let inter = 0;
  for (const item of setA) {
    if (setB.has(item)) inter++;
  }
  const union = setA.size + setB.size - inter;
  return union === 0 ? 0 : inter / union;
}

function sortChronologically(files) {
  return [...files].sort((a, b) => {
    const da = a.lastDate || '';
    const db = b.lastDate || '';
    if (da !== db) return da.localeCompare(db);
    return a.path.localeCompare(b.path);
  });
}

function sharedSignals(a, b) {
  const setB = new Set(b.capabilitySignals);
  return a.capabilitySignals.filter((s) => setB.has(s));
}

function sharedTokens(a, b) {
  const setB = new Set(b.tokens);
  return a.tokens.filter((t) => setB.has(t));
}

/** Check if a non-stub branch file is a plausible replacement for a HEAD stub. */
function matchStubToBranch(stub, branchFiles) {
  const matches = [];
  const stubTokens = stub.tokens;
  const stubRoute = stub.routeKey ? stub.routeKey.split('/').pop() : null;

  for (const candidate of branchFiles) {
    if (candidate.status === 'stub' || candidate.path === stub.path) continue;
    const isRouteStemMatch =
      stubRoute &&
      stubRoute.length >= 4 &&
      (candidate.lowerStem === stubRoute ||
        candidate.lowerStem === `${stubRoute}room` ||
        candidate.lowerStem === `${stubRoute}floor` ||
        candidate.lowerStem === `${stubRoute}screen` ||
        candidate.lowerStem === `${stubRoute}view`);
    const tokenSim = jaccard(stubTokens, candidate.tokens);
    const samePlatformHint =
      (stub.path.includes('gurudevi-mobile') && candidate.path.includes('gurudevi-mobile')) ||
      (stub.path.includes('gurudevi-web') && candidate.path.includes('gurudevi-web'));

    if (!samePlatformHint) continue;
    if (isRouteStemMatch || (stubRoute && candidate.tokens.includes(stubRoute) && tokenSim >= 0.3)) {
      const newer =
        Boolean(candidate.lastDate && stub.lastDate && candidate.lastDate > stub.lastDate);
      matches.push({
        candidate,
        reason: isRouteStemMatch ? `route:${stubRoute}` : `tokens:${sharedTokens(stub, candidate).join(',')}`,
        score: isRouteStemMatch ? 1 : Number(tokenSim.toFixed(2)),
        newer,
      });
    }
  }
  return matches.sort((a, b) => b.score - a.score);
}

/**
 * Find temporal half-brain clusters across HEAD fingerprints (and optional compare-ref files).
 */
export function findHalfBrainClusters(headFiles, options = {}) {
  const { compareFiles = [], minOverlapScore = 0.6, maxOverlapClusters = 60 } = options;
  const clusters = [];

  // 1. WORKBENCH_SHADOW: workbench file shadowing a live production file with same basename
  const liveByBase = new Map();
  for (const f of headFiles) {
    if (f.status === 'workbench' || f.isGenericName) continue;
    const list = liveByBase.get(f.baseName) || [];
    list.push(f);
    liveByBase.set(f.baseName, list);
  }
  for (const f of headFiles) {
    if (f.status !== 'workbench' || f.isGenericName) continue;
    const shadows = liveByBase.get(f.baseName);
    if (shadows && shadows.length > 0) {
      const members = sortChronologically([f, ...shadows]);
      clusters.push({
        kind: 'WORKBENCH_SHADOW',
        severity: 'warn',
        key: f.baseName,
        reason: `Workbench draft shares basename with ${shadows.length} live file(s)`,
        score: 1,
        files: members,
      });
    }
  }

  // 2. STUB_VS_BRANCH_IMPL: stub in HEAD matched to newer non-stub implementation on compare-ref
  if (compareFiles.length > 0) {
    for (const f of headFiles) {
      if (f.status !== 'stub') continue;
      const matches = matchStubToBranch(f, compareFiles);
      if (matches.length > 0) {
        const top = matches[0];
        clusters.push({
          kind: 'STUB_VS_BRANCH_IMPL',
          severity: top.newer ? 'high' : 'warn',
          key: f.routeKey || f.lowerStem,
          reason: top.newer
            ? `HEAD stub is older than compare-ref implementation (${top.reason})`
            : `HEAD stub has a matching implementation on compare-ref (${top.reason})`,
          score: top.score,
          files: sortChronologically([f, ...matches.slice(0, 3).map((m) => m.candidate)]),
        });
      }
    }
  }

  // 3. DUPLICATE_NAME_ACROSS_ROOTS: identical non-generic stem across 2+ live files
  const liveByStem = new Map();
  for (const f of headFiles) {
    if (f.status === 'workbench' || f.isGenericName || f.baseName.endsWith('.css')) continue;
    const list = liveByStem.get(f.stem) || [];
    list.push(f);
    liveByStem.set(f.stem, list);
  }
  for (const [stem, files] of liveByStem) {
    if (files.length < 2) continue;
    const roots = new Set(files.map((f) => f.path.split('/').slice(0, 3).join('/')));
    if (roots.size < 2) continue;
    clusters.push({
      kind: 'DUPLICATE_NAME_ACROSS_ROOTS',
      severity: 'info',
      key: stem,
      reason: `Same component/module name in ${roots.size} distinct source roots`,
      score: 1,
      files: sortChronologically(files),
    });
  }

  // 4. CAPABILITY_OVERLAP: different filenames sharing strong I/O capability fingerprint
  //    (tables, RPCs, oRPC procedures, non-noisy @repo/* domain ports).
  const richFiles = headFiles.filter(
    (f) =>
      f.status !== 'workbench' &&
      !f.baseName.endsWith('.css') &&
      f.capabilitySignals.length >= 2 &&
      (f.tables.length > 0 || f.rpcs.length > 0 || f.orpc.length > 0),
  );
  const overlapCandidates = [];
  for (let i = 0; i < richFiles.length; i++) {
    const a = richFiles[i];
    for (let j = i + 1; j < richFiles.length; j++) {
      const b = richFiles[j];
      if (a.stem === b.stem) continue; // already caught by DUPLICATE_NAME_ACROSS_ROOTS
      const shared = sharedSignals(a, b);
      const hasDataOverlap = shared.some(
        (s) => s.startsWith('table:') || s.startsWith('rpc:') || s.startsWith('orpc:'),
      );
      if (!hasDataOverlap || shared.length < 2) continue;
      const score = jaccard(a.capabilitySignals, b.capabilitySignals);
      if (score >= minOverlapScore) {
        overlapCandidates.push({
          kind: 'CAPABILITY_OVERLAP',
          severity: score >= 0.75 ? 'warn' : 'info',
          key: `${a.stem} <-> ${b.stem}`,
          reason: `Shared I/O signals (${shared.join(', ')})`,
          score: Number(score.toFixed(2)),
          files: sortChronologically([a, b]),
        });
      }
    }
  }
  overlapCandidates.sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
  clusters.push(...overlapCandidates.slice(0, maxOverlapClusters));

  return clusters;
}

/**
 * Compare files deleted across git history against live HEAD files to surface:
 *   - MISSING_FROM_HEAD: existed in history, deleted, no live counterpart by stem/route/tokens
 *   - MIGRATED_OR_RENAMED: deleted at old path, matching live file exists elsewhere in HEAD
 */
export function findHistoryRegressions(deletedEntries, headFiles) {
  const liveByStem = new Map();
  const liveByRoute = new Map();
  for (const f of headFiles) {
    if (f.status === 'workbench') continue;
    if (!f.isGenericName) {
      const list = liveByStem.get(f.lowerStem) || [];
      list.push(f);
      liveByStem.set(f.lowerStem, list);
    }
    if (f.routeKey) {
      const rlist = liveByRoute.get(f.routeKey) || [];
      rlist.push(f);
      liveByRoute.set(f.routeKey, rlist);
    }
  }

  const missing = [];
  const migrated = [];

  for (const entry of deletedEntries) {
    const norm = normalizePath(entry.path);
    const stem = getStem(norm);
    const lowerStem = stem.toLowerCase();
    const routeKey = extractRouteKey(norm);
    if (!routeKey && GENERIC_BASENAMES.has(lowerStem)) continue;

    const sameStem = !GENERIC_BASENAMES.has(lowerStem) ? (liveByStem.get(lowerStem) || []) : [];
    const sameRoute = routeKey ? (liveByRoute.get(routeKey) || []) : [];

    // Check if an active non-stub file exists at same stem or route
    const liveMatches = [...new Set([...sameStem, ...sameRoute])];
    const nonStubMatches = liveMatches.filter((f) => f.status !== 'stub');
    const stubMatches = liveMatches.filter((f) => f.status === 'stub');

    const bucket = classifyCapabilityBucket(norm);
    if (nonStubMatches.length > 0) {
      migrated.push({
        kind: 'MIGRATED_OR_RENAMED',
        bucket,
        path: norm,
        stem,
        routeKey,
        deletedDate: entry.deletedDate,
        deletedSha: entry.deletedSha,
        deletedSubject: entry.deletedSubject,
        firstDate: entry.firstDate,
        replacedBy: nonStubMatches.map((f) => f.path),
      });
      continue;
    }

    missing.push({
      kind: stubMatches.length > 0 ? 'STUBBED_IN_HEAD' : 'MISSING_FROM_HEAD',
      bucket,
      path: norm,
      stem,
      routeKey,
      deletedDate: entry.deletedDate,
      deletedSha: entry.deletedSha,
      deletedSubject: entry.deletedSubject,
      firstDate: entry.firstDate,
      stubPaths: stubMatches.map((f) => f.path),
    });
  }

  missing.sort((a, b) => (b.deletedDate || '').localeCompare(a.deletedDate || '') || a.path.localeCompare(b.path));
  migrated.sort((a, b) => (b.deletedDate || '').localeCompare(a.deletedDate || '') || a.path.localeCompare(b.path));

  const missingByBucket = {};
  for (const m of missing) {
    missingByBucket[m.bucket] = (missingByBucket[m.bucket] || 0) + 1;
  }
  return { missing, migrated, missingByBucket };
}

/** Build a compact markdown report from audit results. */
export function formatMarkdownReport(report) {
  const lines = [
    '# Temporal Half-Brain Audit',
    '',
    `- **Generated:** ${report.generatedAt}`,
    `- **Files scanned (HEAD):** ${report.summary.filesScanned}`,
    `- **Stubs detected:** ${report.summary.stubs}`,
    `- **Workbench files:** ${report.summary.workbenchFiles}`,
    `- **Compare ref:** ${report.compareRef ?? 'none'}`,
    `- **Clusters found:** ${report.summary.totalClusters}`,
    ...(report.history
      ? [
          `- **History window:** ${report.history.oldestDate || 'unknown'} → HEAD (${report.history.commitsScanned} commits)`,
          `- **Deleted files missing from HEAD:** ${report.history.missingCount}`,
          `- **Deleted files migrated/renamed:** ${report.history.migratedCount}`,
        ]
      : []),
    '',
    '## Summary by Kind',
    '',
    '| Kind | Count |',
    '| :--- | ---: |',
  ];
  for (const [kind, count] of Object.entries(report.summary.byKind)) {
    lines.push(`| \`${kind}\` | ${count} |`);
  }
  lines.push('');

  for (const kind of ['STUB_VS_BRANCH_IMPL', 'WORKBENCH_SHADOW', 'CAPABILITY_OVERLAP', 'DUPLICATE_NAME_ACROSS_ROOTS']) {
    const items = report.clusters.filter((c) => c.kind === kind);
    if (items.length === 0) continue;
    lines.push(`## ${kind} (${items.length})`, '');
    for (const item of items.slice(0, 30)) {
      lines.push(`### \`${item.key}\` (score: ${item.score}, severity: ${item.severity})`);
      lines.push(`${item.reason}`, '');
      for (const f of item.files) {
        const date = f.lastDate ? f.lastDate : 'unknown';
        const sha = f.lastSha ? f.lastSha.slice(0, 8) : '-';
        lines.push(`- \`${date}\` (\`${sha}\`) **${f.status}** — \`${f.path}\``);
      }
      lines.push('');
    }
  }

  if (report.history && report.history.missing.length > 0) {
    lines.push(`## History: MISSING_FROM_HEAD / STUBBED_IN_HEAD (${report.history.missingCount})`, '');
    for (const m of report.history.missing.slice(0, 100)) {
      const sha = m.deletedSha ? m.deletedSha.slice(0, 8) : '-';
      lines.push(
        `- \`${m.deletedDate || 'unknown'}\` (\`${sha}\`) **${m.kind}** — \`${m.path}\` _(${m.deletedSubject || ''})_`,
      );
    }
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------------------------------
// 5. FUNCTION_OVERLAP: the same job done by two differently named functions.
//
// CAPABILITY_OVERLAP above compares whole files, so two functions inside bigger files
// rarely reach its score. This part cuts each file into named functions (top-level
// functions and the methods of top-level objects such as `libraryAPI = { ... }`) and
// gives each one a data signature: the table operations it runs (`classrooms.select`),
// the database functions (`rpc:claim_invite_code`), the legacy oRPC procedures
// (`orpc:library.getResources`) and the v1 capabilities (`cap:library.resources.list`)
// it calls. Two functions in different files or objects whose signatures match closely
// are reported, unless one of them calls the other (a wrapper is not a repeat).
// The parser is passed in (oxc-parser's parseSync) so the engine stays free of imports.
// ---------------------------------------------------------------------------------------

const TABLE_VERBS = new Set(['select', 'insert', 'update', 'upsert', 'delete']);
const V1_ROOTS = new Set(['v1', 'v1Client']);
const V1_SUFFIXES = new Set(['queryOptions', 'mutationOptions', 'infiniteOptions', 'key', 'queryKey', 'mutationKey', 'call']);
const LEGACY_API_RE = /^[a-z][A-Za-z]*API$/;

function memberChain(node) {
  // `a.b.c` -> ['a','b','c']; stops at anything that is not a plain member or identifier.
  const names = [];
  let cur = node;
  while (cur && cur.type === 'MemberExpression' && !cur.computed && cur.property?.type === 'Identifier') {
    names.unshift(cur.property.name);
    cur = cur.object;
  }
  if (cur?.type === 'Identifier') names.unshift(cur.name);
  else return null;
  return names;
}

function stringArg(call) {
  const a = call.arguments?.[0];
  if (!a) return null;
  if (a.type === 'Literal' && typeof a.value === 'string') return a.value;
  if (a.type === 'TemplateLiteral' && a.expressions.length === 0) return a.quasis[0]?.value?.cooked ?? null;
  return null;
}

/** Walk an ESTree node, calling visit(node, parent) for every object node. */
function walkAst(node, visit, parent = null) {
  if (!node || typeof node.type !== 'string') return;
  if (visit(node, parent) === false) return;
  for (const key in node) {
    if (key === 'parent' || key === 'loc' || key === 'range') continue;
    const v = node[key];
    if (Array.isArray(v)) for (const c of v) { if (c && typeof c.type === 'string') walkAst(c, visit, node); }
    else if (v && typeof v.type === 'string') walkAst(v, visit, node);
  }
}

/** Data operations and called names inside one function body. */
export function dataSignatureOf(body) {
  const ops = new Set();
  const calls = new Set();
  const chains = new Set();
  walkAst(body, (n) => {
    if (n.type !== 'CallExpression') return;
    const callee = n.callee;
    if (callee?.type === 'Identifier') calls.add(callee.name);
    if (callee?.type !== 'MemberExpression' || callee.computed) return;
    const prop = callee.property?.name;
    if (prop) calls.add(prop);
    if (prop === 'rpc') {
      const fn = stringArg(n);
      if (fn) ops.add(`rpc:${fn}`);
      return;
    }
    if (prop && TABLE_VERBS.has(prop)) {
      // Find `.from('t')` further down this call chain.
      let cur = callee.object;
      while (cur) {
        if (cur.type === 'CallExpression' && cur.callee?.type === 'MemberExpression' && cur.callee.property?.name === 'from') {
          const t = stringArg(cur);
          if (t) ops.add(`${t}.${prop}`);
          break;
        }
        cur = cur.type === 'CallExpression' ? cur.callee?.object : cur.type === 'MemberExpression' ? cur.object : null;
      }
      return;
    }
    const chain = memberChain(callee);
    if (!chain) return;
    if (chain.length >= 2 && chain[0] !== 'this') chains.add(chain.slice(-2).join('.'));
    if (chain[0] === 'this' && chain.length === 2) chains.add(`this.${chain[1]}`);
    if (chain[0] === 'orpcClient' && chain.length >= 3) ops.add(`orpc:${chain[1]}.${chain[2]}`);
    else if (V1_ROOTS.has(chain[0]) && chain.length >= 3) {
      const parts = chain.slice(1).filter((p) => !V1_SUFFIXES.has(p));
      if (parts.length >= 2) ops.add(`cap:${parts.join('.')}`);
    } else if (LEGACY_API_RE.test(chain[0]) && chain.length === 2) calls.add(`${chain[0]}.${chain[1]}`);
    else if (chain[0] === 'api' && chain.length === 3) calls.add(`${chain[1]}API.${chain[2]}`);
  });
  return { ops: [...ops].sort(), calls: [...calls].sort(), chains: [...chains].sort() };
}

function isFunctionNode(n) {
  return n && (n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression');
}

/**
 * Named functions of one file with their data signatures.
 * parse(filename, source) must return an ESTree Program (oxc-parser's parseSync(...).program).
 */
export function extractFunctionUnits(filePath, content, parse) {
  const norm = normalizePath(filePath);
  let program;
  try {
    program = parse(norm, content);
  } catch {
    return [];
  }
  if (!program?.body) return [];
  const units = [];
  // `import { libraryAPI as sanctuaryLibraryAPI }`: calls through the local name resolve to the imported one.
  const aliases = new Map();
  for (const stmt of program.body) {
    if (stmt.type !== 'ImportDeclaration') continue;
    for (const sp of stmt.specifiers || []) {
      if (sp.type === 'ImportSpecifier' && sp.imported?.name && sp.local?.name && sp.imported.name !== sp.local.name) {
        aliases.set(sp.local.name, sp.imported.name);
      }
    }
  }
  const add = (name, owner, fnNode) => {
    const body = fnNode.body;
    if (!body) return;
    const sig = dataSignatureOf(body);
    sig.chains = sig.chains.map((c) => {
      const [q, m] = c.split('.');
      return aliases.has(q) ? `${aliases.get(q)}.${m}` : c;
    });
    if (sig.ops.length === 0 && sig.chains.length === 0) return;
    units.push({ path: norm, owner, name, id: owner ? `${owner}.${name}` : name, ops: sig.ops, own: sig.ops, calls: sig.calls, chains: sig.chains });
  };
  const visitObject = (owner, obj) => {
    for (const p of obj.properties || []) {
      if (p.type !== 'Property' || p.computed) continue;
      const key = p.key?.name ?? (typeof p.key?.value === 'string' ? p.key.value : null);
      if (!key) continue;
      if (isFunctionNode(p.value)) add(key, owner, p.value);
      else if (p.value?.type === 'ObjectExpression') visitObject(`${owner}.${key}`, p.value);
    }
  };
  for (let stmt of program.body) {
    if ((stmt.type === 'ExportNamedDeclaration' || stmt.type === 'ExportDefaultDeclaration') && stmt.declaration) stmt = stmt.declaration;
    if (stmt.type === 'FunctionDeclaration' && stmt.id) add(stmt.id.name, null, stmt);
    else if (stmt.type === 'VariableDeclaration') {
      for (const d of stmt.declarations) {
        if (d.id?.type !== 'Identifier' || !d.init) continue;
        let init = d.init;
        if (init.type === 'TSAsExpression' || init.type === 'TSSatisfiesExpression') init = init.expression;
        if (isFunctionNode(init)) add(d.id.name, null, init);
        else if (init.type === 'ObjectExpression') visitObject(d.id.name, init);
      }
    } else if (stmt.type === 'ClassDeclaration' && stmt.id) {
      for (const m of stmt.body?.body || []) {
        if (m.type === 'MethodDefinition' && m.key?.type === 'Identifier' && isFunctionNode(m.value)) add(m.key.name, stmt.id.name, m.value);
      }
    }
  }
  return units;
}

const squash = (v) => String(v || '').toLowerCase().replace(/(api|manager|repository|adapter|service|runtime|factory|store)$/g, '');

/**
 * Give each function the data operations of the functions it calls, through layers such as
 * `classroomStudentsAPI.getAll -> educational.classroomStudents.getAll -> repository.getAll`.
 * A call `x.m` resolves only when exactly one function named `m` has an owner that reads as `x`
 * (`classroomStudents` ~ `ClassroomStudentsRepository`), or `this.m` in the same owner.
 */
export function propagateDataCalls(units, { depth = 4 } = {}) {
  const byName = new Map();
  for (const u of units) {
    if (!byName.has(u.name)) byName.set(u.name, []);
    byName.get(u.name).push(u);
  }
  const resolve = (u, chain) => {
    const [q, m] = chain.split('.');
    const cands = byName.get(m) || [];
    const hits = q === 'this'
      ? cands.filter((c) => c.path === u.path && c.owner === u.owner)
      : cands.filter((c) => c !== u && c.owner && (squash(c.owner).endsWith(squash(q)) || squash(q).endsWith(squash(c.owner.split('.').pop()))));
    return hits.length === 1 ? hits[0] : null;
  };
  const edges = new Map(units.map((u) => [u, (u.chains || []).map((c) => resolve(u, c)).filter(Boolean)]));
  for (const u of units) {
    const ops = new Set(u.own || u.ops);
    let frontier = edges.get(u) || [];
    const seen = new Set([u]);
    for (let d = 0; d < depth && frontier.length; d++) {
      const next = [];
      for (const v of frontier) {
        if (seen.has(v)) continue;
        seen.add(v);
        for (const op of v.own || v.ops) ops.add(op);
        next.push(...(edges.get(v) || []));
      }
      frontier = next;
    }
    u.ops = [...ops].sort();
    u.delegatesTo = (edges.get(u) || []).map((v) => v.id);
  }
  return units.filter((u) => u.ops.length > 0);
}

const isWrite = (op) => /\.(insert|update|upsert|delete)$/.test(op) || op.startsWith('rpc:');

/**
 * Repeats: functions in different places that do the same data job, grouped by the two
 * places (object or file) they live in, so `documentWorkflowAPI <-> DocumentWorkflowEngine`
 * is one finding listing its function pairs. Operations that most functions reach through a
 * shared helper (such as the signed-in identity lookup) are ambient and are not compared.
 */
export function findFunctionOverlaps(units, { minScore = 0.6, ambientShare = 0.03, ambientMin = 8 } = {}) {
  const freq = new Map();
  for (const u of units) for (const op of u.ops) freq.set(op, (freq.get(op) || 0) + 1);
  const ambientAt = Math.max(ambientMin, Math.ceil(units.length * ambientShare));
  const ambient = new Set([...freq].filter(([, n]) => n > ambientAt).map(([op]) => op));
  const sig = units.map((u) => u.ops.filter((op) => !ambient.has(op)));
  const byOp = new Map();
  sig.forEach((ops, i) => {
    for (const op of ops) {
      if (!byOp.has(op)) byOp.set(op, []);
      byOp.get(op).push(i);
    }
  });
  const seen = new Set();
  const groups = new Map();
  const placeOf = (u) => (u.owner ? u.owner.split('.')[0] : u.name) + ' @ ' + u.path;
  for (const idxs of byOp.values()) {
    for (let x = 0; x < idxs.length; x++) {
      for (let y = x + 1; y < idxs.length; y++) {
        const [i, j] = idxs[x] < idxs[y] ? [idxs[x], idxs[y]] : [idxs[y], idxs[x]];
        const key = `${i}:${j}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const a = units[i];
        const b = units[j];
        if (a.path === b.path && a.owner === b.owner) continue;
        // A wrapper that calls the other is delegation, not a repeat.
        if (a.calls.includes(b.name) || b.calls.includes(a.name)) continue;
        if ((a.delegatesTo || []).includes(b.id) || (b.delegatesTo || []).includes(a.id)) continue;
        // Two differently named doors onto the same lower function: an alias, reported apart.
        const via = (a.delegatesTo || []).find((v) => (b.delegatesTo || []).includes(v));
        if (via) {
          // Only doors that present themselves as an API (xxxAPI, repositories, services, managers)
          // count: a screen and a hook calling the same function is ordinary use, not an alias.
          const door = (u) => u.owner && /(API|Api|Repository|Service|Services|Manager|Gateway|Client)$/.test(u.owner.split('.')[0]);
          if (a.owner !== b.owner && door(a) && door(b)) {
            const [pa, pb] = [placeOf(a), placeOf(b)].sort();
            const gk = `alias | ${pa} | ${pb}`;
            if (!groups.has(gk)) groups.set(gk, { alias: true, places: [pa, pb], pairs: [] });
            const [fa, fb] = placeOf(a) === pa ? [a, b] : [b, a];
            groups.get(gk).pairs.push({ a: fa.id, b: fb.id, shared: [via], score: 1 });
          }
          continue;
        }
        const score = jaccard(sig[i], sig[j]);
        if (score < minScore) continue;
        const shared = sig[i].filter((o) => sig[j].includes(o));
        if (!(shared.some(isWrite) || shared.length >= 2 || (sig[i].length === 1 && sig[j].length === 1))) continue;
        const [pa, pb] = [placeOf(a), placeOf(b)].sort();
        const gk = `${pa} | ${pb}`;
        if (!groups.has(gk)) groups.set(gk, { places: [pa, pb], pairs: [] });
        const [fa, fb] = placeOf(a) === pa ? [a, b] : [b, a];
        groups.get(gk).pairs.push({ a: fa.id, b: fb.id, shared, score: Number(score.toFixed(2)) });
      }
    }
  }
  const out = [];
  for (const g of groups.values()) {
    const best = Math.max(...g.pairs.map((p) => p.score));
    const ops = [...new Set(g.pairs.flatMap((p) => p.shared))].sort();
    const [na, nb] = g.places.map((p) => p.split(' @ ')[0]);
    out.push({
      kind: g.alias ? 'FUNCTION_ALIAS' : 'FUNCTION_OVERLAP',
      severity: g.alias ? 'info' : g.pairs.length >= 2 || (best === 1 && ops.length >= 2) ? 'warn' : 'info',
      key: `${na} <-> ${nb}`,
      reason: g.alias
        ? `${g.pairs.length} pair(s) of differently named doors onto the same function (${ops.slice(0, 4).join(', ')}${ops.length > 4 ? ', ...' : ''})`
        : `${g.pairs.length} function pair(s) doing the same data job (${ops.slice(0, 6).join(', ')}${ops.length > 6 ? ', ...' : ''})`,
      score: best,
      places: g.places,
      pairs: g.pairs,
      functions: g.places.map((p) => ({ id: p.split(' @ ')[0], path: p.split(' @ ')[1] })),
      files: [],
    });
  }
  out.sort((p, q) => (p.kind === q.kind ? 0 : p.kind === 'FUNCTION_OVERLAP' ? -1 : 1) || q.pairs.length - p.pairs.length || q.score - p.score || p.key.localeCompare(q.key));
  return out;
}
