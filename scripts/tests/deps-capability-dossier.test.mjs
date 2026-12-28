import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { collectCapabilityMap } from '../lib/deps-capability-map.mjs';
import { buildDeltaDossier, classifyVersionGap, compressReleaseNotes } from '../lib/deps-delta-dossier.mjs';

describe('deps-capability-map (ontology-backed Day-1 lookup + CLI/Rust tools)', () => {
  it('derives capabilities from deps-map.yaml ontology and audits Rust/runtime/cloud CLIs', async () => {
    const map = await collectCapabilityMap(process.cwd());
    assert.equal(map.source, 'docs/architecture/ontology/instances/deps-map.yaml');
    assert.ok(map.capabilityCount >= 14);
    assert.ok(map.packageCount >= 400);
    const lists = map.capabilities.find((c) => c.id === 'lists');
    assert.ok(lists, 'lists role must exist in ontology');
    assert.ok(lists.packages.some((p) => p.name === '@legendapp/list'), '@legendapp/list must be in lists role');
    const testing = map.capabilities.find((c) => c.id === 'testing');
    assert.ok(testing, 'testing role must exist in ontology');
    assert.ok(map.cohorts.some((c) => c.id === 'BEDROCK_BABEL_7'), 'BEDROCK_BABEL_7 cohort must be exposed');
    assert.ok(map.tools.total >= 25, 'expanded CLI & Rust registry must be probed');
    assert.ok(map.tools.byCategory.rust.length >= 15);
    assert.ok(map.tools.byCategory.runtime.length >= 6);
    assert.ok(map.tools.byCategory.cloud.length >= 5);
  });
});

describe('deps-delta-dossier (cumulative changelog compression)', () => {
  it('classifies semver gaps accurately', () => {
    assert.equal(classifyVersionGap('58.1.3', '59.0.5').kind, 'major-jump');
    assert.equal(classifyVersionGap('12.0.1', '12.1.2').kind, 'minor-chain');
    assert.equal(classifyVersionGap('2.119.2', '2.119.5').kind, 'patch-chain');
    assert.equal(classifyVersionGap('4.0.0', '4.0.0-next.6').kind, 'prerelease');
  });

  it('compresses intermediate release notes into 4 decision buckets', () => {
    const compressed = compressReleaseNotes([
      {
        tag_name: 'v1.2.0',
        body: '- BREAKING: removed legacy foo()\n- feat(list): added sticky headers\n- fix(scroll): fixed flicker on Android',
      },
      {
        tag_name: 'v1.3.0',
        body: '- Deprecated oldBar() in favor of newBar()\n- security: patched CVE-2026-1234',
      },
    ]);
    assert.equal(compressed.breaking.length, 1);
    assert.equal(compressed.deprecations.length, 1);
    assert.equal(compressed.features.length, 1);
    assert.equal(compressed.fixesAndSecurity.length, 2);
  });

  it('compresses heading-aware emoji bullets, extracts examples & doc links', () => {
    const compressed = compressReleaseNotes([
      {
        tag_name: 'v3.15.0',
        body: '### Bug Fixes\n\n* **🎨:** don\'t truncate fractional arguments on native ([f11bab2](https://github.com/wcandillon/react-native-skia/commit/f11bab2))\n\n### Features\n\n* **🌐:** new shader helper\n\nSee https://wcandillon.github.io/react-native-skia/docs/canvas\n\n```tsx\nimport { Canvas } from "react-native-skia";\n```',
      },
    ]);
    assert.equal(compressed.fixesAndSecurity.length, 1);
    assert.equal(compressed.features.length, 1);
    assert.equal(compressed.examples.length, 1);
    assert.equal(compressed.docLinks.length, 1);
    assert.equal(compressed.totalBulletsParsed, 2);
  });

  it('builds a dossier with GitHub compare, Context7 get-upgrade-guide, and rn-terrain links', () => {
    const dossier = buildDeltaDossier({
      name: 'expo',
      fromVersion: '58.1.3',
      toVersion: '59.0.5',
      rootDir: process.cwd(),
      fetchLive: false,
    });
    assert.equal(dossier.gap.kind, 'major-jump');
    assert.ok(dossier.links.changelog.includes('expo.dev'));
    assert.ok(dossier.links.x.includes('x.com'));
    assert.ok(dossier.context7.queryDocsParams.version === '59.0.5');
    assert.equal(dossier.procedure.length, 5);
  });
});
