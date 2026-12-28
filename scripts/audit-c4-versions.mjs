#!/usr/bin/env node
/**
 * scripts/audit-c4-versions.mjs
 *
 * Lehman E-Type Drift Sentinel for docs/architecture/model/gurudevi.c4.
 * Compares version literals inside LikeC4 `technology '...'` lines against
 * live workspace manifests and .nvmrc so architecture models never silently rot.
 *
 * Usage:
 *   node scripts/audit-c4-versions.mjs          # Read-only check (exits 1 on drift)
 *   node scripts/audit-c4-versions.mjs --fix    # Auto-sync drifted versions in gurudevi.c4
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const C4_PATH = path.join(ROOT, 'docs', 'architecture', 'model', 'gurudevi.c4');
const SHOULD_FIX = process.argv.includes('--fix');

function cleanVer(raw) {
  return String(raw || '').trim().replace(/^[\^~>=<v]+/, '');
}

function readPkgVersion(manifestRel, pkgName) {
  const full = path.join(ROOT, manifestRel);
  if (!existsSync(full)) return null;
  const json = JSON.parse(readFileSync(full, 'utf8'));
  const raw = json.dependencies?.[pkgName] || json.devDependencies?.[pkgName] || null;
  return raw ? cleanVer(raw) : null;
}

function readNodeVersion() {
  const full = path.join(ROOT, '.nvmrc');
  if (!existsSync(full)) return null;
  return cleanVer(readFileSync(full, 'utf8'));
}

const RULES = [
  { label: 'Expo', regex: /\bExpo\s+([0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?)/, live: () => readPkgVersion('apps/gurudevi-mobile/package.json', 'expo') },
  { label: 'React Native', regex: /\bReact Native\s+([0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?)/, live: () => readPkgVersion('apps/gurudevi-mobile/package.json', 'react-native') },
  { label: 'React', regex: /\bReact\s+([0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?)/, live: () => readPkgVersion('apps/gurudevi-mobile/package.json', 'react') },
  { label: 'expo-secure-store', regex: /\bexpo-secure-store\s+([0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?)/, live: () => readPkgVersion('apps/gurudevi-mobile/package.json', 'expo-secure-store') },
  { label: 'MMKV', regex: /\bMMKV\s+([0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?)/, live: () => readPkgVersion('apps/gurudevi-mobile/package.json', 'react-native-mmkv') },
  { label: 'op-sqlite', regex: /\bop-sqlite\s+([0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?)/, live: () => readPkgVersion('apps/gurudevi-mobile/package.json', '@op-engineering/op-sqlite') },
  { label: 'Drizzle', regex: /\bDrizzle\s+([0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?)/, live: () => readPkgVersion('apps/gurudevi-mobile/package.json', 'drizzle-orm') },
  { label: 'Vite', regex: /\bVite\s+([0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?)/, live: () => readPkgVersion('apps/gurudevi-web/package.json', 'vite') },
  { label: 'Node', regex: /\bNode\s+([0-9]+\.[0-9]+\.[0-9]+)/, live: () => readNodeVersion() },
  { label: 'Hono', regex: /\bHono\s+([0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?)/, live: () => readPkgVersion('apps/sanctuary-api/package.json', 'hono') },
  { label: 'oRPC', regex: /\boRPC\s+([0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?)/, live: () => readPkgVersion('apps/sanctuary-api/package.json', '@orpc/server') },
  { label: 'pg', regex: /\bpg\s+([0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?)/, live: () => readPkgVersion('apps/sanctuary-api/package.json', 'pg') },
  { label: 'supabase-js', regex: /\bsupabase-js\s+([0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?)/, live: () => readPkgVersion('apps/gurudevi-mobile/package.json', '@supabase/supabase-js') },
];

let c4 = readFileSync(C4_PATH, 'utf8');
const drifted = [];
const checked = [];

for (const r of RULES) {
  const expected = r.live();
  const m = c4.match(r.regex);
  if (!m || !expected) continue;
  const actual = m[1];
  checked.push({ label: r.label, actual, expected });
  if (actual !== expected) {
    drifted.push({ label: r.label, actual, expected, regex: r.regex });
    if (SHOULD_FIX) {
      c4 = c4.replace(r.regex, (full, ver) => full.replace(ver, expected));
    }
  }
}

if (SHOULD_FIX && drifted.length > 0) {
  writeFileSync(C4_PATH, c4, 'utf8');
  console.log(`Synced ${drifted.length} drifted version(s) in docs/architecture/model/gurudevi.c4.`);
  process.exit(0);
}

if (drifted.length > 0) {
  console.error(`LikeC4 version drift detected (${drifted.length}/${checked.length}):`);
  for (const d of drifted) {
    console.error(`  - ${d.label}: gurudevi.c4=${d.actual} -> live=${d.expected}`);
  }
  console.error('Run: node scripts/audit-c4-versions.mjs --fix');
  process.exit(1);
}

console.log(`LikeC4 version freshness OK (${checked.length}/${checked.length} literals match live manifests).`);
