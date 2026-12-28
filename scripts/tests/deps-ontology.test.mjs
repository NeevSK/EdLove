import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  getCodeTierStandard,
  getCohortLookup,
  getCohortsRecord,
  getDependencyAnnotations,
  getDialectRules,
  loadDepsOntology,
} from '../lib/ontology-deps.mjs';
import { computeDependencyImpact, diffDepsVsOntology } from '../lib/reconcile-extractors.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

describe('dependency ontology loader & reconciler', () => {
  it('loads compiled deps ontology with cohorts, codeTiers, dialectRules, and external deps', () => {
    const model = loadDepsOntology(REPO_ROOT);
    assert.ok(model.dependencies.length >= 390);
    assert.ok(model.cohorts.length >= 10);
    assert.ok(model.codeTiers.length >= 9);
    assert.ok(model.dialectRules.length >= 10);

    const cohorts = getCohortsRecord(REPO_ROOT);
    assert.equal(cohorts.SACRED_NATIVE.governance, 'SACRED_INVIOLABLE');
    assert.equal(cohorts.SACRED_NATIVE.packages['react-native-reanimated'], '4.8.1');

    const lookup = getCohortLookup(REPO_ROOT);
    assert.equal(lookup.get('zod')?.canonical, '4.6.7');

    const tiers = getCodeTierStandard(REPO_ROOT);
    assert.deepEqual(tiers.ALLOWED.T0, ['T0']);
    assert.ok(tiers.FORBIDDEN_PACKAGES.T0.some((re) => re.test('react-native')));
    assert.ok(tiers.FORBIDDEN_PACKAGES.T2.some((re) => re.test('@supabase/supabase-js')));

    const ann = getDependencyAnnotations(REPO_ROOT);
    assert.equal(ann.dependency_entries.zod.role, 'validation_contracts');
    assert.ok(Object.keys(ann.global_tools).includes('pnpm'));

    const dialects = getDialectRules(REPO_ROOT);
    assert.ok(dialects.some((r) => r.id === 'react_forward_ref'));
  });

  it('detects unclassified deps, cohort drift, and app/client runtime leakage in diffDepsVsOntology', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'deps-onto-test-'));
    try {
      fs.mkdirSync(path.join(tmp, 'apps', 'web'), { recursive: true });
      fs.mkdirSync(path.join(tmp, 'packages', 'shared'), { recursive: true });
      fs.writeFileSync(
        path.join(tmp, 'package.json'),
        JSON.stringify({ name: 'root', private: true }),
      );
      fs.writeFileSync(
        path.join(tmp, 'apps', 'web', 'package.json'),
        JSON.stringify({
          name: 'web-app',
          dependencies: {
            '@repo/shared': 'workspace:*',
            zod: '4.0.0',
            'mystery-pkg': '1.0.0',
          },
        }),
      );
      fs.writeFileSync(
        path.join(tmp, 'packages', 'shared', 'package.json'),
        JSON.stringify({
          name: '@repo/shared',
          dependencies: {
            'react-native-mmkv': '4.3.2',
          },
        }),
      );

      const depsModel = {
        runtimes: [{ kind: 'web_spa' }, { kind: 'mobile_native' }, { kind: 'shared_isomorphic' }],
        codeTiers: [{ id: 'T0' }, { id: 'T3' }],
        cohorts: [{ id: 'VALIDATION_SCHEMAS' }],
        dialectRules: [],
        dependencies: [
          {
            id: 'zod',
            role: 'validation_contracts',
            runtimes: ['shared_isomorphic', 'web_spa'],
            cohort: 'VALIDATION_SCHEMAS',
            pinnedVersion: '4.6.7',
            forbiddenInTiers: [],
          },
          {
            id: 'react-native-mmkv',
            role: 'storage',
            runtimes: ['mobile_native'],
            forbiddenInTiers: ['T0'],
          },
        ],
      };

      const map = {
        packages: [
          {
            id: '@repo/shared',
            path: 'packages/shared',
            targetRuntimes: ['shared_isomorphic'],
            dependsOn: [],
          },
        ],
        apps: [
          {
            id: 'web-app',
            path: 'apps/web',
            lifecycleStatus: 'admitted',
            targetRuntimes: ['web_spa'],
            dependsOn: ['@repo/shared'],
          },
        ],
      };

      const diff = diffDepsVsOntology(tmp, depsModel, map);
      assert.deepEqual(diff.unclassifiedDeps, ['mystery-pkg']);
      assert.equal(diff.cohortPinDrift.length, 1);
      assert.equal(diff.cohortPinDrift[0].dep, 'zod');
      assert.equal(diff.runtimeSurfaceLeakage.length, 1);
      assert.equal(diff.runtimeSurfaceLeakage[0].appId, 'web-app');
      assert.equal(diff.runtimeSurfaceLeakage[0].viaWorkspaceEntity, '@repo/shared');
      assert.equal(diff.runtimeSurfaceLeakage[0].leakedDep, 'react-native-mmkv');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('computes cross-app and tier impact for tracked dependencies', () => {
    const model = loadDepsOntology(REPO_ROOT);
    const reanimated = computeDependencyImpact('react-native-reanimated', {
      depsModel: model,
      map: {
        packages: [{ id: '@repo/ui', dependsOn: [] }],
        apps: [{ id: 'gurudevi-mobile', dependsOn: ['@repo/ui'] }],
      },
    });
    assert.ok(reanimated);
    assert.equal(reanimated.role, 'animation');
    assert.deepEqual(reanimated.runtimes, ['mobile_native']);
    assert.ok(reanimated.forbiddenInTiers.includes('T0'));
    assert.ok(reanimated.affectedApps.includes('gurudevi-mobile'));
  });
});
