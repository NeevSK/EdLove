import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  collectGovernanceInventory,
  detectOverrideMismatches,
  parseWorkspaceYamlGovernance,
} from '../lib/deps-inventory.mjs';

describe('deps-inventory', () => {
  it('parses direct, selector (>), alias, removed overrides, patches, and release-age excludes strictly', () => {
    const ws = [
      'minimumReleaseAge: 1440',
      'allowUnusedPatches: false',
      'minimumReleaseAgeExclude:',
      "  - 'vite@8.4.3'",
      "  - 'expo-*'",
      'overrides:',
      '  "@unimodules/core": \'-\'',
      "  expo: '~59.0.5'",
      "  '@shopify/react-native-skia': 'npm:react-native-skia@^3.13.1'",
      '  "@typescript-eslint/parser>typescript": "npm:@typescript/typescript6@^6.0.2"',
      'patchedDependencies:',
      "  '@zenstackhq/server@3.10.5': patches/@zenstackhq__server@3.10.3.patch",
      "  'my-pkg@1.0.0': node_modules/.pnpm-config/shared/my-pkg@1.0.0.patch",
      'allowBuilds:',
      '  expo: true',
      '  koffi: false',
      'packageExtensions:',
      '  dependency-cruiser:',
      '    dependencies:',
      '      typescript: "npm:@typescript/typescript6@^6.0.2"',
    ].join('\n');

    const parsed = parseWorkspaceYamlGovernance(ws);
    assert.equal(parsed.minimumReleaseAgeMinutes, 1440);
    assert.equal(parsed.allowUnusedPatches, false);
    assert.deepEqual(parsed.directOverrides, { expo: '~59.0.5' });
    assert.deepEqual(parsed.removedOverrides, ['@unimodules/core']);
    assert.deepEqual(parsed.aliasOverrides, { '@shopify/react-native-skia': 'npm:react-native-skia@^3.13.1' });
    assert.equal(parsed.selectorOverrides.length, 1);
    assert.equal(parsed.selectorOverrides[0].selector, '@typescript-eslint/parser>typescript');
    assert.equal(parsed.patchedDependencies.length, 2);
    assert.equal(parsed.patchedDependencies[0].versionMismatch, true);
    assert.equal(parsed.patchedDependencies[0].source, 'local');
    assert.equal(parsed.patchedDependencies[1].source, 'configDependency');
    assert.equal(parsed.allowBuilds.length, 2);
    assert.deepEqual(parsed.packageExtensions, ['dependency-cruiser']);
  });

  it('detects override mismatches, stale exact release-age excludes, and unused expo doctor excludes', () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'deps-inv-'));
    try {
      mkdirSync(path.join(tmp, 'apps', 'gurudevi-mobile'), { recursive: true });
      mkdirSync(path.join(tmp, 'patches'), { recursive: true });
      writeFileSync(path.join(tmp, 'patches', 'foo@1.0.0.patch'), 'diff', 'utf8');
      writeFileSync(
        path.join(tmp, 'pnpm-workspace.yaml'),
        [
          'minimumReleaseAge: 1440',
          'minimumReleaseAgeExclude:',
          "  - 'vite@8.4.3'",
          'overrides:',
          "  expo: '~58.1.3'",
          'patchedDependencies:',
          "  'foo@1.0.1': patches/foo@1.0.0.patch",
        ].join('\n'),
        'utf8'
      );
      writeFileSync(
        path.join(tmp, 'package.json'),
        JSON.stringify({
          name: 'root',
          engines: { node: '>=24.0.0 <25' },
          dependencies: { expo: '~59.0.5', vite: '8.4.4' },
        }),
        'utf8'
      );
      writeFileSync(
        path.join(tmp, 'apps', 'gurudevi-mobile', 'package.json'),
        JSON.stringify({
          name: 'gurudevi-mobile',
          dependencies: { expo: '~59.0.5' },
          expo: {
            install: { exclude: ['react-native'] },
            doctor: { reactNativeDirectoryCheck: { exclude: ['expo-av'] } },
          },
        }),
        'utf8'
      );

      assert.equal(detectOverrideMismatches(tmp).length, 2);
      const inv = collectGovernanceInventory(tmp);
      assert.equal(inv.summary.staleExcludeCount, 1);
      assert.equal(inv.summary.patchMismatchCount, 1);
      assert.equal(inv.summary.unusedDoctorExcludeCount, 1);
      assert.equal(inv.exclusions.expoInstallExclude[0].stillInstalled, false);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
