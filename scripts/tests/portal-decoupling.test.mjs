import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { dartFlutterAdapter, parseDartOutdatedJson, parsePubspecYaml } from '../lib/adapters/dart-flutter.mjs';
import { pnpmNodeAdapter } from '../lib/adapters/pnpm-node.mjs';
import { detectActiveAdapters } from '../lib/adapters/registry.mjs';
import { buildDeltaDossier } from '../lib/deps-delta-dossier.mjs';
import { collectGovernanceInventory } from '../lib/deps-inventory.mjs';
import { buildPackageLinks } from '../lib/deps-ledger.mjs';
import { resolveInstallPlan } from '../lib/host-env.mjs';
import { loadPortalConfig } from '../lib/portal-config.mjs';
import { SHINY_TOOLS } from '../lib/shiny-tools.mjs';

describe('host-env multi-OS install resolution', () => {
  it('selects OS-appropriate installers without leaking winget onto macOS or Linux', () => {
    const winPlan = resolveInstallPlan(SHINY_TOOLS.rg, { platform: 'win32', availableManagers: ['winget'] });
    assert.equal(winPlan.manager, 'winget');
    assert.match(winPlan.display, /^winget install/);

    const macPlan = resolveInstallPlan(SHINY_TOOLS.rg, { platform: 'darwin', availableManagers: ['brew'] });
    assert.equal(macPlan.manager, 'brew');
    assert.equal(macPlan.display, 'brew install ripgrep');
    assert.doesNotMatch(macPlan.display, /winget/);

    const linuxPlan = resolveInstallPlan(SHINY_TOOLS.rg, { platform: 'linux', availableManagers: ['apt'] });
    assert.equal(linuxPlan.manager, 'apt');
    assert.match(linuxPlan.display, /apt-get install/);
    assert.doesNotMatch(linuxPlan.display, /winget/);

    const unsupported = resolveInstallPlan(
      { name: 'win-only', platforms: ['win32'], installers: { winget: 'winget install foo' } },
      { platform: 'darwin', availableManagers: ['brew'] }
    );
    assert.equal(unsupported.status, 'unsupported_os');
  });
});

describe('portal-config auto-detection', () => {
  it('detects standalone single-package Node repos with zero Gurudevi assumptions', () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'portal-node-'));
    try {
      writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ name: 'plain-app', dependencies: { zod: '^3.24.0' } }), 'utf8');
      const cfg = loadPortalConfig(tmp);
      assert.equal(cfg.name, 'plain-app');
      assert.deepEqual(cfg.adapters, ['pnpm-node']);
      assert.equal(cfg.enrichers.ontology.enabled, false);
      assert.equal(cfg.enrichers.rnTerrain.enabled, false);
      assert.equal(cfg.enrichers.antigravityBrains.enabled, false);
      assert.equal(cfg.ledgerPath, '.portal/deps-decisions.json');

      const inv = collectGovernanceInventory(tmp, { config: cfg });
      assert.equal(inv.available.pnpmWorkspace, false);
      assert.equal(inv.available.ontology, false);
      assert.equal(inv.available.expo, false);
      assert.equal(inv.legacyScriptOverlap.length, 0);
      assert.equal(pnpmNodeAdapter.detect(tmp, cfg), true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('detects standalone Flutter repos and hybrid repos cleanly', () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'portal-flutter-'));
    try {
      writeFileSync(
        path.join(tmp, 'pubspec.yaml'),
        [
          'name: demo_flutter',
          'version: 1.0.0+1',
          'environment:',
          '  sdk: ">=3.5.0 <4.0.0"',
          '  flutter: ">=3.24.0"',
          'dependencies:',
          '  flutter:',
          '    sdk: flutter',
          '  go_router: ^18.1.4',
          'dev_dependencies:',
          '  drift_dev: ^2.35.0',
          'dependency_overrides:',
          '  path: 1.9.1',
        ].join('\n'),
        'utf8'
      );
      const cfg = loadPortalConfig(tmp);
      assert.deepEqual(cfg.adapters, ['dart-flutter']);
      const active = detectActiveAdapters(cfg);
      assert.deepEqual(active.map((a) => a.id), ['dart-flutter']);

      const inv = dartFlutterAdapter.getInventory(tmp, cfg);
      assert.equal(inv.manifestCount, 1);
      assert.equal(inv.overrideCount, 1);
      assert.equal(inv.manifests[0].dependencies.go_router, '^18.1.4');
      assert.equal(inv.manifests[0].dependencies.flutter, 'sdk:flutter');
      assert.equal(inv.manifests[0].dependencyOverrides.path, '1.9.1');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('detects python-uv marker in hybrid repos', () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'portal-hybrid-'));
    try {
      writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ name: 'research-ui' }), 'utf8');
      writeFileSync(path.join(tmp, 'pyproject.toml'), '[project]\nname = "research"\n', 'utf8');
      const cfg = loadPortalConfig(tmp);
      assert.ok(cfg.adapters.includes('pnpm-node'));
      assert.ok(cfg.adapters.includes('python-uv'));
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('dart-flutter adapter & pub.dev links', () => {
  it('parses pubspec.yaml and dart pub outdated --json into read-only candidates', () => {
    const pub = parsePubspecYaml('name: app\ndependencies:\n  powersync: ^2.6.2\n  drift: ^2.35.0\n');
    assert.equal(pub.dependencies.powersync, '^2.6.2');

    const rows = parseDartOutdatedJson({
      packages: [
        {
          package: 'go_router',
          kind: 'direct',
          current: { version: '18.1.4' },
          resolvable: { version: '19.0.0' },
          latest: { version: '19.0.0' },
        },
        {
          package: 'collection',
          kind: 'transitive',
          current: { version: '1.18.0' },
          resolvable: { version: '1.19.0' },
          latest: { version: '1.19.0' },
        },
      ],
    }, { manifestRel: 'apps/gurudevi-flutter/pubspec.yaml' });

    assert.equal(rows.length, 1);
    assert.equal(rows[0].name, 'go_router');
    assert.equal(rows[0].bucket, 'MAJOR_REVIEW');
    assert.equal(rows[0].safeToAutoApply, false);
    assert.equal(rows[0].ecosystem, 'pub');
    assert.equal(rows[0].links.pub, 'https://pub.dev/packages/go_router');
    assert.equal(rows[0].links.npm, null);

    const links = buildPackageLinks({ name: 'drift', target: '2.36.0', ecosystem: 'pub' });
    assert.equal(links.changelog, 'https://pub.dev/packages/drift/changelog');
  });
});

describe('deps-delta-dossier graceful degradation', () => {
  it('builds a dossier cleanly without rn-terrain or ontology configured', () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'portal-dossier-'));
    try {
      mkdirSync(path.join(tmp, 'reports'), { recursive: true });
      const cfg = loadPortalConfig(tmp);
      const dos = buildDeltaDossier({
        name: 'go_router',
        fromVersion: '18.1.4',
        toVersion: '19.0.0',
        rootDir: tmp,
        ecosystem: 'pub',
        config: cfg,
        fetchLive: false,
      });
      assert.equal(dos.tiers.tier1_local.ontology, null);
      assert.equal(dos.tiers.tier1_local.rnEvalHint, null);
      assert.equal(dos.links.pub, 'https://pub.dev/packages/go_router');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
