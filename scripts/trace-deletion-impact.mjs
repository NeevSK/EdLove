#!/usr/bin/env node
/**
 * scripts/trace-deletion-impact.mjs
 *
 * Real AST-backed deletion safety check (replaces legacy `git grep` heuristic).
 * Backed by GitNexus (Tree-sitter AST graph) + fallow (`dead-code --trace`).
 * Keeps the CLI & @repo/platform-mcp `trace_deletion_impact` contract intact.
 *
 * Usage:
 *   node scripts/trace-deletion-impact.mjs <symbol> [--file <path>] [--json]
 */

import { runUseCase } from './lib/intel-usecases.mjs';

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const fileFlagIdx = args.indexOf('--file');
const fileArg = fileFlagIdx !== -1 ? args[fileFlagIdx + 1] || '' : '';
const positional = args.filter((a, i) => !a.startsWith('--') && !(fileFlagIdx !== -1 && i === fileFlagIdx + 1));
const symbol = positional[0];

if (!symbol) {
  console.error('Usage: node scripts/trace-deletion-impact.mjs <symbol> [--file <path>] [--json]');
  process.exit(1);
}

const result = await runUseCase({
  rootDir: process.cwd(),
  useCase: 'before_delete',
  params: { symbol, file: fileArg },
});

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
  process.exit(0);
}

const imp = result.gitnexus?.impact;
const impacted = imp?.impactedCount ?? 0;
const risk = imp?.risk || 'UNKNOWN';
const fallowData = result.fallow?.data;

console.log(`# AST Deletion Safety Check: "${symbol}"`);
console.log(`Engines: GitNexus (Tree-sitter AST) + fallow (dead-code --trace)\n`);
console.log(`- **Resolved file**: \`${result.file || 'unresolved (try --file <path>)'}\``);
console.log(`- **Deletion Risk (GitNexus)**: ${risk} (${impacted} impacted symbol(s))`);

if (impacted > 0) {
  for (const [depth, items] of Object.entries(imp?.byDepth || {}).sort((a, b) => Number(a[0]) - Number(b[0]))) {
    console.log(`\n### Depth ${depth} consumers (${items.length})`);
    for (const it of items.slice(0, 20)) {
      console.log(`- \`${it.name}\` in \`${it.filePath}\` (${it.relationType || 'CALLS'})`);
    }
    if (items.length > 20) console.log(`- ...and ${items.length - 20} more.`);
  }
} else if (result.gitnexus?.context?.status === 'ambiguous') {
  console.log('\nSymbol is ambiguous across multiple files — pass `--file <path>` before deleting:');
  for (const c of (result.gitnexus.context.candidates || []).slice(0, 12)) {
    console.log(`- \`${c.filePath}\`:${c.line ?? '?'}`);
  }
} else {
  console.log('\nNo upstream AST callers found in GitNexus index. Verify cross-language / dynamic imports before deleting.');
}

if (fallowData) {
  console.log('\n### fallow dead-code --trace');
  console.log(JSON.stringify(fallowData, null, 2).slice(0, 2000));
} else if (result.fallow?.raw) {
  console.log('\n### fallow dead-code --trace');
  console.log(result.fallow.raw.slice(0, 1500));
}
