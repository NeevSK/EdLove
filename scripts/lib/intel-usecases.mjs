#!/usr/bin/env node
/**
 * scripts/lib/intel-usecases.mjs
 *
 * Unified, zero-regex real-tool engine for codebase engineering use cases.
 * Delegates strictly to real AST / compiler / graph tools already installed:
 *   - GitNexus 1.6.12 (polyglot Tree-sitter AST call graph, flows, blast radius)
 *   - fallow 3.57.0   (type-aware dead code, symbol impact, dependency sites, paths, hotspots, architecture, file inspect)
 *   - ast-grep 0.45.3 (Tree-sitter structural AST pattern matching)
 *   - aislop 0.23.0   (deterministic AI-slop gate across 12 languages)
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { exploreGitNexusSymbol, runGitNexusQuery } from './intel-pilot.mjs';

function resolveFallowBin(rootDir) {
  const winBin = path.join(rootDir, 'node_modules', '.bin', 'fallow.cmd');
  const posixBin = path.join(rootDir, 'node_modules', '.bin', 'fallow');
  const winExe = path.join(rootDir, 'node_modules', '@fallow-cli', 'win32-x64-msvc', 'fallow.exe');
  if (process.platform === 'win32') {
    if (fs.existsSync(winExe)) return { cmd: winExe, shell: false };
    // Scan .pnpm for the newest @fallow-cli+win32-x64-msvc binary so we avoid shell:true / DEP0190.
    try {
      const pnpmDir = path.join(rootDir, 'node_modules', '.pnpm');
      if (fs.existsSync(pnpmDir)) {
        const matches = fs
          .readdirSync(pnpmDir)
          .filter((entry) => entry.startsWith('@fallow-cli+win32-x64-msvc@'))
          .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
        for (const entry of matches) {
          const candidate = path.join(pnpmDir, entry, 'node_modules', '@fallow-cli', 'win32-x64-msvc', 'fallow.exe');
          if (fs.existsSync(candidate)) return { cmd: candidate, shell: false };
        }
      }
    } catch {
      // fall through
    }
    if (fs.existsSync(winBin)) return { cmd: winBin, shell: true };
  }
  return { cmd: fs.existsSync(posixBin) ? posixBin : 'fallow', shell: false };
}

function resolveAstGrepBin() {
  if (process.platform === 'win32') {
    const wingetPkgDir = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Packages');
    try {
      if (fs.existsSync(wingetPkgDir)) {
        for (const entry of fs.readdirSync(wingetPkgDir)) {
          if (entry.startsWith('ast-grep.ast-grep')) {
            const exe = path.join(wingetPkgDir, entry, 'ast-grep.exe');
            if (fs.existsSync(exe)) return { cmd: exe, shell: false };
          }
        }
      }
    } catch {
      // fall through
    }
  }
  return { cmd: 'ast-grep', shell: false };
}

function resolveAislopBin(rootDir) {
  const isWin = process.platform === 'win32';
  const misePnpm = isWin ? path.join(process.env.LOCALAPPDATA || '', 'mise', 'shims', 'pnpm.exe') : 'pnpm';
  if (isWin && fs.existsSync(misePnpm)) {
    return { cmd: misePnpm, prefix: ['exec', 'aislop'], shell: false };
  }
  const localBin = path.join(rootDir, 'node_modules', '.bin', isWin ? 'aislop.cmd' : 'aislop');
  if (fs.existsSync(localBin)) return { cmd: localBin, prefix: [], shell: isWin };
  return { cmd: 'pnpm', prefix: ['exec', 'aislop'], shell: false };
}

function runProcess({ cmd, args, cwd, shell = false, timeoutMs = 60_000 }) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, shell, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      reject(new Error(`Tool timed out after ${Math.round(timeoutMs / 1000)}s: ${cmd} ${args.join(' ')}`));
    }, timeoutMs);

    child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, code, stdout: stdout.trim(), stderr: stderr.trim() });
    });
  });
}

function parseJsonSafe(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    const startObj = text.indexOf('{');
    const startArr = text.indexOf('[');
    const start = startObj === -1 ? startArr : startArr === -1 ? startObj : Math.min(startObj, startArr);
    if (start === -1) return null;
    try {
      return JSON.parse(text.slice(start));
    } catch {
      return null;
    }
  }
}

export async function runFallowJson({ rootDir, args, timeoutMs = 60_000 }) {
  const { cmd, shell } = resolveFallowBin(rootDir);
  const fullArgs = [...args, '--format', 'json'];
  const res = await runProcess({ cmd, args: fullArgs, cwd: rootDir, shell, timeoutMs });
  const json = parseJsonSafe(res.stdout) || parseJsonSafe(res.stderr);
  return {
    tool: 'fallow',
    command: `fallow ${args.join(' ')}`,
    ok: res.ok || Boolean(json),
    code: res.code,
    data: json,
    raw: json ? null : (res.stdout || res.stderr).slice(0, 6000),
    stderr: res.stderr ? res.stderr.split(/\r?\n/).slice(-8).join('\n') : '',
  };
}

export async function runAstGrepSearch({ rootDir, pattern, lang = 'tsx', target = '.' }) {
  const cleanPattern = String(pattern || '').trim();
  if (!cleanPattern) throw new Error('pattern is required for ast-grep search.');
  const allowedLangs = new Set(['ts', 'tsx', 'js', 'jsx', 'py', 'rs', 'kt', 'dart', 'json', 'css', 'html']);
  const cleanLang = allowedLangs.has(lang) ? lang : 'tsx';
  const safeTarget = String(target || '.').replace(/\.\./g, '').trim() || '.';
  const absTarget = path.resolve(rootDir, safeTarget);
  if (!absTarget.startsWith(path.resolve(rootDir))) {
    throw new Error('Target path must stay within repository root.');
  }

  const { cmd, shell } = resolveAstGrepBin();
  const res = await runProcess({
    cmd,
    args: ['run', '--lang', cleanLang, '--pattern', cleanPattern, '--json=compact', safeTarget],
    cwd: rootDir,
    shell,
    timeoutMs: 30_000,
  });
  const parsed = parseJsonSafe(res.stdout);
  const matches = Array.isArray(parsed)
    ? parsed.slice(0, 60).map((m) => ({
        file: String(m.file || '').replace(/\\/g, '/'),
        line: (m.range?.start?.line ?? 0) + 1,
        col: (m.range?.start?.column ?? 0) + 1,
        text: String(m.text || m.lines || '').trim().slice(0, 180),
      }))
    : [];
  const totalCount = Array.isArray(parsed) ? parsed.length : 0;

  return {
    tool: 'ast-grep',
    command: `ast-grep run --lang ${cleanLang} --pattern '${cleanPattern}' ${safeTarget}`,
    ok: res.ok || Array.isArray(parsed),
    totalCount,
    truncated: totalCount > matches.length,
    matches,
    error: !Array.isArray(parsed) && !res.ok ? (res.stderr || res.stdout).slice(0, 800) : null,
  };
}

export async function runAislopScan({ rootDir }) {
  const { cmd, prefix, shell } = resolveAislopBin(rootDir);
  const res = await runProcess({
    cmd,
    args: [...prefix, 'scan', '--changes'],
    cwd: rootDir,
    shell,
    timeoutMs: 60_000,
  });
  return {
    tool: 'aislop',
    command: 'aislop scan --changes',
    ok: res.ok,
    code: res.code,
    output: (res.stdout || res.stderr).slice(0, 8000),
  };
}

export async function runUseCase({ rootDir, useCase, params = {} }) {
  const key = String(useCase || '').trim();

  switch (key) {
    case 'before_edit': {
      const symbol = String(params.symbol || '').trim();
      const file = String(params.file || '').trim();
      if (!symbol && !file) throw new Error('symbol or file is required.');
      const gn = symbol
        ? await exploreGitNexusSymbol({ rootDir, symbol, file }).catch((e) => ({ error: e.message }))
        : null;
      const targetFile = file || gn?.context?.symbol?.filePath || '';
      const fallow = targetFile
        ? await runFallowJson({ rootDir, args: ['inspect', '--file', targetFile] }).catch((e) => ({ error: e.message }))
        : null;
      return { useCase: key, engines: ['GitNexus', 'fallow'], symbol, file: targetFile, gitnexus: gn, fallow };
    }

    case 'before_delete': {
      const symbol = String(params.symbol || '').trim();
      const file = String(params.file || '').trim();
      if (!symbol) throw new Error('symbol is required.');
      const gn = await exploreGitNexusSymbol({ rootDir, symbol, file }).catch((e) => ({ error: e.message }));
      const targetFile = file || gn?.context?.symbol?.filePath || '';
      const traceArg = targetFile ? `${targetFile}:${symbol}` : '';
      const fallowTrace = traceArg
        ? await runFallowJson({ rootDir, args: ['dead-code', '--trace', traceArg] }).catch((e) => ({ error: e.message }))
        : null;
      return { useCase: key, engines: ['GitNexus', 'fallow'], symbol, file: targetFile, gitnexus: gn, fallow: fallowTrace };
    }

    case 'migrate_package': {
      const pkg = String(params.packageName || params.pkg || '').trim();
      if (!pkg) throw new Error('packageName is required (e.g. zod, react-native-reanimated).');
      const res = await runFallowJson({ rootDir, args: ['trace', '--dependency', pkg, '--sites'] });
      const data = res.data || {};
      const importedBy = Array.isArray(data.imported_by) ? data.imported_by : [];
      const sites = Array.isArray(data.sites) ? data.sites : [];
      return {
        useCase: key,
        engines: ['fallow'],
        packageName: pkg,
        command: res.command,
        ok: res.ok,
        importerCount: importedBy.length,
        importedBy: importedBy.slice(0, 80),
        sitesCount: sites.length,
        sites: sites.slice(0, 80),
        raw: res.raw,
        stderr: res.stderr,
      };
    }

    case 'trace_path': {
      const from = String(params.from || '').trim();
      const to = String(params.to || '').trim();
      if (!from || !to) throw new Error('Both "from" and "to" file paths are required.');
      const res = await runFallowJson({ rootDir, args: ['trace', '--path', from, to] });
      return { useCase: key, engines: ['fallow'], from, to, ...res };
    }

    case 'find_pattern': {
      const res = await runAstGrepSearch({
        rootDir,
        pattern: params.pattern,
        lang: params.lang || 'tsx',
        target: params.target || '.',
      });
      return { useCase: key, engines: ['ast-grep'], ...res };
    }

    case 'health_hotspots': {
      const res = await runFallowJson({ rootDir, args: ['health', '--hotspots', '--targets'] });
      return { useCase: key, engines: ['fallow'], ...res };
    }

    case 'architecture_cycles': {
      const res = await runFallowJson({ rootDir, args: ['architecture'] });
      return { useCase: key, engines: ['fallow'], ...res };
    }

    case 'ai_slop_scan': {
      const res = await runAislopScan({ rootDir });
      return { useCase: key, engines: ['aislop'], ...res };
    }

    case 'gitnexus_status': {
      const res = await runGitNexusQuery({ rootDir, mode: 'status', query: '' });
      return { useCase: key, engines: ['GitNexus'], ...res };
    }

    default:
      throw new Error(
        `Unknown useCase "${key}". Supported: before_edit, before_delete, migrate_package, trace_path, find_pattern, health_hotspots, architecture_cycles, ai_slop_scan.`
      );
  }
}

export const USE_CASE_CATALOG = [
  {
    id: 'before_edit',
    title: 'Before editing a symbol',
    engines: 'GitNexus + fallow',
    replaces: 'git grep simulate-impact.mjs',
    description: 'Exact AST callers/callees, risk score, impact closure, and security taint hints for one symbol/file.',
  },
  {
    id: 'before_delete',
    title: 'Before deleting an export',
    engines: 'GitNexus + fallow',
    replaces: 'git grep trace-deletion-impact.mjs',
    description: 'Verifies exact upstream consumers via AST graph and fallow dead-code --trace before deleting anything.',
  },
  {
    id: 'migrate_package',
    title: 'Before upgrading / migrating a package',
    engines: 'fallow trace --dependency',
    replaces: 'Manual grep / guesswork',
    description: 'Lists every real importer and import site of an npm package across the monorepo.',
  },
  {
    id: 'find_pattern',
    title: 'Find banned / structural code patterns',
    engines: 'ast-grep (Tree-sitter)',
    replaces: 'Brittle regex rg hacks',
    description: 'True AST pattern matching — e.g. Alert.alert($$$), React.forwardRef($$$), runOnJS($$$).',
  },
  {
    id: 'trace_path',
    title: 'How does file A reach file B?',
    engines: 'fallow trace --path',
    replaces: 'Stale regex codegraph.mjs',
    description: 'Finds real import chains connecting any two files across packages and apps.',
  },
  {
    id: 'health_hotspots',
    title: 'Complexity hotspots & refactor targets',
    engines: 'fallow health',
    replaces: 'Guesswork / stale audits',
    description: 'Surfaces real high-churn, high-complexity files ranked for refactoring.',
  },
  {
    id: 'architecture_cycles',
    title: 'Import cycles & boundary health',
    engines: 'fallow architecture',
    replaces: 'Stale regex code-erd.mjs',
    description: 'Live cycle detection and architectural boundary checks.',
  },
  {
    id: 'ai_slop_scan',
    title: 'Scan changed files for AI slop',
    engines: 'aislop',
    replaces: 'Manual review only',
    description: 'Deterministic check for narrative comments, swallowed errors, as-any casts, and dead code.',
  },
];
