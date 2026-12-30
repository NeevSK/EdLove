/**
 * Zero-regex AST method-by-method parity engine powered by TypeScript 7.1+
 * native `typescript/sync` + `typescript/ast` APIs.
 *
 * Extracts exported/top-level functions, arrow functions, class methods, and
 * object-literal procedure entries directly from the native Go-backed AST,
 * then scores parity with verb-family + normalized domain-token matching so
 * cross-verb false renames (e.g. createResource <-> engageResource) are rejected.
 */

import {
  ModifierFlags,
  getCombinedModifierFlags,
  isArrowFunction,
  isCallExpression,
  isClassDeclaration,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isVariableStatement,
} from 'typescript/ast';
import { API, ScriptKind, ScriptTarget } from 'typescript/sync';
import { createRequire } from 'node:module';
import { tokenizeIdentifier } from './half-brain-engine.mjs';

const require = createRequire(import.meta.url);
const TS_VERSION = (() => {
  try {
    return require('typescript/package.json').version;
  } catch {
    return '7.1+';
  }
})();

const VERB_FAMILIES = new Map([
  ['get', 'read'],
  ['fetch', 'read'],
  ['list', 'read'],
  ['read', 'read'],
  ['find', 'read'],
  ['search', 'read'],
  ['identify', 'read'],
  ['load', 'read'],
  ['count', 'read'],
  ['counts', 'read'],
  ['check', 'read'],
  ['plan', 'read'],
  ['create', 'create'],
  ['add', 'create'],
  ['insert', 'create'],
  ['provision', 'create'],
  ['register', 'create'],
  ['make', 'create'],
  ['new', 'create'],
  ['build', 'create'],
  ['update', 'update'],
  ['edit', 'update'],
  ['patch', 'update'],
  ['modify', 'update'],
  ['set', 'update'],
  ['verify', 'update'],
  ['fork', 'update'],
  ['fold', 'update'],
  ['delete', 'delete'],
  ['remove', 'delete'],
  ['revoke', 'delete'],
  ['cancel', 'delete'],
  ['drop', 'delete'],
  ['destroy', 'delete'],
  ['engage', 'engage'],
  ['record', 'engage'],
  ['track', 'engage'],
  ['log', 'engage'],
  ['report', 'engage'],
  ['submit', 'engage'],
]);

function inferScriptKind(fileName) {
  if (fileName.endsWith('.tsx')) return ScriptKind.TSX;
  if (fileName.endsWith('.jsx')) return ScriptKind.JSX;
  if (fileName.endsWith('.js') || fileName.endsWith('.mjs') || fileName.endsWith('.cjs')) {
    return ScriptKind.JS;
  }
  return ScriptKind.TS;
}

function buildLineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

function lineAt(lineStarts, pos) {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= pos) lo = mid + 1;
    else hi = mid - 1;
  }
  return hi + 1;
}

function nodeText(sourceText, node) {
  return sourceText.slice(node.pos, node.end).trim();
}

function stripQuotes(text) {
  if (
    (text.startsWith("'") && text.endsWith("'")) ||
    (text.startsWith('"') && text.endsWith('"'))
  ) {
    return text.slice(1, -1);
  }
  return text;
}

function leafName(fullName) {
  const parts = fullName.split('.');
  return parts[parts.length - 1];
}

function detectVerbFamily(fullName) {
  const leaf = leafName(fullName);
  const words = tokenizeIdentifier(leaf);
  // tokenizeIdentifier strips 'get'/'set' as stop words, so check leading camelCase word directly.
  let lead = '';
  for (let i = 0; i < leaf.length; i++) {
    const ch = leaf[i];
    if (i > 0 && ch >= 'A' && ch <= 'Z') break;
    if (ch === '_' || ch === '-') break;
    lead += ch.toLowerCase();
  }
  if (VERB_FAMILIES.has(lead)) return VERB_FAMILIES.get(lead);
  for (const w of words) {
    if (VERB_FAMILIES.has(w)) return VERB_FAMILIES.get(w);
  }
  return null;
}

function stemNoun(token) {
  if (token.endsWith('ments') && token.length > 6) return token.slice(0, -1);
  if (token.endsWith('ment') && token.length > 5) return token.slice(0, -4);
  if (token.endsWith('ies') && token.length > 4) return `${token.slice(0, -3)}y`;
  if (token.endsWith('s') && token.length > 3 && !token.endsWith('ss')) return token.slice(0, -1);
  return token;
}

function normalizedNouns(fullName) {
  const leaf = leafName(fullName);
  const out = [];
  for (const tok of tokenizeIdentifier(leaf)) {
    if (VERB_FAMILIES.has(tok) && tok !== 'engage' && tok !== 'engagement') continue;
    if (tok === 'library' || tok === 'sovereign') continue;
    out.push(stemNoun(tok));
  }
  return out;
}

/**
 * Create a reusable TypeScript 7.1 native sync API session.
 * Caller should call `session.close()` when done (or use `withTs7Session`).
 */
export function createTs7Session() {
  const api = new API();
  return {
    version: TS_VERSION,
    extract(sourceText, fileName = 'file.ts', options = {}) {
      return extractMethodsFromSession(api, sourceText, fileName, options);
    },
    close() {
      api.close();
    },
  };
}

/** Run a callback with a managed TS 7.1 native sync API session. */
export function withTs7Session(fn) {
  const session = createTs7Session();
  try {
    return fn(session);
  } finally {
    session.close();
  }
}

function formatParams(params, sourceText) {
  if (!params) return [];
  return params.map((p) => {
    const name = nodeText(sourceText, p.name);
    const optional = p.questionToken ? '?' : '';
    const type = p.type ? `: ${nodeText(sourceText, p.type).replaceAll('\n', ' ').trim()}` : '';
    return `${name}${optional}${type}`;
  });
}

function extractMethodsFromSession(api, sourceText, fileName = 'file.ts', options = {}) {
  const { includeInternal = false } = options;
  const lease = api.createSourceFile(fileName, sourceText, {
    languageVersion: ScriptTarget.ESNext,
    scriptKind: inferScriptKind(fileName),
  });
  try {
    const sf = lease.sourceFile;
    const lineStarts = buildLineStarts(sourceText);
    const methods = [];

    function push(entry) {
      if (!includeInternal && !entry.exported) return;
      methods.push({
        ...entry,
        verbFamily: detectVerbFamily(entry.name),
        nouns: normalizedNouns(entry.name),
        tokens: tokenizeIdentifier(leafName(entry.name)),
      });
    }

    function walkObjectLiteral(obj, prefix, exported) {
      for (const prop of obj.properties) {
        if (!isPropertyAssignment(prop) && !isMethodDeclaration(prop)) continue;
        const key = stripQuotes(nodeText(sourceText, prop.name));
        const fullName = `${prefix}.${key}`;
        if (isMethodDeclaration(prop)) {
          const flags = getCombinedModifierFlags(prop);
          push({
            name: fullName,
            kind: 'procedure',
            exported,
            async: Boolean(flags & ModifierFlags.Async),
            paramCount: prop.parameters?.length ?? 0,
            params: formatParams(prop.parameters, sourceText),
            returnType: prop.type ? nodeText(sourceText, prop.type) : null,
            line: lineAt(lineStarts, prop.name.pos),
          });
        } else if (isPropertyAssignment(prop)) {
          const init = prop.initializer;
          if (isArrowFunction(init) || isFunctionExpression(init)) {
            const flags = getCombinedModifierFlags(init);
            push({
              name: fullName,
              kind: 'procedure',
              exported,
              async: Boolean(flags & ModifierFlags.Async),
              paramCount: init.parameters?.length ?? 0,
              params: formatParams(init.parameters, sourceText),
              returnType: init.type ? nodeText(sourceText, init.type) : null,
              line: lineAt(lineStarts, prop.name.pos),
            });
          } else if (isObjectLiteralExpression(init)) {
            walkObjectLiteral(init, fullName, exported);
          } else if (isCallExpression(init)) {
            push({
              name: fullName,
              kind: 'procedure',
              exported,
              async: false,
              paramCount: 0,
              params: [],
              returnType: null,
              line: lineAt(lineStarts, prop.name.pos),
            });
          }
        }
      }
    }

    for (const stmt of sf.statements) {
      if (isFunctionDeclaration(stmt) && stmt.name) {
        const flags = getCombinedModifierFlags(stmt);
        push({
          name: stmt.name.text,
          kind: 'function',
          exported: Boolean(flags & ModifierFlags.Export),
          async: Boolean(flags & ModifierFlags.Async),
          paramCount: stmt.parameters?.length ?? 0,
          params: formatParams(stmt.parameters, sourceText),
          returnType: stmt.type ? nodeText(sourceText, stmt.type) : null,
          line: lineAt(lineStarts, stmt.name.pos),
        });
      } else if (isVariableStatement(stmt)) {
        const flags = getCombinedModifierFlags(stmt);
        const exported = Boolean(flags & ModifierFlags.Export);
        for (const decl of stmt.declarationList.declarations) {
          if (!isIdentifier(decl.name) || !decl.initializer) continue;
          const name = decl.name.text;
          const init = decl.initializer;
          if (isArrowFunction(init) || isFunctionExpression(init)) {
            const initFlags = getCombinedModifierFlags(init);
            push({
              name,
              kind: 'function',
              exported,
              async: Boolean(initFlags & ModifierFlags.Async),
              paramCount: init.parameters?.length ?? 0,
              params: formatParams(init.parameters, sourceText),
              returnType: init.type ? nodeText(sourceText, init.type) : null,
              line: lineAt(lineStarts, decl.name.pos),
            });
          } else if (isObjectLiteralExpression(init)) {
            walkObjectLiteral(init, name, exported);
          }
        }
      } else if (isClassDeclaration(stmt) && stmt.name) {
        const className = stmt.name.text;
        const classFlags = getCombinedModifierFlags(stmt);
        const classExported = Boolean(classFlags & ModifierFlags.Export);
        for (const member of stmt.members) {
          if (!isMethodDeclaration(member)) continue;
          const methodFlags = getCombinedModifierFlags(member);
          const methodName = nodeText(sourceText, member.name);
          push({
            name: `${className}.${methodName}`,
            kind: 'method',
            exported: classExported,
            async: Boolean(methodFlags & ModifierFlags.Async),
            paramCount: member.parameters?.length ?? 0,
            params: formatParams(member.parameters, sourceText),
            returnType: member.type ? nodeText(sourceText, member.type) : null,
            line: lineAt(lineStarts, member.name.pos),
          });
        }
      }
    }

    return methods;
  } finally {
    lease.dispose();
  }
}

function similarity(a, b) {
  if (!a.length || !b.length) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let inter = 0;
  for (const t of setA) {
    if (setB.has(t)) inter++;
  }
  const union = setA.size + setB.size - inter;
  const minSize = Math.min(setA.size, setB.size);
  const jaccard = union === 0 ? 0 : inter / union;
  const containment = minSize === 0 ? 0 : inter / minSize;
  return 0.5 * jaccard + 0.5 * containment;
}

/**
 * Compare two extracted method lists with verb-family + stemmed noun matching.
 */
export function compareMethods(oldMethods, newMethods, options = {}) {
  const { renameThreshold = 0.5 } = options;
  const matchedNew = new Set();
  const rows = [];

  // Pass 1: EXACT_MATCH
  for (const oldM of oldMethods) {
    const exactIdx = newMethods.findIndex(
      (n, idx) =>
        !matchedNew.has(idx) &&
        (n.name === oldM.name ||
          leafName(n.name).toLowerCase() === leafName(oldM.name).toLowerCase()),
    );
    if (exactIdx !== -1) {
      matchedNew.add(exactIdx);
      rows.push({ status: 'EXACT_MATCH', score: 1, old: oldM, new: newMethods[exactIdx] });
    } else {
      rows.push({ status: 'UNMATCHED', score: 0, old: oldM, new: null });
    }
  }

  // Pass 2: LIKELY_RENAMED — reject cross-verb mismatches (e.g. create != engage, create != read)
  for (const row of rows) {
    if (row.status !== 'UNMATCHED') continue;
    let bestIdx = -1;
    let bestScore = 0;
    for (let i = 0; i < newMethods.length; i++) {
      if (matchedNew.has(i)) continue;
      const cand = newMethods[i];
      if (row.old.verbFamily && cand.verbFamily && row.old.verbFamily !== cand.verbFamily) {
        continue;
      }
      const nounScore = similarity(row.old.nouns, cand.nouns);
      const tokenScore = similarity(row.old.tokens, cand.tokens);
      const score = Math.max(nounScore, tokenScore);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx !== -1 && bestScore >= renameThreshold) {
      matchedNew.add(bestIdx);
      row.status = 'LIKELY_RENAMED';
      row.score = Number(bestScore.toFixed(2));
      row.new = newMethods[bestIdx];
    } else {
      row.status = 'MISSING';
    }
  }

  // Pass 3: NEW
  for (let i = 0; i < newMethods.length; i++) {
    if (!matchedNew.has(i)) {
      rows.push({ status: 'NEW', score: 0, old: null, new: newMethods[i] });
    }
  }

  const exact = rows.filter((r) => r.status === 'EXACT_MATCH').length;
  const renamed = rows.filter((r) => r.status === 'LIKELY_RENAMED').length;
  const missing = rows.filter((r) => r.status === 'MISSING').length;
  const added = rows.filter((r) => r.status === 'NEW').length;
  const oldTotal = oldMethods.length;

  return {
    summary: {
      oldCount: oldTotal,
      newCount: newMethods.length,
      exact,
      likelyRenamed: renamed,
      missing,
      added,
      exactPct: oldTotal === 0 ? 100 : Math.round((exact / oldTotal) * 100),
      parityPct: oldTotal === 0 ? 100 : Math.round(((exact + renamed) / oldTotal) * 100),
    },
    rows,
  };
}
