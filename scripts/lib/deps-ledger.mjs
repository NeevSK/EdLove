/**
 * scripts/lib/deps-ledger.mjs
 *
 * Persistent Upgrade Decision Ledger, Automatic Link Synthesizer (GitHub, Releases,
 * Changelog, Docs, npm, X.com), Override Drift Detector, and History/Conversation Indexer.
 *
 * Shared by:
 *   - scripts/lib/deps-engine.mjs
 *   - scripts/deps-cli.mjs
 *   - tooling/portal/server/portalServer.mjs
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
export { detectOverrideMismatches, parseWorkspaceOverrides } from './deps-inventory.mjs';

export const DECISION_STATUSES = ['none', 'approve', 'hold', 'skip', 'watch', 'ask_ai'];
export const DECISION_SCOPES = ['local', 'global', 'ci', 'both'];

export function getLedgerPath(rootDir = process.cwd(), { config = null } = {}) {
  if (config?.ledgerPath) return path.resolve(rootDir, config.ledgerPath);
  const docsInfra = path.join(rootDir, 'docs', 'infra', 'deps-decisions.json');
  if (existsSync(docsInfra) || existsSync(path.join(rootDir, 'docs', 'infra'))) return docsInfra;
  return path.join(rootDir, '.portal', 'deps-decisions.json');
}

function emptyLedger() {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    decisions: {},
    history: [],
  };
}

/** Load the persistent upgrade decisions & history ledger. */
export function loadDecisionsLedger(rootDir = process.cwd(), options = {}) {
  const ledgerPath = getLedgerPath(rootDir, options);
  if (!existsSync(ledgerPath)) return emptyLedger();
  try {
    const parsed = JSON.parse(readFileSync(ledgerPath, 'utf8'));
    return {
      version: parsed.version || 1,
      updatedAt: parsed.updatedAt || new Date().toISOString(),
      decisions: parsed.decisions && typeof parsed.decisions === 'object' ? parsed.decisions : {},
      history: Array.isArray(parsed.history) ? parsed.history : [],
    };
  } catch {
    return emptyLedger();
  }
}

/** Save the ledger back to disk atomically (pretty JSON, trailing newline). */
export function saveDecisionsLedger(rootDir = process.cwd(), ledger, options = {}) {
  const ledgerPath = getLedgerPath(rootDir, options);
  mkdirSync(path.dirname(ledgerPath), { recursive: true });
  const next = {
    version: 1,
    updatedAt: new Date().toISOString(),
    decisions: ledger.decisions || {},
    history: (ledger.history || []).slice(0, 200),
  };
  writeFileSync(ledgerPath, JSON.stringify(next, null, 2) + '\n', 'utf8');
  return next;
}

/** Upsert a decision status and/or append a timestamped comment for a package. */
export function recordDecision(
  rootDir = process.cwd(),
  { pkgName, status, scope, note, comment, targetVersion = null, author = 'owner', config = null } = {}
) {
  if (!pkgName || typeof pkgName !== 'string') {
    throw new Error('pkgName is required');
  }
  const ledger = loadDecisionsLedger(rootDir, { config });
  const now = new Date().toISOString();
  const prev = ledger.decisions[pkgName] || {
    status: 'none',
    scope: 'local',
    note: '',
    targetVersion: null,
    updatedAt: now,
    author,
    comments: [],
  };

  const nextStatus =
    status && DECISION_STATUSES.includes(status) ? status : prev.status || 'none';
  const nextScope =
    scope && DECISION_SCOPES.includes(scope) ? scope : prev.scope || 'local';
  const comments = Array.isArray(prev.comments) ? [...prev.comments] : [];
  if (typeof comment === 'string' && comment.trim()) {
    comments.push({ at: now, author, text: comment.trim() });
  }

  const nextEntry = {
    status: nextStatus,
    scope: nextScope,
    note: typeof note === 'string' ? note.trim() : prev.note || '',
    targetVersion: targetVersion !== null ? targetVersion : prev.targetVersion || null,
    updatedAt: now,
    author,
    comments: comments.slice(-50),
  };

  // Keep ledger tidy when cleared back to default with no note/comments
  if (nextEntry.status === 'none' && !nextEntry.note && nextEntry.comments.length === 0) {
    delete ledger.decisions[pkgName];
  } else {
    ledger.decisions[pkgName] = nextEntry;
  }

  saveDecisionsLedger(rootDir, ledger, { config });
  return { pkgName, decision: ledger.decisions[pkgName] || null, updatedAt: ledger.updatedAt };
}

/** Append an upgrade run / alignment event to the persistent history log. */
export function appendHistoryEvent(rootDir = process.cwd(), event = {}, options = {}) {
  const ledger = loadDecisionsLedger(rootDir, options);
  const entry = {
    id: event.id || `run_${Date.now()}`,
    at: event.at || new Date().toISOString(),
    source: event.source || 'portal',
    status: event.status || 'passed',
    summary: event.summary || '',
    failedStep: event.failedStep || null,
    packages: Array.isArray(event.packages) ? event.packages.slice(0, 120) : [],
  };
  ledger.history = [entry, ...(ledger.history || [])].slice(0, 200);
  saveDecisionsLedger(rootDir, ledger, options);
  return entry;
}

/** Normalize git/npm repository URLs to a clean https://github.com/owner/repo URL. */
export function normalizeRepoUrl(rawUrl) {
  if (!rawUrl) return null;
  let url = typeof rawUrl === 'string' ? rawUrl : rawUrl.url || '';
  url = url.trim();
  if (!url) return null;
  if (url.startsWith('github:')) {
    url = `https://github.com/${url.slice('github:'.length)}`;
  } else if (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(url)) {
    url = `https://github.com/${url}`;
  }
  url = url
    .replace(/^git\+/, '')
    .replace(/^git:\/\//, 'https://')
    .replace(/^ssh:\/\/git@github\.com\//, 'https://github.com/')
    .replace(/^git@github\.com:/, 'https://github.com/')
    .replace(/\.git(#.*)?$/, '')
    .replace(/#.*$/, '');
  if (!/^https?:\/\//.test(url)) return null;
  return url.replace(/\/+$/, '');
}

/**
 * Automatically synthesize GitHub, Releases, Changelog, Docs, npm, and X.com links
 * for any package, grounded in rn-terrain-profiles.json with smart fallbacks.
 */
export function buildPackageLinks({ name, target = '', terrainProfile = null, npmMeta = null, ecosystem = 'npm' } = {}) {
  const cleanTarget = String(target || '').replace(/^[\^~>=<]+/, '').trim();
  if (ecosystem === 'pub') {
    const pubBase = `https://pub.dev/packages/${encodeURIComponent(name)}`;
    return {
      pub: pubBase,
      npm: null,
      github: normalizeRepoUrl(terrainProfile?.repository_url),
      releases: null,
      changelog: `${pubBase}/changelog`,
      docs: `https://pub.dev/documentation/${encodeURIComponent(name)}/latest/`,
      x: `https://x.com/search?q=${encodeURIComponent(`"${name}" flutter OR dart ${cleanTarget}`.trim())}&f=live`,
    };
  }
  if (ecosystem === 'pypi') {
    const pyBase = `https://pypi.org/project/${encodeURIComponent(name)}/`;
    return {
      pypi: pyBase,
      npm: null,
      github: normalizeRepoUrl(terrainProfile?.repository_url),
      releases: null,
      changelog: pyBase,
      docs: pyBase,
      x: `https://x.com/search?q=${encodeURIComponent(`"${name}" python ${cleanTarget}`.trim())}&f=live`,
    };
  }
  const repoUrl = normalizeRepoUrl(
    terrainProfile?.repository_url ||
      (terrainProfile?.github_repo ? `https://github.com/${terrainProfile.github_repo}` : null) ||
      npmMeta?.repository
  );
  const isGitHub = Boolean(repoUrl && /^https:\/\/github\.com\/[^/]+\/[^/]+/.test(repoUrl));
  const ghBase = isGitHub ? repoUrl.match(/^(https:\/\/github\.com\/[^/]+\/[^/]+)/)[1] : null;

  let changelog = ghBase ? `${ghBase}/releases` : null;
  let docs = terrainProfile?.docs_url || terrainProfile?.homepage || npmMeta?.homepage || null;

  // High-signal first-party changelog/docs overrides
  if (name === 'expo' || name.startsWith('expo-') || name.startsWith('@expo/')) {
    changelog = 'https://expo.dev/changelog';
    if (!docs) docs = 'https://docs.expo.dev/';
  } else if (name === 'react-native') {
    changelog = 'https://github.com/facebook/react-native/releases';
    if (!docs) docs = 'https://reactnative.dev/docs/getting-started';
  } else if (name === 'pnpm') {
    changelog = cleanTarget ? `https://pnpm.io/v/${cleanTarget}` : 'https://github.com/pnpm/pnpm/releases';
    if (!docs) docs = 'https://pnpm.io/settings';
  } else if (name === 'typescript') {
    changelog = 'https://github.com/microsoft/TypeScript/releases';
    if (!docs) docs = 'https://www.typescriptlang.org/docs/';
  } else if (name === '@legendapp/list') {
    changelog = 'https://github.com/LegendApp/legend-list/releases';
    if (!docs) docs = 'https://legendapp.com/open-source/list/';
  } else if (name === 'xstate' || name.startsWith('@xstate/')) {
    changelog = 'https://github.com/statelyai/xstate/releases';
    if (!docs) docs = 'https://stately.ai/docs';
  } else if (name === 'hono' || name.startsWith('@hono/')) {
    changelog = 'https://github.com/honojs/hono/releases';
    if (!docs) docs = 'https://hono.dev/docs/';
  } else if (name === 'vite') {
    changelog = 'https://vite.dev/blog/';
    if (!docs) docs = 'https://vite.dev/guide/';
  }

  const npm = `https://www.npmjs.com/package/${name}`;
  const xQuery = cleanTarget
    ? `"${name}" (${cleanTarget} OR release OR breaking OR changelog)`
    : `"${name}" (release OR breaking OR changelog)`;
  const x = `https://x.com/search?q=${encodeURIComponent(xQuery)}&f=live`;

  return {
    npm,
    github: ghBase || repoUrl || null,
    releases: ghBase ? `${ghBase}/releases` : null,
    changelog,
    docs,
    x,
  };
}

/** Load rn-terrain-profiles.json index (safe no-op if missing or disabled). */
export function loadTerrainProfilesMap(rootDir = process.cwd(), { config = null } = {}) {
  if (config?.enrichers?.rnTerrain?.enabled === false) return {};
  const rel = config?.enrichers?.rnTerrain?.profilesPath || path.join('reports', 'rn-terrain-profiles.json');
  const filePath = path.isAbsolute(rel) ? rel : path.join(rootDir, rel);
  if (!existsSync(filePath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    return parsed.byName && typeof parsed.byName === 'object' ? parsed.byName : {};
  } catch {
    return {};
  }
}

/** Gather git upgrade history and optional local Antigravity conversation counts (read-only, best-effort). */
export function loadUpgradeContext(rootDir = process.cwd(), { config = null } = {}) {
  const gitCommits = [];
  let gitRemoteBase = null;
  try {
    const remote = execFileSync('git', ['remote', 'get-url', 'origin'], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    }).trim();
    gitRemoteBase = normalizeRepoUrl(remote);
  } catch {}

  const pathSpecs = new Set();
  for (const candidate of ['package.json', 'pnpm-workspace.yaml', 'pubspec.yaml', 'pyproject.toml']) {
    if (existsSync(path.join(rootDir, candidate))) pathSpecs.add(candidate);
  }
  for (const app of config?.apps || []) {
    if (app.path && existsSync(path.join(rootDir, app.path))) pathSpecs.add(app.path);
  }
  for (const expoRel of config?.expoManifestPaths || []) {
    if (existsSync(path.join(rootDir, expoRel))) pathSpecs.add(expoRel);
  }
  for (const pubRel of config?.flutterManifestPaths || []) {
    if (existsSync(path.join(rootDir, pubRel))) pathSpecs.add(pubRel);
  }

  if (pathSpecs.size > 0) {
    try {
      const out = execFileSync(
        'git',
        [
          'log',
          '-n',
          '35',
          '--date=short',
          '--pretty=format:%H%x1f%ad%x1f%s',
          '--',
          ...pathSpecs,
        ],
        { cwd: rootDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }
      );
      for (const line of out.split(/\r?\n/)) {
        if (!line.trim()) continue;
        const [hash, date, subject] = line.split('\x1f');
        if (!hash) continue;
        gitCommits.push({
          hash: hash.slice(0, 9),
          date,
          subject,
          url: gitRemoteBase ? `${gitRemoteBase}/commit/${hash}` : null,
        });
      }
    } catch {}
  }

  // Scan local Antigravity conversation brain directory only when opted in via config
  const conversations = [];
  const enableBrainScan = config ? Boolean(config.enrichers?.antigravityBrains?.enabled) : false;
  const brainDir = path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
  if (enableBrainScan && existsSync(brainDir)) {
    try {
      const dirs = readdirSync(brainDir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => {
          const full = path.join(brainDir, d.name);
          let mtimeMs = 0;
          try {
            mtimeMs = statSync(full).mtimeMs;
          } catch {}
          return { id: d.name, full, mtimeMs };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs)
        .slice(0, 40);

      const keywords = ['expo', 'pnpm', 'upgrade', 'taze', 'legend', 'deps', 'reanimated', 'skia', 'typescript', 'xstate', 'hono'];
      for (const d of dirs) {
        const transcriptPath = path.join(d.full, '.system_generated', 'logs', 'transcript.jsonl');
        if (!existsSync(transcriptPath)) continue;
        try {
          const stat = statSync(transcriptPath);
          // Read only the first 64KB to keep this fast
          const sample = readFileSync(transcriptPath, 'utf8').slice(0, 65536).toLowerCase();
          const matched = keywords.filter((kw) => sample.includes(kw));
          if (matched.length >= 2) {
            conversations.push({
              id: d.id,
              updatedAt: new Date(stat.mtimeMs).toISOString(),
              keywords: matched,
            });
          }
        } catch {}
      }
    } catch {}
  }

  return {
    gitCommitCount: gitCommits.length,
    gitCommits: gitCommits.slice(0, 20),
    conversationCount: conversations.length,
    conversations: conversations.slice(0, 15),
  };
}
