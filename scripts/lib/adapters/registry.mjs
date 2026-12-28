/**
 * scripts/lib/adapters/registry.mjs
 *
 * Pluggable Ecosystem Adapter Registry.
 * Auto-detects active adapters for a repo via `portal-config.mjs` and combines
 * their inventory & scan results into a unified shape for CLI and Portal UI.
 */

import { dartFlutterAdapter } from './dart-flutter.mjs';
import { pnpmNodeAdapter } from './pnpm-node.mjs';
import { pythonUvAdapter } from './python-uv.mjs';

export const BUILTIN_ADAPTERS = [pnpmNodeAdapter, dartFlutterAdapter, pythonUvAdapter];

/** Return adapters active for the given repo config. */
export function detectActiveAdapters(config, adapters = BUILTIN_ADAPTERS) {
  const requested = new Set(config?.adapters || []);
  return adapters.filter((adapter) => {
    if (requested.size > 0 && requested.has(adapter.id)) return adapter.detect(config.rootDir, config);
    return adapter.detect(config.rootDir, config);
  });
}

/** Summarize adapter metadata for `/api/portal/config` and UI rendering. */
export function describeActiveAdapters(config, adapters = BUILTIN_ADAPTERS) {
  return detectActiveAdapters(config, adapters).map((a) => ({
    id: a.id,
    label: a.label,
    ecosystem: a.ecosystem,
    capabilities: a.capabilities,
  }));
}

/** Run supplementary (non-npm) adapter inventories alongside primary governance inventory. */
export function collectEcosystemInventories(config, hostEnv, adapters = BUILTIN_ADAPTERS) {
  const results = {};
  for (const adapter of detectActiveAdapters(config, adapters)) {
    if (typeof adapter.getInventory !== 'function') continue;
    try {
      results[adapter.id] = adapter.getInventory(config.rootDir, config, hostEnv);
    } catch (err) {
      results[adapter.id] = { adapterId: adapter.id, error: err.message };
    }
  }
  return results;
}

/** Run supplementary (non-npm) adapter update scans and return normalized candidates + status. */
export async function scanSupplementaryAdapters(config, hostEnv, options = {}, adapters = BUILTIN_ADAPTERS) {
  const extraCandidates = [];
  const adapterReports = [];

  for (const adapter of detectActiveAdapters(config, adapters)) {
    if (adapter.id === 'pnpm-node') continue; // Primary scan handled by deps-engine directly
    if (typeof adapter.scan !== 'function') continue;
    try {
      const report = await adapter.scan(config.rootDir, config, hostEnv, options);
      adapterReports.push({
        id: adapter.id,
        label: adapter.label,
        ecosystem: adapter.ecosystem,
        status: report.status || 'ok',
        tool: report.tool || null,
        installHint: report.installHint || null,
        count: (report.candidates || []).length,
        detail: report.detail || null,
      });
      for (const c of report.candidates || []) {
        extraCandidates.push({ ...c, ecosystem: adapter.ecosystem, adapterId: adapter.id });
      }
    } catch (err) {
      adapterReports.push({
        id: adapter.id,
        label: adapter.label,
        ecosystem: adapter.ecosystem,
        status: 'error',
        count: 0,
        detail: err.message,
      });
    }
  }

  return { candidates: extraCandidates, reports: adapterReports };
}
