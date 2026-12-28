/**
 * scripts/lib/intel-anatomy.mjs
 *
 * Real-AST Rooted File Anatomy & Topological Layer Explorer (replaces regex code-erd.mjs).
 * Uses the native Rust Oxc AST parser (oxc-parser) — zero regex, sub-millisecond per file,
 * always reads live disk files — to:
 *   1. Crawl transitive internal imports from any target file or directory.
 *   2. Extract each file's real anatomy: functions (+ params), classes, interfaces, types, constants.
 *   3. Compute topological layer depth from Bedrock leaves (out-degree 0 -> Layer 0 -> Top).
 */

import fs from 'node:fs';
import path from 'node:path';
import { buildWorkspaceMap, loadOxcParserAny, resolveAnyJsImport } from './intel-dag.mjs';
import { buildPythonAnatomy, collectPythonFiles } from './intel-py-ast.mjs';

const EXTS = ['.ts', '.tsx', '.mts', '.mjs', '.js', '.jsx'];

function buildLineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

function offsetToLine(lineStarts, offset) {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  return hi + 1;
}

function paramName(p) {
  if (!p) return '?';
  if (p.type === 'Identifier') return p.name;
  if (p.type === 'AssignmentPattern') return paramName(p.left);
  if (p.type === 'RestElement') return `...${paramName(p.argument)}`;
  if (p.type === 'ObjectPattern') return '{…}';
  if (p.type === 'ArrayPattern') return '[…]';
  return '?';
}

function resolveWorkspaceImport(rootDir, specifier, sourceRel) {
  const candidates = [];
  if (specifier.startsWith('@repo/')) {
    const rest = specifier.slice('@repo/'.length);
    const slashIdx = rest.indexOf('/');
    const pkgName = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
    const subPath = slashIdx === -1 ? '' : rest.slice(slashIdx + 1);
    candidates.push(path.join(rootDir, 'packages', pkgName, 'src', subPath));
  } else if (specifier.startsWith('.')) {
    candidates.push(path.resolve(path.dirname(path.join(rootDir, sourceRel)), specifier));
  } else {
    return null;
  }

  const rootResolved = path.resolve(rootDir);
  for (const base of candidates) {
    for (const p of [base, ...EXTS.map((e) => base + e), ...INDEX_EXTS.map((e) => base + e)]) {
      try {
        if (fs.existsSync(p) && fs.statSync(p).isFile()) {
          const resolved = path.resolve(p);
          if (resolved.startsWith(rootResolved)) {
            return path.relative(rootResolved, resolved).replace(/\\/g, '/');
          }
        }
      } catch {
        // continue
      }
    }
  }
  return null;
}

function parseFileAst(rootDir, relPath, oxc, wsMap) {
  const absPath = path.join(rootDir, relPath);
  if (!fs.existsSync(absPath)) return null;
  let sourceText;
  try {
    sourceText = fs.readFileSync(absPath, 'utf8');
  } catch {
    return null;
  }

  const lineStarts = buildLineStarts(sourceText);
  const parsed = oxc.parseSync(path.basename(relPath), sourceText);
  const body = parsed?.program?.body || [];

  const functions = [];
  const classes = [];
  const interfaces = [];
  const types = [];
  const constants = [];
  const imports = [];

  const visitDecl = (decl, isExported) => {
    if (!decl) return;
    const line = offsetToLine(lineStarts, decl.start || 0);

    if (decl.type === 'FunctionDeclaration' && decl.id?.name) {
      functions.push({
        name: decl.id.name,
        isExported,
        params: (decl.params || []).map(paramName).join(', '),
        line,
      });
    } else if (decl.type === 'ClassDeclaration' && decl.id?.name) {
      const methods = (decl.body?.body || [])
        .filter((m) => m.type === 'MethodDefinition' && m.key?.name)
        .map((m) => m.key.name);
      classes.push({ name: decl.id.name, isExported, methods, line });
    } else if (decl.type === 'TSInterfaceDeclaration' && decl.id?.name) {
      interfaces.push({
        name: decl.id.name,
        isExported,
        members: decl.body?.body?.length ?? 0,
        line,
      });
    } else if (decl.type === 'TSTypeAliasDeclaration' && decl.id?.name) {
      types.push({ name: decl.id.name, isExported, line });
    } else if (decl.type === 'VariableDeclaration') {
      for (const d of decl.declarations || []) {
        if (d.id?.type !== 'Identifier') continue;
        const init = d.init;
        const dLine = offsetToLine(lineStarts, d.start || decl.start || 0);
        if (init && (init.type === 'ArrowFunctionExpression' || init.type === 'FunctionExpression')) {
          functions.push({
            name: d.id.name,
            isExported,
            params: (init.params || []).map(paramName).join(', '),
            line: dLine,
          });
        } else {
          constants.push({ name: d.id.name, isExported, line: dLine });
        }
      }
    }
  };

  for (const stmt of body) {
    if (stmt.type === 'ImportDeclaration' && stmt.source?.value) {
      const specifier = String(stmt.source.value);
      const isTypeOnly = stmt.importKind === 'type';
      const symbols = (stmt.specifiers || []).map((s) =>
        s.type === 'ImportNamespaceSpecifier' ? `* as ${s.local?.name}` : (s.imported?.name || s.local?.name || '')
      ).filter(Boolean);
      const canonical = resolveAnyJsImport(rootDir, specifier, relPath, wsMap);
      if (canonical) imports.push({ specifier, canonical, isTypeOnly, symbols });
      continue;
    }

    if ((stmt.type === 'ExportNamedDeclaration' || stmt.type === 'ExportAllDeclaration') && stmt.source?.value) {
      const specifier = String(stmt.source.value);
      const canonical = resolveAnyJsImport(rootDir, specifier, relPath, wsMap);
      if (canonical) {
        const symbols = (stmt.specifiers || []).map((s) => s.local?.name || s.exported?.name || '').filter(Boolean);
        imports.push({ specifier, canonical, isTypeOnly: stmt.exportKind === 'type', symbols });
      }
      continue;
    }

    if (stmt.type === 'ExportNamedDeclaration' && stmt.declaration) {
      visitDecl(stmt.declaration, true);
    } else if (stmt.type === 'ExportDefaultDeclaration' && stmt.declaration) {
      visitDecl(stmt.declaration, true);
    } else {
      visitDecl(stmt, false);
    }
  }

  return {
    path: relPath,
    name: path.basename(relPath),
    dir: path.dirname(relPath).replace(/\\/g, '/'),
    loc: lineStarts.length,
    functions,
    classes,
    interfaces,
    types,
    constants,
    imports,
  };
}

export function buildCodeAnatomy({ rootDir, target, maxFiles = 60, maxDepth = 5 }) {
  const cleanTarget = String(target || '')
    .replace(/\\/g, '/')
    .replace(/\.\./g, '')
    .trim();
  if (!cleanTarget) {
    return { empty: true, reason: 'No target file or directory provided.' };
  }
  const absTarget = path.resolve(rootDir, cleanTarget);
  const rootResolved = path.resolve(rootDir);

  if (!absTarget.startsWith(rootResolved) || !fs.existsSync(absTarget)) {
    throw new Error(`Target not found inside repository: ${cleanTarget}`);
  }

  const stat = fs.statSync(absTarget);
  if (stat.isFile() && cleanTarget.toLowerCase().endsWith('.py')) {
    return buildPythonAnatomy({ rootDir, target: cleanTarget, maxFiles });
  }
  if (stat.isDirectory()) {
    const hasJsInDir = (d) => {
      try {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          if (['node_modules', 'dist', '.git', '__tests__', '.venv', '__pycache__'].includes(e.name)) continue;
          const f = path.join(d, e.name);
          if (e.isDirectory()) { if (hasJsInDir(f)) return true; }
          else if (EXTS.includes(path.extname(e.name).toLowerCase())) return true;
        }
      } catch {}
      return false;
    };
    if (!hasJsInDir(absTarget) && collectPythonFiles(rootDir, cleanTarget, { maxFiles: 1 }).length > 0) {
      return buildPythonAnatomy({ rootDir, target: cleanTarget, maxFiles });
    }
  }

  const oxcInfo = loadOxcParserAny(rootDir);
  if (!oxcInfo) {
    return { empty: true, reason: 'oxc-parser runtime not available on host.' };
  }
  const { mod: oxc, label: oxcLabel } = oxcInfo;
  const wsMap = buildWorkspaceMap(rootDir);

  const queue = [];
  if (stat.isDirectory()) {
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (['node_modules', 'dist', '.git', '__tests__'].includes(entry.name)) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (EXTS.includes(path.extname(entry.name).toLowerCase()) && !/\.test\./.test(entry.name)) {
          queue.push({ rel: path.relative(rootResolved, full).replace(/\\/g, '/'), hop: 0 });
        }
      }
    };
    walk(absTarget);
  } else {
    queue.push({ rel: path.relative(rootResolved, absTarget).replace(/\\/g, '/'), hop: 0 });
  }

  const universe = new Map();
  const visited = new Set();
  let truncated = false;

  while (queue.length > 0) {
    if (universe.size >= maxFiles) {
      truncated = true;
      break;
    }
    const { rel, hop } = queue.shift();
    if (visited.has(rel)) continue;
    visited.add(rel);

    const parsed = parseFileAst(rootDir, rel, oxc, wsMap);
    if (!parsed) continue;
    universe.set(rel, parsed);

    if (hop < maxDepth) {
      for (const imp of parsed.imports) {
        if (!visited.has(imp.canonical) && universe.size + queue.length < maxFiles * 2) {
          queue.push({ rel: imp.canonical, hop: hop + 1 });
        }
      }
    }
  }

  const edges = [];
  const downstream = new Map();
  const upstream = new Map();
  for (const k of universe.keys()) {
    downstream.set(k, new Set());
    upstream.set(k, new Set());
  }

  for (const [src, data] of universe.entries()) {
    for (const imp of data.imports) {
      if (universe.has(imp.canonical) && imp.canonical !== src) {
        edges.push({ from: src, to: imp.canonical, symbols: imp.symbols, isTypeOnly: imp.isTypeOnly });
        downstream.get(src).add(imp.canonical);
        upstream.get(imp.canonical).add(src);
      }
    }
  }

  const depthMemo = new Map();
  const visiting = new Set();
  const computeLayer = (node) => {
    if (depthMemo.has(node)) return depthMemo.get(node);
    if (visiting.has(node)) return 0;
    visiting.add(node);
    const deps = Array.from(downstream.get(node) || []);
    const layer = deps.length > 0 ? Math.max(...deps.map(computeLayer)) + 1 : 0;
    visiting.delete(node);
    depthMemo.set(node, layer);
    return layer;
  };
  for (const k of universe.keys()) computeLayer(k);

  const nodes = Array.from(universe.values()).map((f) => {
    const layer = depthMemo.get(f.path) || 0;
    const downstreamCount = downstream.get(f.path).size;
    const upstreamCount = upstream.get(f.path).size;
    return {
      ...f,
      layer,
      isBedrock: downstreamCount === 0,
      downstreamCount,
      upstreamCount,
      imports: f.imports.filter((i) => universe.has(i.canonical)),
    };
  });

  const maxLayer = nodes.reduce((m, n) => Math.max(m, n.layer), 0);
  const layers = [];
  for (let l = 0; l <= maxLayer; l++) {
    const group = nodes.filter((n) => n.layer === l).sort((a, b) => a.path.localeCompare(b.path));
    if (group.length) layers.push({ layer: l, isBedrock: l === 0, files: group });
  }

  return {
    target: cleanTarget,
    engine: `Rust Oxc AST (${oxcLabel})`,
    truncated,
    stats: {
      files: nodes.length,
      edges: edges.length,
      layers: layers.length,
      bedrockCount: nodes.filter((n) => n.isBedrock).length,
      totalLoc: nodes.reduce((s, n) => s + n.loc, 0),
    },
    layers,
    edges,
    generatedAt: new Date().toISOString(),
  };
}
