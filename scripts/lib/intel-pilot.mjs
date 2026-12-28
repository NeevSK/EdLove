/**
 * scripts/lib/intel-pilot.mjs
 *
 * Backend helper for the Sovereign Portal "Code Intel" pilot tab (#intel).
 * Integrates two complementary auto-ingested intelligence engines alongside
 * the repo's existing human-intent layer (AGENTS.md, LikeC4, deps ledger):
 *   1. GitNexus (local Tree-sitter AST knowledge graph in .gitnexus/, --index-only)
 *   2. DeepWiki (official free remote MCP at https://mcp.deepwiki.com/mcp for public GitHub repos)
 */

import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const GITNEXUS_VERSION = '1.6.12';
export const DEEPWIKI_MCP_URL = 'https://mcp.deepwiki.com/mcp';
const ALLOWED_DEEPWIKI_TOOLS = new Set([
  'read_wiki_structure',
  'read_wiki_contents',
  'ask_wiki_question',
]);
const ALLOWED_GITNEXUS_QUERY_MODES = new Set(['query', 'context', 'impact', 'cypher', 'status']);

function getDirSizeBytes(dirPath) {
  let total = 0;
  try {
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        total += getDirSizeBytes(full);
      } else if (entry.isFile()) {
        total += fs.statSync(full).size;
      }
    }
  } catch {
    return 0;
  }
  return total;
}

export function detectGitHubRepoSlug(rootDir) {
  try {
    const raw = execSync('git remote get-url origin', {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const match = raw.match(/github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/i);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

export function getGitNexusStatus(rootDir) {
  const indexDir = path.join(rootDir, '.gitnexus');
  const exists = fs.existsSync(indexDir);
  if (!exists) {
    return {
      indexed: false,
      indexDir: '.gitnexus',
      sizeBytes: 0,
      files: [],
      meta: null,
      version: GITNEXUS_VERSION,
      safeFlags: '--index-only',
    };
  }

  let files = [];
  let meta = null;
  try {
    files = fs.readdirSync(indexDir);
    const metaPath = path.join(indexDir, 'meta.json');
    if (fs.existsSync(metaPath)) {
      const raw = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      // Project only compact summary fields (full meta.json is ~1 MB with hash lists).
      meta = {
        repoPath: raw.repoPath || null,
        branch: raw.branch || null,
        lastCommit: raw.lastCommit ? String(raw.lastCommit).slice(0, 12) : null,
        indexedAt: raw.indexedAt || null,
        cliVersion: raw.runnerIdentity?.cliVersion || GITNEXUS_VERSION,
        contentRetention: raw.contentRetention || null,
        graphStatus: raw.capabilities?.graph?.status || null,
        ftsStatus: raw.capabilities?.fts?.status || null,
        vectorStatus: raw.capabilities?.vectorSearch?.status || null,
        files: raw.stats?.files ?? null,
        nodes: raw.stats?.nodes ?? null,
        edges: raw.stats?.edges ?? null,
        communities: raw.stats?.communities ?? null,
        processes: raw.stats?.processes ?? null,
        embeddings: raw.stats?.embeddings ?? null,
      };
    }
  } catch {
    meta = null;
  }

  return {
    indexed: Boolean(meta) || files.length > 0,
    indexDir: '.gitnexus',
    sizeBytes: getDirSizeBytes(indexDir),
    files,
    meta,
    version: GITNEXUS_VERSION,
    safeFlags: '--index-only',
  };
}

function findFirstC4RelPath(rootDir) {
  const docsDir = path.join(rootDir, 'docs');
  const walk = (dir, depth = 0) => {
    if (depth > 5 || !fs.existsSync(dir)) return null;
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (['node_modules', '.git', 'archives', 'dist', 'build', '.cache'].includes(entry.name)) continue;
          const hit = walk(full, depth + 1);
          if (hit) return hit;
        } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.c4')) {
          return path.relative(rootDir, full).replace(/\\/g, '/');
        }
      }
    } catch {}
    return null;
  };
  return walk(docsDir);
}

export function getExistingIntentLayer(rootDir) {
  const c4Rel = findFirstC4RelPath(rootDir);
  const checks = [
    { label: 'AGENTS.md guardrails', path: 'AGENTS.md' },
    { label: 'LikeC4 architecture model', path: c4Rel || 'docs/architecture/model' },
    { label: 'Dependency decisions ledger', path: 'docs/infra/deps-decisions.json' },
    { label: 'Infra topology registry', path: 'docs/infra/index.yaml' },
    { label: 'Platform MCP codegraph', path: 'packages/platform-mcp/package.json' },
  ];
  return checks.map((c) => {
    const abs = path.join(rootDir, c.path);
    const exists = c.label === 'LikeC4 architecture model' ? Boolean(c4Rel) : fs.existsSync(abs);
    let updatedAt = null;
    if (exists) {
      try {
        updatedAt = fs.statSync(abs).mtime.toISOString();
      } catch {
        updatedAt = null;
      }
    }
    return { ...c, exists, updatedAt };
  });
}

export function getIntelPilotOverview(rootDir) {
  const repoSlug = detectGitHubRepoSlug(rootDir) || null;
  return {
    repoSlug,
    deepwiki: {
      mcpUrl: DEEPWIKI_MCP_URL,
      repoUrl: repoSlug ? `https://deepwiki.com/${repoSlug}` : null,
      suggestedDemos: ['abhigyanpatwari/GitNexus', 'likec4/likec4'],
    },
    gitnexus: getGitNexusStatus(rootDir),
    intentLayer: getExistingIntentLayer(rootDir),
    generatedAt: new Date().toISOString(),
  };
}

function resolvePnpmCommand() {
  if (process.platform !== 'win32') return { cmd: 'pnpm', shell: false };
  const miseCandidates = [
    path.join(process.env.LOCALAPPDATA || '', 'mise', 'shims', 'pnpm.exe'),
  ];
  for (const candidate of miseCandidates) {
    if (candidate && fs.existsSync(candidate)) {
      return { cmd: candidate, shell: false };
    }
  }
  return { cmd: 'pnpm', shell: false };
}

function buildGitNexusCommand(subArgs) {
  const { cmd, shell } = resolvePnpmCommand();
  const args = [
    '--allow-build=@ladybugdb/core',
    '--allow-build=gitnexus',
    '--allow-build=tree-sitter',
    'dlx',
    `gitnexus@${GITNEXUS_VERSION}`,
    ...subArgs,
  ];
  return { cmd, args, shell };
}

export function runGitNexusAnalyze({ rootDir, onProgress = () => {} }) {
  return new Promise((resolve, reject) => {
    const { cmd, args, shell } = buildGitNexusCommand(['analyze', '--index-only', '--skip-fts']);
    onProgress({ step: 'GitNexus analyze (--index-only)', status: 'running', log: `> ${cmd} ${args.join(' ')}\n` });

    const child = spawn(cmd, args, { cwd: rootDir, shell, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];
    const onData = (buf) => {
      const text = buf.toString('utf8');
      chunks.push(text);
      onProgress({ log: text });
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (err) => {
      reject(err);
    });
    child.on('close', (code) => {
      const ok = code === 0;
      onProgress({ step: 'GitNexus analyze (--index-only)', status: ok ? 'passed' : 'failed', log: `\n[exit ${code}]\n` });
      resolve({ ok, code, output: chunks.join(''), status: getGitNexusStatus(rootDir) });
    });
  });
}

export function runGitNexusQuery({ rootDir, mode, query, extraArgs = [] }) {
  const cleanMode = String(mode || '').trim();
  if (!ALLOWED_GITNEXUS_QUERY_MODES.has(cleanMode)) {
    return Promise.reject(new Error(`Unsupported GitNexus mode: ${cleanMode}`));
  }
  const cleanQuery = String(query || '').trim();
  if (cleanMode !== 'status' && !cleanQuery && extraArgs.length === 0) {
    return Promise.reject(new Error('Query input is required for this mode.'));
  }

  return new Promise((resolve, reject) => {
    const subArgs = cleanMode === 'status'
      ? ['status']
      : cleanQuery
        ? [cleanMode, cleanQuery, ...extraArgs]
        : [cleanMode, ...extraArgs];
    const { cmd, args, shell } = buildGitNexusCommand(subArgs);
    const child = spawn(cmd, args, { cwd: rootDir, shell, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      reject(new Error('GitNexus query timed out after 90s.'));
    }, 90_000);

    child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        ok: code === 0,
        code,
        mode: cleanMode,
        query: cleanQuery,
        output: stdout.trim() || stderr.trim(),
        stderr: stderr.trim(),
      });
    });
  });
}

function sanitizeCypherLiteral(raw) {
  return String(raw || '').replace(/[^A-Za-z0-9_./:-]/g, '').slice(0, 120);
}

function extractJsonPayload(raw) {
  const text = String(raw || '');
  const start = text.indexOf('{');
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function parseMarkdownTable(markdown) {
  const lines = String(markdown || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('|') && l.endsWith('|'));
  if (lines.length < 3) return [];
  const splitRow = (line) =>
    line
      .slice(1, -1)
      .split('|')
      .map((cell) => cell.trim());
  const headers = splitRow(lines[0]);
  return lines.slice(2).map((line) => {
    const cells = splitRow(line);
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = cells[idx] ?? '';
    });
    return obj;
  });
}

async function runCypherRows(rootDir, query) {
  const res = await runGitNexusQuery({ rootDir, mode: 'cypher', query });
  const json = extractJsonPayload(res.output);
  if (json?.error) {
    throw new Error(json.error);
  }
  if (!json?.markdown) {
    if (!res.ok) throw new Error(res.output || 'Cypher query failed.');
    return [];
  }
  return parseMarkdownTable(json.markdown);
}

export async function searchGitNexusSymbols({ rootDir, query }) {
  const clean = sanitizeCypherLiteral(query).toLowerCase();
  if (!clean) return { query: '', results: [] };
  const cypher = `MATCH (n:Function) WHERE lower(n.name) CONTAINS '${clean}' RETURN n.name AS name, n.filePath AS file, n.startLine AS line, 'Function' AS kind LIMIT 12`;
  const classCypher = `MATCH (n:Class) WHERE lower(n.name) CONTAINS '${clean}' RETURN n.name AS name, n.filePath AS file, n.startLine AS line, 'Class' AS kind LIMIT 6`;
  const methodCypher = `MATCH (n:Method) WHERE lower(n.name) CONTAINS '${clean}' RETURN n.name AS name, n.filePath AS file, n.startLine AS line, 'Method' AS kind LIMIT 6`;

  const [fns, classes, methods] = await Promise.all([
    runCypherRows(rootDir, cypher).catch(() => []),
    runCypherRows(rootDir, classCypher).catch(() => []),
    runCypherRows(rootDir, methodCypher).catch(() => []),
  ]);

  const results = [...fns, ...classes, ...methods].map((r) => ({
    name: r.name,
    file: r.file,
    line: Number(r.line) || 0,
    kind: r.kind || 'Symbol',
  }));
  return { query: clean, results: results.slice(0, 20) };
}

export async function exploreGitNexusSymbol({ rootDir, symbol, file, uid }) {
  const clean = String(symbol || '').trim();
  const cleanFile = String(file || '').trim();
  const cleanUid = String(uid || '').trim();
  if (!clean && !cleanUid) throw new Error('symbol or uid is required');

  const ctxExtra = cleanUid ? ['--uid', cleanUid] : cleanFile ? ['--file', cleanFile] : [];
  const impTarget = clean || cleanUid;
  const impExtra = cleanFile ? ['--file', cleanFile] : [];
  const [ctxRes, impRes] = await Promise.all([
    runGitNexusQuery({ rootDir, mode: 'context', query: cleanUid ? '' : clean, extraArgs: ctxExtra }),
    runGitNexusQuery({ rootDir, mode: 'impact', query: impTarget, extraArgs: impExtra }).catch(() => ({ output: '' })),
  ]);
  const context = extractJsonPayload(ctxRes.output) || { status: 'error', raw: ctxRes.output };
  const impact = extractJsonPayload(impRes.output) || null;
  return { symbol: clean || context?.symbol?.name || cleanUid, context, impact };
}

export async function browseGitNexusCatalog({ rootDir, kind, id }) {
  const cleanKind = String(kind || 'clusters').trim();
  const cleanId = sanitizeCypherLiteral(id);

  if (cleanKind === 'clusters') {
    const rows = await runCypherRows(
      rootDir,
      `MATCH (c:Community) RETURN c.id AS id, c.heuristicLabel AS label, c.symbolCount AS symbols, round(c.cohesion * 100, 1) AS cohesionPct ORDER BY c.symbolCount DESC LIMIT 20`
    );
    return { kind: 'clusters', items: rows };
  }
  if (cleanKind === 'cluster-members') {
    if (!cleanId) throw new Error('id is required for cluster-members');
    const rows = await runCypherRows(
      rootDir,
      `MATCH (n)-[r:CodeRelation]->(c:Community {id: '${cleanId}'}) WHERE r.type = 'MEMBER_OF' RETURN n.name AS name, n.filePath AS file, n.startLine AS line LIMIT 30`
    );
    return { kind: 'cluster-members', id: cleanId, items: rows };
  }
  if (cleanKind === 'flows') {
    const rows = await runCypherRows(
      rootDir,
      `MATCH (p:Process) RETURN p.id AS id, p.heuristicLabel AS label, p.stepCount AS steps, p.processType AS type ORDER BY p.stepCount DESC LIMIT 20`
    );
    return { kind: 'flows', items: rows };
  }
  if (cleanKind === 'flow-steps') {
    if (!cleanId) throw new Error('id is required for flow-steps');
    const rows = await runCypherRows(
      rootDir,
      `MATCH (n)-[r:CodeRelation]->(p:Process {id: '${cleanId}'}) WHERE r.type = 'STEP_IN_PROCESS' RETURN r.step AS step, n.name AS name, n.filePath AS file, n.startLine AS line ORDER BY r.step LIMIT 25`
    );
    return { kind: 'flow-steps', id: cleanId, items: rows };
  }
  if (cleanKind === 'routes') {
    const rows = await runCypherRows(
      rootDir,
      `MATCH (r:Route) RETURN r.name AS route, r.filePath AS file ORDER BY r.filePath LIMIT 40`
    );
    return { kind: 'routes', items: rows };
  }
  throw new Error(`Unsupported browse kind: ${cleanKind}`);
}

function parseMcpResponseText(rawText) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{')) {
    return JSON.parse(trimmed);
  }
  // Streamable HTTP SSE format: extract the last `data: {...}` JSON frame.
  const dataLines = trimmed
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trim())
    .filter((line) => line && line !== '[DONE]');
  if (!dataLines.length) {
    throw new Error(`Unexpected DeepWiki MCP response: ${trimmed.slice(0, 240)}`);
  }
  return JSON.parse(dataLines[dataLines.length - 1]);
}

export async function callDeepWikiMcp({ tool, args }) {
  if (!ALLOWED_DEEPWIKI_TOOLS.has(tool)) {
    throw new Error(`Tool not allowed: ${tool}`);
  }
  const repoName = String(args?.repoName || '').trim();
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repoName)) {
    throw new Error('Repository must be in owner/repo format (e.g. org/repo).');
  }

  const body = {
    jsonrpc: '2.0',
    id: Date.now(),
    method: 'tools/call',
    params: {
      name: tool,
      arguments: args,
    },
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const res = await fetch(DEEPWIKI_MCP_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const rawText = await res.text();
    if (!res.ok) {
      throw new Error(`DeepWiki MCP HTTP ${res.status}: ${rawText.slice(0, 240)}`);
    }
    const payload = parseMcpResponseText(rawText);
    if (payload?.error) {
      return { ok: false, isIndexed: false, text: payload.error.message || JSON.stringify(payload.error), repoName, tool };
    }
    const contentText = (payload?.result?.content || [])
      .filter((c) => c?.type === 'text')
      .map((c) => c.text)
      .join('\n\n')
      .trim();
    const isError = Boolean(payload?.result?.isError);
    const notIndexed = /Repository not found|Visit https:\/\/deepwiki\.com/i.test(contentText);
    return {
      ok: !isError,
      isIndexed: !notIndexed,
      text: contentText,
      repoName,
      tool,
      indexUrl: `https://deepwiki.com/${repoName}`,
    };
  } finally {
    clearTimeout(timer);
  }
}
