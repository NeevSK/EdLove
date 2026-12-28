/**
 * scripts/lib/intel-unified-search.mjs
 *
 * Atomic Unified Search brick: queries 3 real sources in parallel with zero stale cache:
 *   1. Live code symbols (.gitnexus/lbug via searchGitNexusSymbols)
 *   2. LikeC4 architecture models (*.c4 files under docs/ via rg)
 *   3. Local docs & ADRs (README.md, docs/, AGENTS.md via rg)
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { searchGitNexusSymbols } from './intel-pilot.mjs';

function runRgLines({ cwd, args, timeoutMs = 10_000 }) {
  return new Promise((resolve) => {
    const child = spawn('rg', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      resolve([]);
    }, timeoutMs);
    child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
    child.on('error', () => {
      clearTimeout(timer);
      resolve([]);
    });
    child.on('close', () => {
      clearTimeout(timer);
      resolve(stdout.split(/\r?\n/).filter(Boolean));
    });
  });
}

function parseRgMatch(line, rootDir) {
  const idx1 = line.indexOf(':');
  if (idx1 === -1) return null;
  const idx2 = line.indexOf(':', idx1 + 1);
  if (idx2 === -1) return null;
  const rawFile = line.slice(0, idx1);
  const lineNo = Number(line.slice(idx1 + 1, idx2)) || 0;
  const snippet = line.slice(idx2 + 1).trim().slice(0, 180);
  const rel = path.isAbsolute(rawFile)
    ? path.relative(rootDir, rawFile).replace(/\\/g, '/')
    : rawFile.replace(/\\/g, '/');
  return { file: rel, line: lineNo, snippet };
}

function findC4Files(dir, maxDepth = 5, depth = 0) {
  if (depth > maxDepth || !fs.existsSync(dir)) return [];
  const found = [];
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (['node_modules', '.git', 'archives', 'dist', 'build', '.cache'].includes(entry.name)) continue;
        found.push(...findC4Files(path.join(dir, entry.name), maxDepth, depth + 1));
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.c4')) {
        found.push(path.join(dir, entry.name));
      }
    }
  } catch {}
  return found;
}

export async function runUnifiedSearch({ rootDir, query }) {
  const q = String(query || '').trim();
  if (!q) {
    return { query: '', symbols: [], likec4: [], docs: [] };
  }

  const hasGitNexusIndex = fs.existsSync(path.join(rootDir, '.gitnexus', 'lbug'));
  const c4Paths = findC4Files(path.join(rootDir, 'docs'));
  const docsTargets = ['README.md', 'docs', 'AGENTS.md'].filter((t) => fs.existsSync(path.join(rootDir, t)));

  const [symRes, c4Lines, docLines] = await Promise.all([
    hasGitNexusIndex
      ? searchGitNexusSymbols({ rootDir, query: q }).catch(() => ({ results: [] }))
      : Promise.resolve({ results: [] }),
    c4Paths.length
      ? runRgLines({ cwd: rootDir, args: ['--no-heading', '--line-number', '-i', '-F', q, ...c4Paths] })
      : Promise.resolve([]),
    docsTargets.length
      ? runRgLines({
          cwd: rootDir,
          args: [
            '--no-heading', '--line-number', '-i', '-F',
            '--glob', '*.md',
            '--glob', '!**/archives/**',
            '--max-count', '2',
            q,
            ...docsTargets,
          ],
        })
      : Promise.resolve([]),
  ]);

  const likec4 = c4Lines
    .slice(0, 15)
    .map((l) => parseRgMatch(l, rootDir))
    .filter(Boolean);

  const docs = docLines
    .slice(0, 20)
    .map((l) => parseRgMatch(l, rootDir))
    .filter(Boolean);

  return {
    query: q,
    symbols: (symRes.results || []).slice(0, 15),
    likec4,
    docs,
  };
}
