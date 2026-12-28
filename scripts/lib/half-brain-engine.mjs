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
