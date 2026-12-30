#!/usr/bin/env node
/**
 * Compiles every SQL statement the API sends against a real Postgres schema, so a statement that
 * names a table or column the database lacks is caught before it runs.
 *
 * Usage: node scripts/check-api-sql.mjs --database-url <url> [--json out.json]
 * Build the database with scripts/build-migration-db.sh, or point at a copy of production.
 *
 * Each statement is PREPAREd inside a rolled-back transaction: Postgres resolves every table and
 * column without executing anything. Statements built at run time have their pieces filled in
 * (named constants with their values, conditions with `true`). Only "does not exist" answers count
 * as mismatches; a statement Postgres can't type without real parameters is reported as unchecked.
 * Mismatches already known are listed in tooling/api-sql-known-gaps.json; a new one fails.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API_SRC = path.join(ROOT, 'apps/sanctuary-api/src');
const KNOWN_PATH = path.join(ROOT, 'tooling/api-sql-known-gaps.json');

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? null : args[i + 1];
};
const url = flag('--database-url') ?? process.env.API_SQL_DATABASE_URL;
if (!url) {
  console.error('Give --database-url (build one with scripts/build-migration-db.sh).');
  process.exit(2);
}

function sourceFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__') sourceFiles(full, out);
    } else if (/\.ts$/.test(entry.name) && !/\.(test|integration)\.ts$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function statements(file) {
  const text = fs.readFileSync(file, 'utf8');
  const constants = {};
  for (const c of text.matchAll(/const\s+([A-Z_][A-Z0-9_]*)\s*=\s*(?:`([^`]*)`|'([^']*)')/g)) {
    constants[c[1]] = c[2] ?? c[3];
  }
  const found = [];
  for (const m of text.matchAll(/`([^`]*)`|'([^'\n]*)'/g)) {
    const raw = (m[1] ?? m[2]).trim();
    if (!/^(select|insert|update|delete|with)\b/i.test(raw) || !/\b(from|into|set|values)\b/i.test(raw)) continue;
    const sql = raw
      .replace(/\$\$\{[^}]*\}/g, '$9')
      .replace(/\$\{\s*([A-Z_][A-Z0-9_]*)\s*\}/g, (_, name) => constants[name] ?? 'true')
      .replace(/\$\{[^}]*\}/g, 'true')
      .replace(/;\s*$/, '');
    const line = text.slice(0, m.index).split('\n').length;
    found.push({ at: `${path.relative(API_SRC, file)}:${line}`, sql });
  }
  return found;
}

const all = sourceFiles(API_SRC).sort().flatMap(statements);
function prepare(sql, i, types = '') {
  try {
    execFileSync('psql', [url, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-c',
      `begin; prepare api_sql_${i}${types} as ${sql}; rollback;`], { stdio: ['ignore', 'pipe', 'pipe'] });
    return null;
  } catch (error) {
    const line = String(error.stderr).split('\n').find((l) => l.includes('ERROR')) ?? String(error.stderr);
    return line.replace(/^.*ERROR:\s*/, '').trim();
  }
}

const results = all.map((s, i) => {
  // A string holding several statements is checked one statement at a time.
  const parts = s.sql.split(/;\s*(?=\S)/).filter((p) => p.trim());
  for (const [j, part] of parts.entries()) {
    let message = prepare(part, `${i}_${j}`);
    // Postgres can't type a parameter used only as `$1 IS NULL`; leave their types open and retry.
    if (message && /determine data type|inconsistent types/.test(message)) {
      const n = Math.max(0, ...[...part.matchAll(/\$(\d+)/g)].map((x) => Number(x[1])));
      message = prepare(part, `${i}_${j}t`, n ? `(${Array(n).fill('unknown').join(',')})` : '') ?? message;
      if (!/does not exist/.test(message)) message = `could not type its parameters (${message})`;
    }
    if (message) return { ...s, outcome: /does not exist/.test(message) ? 'mismatch' : 'unchecked', message };
  }
  return { ...s, outcome: 'ok' };
});

// A mismatch is named by where it is and what is missing, so moving a line doesn't reopen it.
const key = (r) => `${r.at.split(':')[0]} | ${r.message}`;
const known = new Set(fs.existsSync(KNOWN_PATH) ? JSON.parse(fs.readFileSync(KNOWN_PATH, 'utf8')).known : []);
const mismatches = results.filter((r) => r.outcome === 'mismatch');
const fresh = mismatches.filter((r) => !known.has(key(r)));
const fixed = [...known].filter((k) => !mismatches.some((r) => key(r) === k));

const count = (o) => results.filter((r) => r.outcome === o).length;
console.log(`API SQL statements: ${results.length}; compile: ${count('ok')}; name something missing: ${count('mismatch')}; unchecked: ${count('unchecked')}`);
for (const r of mismatches) console.log(`  ${known.has(key(r)) ? 'known' : 'NEW  '} ${r.at}  ${r.message}`);
for (const r of results.filter((x) => x.outcome === 'unchecked')) console.log(`  unchecked ${r.at}  ${r.message}`);
for (const k of fixed) console.log(`  fixed (remove from the known list): ${k}`);
const out = flag('--json');
if (out) fs.writeFileSync(out, JSON.stringify(results, null, 2));
if (fresh.length > 0) {
  console.error(`${fresh.length} statement(s) name a table or column the database lacks.`);
  process.exit(1);
}
