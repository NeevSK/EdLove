/**
 * scripts/lib/deps-delta-dossier.mjs
 *
 * Sovereign-First 3-Tier Cumulative Changelog & Upgrade Research Engine.
 * Exposes atomic composable helpers shared by CLI, Portal UI, and AI agents:
 *   - classifyVersionGap(from, to)
 *   - compressReleaseNotes(releases)      // heading-aware conventional-changelog parser + examples/docs
 *   - fetchIntermediateReleases(...)      // paginated gh api (per_page=100, up to 2 pages)
 *   - scanImportScopedImpact(...)         // 2-step import-scoped rg (zero comment false positives)
 *   - extractExamplesAndDocs(...)         // local README snippets + release-note code blocks & doc links
 *   - buildDeltaDossier(...)              // thin orchestrator + 24h disk cache
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { buildPackageLinks, loadTerrainProfilesMap } from './deps-ledger.mjs';
import { fastScanFiles } from './fast-scan.mjs';
import { isCommandAvailable } from './host-env.mjs';
import { loadDepsOntology } from './ontology-deps.mjs';

const require = createRequire(import.meta.url);
let semver = null;
try {
  semver = require('semver');
} catch {}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

function resolveTerrainPaths(config = null) {
  const cfg = config?.enrichers?.rnTerrain || {};
  const envRoot = process.env.RN_TERRAIN_ROOT || cfg.root || null;
  return {
    enabled: Boolean(cfg.enabled || envRoot),
    packagesDb: cfg.packagesDbPath || (envRoot ? path.join(envRoot, 'data', 'packages', 'rn_packages.db') : null),
    canonicalDb: cfg.canonicalDbPath || (envRoot ? path.join(envRoot, 'packages', 'core', 'data', 'rn-terrain-canonical.db') : null),
    cliPath: cfg.cliPath || (envRoot ? path.join(envRoot, 'packages', 'rn-terrain', 'bin', 'rn-terrain.js') : null),
  };
}

/** Known scoped -> unscoped package rename / alias pairs for import-scoped scanning. */
const KNOWN_ALIAS_GROUPS = [
  ['react-native-skia', '@shopify/react-native-skia'],
];

export function getPackageImportNames(pkgName) {
  for (const group of KNOWN_ALIAS_GROUPS) {
    if (group.includes(pkgName)) return group;
  }
  return [pkgName];
}

function cleanVer(v) {
  return String(v || '').trim().replace(/^[\^~>=<v]+/, '');
}

function safeFileKey(name, from, to) {
  const pkg = String(name || 'pkg').replace(/[^a-zA-Z0-9._-]+/g, '_');
  const f = cleanVer(from).replace(/[^a-zA-Z0-9._-]+/g, '_') || 'cur';
  const t = cleanVer(to).replace(/[^a-zA-Z0-9._-]+/g, '_') || 'next';
  return `${pkg}@${f}..${t}.json`;
}

export function classifyVersionGap(fromVersion, toVersion) {
  const from = cleanVer(fromVersion);
  const to = cleanVer(toVersion);
  if (!from || !to) return { kind: 'unknown', from, to };
  if (semver) {
    const f = semver.valid(semver.coerce(from));
    const t = semver.valid(semver.coerce(to));
    if (f && t) {
      if (semver.prerelease(to)) return { kind: 'prerelease', from, to, diff: 'prerelease' };
      const diff = semver.diff(f, t) || 'none';
      if (diff === 'major') return { kind: 'major-jump', from, to, diff };
      if (diff === 'minor') return { kind: 'minor-chain', from, to, diff };
      if (diff === 'patch') return { kind: 'patch-chain', from, to, diff };
      return { kind: 'aligned', from, to, diff };
    }
  }
  return { kind: 'unknown', from, to, diff: 'unknown' };
}

function parseGitHubRepo(url) {
  const m = String(url || '').match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)/i);
  return m ? `${m[1]}/${m[2].replace(/\.git$/, '')}` : null;
}

function bucketFromHeading(headingLine) {
  const h = headingLine.toLowerCase();
  if (/breaking|migration|removed/.test(h)) return 'breaking';
  if (/deprecat/.test(h)) return 'deprecations';
  if (/feature|added|new\b|enhancement|what'?s changed/.test(h)) return 'features';
  if (/bug\s*fix|fixes|security|perf|performance|patch/.test(h)) return 'fixesAndSecurity';
  return null;
}

function cleanBulletMarkdown(line) {
  return line
    .replace(/\s*\(\[?[0-9a-f]{7,40}\]?\([^)]+\)\)/g, '')
    .replace(/,?\s*closes\s+\[#[^\]]+\]\([^)]+\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Heading-aware conventional-changelog / release-please compressor.
 * Tracks markdown section headings (### Bug Fixes, ### Features, ### BREAKING CHANGES)
 * so emoji-prefixed bullets (* **🎨:** ...) are captured instead of dropped.
 */
export function compressReleaseNotes(releases = []) {
  const buckets = {
    breaking: [],
    deprecations: [],
    features: [],
    fixesAndSecurity: [],
  };
  const examples = [];
  const docLinks = new Set();
  let totalBulletsParsed = 0;

  for (const rel of releases) {
    const tag = rel.tag_name || rel.name || 'release';
    const body = String(rel.body || '');

    // Extract fenced code examples from release notes
    for (const m of body.matchAll(/```([a-zA-Z0-9_-]*)\r?\n([\s\S]*?)```/g)) {
      const code = m[2].trim();
      if (code.length >= 12 && code.length <= 600 && examples.length < 12) {
        examples.push({ source: tag, lang: m[1] || 'text', snippet: code });
      }
    }

    // Extract non-commit/non-issue/non-image docs URLs (stop at markdown delimiters)
    for (const u of body.matchAll(/https?:\/\/[^\s)>"'\]\(]+/g)) {
      const url = u[0].replace(/[.,;]+$/, '');
      if (/\/commit\/|\/compare\/|\/issues\/|\/pull\//i.test(url)) continue;
      if (/\.(png|jpe?g|gif|svg|webp|ico)(\?|$)/i.test(url)) continue;
      if (/docs|guide|blog|migrat|changelog|expo\.dev|reactnative\.dev|swmansion\.com|shopify\.github\.io|wcandillon/i.test(url)) {
        if (docLinks.size < 20) docLinks.add(url);
      }
    }

    let currentBucket = null;
    for (const rawLine of body.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;

      if (/^#{1,4}\s+/.test(trimmed)) {
        const mapped = bucketFromHeading(trimmed);
        if (mapped) currentBucket = mapped;
        continue;
      }

      if (!/^[-*]\s+/.test(trimmed)) continue;
      const cleaned = cleanBulletMarkdown(trimmed.replace(/^[-*]\s+/, ''));
      if (cleaned.length < 8 || cleaned.length > 260) continue;
      if (/^full changelog/i.test(cleaned)) continue;

      totalBulletsParsed++;
      const entry = `[${tag}] ${cleaned}`;

      // Keyword override only for explicit breaking/deprecation markers (avoid English "removed" in bug fixes)
      let target = currentBucket;
      if (/\bBREAKING(\s+CHANGE)?\b|breaking change|migration required/i.test(cleaned)) target = 'breaking';
      else if (/\bdeprecat(e|ed|es|ing|ion)\b/i.test(cleaned)) target = 'deprecations';
      else if (!target) {
        if (/security|CVE-|vulnerab|fix\(|bugfix|\bfixed\b/i.test(cleaned)) target = 'fixesAndSecurity';
        else if (/feat\(|added\b|support for|new\b|introduce/i.test(cleaned)) target = 'features';
        else target = 'fixesAndSecurity';
      }

      if (buckets[target].length < 40) buckets[target].push(entry);
    }
  }

  return {
    ...buckets,
    totalBulletsParsed,
    examples,
    docLinks: [...docLinks],
  };
}

/** Filter collected releases to the (from, to] semver range. */
function filterReleasesInRange(collected, from, to) {
  const fromV = semver?.valid(semver.coerce(from));
  const toV = semver?.valid(semver.coerce(to));
  const inRange = collected.filter((r) => {
    const tag = String(r.tag_name || '');
    if (!/^v?\d+\.\d+\.\d+/.test(tag)) return false;
    if (!fromV || !toV || !semver) return true;
    const rv = semver.valid(semver.coerce(tag));
    if (!rv) return false;
    return semver.gt(rv, fromV) && semver.lte(rv, toV);
  });
  return {
    totalReleasesScanned: collected.length,
    matchedCount: inRange.length,
    releases: inRange.slice(0, 60).map((r) => ({
      tag_name: r.tag_name,
      published_at: r.published_at,
      url: r.html_url,
      body: r.body || '',
    })),
  };
}

/** Paginated `gh api` release fetcher (per_page=100, up to 2 pages, fail-soft). */
export function fetchIntermediateReleases(ghRepo, from, to) {
  if (!ghRepo) return { fetched: false, reason: 'no-github-repo', releases: [] };
  if (!isCommandAvailable('gh', { timeout: 1500 })) {
    return { fetched: false, reason: 'gh-not-installed', releases: [] };
  }
  try {
    const fromV = semver?.valid(semver.coerce(from));
    const collected = [];

    for (let page = 1; page <= 2; page++) {
      const raw = execFileSync('gh', ['api', `repos/${ghRepo}/releases?per_page=100&page=${page}`], {
        encoding: 'utf8',
        timeout: 8000,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const batch = JSON.parse(raw);
      if (!Array.isArray(batch) || batch.length === 0) break;
      collected.push(...batch);

      if (fromV && semver) {
        const oldest = batch[batch.length - 1];
        const ov = semver.valid(semver.coerce(oldest?.tag_name || ''));
        if (ov && semver.lte(ov, fromV)) break;
      }
      if (batch.length < 100) break;
    }

    return { fetched: true, reason: 'ok', source: 'gh-cli', ...filterReleasesInRange(collected, from, to) };
  } catch {
    return { fetched: false, reason: 'gh-unavailable-or-offline', releases: [] };
  }
}

/** Async release fetcher falling back to unauthenticated GitHub REST API when `gh` is missing. */
export async function fetchIntermediateReleasesWithFallback(ghRepo, from, to) {
  const cliRes = fetchIntermediateReleases(ghRepo, from, to);
  if (cliRes.fetched || !ghRepo) return cliRes;
  try {
    const fromV = semver?.valid(semver.coerce(from));
    const collected = [];
    for (let page = 1; page <= 2; page++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(`https://api.github.com/repos/${ghRepo}/releases?per_page=100&page=${page}`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'sovereign-portal' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return { fetched: false, reason: `github-rest-${res.status}`, releases: [] };
      const batch = await res.json();
      if (!Array.isArray(batch) || batch.length === 0) break;
      collected.push(...batch);
      if (fromV && semver) {
        const oldest = batch[batch.length - 1];
        const ov = semver.valid(semver.coerce(oldest?.tag_name || ''));
        if (ov && semver.lte(ov, fromV)) break;
      }
      if (batch.length < 100) break;
    }
    return { fetched: true, reason: 'ok', source: 'github-rest-fallback', ...filterReleasesInRange(collected, from, to) };
  } catch {
    return { fetched: false, reason: 'gh-and-rest-unavailable', releases: [] };
  }
}

/**
 * 2-step import-scoped call-site blast-radius scan.
 * Uses `rg` fast path when installed, with pure Node.js fallback otherwise.
 */
export function scanImportScopedImpact({ pkgName, symbols = [], projectRoot = process.cwd(), ecosystem = 'npm', forceNodeFallback = false } = {}) {
  const importNames = getPackageImportNames(pkgName);
  const escaped = importNames.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const importPattern = ecosystem === 'pub'
    ? `import\\s+['"]package:(${escaped})/`
    : `from ['"](${escaped})(/|['"])`;
  const importRegex = new RegExp(importPattern);
  const extensions = ecosystem === 'pub' ? ['dart'] : ['ts', 'tsx', 'js', 'jsx', 'mjs'];

  let importingFiles = [];
  let scanner = 'rg';
  if (!forceNodeFallback && isCommandAvailable('rg', { timeout: 1500 })) {
    try {
      const globExt = ecosystem === 'pub' ? '*.dart' : '*.{ts,tsx,js,jsx,mjs}';
      const out = execFileSync(
        'rg',
        [
          '-l',
          '--glob', '!node_modules/**',
          '--glob', '!dist/**',
          '--glob', '!reports/**',
          '--glob', '!*.bundle',
          '--glob', globExt,
          importPattern,
          projectRoot,
        ],
        { encoding: 'utf8', timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'] }
      ).trim();
      if (out) importingFiles = out.split(/\r?\n/).filter(Boolean);
    } catch {
      importingFiles = [];
    }
  } else {
    scanner = 'node-fs';
    const files = fastScanFiles([projectRoot], { extensions, absolute: true });
    for (const file of files) {
      try {
        const text = readFileSync(file, 'utf8');
        if (importRegex.test(text)) importingFiles.push(file);
      } catch {}
    }
  }

  const matches = [];
  const validSymbols = [...new Set(symbols)].filter((s) => s && /^[A-Za-z_][A-Za-z0-9_]*$/.test(s));
  for (const sym of validSymbols) {
    if (importingFiles.length === 0) break;
    const symRe = new RegExp(`\\b${sym}\\b`);
    if (scanner === 'rg') {
      try {
        const out = execFileSync(
          'rg',
          ['-n', '--no-heading', '--max-count', '5', `\\b${sym}\\b`, ...importingFiles.slice(0, 120)],
          { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }
        ).trim();
        if (!out) continue;
        const hits = out
          .split(/\r?\n/)
          .filter((line) => {
            const content = line.slice(line.indexOf(':', line.indexOf(':') + 1) + 1).trim();
            return !content.startsWith('//') && !content.startsWith('/*') && !content.startsWith('*');
          })
          .slice(0, 5)
          .map((line) => line.replace(projectRoot + path.sep, '').replace(/\\/g, '/').slice(0, 140));
        if (hits.length > 0) matches.push({ symbol: sym, hits });
      } catch {}
    } else {
      const hits = [];
      for (const file of importingFiles.slice(0, 120)) {
        try {
          const lines = readFileSync(file, 'utf8').split(/\r?\n/);
          for (let i = 0; i < lines.length && hits.length < 5; i++) {
            const content = lines[i].trim();
            if (content.startsWith('//') || content.startsWith('/*') || content.startsWith('*')) continue;
            if (symRe.test(content)) {
              const rel = path.relative(projectRoot, file).replace(/\\/g, '/');
              hits.push(`${rel}:${i + 1}:${content}`.slice(0, 140));
            }
          }
        } catch {}
        if (hits.length >= 5) break;
      }
      if (hits.length > 0) matches.push({ symbol: sym, hits });
    }
  }

  return {
    scanner,
    importNames,
    importingFileCount: importingFiles.length,
    importingFiles: importingFiles.slice(0, 25).map((f) => f.replace(projectRoot + path.sep, '').replace(/\\/g, '/')),
    matches,
  };
}

/** Extract code examples & doc URLs from local node_modules README + release notes. */
export function extractExamplesAndDocs({ name, fromVersion = '', toVersion = '', rootDir = process.cwd(), fetchLive = false, config = null } = {}) {
  const examples = [];
  const docLinks = new Set();
  const candidates = [path.join(rootDir, 'node_modules', name, 'README.md')];
  if (Array.isArray(config?.apps)) {
    for (const app of config.apps) {
      const rel = typeof app === 'string' ? app : app?.path;
      if (rel) {
        const dir = /(package\.json|pubspec\.yaml|pyproject\.toml)$/i.test(rel) ? path.dirname(rel) : rel;
        candidates.push(path.join(rootDir, dir, 'node_modules', name, 'README.md'));
      }
    }
  } else {
    for (const wsDir of ['apps', 'packages']) {
      const absWs = path.join(rootDir, wsDir);
      if (!existsSync(absWs)) continue;
      try {
        for (const entry of readdirSync(absWs, { withFileTypes: true })) {
          if (entry.isDirectory()) candidates.push(path.join(absWs, entry.name, 'node_modules', name, 'README.md'));
        }
      } catch {}
    }
  }
  let readmePath = null;
  for (const c of candidates) {
    if (existsSync(c)) {
      readmePath = c;
      const raw = readFileSync(c, 'utf8');
      for (const m of raw.matchAll(/```([a-zA-Z0-9_-]*)\r?\n([\s\S]*?)```/g)) {
        const snippet = m[2].trim();
        if (snippet.length >= 16 && snippet.length <= 600 && examples.length < 10) {
          examples.push({ source: 'README.md', lang: m[1] || 'text', snippet });
        }
      }
      for (const u of raw.matchAll(/https?:\/\/[^\s)>"'\]\(]+/g)) {
        const url = u[0].replace(/[.,;]+$/, '');
        if (/\.(png|jpe?g|gif|svg|webp|ico)(\?|$)/i.test(url)) continue;
        if (/docs|guide|getting-started|api|migrat/i.test(url) && docLinks.size < 12) docLinks.add(url);
      }
      break;
    }
  }

  let releaseExamples = [];
  let releaseDocs = [];
  if (fetchLive) {
    const dossier = buildDeltaDossier({ name, fromVersion, toVersion, rootDir, fetchLive: true });
    releaseExamples = dossier.tiers.tier2_releases.compressed?.examples || [];
    releaseDocs = dossier.tiers.tier2_releases.compressed?.docLinks || [];
  }

  return {
    name,
    readmeFound: Boolean(readmePath),
    readmePath: readmePath ? path.relative(rootDir, readmePath).replace(/\\/g, '/') : null,
    examples: [...releaseExamples, ...examples].slice(0, 12),
    docLinks: [...new Set([...releaseDocs, ...docLinks])].slice(0, 20),
  };
}

function readOntologyEntry(rootDir, pkgName) {
  try {
    const model = loadDepsOntology(rootDir);
    const dep = (model.dependencies || []).find((d) => d.id === pkgName);
    if (!dep) return null;
    const cohort = dep.cohort ? (model.cohorts || []).find((c) => c.id === dep.cohort) : null;
    return {
      role: dep.role,
      governance: dep.governance,
      cohort: cohort ? { id: cohort.id, name: cohort.name, guidance: cohort.guidance } : null,
      stackLayer: dep.rnTerrain?.stackLayer || null,
      waiver: dep.waiver || null,
      runtimes: dep.runtimes || [],
    };
  } catch {
    return null;
  }
}

async function readLocalTerrainDbSummary(pkgName, config = null) {
  const terrain = resolveTerrainPaths(config);
  if (!terrain.enabled) return null;
  const out = {};
  if (terrain.packagesDb && existsSync(terrain.packagesDb)) {
    try {
      const { DatabaseSync } = await import('node:sqlite');
      const db = new DatabaseSync(terrain.packagesDb, { readOnly: true });
      const row = db
        .prepare('SELECT name, latest_version, github_repo, new_arch_support, audit_status FROM packages WHERE name = ? LIMIT 1')
        .get(pkgName);
      db.close?.();
      if (row) out.registry = row;
    } catch {}
  }
  if (terrain.canonicalDb && existsSync(terrain.canonicalDb)) {
    try {
      const { DatabaseSync } = await import('node:sqlite');
      const db = new DatabaseSync(terrain.canonicalDb, { readOnly: true });
      const pkg = db
        .prepare('SELECT id, name, latest_version, new_arch_status FROM packages WHERE name = ? LIMIT 1')
        .get(pkgName);
      if (pkg) out.canonical = pkg;
      const changes = db
        .prepare('SELECT COUNT(*) AS n FROM package_changes WHERE package_name = ?')
        .get(pkgName);
      const combos = db
        .prepare('SELECT COUNT(*) AS n FROM compatibility_combos WHERE package_a = ? OR package_b = ?')
        .get(pkgName, pkgName);
      if (changes?.n || combos?.n) {
        out.signals = { changesCount: changes?.n || 0, combosCount: combos?.n || 0 };
      }
      db.close?.();
    } catch {}
  }
  return Object.keys(out).length ? out : null;
}

/** Build the canonical 3-tier Sovereign-First upgrade research dossier. */
export function buildDeltaDossier({
  name,
  fromVersion = '',
  toVersion = '',
  rootDir = process.cwd(),
  fetchLive = false,
  refresh = false,
  ecosystem = 'npm',
  config = null,
} = {}) {
  if (!name) throw new Error('Package name is required');
  const gap = classifyVersionGap(fromVersion, toVersion);
  const cacheDir = path.join(rootDir, 'reports', 'deps-dossiers');
  const cacheFile = path.join(cacheDir, safeFileKey(name, gap.from, gap.to));

  if (fetchLive && !refresh && existsSync(cacheFile)) {
    try {
      const st = statSync(cacheFile);
      if (Date.now() - st.mtimeMs < CACHE_TTL_MS) {
        const cached = JSON.parse(readFileSync(cacheFile, 'utf8'));
        return { ...cached, cache: { hit: true, path: path.relative(rootDir, cacheFile).replace(/\\/g, '/') } };
      }
    } catch {}
  }

  const ontology = config?.enrichers?.ontology?.enabled === false ? null : readOntologyEntry(rootDir, name);
  const terrainMap = loadTerrainProfilesMap(rootDir, { config });
  const terrainProfile = terrainMap[name] || null;
  const terrainPaths = resolveTerrainPaths(config);
  const links = buildPackageLinks({ name, target: gap.to, terrainProfile, ecosystem });
  const ghRepo = parseGitHubRepo(links.github);
  const compareUrl = ghRepo && gap.from && gap.to ? `https://github.com/${ghRepo}/compare/v${gap.from}...v${gap.to}` : null;

  const context7Id = ghRepo ? `/${ghRepo}` : null;
  const context7 = {
    tier: 3,
    role: 'optional-prose-fallback',
    libraryIdHint: context7Id,
    upgradeGuideCmd: context7Id && gap.from && gap.to
      ? `pnpm dlx ctx7@latest get-upgrade-guide ${context7Id} ${gap.from} ${gap.to}`
      : context7Id
        ? `pnpm dlx ctx7@latest get-upgrade-guide ${context7Id} ${gap.to || '<version>'}`
        : null,
    diffSymbolsCmd: context7Id && gap.from && gap.to
      ? `pnpm dlx ctx7@latest diff ${context7Id} ${gap.from} ${gap.to}`
      : null,
    queryDocsParams: {
      libraryId: context7Id || name,
      version: gap.to || gap.from || undefined,
      query: `breaking changes deprecations migration guide ${gap.from} to ${gap.to}`.trim(),
    },
  };

  const live = fetchLive
    ? fetchIntermediateReleases(ghRepo, gap.from, gap.to)
    : { fetched: false, reason: 'not-requested', releases: [] };
  const compressed = live.fetched ? compressReleaseNotes(live.releases) : null;

  const dossier = {
    name,
    aliases: getPackageImportNames(name).filter((n) => n !== name),
    gap,
    links: { ...links, compare: compareUrl },
    tiers: {
      tier1_local: {
        ontology,
        terrain: terrainProfile
          ? {
              stackLayer: terrainProfile.stack_layer || ontology?.stackLayer || null,
              status: terrainProfile.status || null,
              summary: terrainProfile.summary || terrainProfile.notes || null,
            }
          : null,
        rnEvalHint: terrainPaths.cliPath && existsSync(terrainPaths.cliPath)
          ? `node "${terrainPaths.cliPath}" jump ${name} ${gap.from || '<from>'} ${gap.to || '<to>'} --project "${rootDir}"`
          : null,
      },
      tier2_releases: {
        fetched: live.fetched,
        reason: live.reason,
        matchedCount: live.matchedCount || 0,
        totalBulletsParsed: compressed?.totalBulletsParsed || 0,
        tags: (live.releases || []).map((r) => ({ tag: r.tag_name, date: r.published_at, url: r.url })),
        compressed,
      },
      tier3_context7: context7,
    },
    terrain: terrainProfile
      ? { stackLayer: terrainProfile.stack_layer || null, status: terrainProfile.status || null, summary: terrainProfile.summary || terrainProfile.notes || null }
      : null,
    context7,
    releases: {
      fetched: live.fetched,
      reason: live.reason,
      matchedCount: live.matchedCount || 0,
      totalBulletsParsed: compressed?.totalBulletsParsed || 0,
      tags: (live.releases || []).map((r) => ({ tag: r.tag_name, date: r.published_at, url: r.url })),
      compressed,
    },
    procedure: [
      terrainPaths.enabled
        ? '1. Check Tier 1 (local): ontology/metadata + configured local profile database.'
        : '1. Check Tier 1 (local): manifest metadata, local types, and pinned versions.',
      '2. Check Tier 2 (free gh api / REST fallback): compressed intermediate releases + compare link.',
      '3. Run import-scoped impact scan on removed/deprecated symbols (zero comment noise).',
      '4. Use Tier 3 (optional Context7): get-upgrade-guide / query-docs only when prose remains unclear.',
      `5. Record decision (approve | hold | skip | watch) with scope in ${config?.ledgerPath || '.portal/deps-decisions.json'}.`,
    ],
    cache: { hit: false, path: null },
  };

  if (fetchLive && live.fetched) {
    try {
      mkdirSync(cacheDir, { recursive: true });
      writeFileSync(cacheFile, JSON.stringify(dossier, null, 2) + '\n', 'utf8');
      dossier.cache.path = path.relative(rootDir, cacheFile).replace(/\\/g, '/');
    } catch {}
  }

  return dossier;
}

export async function enrichDossierWithLocalDb(dossier, { config = null } = {}) {
  const row = await readLocalTerrainDbSummary(dossier.name, config);
  if (row) dossier.tiers.tier1_local.sqlite = row;
  return dossier;
}
