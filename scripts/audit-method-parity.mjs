#!/usr/bin/env node
/**
 * AST Method-by-Method Parity Auditor (zero regex)
 *
 * Compares exported functions, methods, and object-literal procedures between any
 * two versions of a file — live paths or git history specs (`<ref>:<path>`).
 *
 * Usage:
 *   node scripts/audit-method-parity.mjs --old packages/core/src/api/library.ts --new apps/sanctuary-api/src/library/library.ts
 *   node scripts/audit-method-parity.mjs --old 308aa4f3^:apps/gurudevi-mobile/app/\(tabs\)/community/index.tsx --new apps/gurudevi-mobile/app/\(tabs\)/community/index.tsx
 *   node scripts/audit-method-parity.mjs --old ... --new ... --json
 *   node scripts/audit-method-parity.mjs --old ... --new ... --include-internal
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareMethods, withTs7Session } from './lib/ast-parity.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const opts = { old: null, new: null, json: false, includeInternal: false, out: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--old') opts.old = argv[++i] ?? null;
    else if (arg.startsWith('--old=')) opts.old = arg.slice('--old='.length);
    else if (arg === '--new') opts.new = argv[++i] ?? null;
    else if (arg.startsWith('--new=')) opts.new = arg.slice('--new='.length);
    else if (arg === '--out') opts.out = argv[++i] ?? null;
    else if (arg.startsWith('--out=')) opts.out = arg.slice('--out='.length);
    else if (arg === '--json') opts.json = true;
    else if (arg === '--include-internal') opts.includeInternal = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
  }
  return opts;
}

function readSpec(spec) {
  const colonIdx = spec.indexOf(':');
  // Treat `<git-ref>:<path>` as git object read (ignore Windows drive letters like C:\)
  if (colonIdx > 1) {
    const content = execFileSync('git', ['show', spec], { cwd: ROOT, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
    return { content, fileName: spec.slice(colonIdx + 1) };
  }
  const abs = path.resolve(ROOT, spec);
  return { content: fs.readFileSync(abs, 'utf8'), fileName: spec };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || !opts.old || !opts.new) {
    console.log(
      [
        'Usage: node scripts/audit-method-parity.mjs --old <path|ref:path> --new <path|ref:path> [options]',
        '',
        'Options:',
        '  --json               Output JSON report',
        '  --include-internal   Include non-exported top-level functions',
        '  --out <file>         Write JSON or Markdown report to file',
      ].join('\n'),
    );
    process.exitCode = opts.help ? 0 : 1;
    return;
  }

  const oldFile = readSpec(opts.old);
  const newFile = readSpec(opts.new);

  const { tsVersion, oldMethods, newMethods } = withTs7Session((session) => ({
    tsVersion: session.version,
    oldMethods: session.extract(oldFile.content, oldFile.fileName, {
      includeInternal: opts.includeInternal,
    }),
    newMethods: session.extract(newFile.content, newFile.fileName, {
      includeInternal: opts.includeInternal,
    }),
  }));
  const ts = { version: tsVersion };
  const result = compareMethods(oldMethods, newMethods);
  const report = {
    generatedAt: new Date().toISOString(),
    tsVersion: ts.version,
    old: opts.old,
    new: opts.new,
    ...result,
  };

  if (opts.out) {
    const outAbs = path.resolve(ROOT, opts.out);
    fs.mkdirSync(path.dirname(outAbs), { recursive: true });
    if (opts.out.endsWith('.json')) {
      fs.writeFileSync(outAbs, `${JSON.stringify(report, null, 2)}\n`);
    } else {
      const lines = [
        '# AST Method-by-Method Parity Report',
        '',
        `- **Old:** \`${opts.old}\` (${result.summary.oldCount} symbols)`,
        `- **New:** \`${opts.new}\` (${result.summary.newCount} symbols)`,
        `- **Exact parity:** ${result.summary.exactPct}% (${result.summary.exact}/${result.summary.oldCount})`,
        `- **Total parity (incl. renamed):** ${result.summary.parityPct}%`,
        '',
        '| Status | Score | Old Symbol | New Symbol |',
        '| :--- | ---: | :--- | :--- |',
        ...result.rows.map((r) => `| \`${r.status}\` | ${r.score} | ${r.old ? `\`${r.old.name}\` (L${r.old.line})` : '—'} | ${r.new ? `\`${r.new.name}\` (L${r.new.line})` : '—'} |`),
      ];
      fs.writeFileSync(outAbs, `${lines.join('\n')}\n`);
    }
  }

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log('======================================================================');
  console.log(`  AST METHOD-BY-METHOD PARITY (TypeScript ${ts.version}, zero regex)`);
  console.log('======================================================================');
  console.log(`Old: ${opts.old} (${result.summary.oldCount} symbols)`);
  console.log(`New: ${opts.new} (${result.summary.newCount} symbols)`);
  console.log(
    `Parity: ${result.summary.parityPct}% total (${result.summary.exact} exact, ${result.summary.likelyRenamed} renamed, ${result.summary.missing} missing, ${result.summary.added} new)`,
  );
  console.log('');
  for (const r of result.rows) {
    const oldTxt = r.old ? `${r.old.name}(${r.old.paramCount}) [L${r.old.line}]` : '—';
    const newTxt = r.new ? `${r.new.name}(${r.new.paramCount}) [L${r.new.line}]` : '—';
    console.log(`  ${r.status.padEnd(15)} ${oldTxt.padEnd(36)} -> ${newTxt}`);
  }
  console.log('======================================================================');
}

main();
