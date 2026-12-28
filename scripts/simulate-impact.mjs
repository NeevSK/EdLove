#!/usr/bin/env node
/**
 * scripts/simulate-impact.mjs
 *
 * Real AST-backed impact simulation (replaces legacy `git grep` heuristic).
 * Backed by GitNexus (Tree-sitter AST graph) + fallow (file inspect & impact closure).
 * Keeps the CLI & @repo/platform-mcp `sovereign_discovery` `simulate` contract intact.
 *
 * Usage:
 *   node scripts/simulate-impact.mjs <symbol> [--file <path>] [--json]
 */

import { runUseCase } from './lib/intel-usecases.mjs';

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const fileFlagIdx = args.indexOf('--file');
const fileArg = fileFlagIdx !== -1 ? args[fileFlagIdx + 1] || '' : '';
const positional = args.filter((a, i) => !a.startsWith('--') && !(fileFlagIdx !== -1 && i === fileFlagIdx + 1));
const symbol = positional[0];

if (!symbol && !fileArg) {
  console.error('Usage: node scripts/simulate-impact.mjs <symbol> [--file <path>] [--json]');
  process.exit(1);
}

const result = await runUseCase({
  rootDir: process.cwd(),
  useCase: 'before_edit',
  params: { symbol, file: fileArg },
});

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
  process.exit(0);
}

const sym = result.gitnexus?.context?.symbol;
const imp = result.gitnexus?.impact;
const risk = imp?.risk || 'UNKNOWN';
const impactedCount = imp?.impactedCount ?? 0;
const directCount = imp?.summary?.direct ?? 0;
const modules = (imp?.affected_modules || []).map((m) => `${m.name} (${m.hits})`).join(', ') || 'none';
const fallowClosure =
  result.fallow?.data?.evidence?.impact_closure?.data?.affected_not_shown ||
  result.fallow?.data?.impact_closure?.data?.affected_not_shown ||
  [];

console.log(`# AST Impact Simulation: "${symbol || fileArg}"`);
console.log(`Engines: GitNexus (Tree-sitter AST) + fallow (type-aware inspect)\n`);

if (sym) {
  console.log(`- **Definition**: \`${sym.filePath}\`:${sym.startLine ?? '?'}${sym.endLine ? `-${sym.endLine}` : ''} (${sym.kind || 'Symbol'})`);
} else if (result.file) {
  console.log(`- **Target file**: \`${result.file}\``);
}
console.log(`- **Risk**: ${risk}`);
console.log(`- **Impacted symbols (GitNexus)**: ${impactedCount} (${directCount} direct)`);
console.log(`- **Affected modules**: ${modules}`);
if (fallowClosure.length) {
  console.log(`- **File-level consumers (fallow)**: ${fallowClosure.join(', ')}`);
}

const depths = Object.entries(imp?.byDepth || {}).sort((a, b) => Number(a[0]) - Number(b[0]));
for (const [depth, items] of depths) {
  console.log(`\n### Depth ${depth} (${items.length})`);
  for (const it of items.slice(0, 20)) {
    console.log(`- \`${it.name}\` in \`${it.filePath}\` (${it.relationType || 'CALLS'})`);
  }
  if (items.length > 20) console.log(`- ...and ${items.length - 20} more.`);
}

if (result.gitnexus?.context?.status === 'ambiguous') {
  console.log('\n### Ambiguous Symbol — re-run with `--file <path>`:');
  for (const c of (result.gitnexus.context.candidates || []).slice(0, 12)) {
    console.log(`- \`${c.filePath}\`:${c.line ?? '?'} (${c.uid || c.kind || ''})`);
  }
}
