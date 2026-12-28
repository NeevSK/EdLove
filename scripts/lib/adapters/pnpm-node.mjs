/**
 * scripts/lib/adapters/pnpm-node.mjs
 *
 * Core Node / pnpm ecosystem adapter.
 * Thin wrapper around existing `deps-inventory.mjs` and `deps-engine.mjs`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { collectGovernanceInventory } from '../deps-inventory.mjs';
import { scanDependencies } from '../deps-engine.mjs';
import { buildPackageLinks } from '../deps-ledger.mjs';

export const pnpmNodeAdapter = {
  id: 'pnpm-node',
  label: 'Node / pnpm',
  ecosystem: 'npm',
  capabilities: {
    inventory: true,
    scan: true,
    apply: true,
    dossier: true,
  },

  detect(rootDir) {
    return (
      fs.existsSync(path.join(rootDir, 'package.json')) ||
      fs.existsSync(path.join(rootDir, 'pnpm-workspace.yaml'))
    );
  },

  getInventory(rootDir, config) {
    return collectGovernanceInventory(rootDir, { config });
  },

  async scan(rootDir, config, hostEnv, options = {}) {
    return scanDependencies({
      rootDir,
      config,
      hostEnv,
      includePrerelease: options.includePrerelease !== false,
    });
  },

  buildLinks(pkgName, target, ctx = {}) {
    return buildPackageLinks({ name: pkgName, target, ecosystem: 'npm', ...ctx });
  },
};
