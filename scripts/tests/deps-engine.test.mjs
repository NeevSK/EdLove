import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  classifyCandidate,
  isExcludedFromReleaseAge,
  parseMinimumReleaseAgeConfig,
  parseTazeJson,
  updateWorkspaceOverrides,
} from '../lib/deps-engine.mjs';
import {
  appendHistoryEvent,
  buildPackageLinks,
  detectOverrideMismatches,
  loadDecisionsLedger,
  normalizeRepoUrl,
  parseWorkspaceOverrides,
  recordDecision,
} from '../lib/deps-ledger.mjs';

describe('deps-engine', () => {
  it('parses minimumReleaseAge and exclude patterns from pnpm-workspace.yaml', () => {
    const yaml = `
minimumReleaseAge: 1440
minimumReleaseAgeExclude:
  - 'react-native-skia'
  - '@shopify/react-native-skia'
  - '@expo/*'
overrides:
  react: '19.3.1'
`;
    const cfg = parseMinimumReleaseAgeConfig(yaml);
    assert.equal(cfg.minimumReleaseAgeMinutes, 1440);
    assert.deepEqual(cfg.excludePatterns, ['react-native-skia', '@shopify/react-native-skia', '@expo/*']);
    assert.equal(isExcludedFromReleaseAge('@shopify/react-native-skia', cfg.excludePatterns), true);
    assert.equal(isExcludedFromReleaseAge('@expo/agent-cli', cfg.excludePatterns), true);
    assert.equal(isExcludedFromReleaseAge('@biomejs/biome', cfg.excludePatterns), false);
  });

  it('extracts JSON array from noisy taze output', () => {
    const out = 'mise WARN missing node\n[{"name":"edlove","resolved":[]}]\nDone';
    assert.deepEqual(parseTazeJson(out), [{ name: 'edlove', resolved: [] }]);
    assert.deepEqual(parseTazeJson('no json'), []);
  });

  it('classifies candidates across all governance buckets', () => {
    const now = Date.parse('2026-11-25T12:00:00Z');

    assert.equal(
      classifyCandidate({ name: 'aislop', current: '0.22.2', target: '0.23.0', diff: 'minor', provenanceDowngraded: true }).bucket,
      'UNTRUSTED_PROVENANCE'
    );

    assert.equal(
      classifyCandidate({
        name: 'react-native-reanimated',
        current: '4.8.0',
        target: '4.9.0',
        diff: 'minor',
        cohortInfo: { governance: 'SACRED_INVIOLABLE', cohortName: 'Sacred Native' },
      }).bucket,
      'HELD_OR_SACRED'
    );

    assert.equal(
      classifyCandidate({
        name: '@biomejs/biome',
        current: '2.6.8',
        target: '2.6.9',
        diff: 'patch',
        publishedAt: '2026-11-25T06:00:00Z',
        is24hExcluded: false,
        minimumReleaseAgeMinutes: 1440,
        nowMs: now,
      }).bucket,
      'BLOCKED_24H'
    );

    assert.equal(
      classifyCandidate({
        name: 'react-native-skia',
        current: '^3.11.0',
        target: '^3.13.0',
        diff: 'minor',
        publishedAt: '2026-11-25T10:00:00Z',
        is24hExcluded: true,
        cohortInfo: { governance: 'MONOREPO_UNIVERSAL', cohortName: 'Skia' },
        minimumReleaseAgeMinutes: 1440,
        nowMs: now,
      }).bucket,
      'COHORT_SYNC'
    );

    assert.equal(
      classifyCandidate({ name: 'fallow', current: '3.45.0', target: '3.48.0', diff: 'minor', nowMs: now }).bucket,
      'SAFE_PATCH_MINOR'
    );

    assert.equal(
      classifyCandidate({ name: '@babel/traverse', current: '7.29.15', target: '8.1.3', diff: 'major', nowMs: now }).bucket,
      'MAJOR_REVIEW'
    );
  });

  it('updates pnpm-workspace.yaml overrides and npm: aliases without touching allowBuilds', () => {
    const ws = [
      'overrides:',
      "  'react-native-skia': '^3.11.0'",
      "  '@shopify/react-native-skia': 'npm:react-native-skia@^3.11.0'",
      'allowBuilds:',
      "  'react-native-skia': true",
    ].join('\n');

    const updated = updateWorkspaceOverrides(ws, 'react-native-skia', '^3.13.1');
    assert.match(updated, /'react-native-skia': '\^3\.13\.1'/);
    assert.match(updated, /'@shopify\/react-native-skia': 'npm:react-native-skia@\^3\.13\.1'/);
    assert.match(updated, /'react-native-skia': true/);
  });
});

describe('deps-ledger', () => {
  it('normalizes repository URLs and builds GitHub, changelog, docs, npm, and X.com links', () => {
    assert.equal(normalizeRepoUrl('git+https://github.com/expo/expo.git'), 'https://github.com/expo/expo');
    assert.equal(normalizeRepoUrl('github:LegendApp/legend-list'), 'https://github.com/LegendApp/legend-list');
    assert.equal(normalizeRepoUrl('git@github.com:honojs/hono.git'), 'https://github.com/honojs/hono');

    const expoLinks = buildPackageLinks({
      name: 'expo-router',
      target: '~59.0.5',
      terrainProfile: { repository_url: 'https://github.com/expo/expo' },
    });
    assert.equal(expoLinks.github, 'https://github.com/expo/expo');
    assert.equal(expoLinks.releases, 'https://github.com/expo/expo/releases');
    assert.equal(expoLinks.changelog, 'https://expo.dev/changelog');
    assert.equal(expoLinks.npm, 'https://www.npmjs.com/package/expo-router');
    assert.match(expoLinks.x, /^https:\/\/x\.com\/search\?q=.*expo-router.*&f=live$/);

    const pnpmLinks = buildPackageLinks({ name: 'pnpm', target: '12.30.1' });
    assert.equal(pnpmLinks.changelog, 'https://pnpm.io/v/12.30.1');
  });

  it('parses overrides strictly and detects workspace override mismatches without reading allowBuilds', () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'deps-ledger-drift-'));
    try {
      const wsYaml = [
        'overrides:',
        "  expo: '~58.1.3'",
        "  'react-native': '0.89.1'",
        '  "@eslint/core>typescript": "npm:@typescript/typescript6@^6.0.2"',
        'allowBuilds:',
        "  expo: true",
      ].join('\n');
      assert.deepEqual(parseWorkspaceOverrides(wsYaml), { expo: '~58.1.3', 'react-native': '0.89.1' });

      writeFileSync(path.join(tmp, 'pnpm-workspace.yaml'), wsYaml, 'utf8');
      writeFileSync(
        path.join(tmp, 'package.json'),
        JSON.stringify({ dependencies: { expo: '~59.0.5', 'react-native': '0.89.1' } }),
        'utf8'
      );
      const mismatches = detectOverrideMismatches(tmp);
      assert.equal(mismatches.length, 1);
      assert.equal(mismatches[0].name, 'expo');
      assert.equal(mismatches[0].override, '~58.1.3');
      assert.equal(mismatches[0].declared, '~59.0.5');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('persists decisions, comments, and history events', () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'deps-ledger-store-'));
    try {
      mkdirSync(path.join(tmp, 'docs', 'infra'), { recursive: true });
      recordDecision(tmp, {
        pkgName: 'typescript',
        status: 'watch',
        note: 'Verify TS6 alias before bumping',
        comment: '7.1.2 stable released',
        targetVersion: '7.1.2',
        author: 'owner',
      });
      appendHistoryEvent(tmp, {
        source: 'cli',
        status: 'passed',
        summary: 'Test upgrade run',
        packages: [{ name: 'pnpm', from: '12.29.0', to: '12.30.1' }],
      });

      const ledger = loadDecisionsLedger(tmp);
      assert.equal(ledger.decisions.typescript.status, 'watch');
      assert.equal(ledger.decisions.typescript.comments.length, 1);
      assert.equal(ledger.history.length, 1);
      assert.equal(ledger.history[0].summary, 'Test upgrade run');

      // Clearing back to none with empty note removes the record only when comments empty
      recordDecision(tmp, { pkgName: 'lodash', status: 'hold', note: 'Temp' });
      recordDecision(tmp, { pkgName: 'lodash', status: 'none', note: '' });
      assert.equal(loadDecisionsLedger(tmp).decisions.lodash, undefined);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
