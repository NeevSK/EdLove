#!/usr/bin/env node
/**
 * scripts/sync-toolchain.mjs
 *
 * Thin backwards-compatible shim delegating to the atomic module:
 *   scripts/lib/deps-toolchain.mjs
 *
 * Usage:
 *   node scripts/sync-toolchain.mjs          # Sync local + CI (auto packageManager in workflows)
 *   node scripts/sync-toolchain.mjs --check  # Verify zero drift (exits 1 on drift)
 */

import { applyToolchainSync, inspectToolchain } from './lib/deps-toolchain.mjs';

const root = process.cwd();
const isCheckMode = process.argv.includes('--check');
const pinMode = process.argv.includes('--pin-workflows') ? 'pin' : 'auto';

const report = await inspectToolchain(root, { checkRemote: false });
const { ssot, ci } = report;

console.log(
  `🔍 Sovereign Toolchain SSoT: Node ${ssot.node} (v${ssot.nodeMajor}) | ` +
    `pnpm@${ssot.pnpm} | TS@${ssot.typescript} | Bun@${ssot.bun} | Turbo@${ssot.turbo} | Rust@${ssot.rust}`
);

if (isCheckMode) {
  const drifted = ci.targets.filter((t) => t.drifted);
  if (drifted.length > 0) {
    for (const d of drifted) {
      console.error(`❌ Toolchain Drift in ${d.file} (${d.label}): ${d.detail}`);
    }
    console.error('\n❌ Toolchain check failed: files have drifted from SSoT definitions.');
    console.error('👉 Run "node scripts/deps-cli.mjs sync --scope=ci" to synchronize all targets.');
    process.exit(1);
  }
  console.log('\n✨ Zero toolchain drift detected across all monorepo & CI environments.');
  process.exit(0);
}

const result = applyToolchainSync(root, { scope: 'ci', dryRun: false, workflowMode: pinMode });
for (const a of result.actions) {
  if (a.changed) console.log(`✅ Synchronized ${a.file} (${a.label})`);
}
console.log(`\n✨ Toolchain synchronization complete (${result.changedCount} file(s) updated).`);
