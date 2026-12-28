import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { parsePep508, parsePyprojectToml, parseRequirementsTxt, pythonUvAdapter } from '../lib/adapters/python-uv.mjs';
import { parseWorkspaceYamlGovernance } from '../lib/deps-inventory.mjs';
import { ingestProject } from '../lib/project-graph.mjs';
import { discoverProjects } from '../lib/project-registry.mjs';
import {
  inspectWorkflowYaml,
  parseJsonc,
  parseToml,
  updateTomlTools,
  updateWorkflowPnpmSetupAst,
  updateYamlOverrideEntries,
} from '../lib/structured-parsers.mjs';

describe('structured-parsers (YAML, TOML, JSONC)', () => {
  it('preserves compound || semver ranges and polyglot sections in pnpm-workspace.yaml', () => {
    const ws = [
      'packages:',
      '  - "services/*"',
      'python:',
      '  enabled: true',
      'minimumReleaseAgeExclude:',
      "  - '@intuitui-labs/a11y-gate@0.2.0 || 0.3.0'",
      "  - 'vitest@5.0.0'",
      'allowBuilds:',
      '  esbuild: true',
      '  workerd: false',
    ].join('\n');
    const parsed = parseWorkspaceYamlGovernance(ws);
    assert.deepEqual(parsed.minimumReleaseAgeExclude, ['@intuitui-labs/a11y-gate@0.2.0 || 0.3.0', 'vitest@5.0.0']);
    assert.equal(parsed.pnpmPythonEnabled, true);
    assert.equal(parsed.allowBuilds.length, 2);
  });

  it('updates YAML overrides via Document AST while preserving comments and allowBuilds', () => {
    const ws = [
      '# workspace header comment',
      'overrides:',
      "  'react-native-skia': '^3.11.0' # keep comment",
      "  '@shopify/react-native-skia': 'npm:react-native-skia@^3.11.0'",
      'allowBuilds:',
      "  'react-native-skia': true",
    ].join('\n');
    const next = updateYamlOverrideEntries(ws, 'react-native-skia', '^3.13.1');
    assert.match(next, /# workspace header comment/);
    assert.match(next, /# keep comment/);
    assert.match(next, /'react-native-skia':\s*'\^3\.13\.1'/);
    assert.match(next, /npm:react-native-skia@\^3\.13\.1/);
    assert.match(next, /allowBuilds:/);
    assert.match(next, /'react-native-skia': true/);
  });

  it('inspects and transforms GitHub Actions workflows via YAML AST', () => {
    const wf = [
      'jobs:',
      '  build:',
      '    strategy:',
      '      matrix:',
      "        node-version: ['22']",
      '    steps:',
      '      - uses: pnpm/action-setup@abc123',
      '        with:',
      '          version: 12.16.1',
      '      - uses: actions/setup-node@v4',
      '        with:',
      "          node-version: '22'",
    ].join('\n');
    const info = inspectWorkflowYaml(wf);
    assert.equal(info.valid, true);
    assert.deepEqual(info.hardcodedPnpm, ['12.16.1']);
    assert.deepEqual(info.nodeVersions, ['22']);

    const auto = updateWorkflowPnpmSetupAst(wf, 'auto');
    assert.doesNotMatch(auto, /12\.16\.1/);
    const pinned = updateWorkflowPnpmSetupAst(wf, 'pin', '12.30.1');
    assert.match(pinned, /12\.30\.1/);
  });

  it('parses and updates TOML and JSONC cleanly', () => {
    const toml = '# comment\n[tools]\nnode = "24.22.3"\npnpm = "12.29.0"\n';
    assert.equal(parseToml(toml).tools.node, '24.22.3');
    const updated = updateTomlTools(toml, { node: 'v24.24.0' });
    assert.match(updated, /# comment/);
    assert.match(updated, /node = "24\.24\.0"/);
    assert.match(updated, /pnpm = "12\.29\.0"/);

    const jsonc = '{\n  // comment\n  "compilerOptions": { "target": "ES2023", },\n}';
    assert.equal(parseJsonc(jsonc).compilerOptions.target, 'ES2023');
  });
});

describe('python-uv adapter', () => {
  it('parses PEP 508, pyproject.toml, and requirements.txt', () => {
    assert.deepEqual(parsePep508('pydantic[email]>=2.0,<3; python_version >= "3.11"'), {
      name: 'pydantic',
      spec: '>=2.0,<3',
    });
    const py = parsePyprojectToml([
      '[project]',
      'name = "engine-py"',
      'version = "0.1.0"',
      'requires-python = ">=3.11"',
      'dependencies = ["fastapi>=0.115", "uvicorn>=0.30"]',
      '[dependency-groups]',
      'dev = ["pytest>=8.0"]',
    ].join('\n'));
    assert.equal(py.name, 'engine-py');
    assert.equal(py.dependencies.fastapi, '>=0.115');
    assert.equal(py.dependencyGroups.dev.pytest, '>=8.0');
    assert.deepEqual(parseRequirementsTxt('# hdr\nhttpx==0.28.0\n-r base.txt\n'), { httpx: '==0.28.0' });
    assert.equal(pythonUvAdapter.buildLinks('fastapi', '0.115.0').pypi, 'https://pypi.org/project/fastapi/');
  });
});

describe('project-graph & project-registry', () => {
  it('ingests services/* polyglot workspaces and deduplicates nested members', () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'portal-graph-'));
    const cacheDir = mkdtempSync(path.join(os.tmpdir(), 'portal-cache-'));
    const prevCache = process.env.PORTAL_CACHE_DIR;
    process.env.PORTAL_CACHE_DIR = cacheDir;
    try {
      const repo = path.join(tmp, 'poly');
      mkdirSync(path.join(repo, 'services', 'engine-py'), { recursive: true });
      writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'poly-root', devDependencies: { vite: '^6.0.0' } }), 'utf8');
      writeFileSync(path.join(repo, 'pnpm-workspace.yaml'), 'packages:\n  - "services/*"\npython:\n  enabled: true\ncatalog:\n  react: "^19.3.1"\n', 'utf8');
      writeFileSync(path.join(repo, 'services', 'engine-py', 'package.json'), JSON.stringify({ name: 'engine-py' }), 'utf8');
      writeFileSync(path.join(repo, 'services', 'engine-py', 'pyproject.toml'), '[project]\nname = "engine-py"\ndependencies = ["numpy>=2.0"]\n', 'utf8');

      const graph = ingestProject(repo, { hostEnv: { platform: process.platform, isWindows: process.platform === 'win32', packageManagers: {} } });
      assert.equal(graph.workspace.polyglot.pythonEnabled, true);
      assert.equal(graph.workspace.polyglot.pythonManager, 'pnpm-v12');
      assert.equal(graph.python.requiresUv, false);
      assert.equal(graph.workspace.catalogCount, 1);
      assert.ok(graph.workspace.packages.some((p) => p.relDir === 'services/engine-py'));
      assert.ok(graph.adapters.includes('pnpm-node'));
      assert.ok(graph.adapters.includes('pnpm-python'));
      assert.ok(!graph.adapters.includes('python-uv'));
      assert.ok(graph.frameworks.includes('vite'));
      assert.ok(graph.frameworks.includes('python'));

      const discovered = discoverProjects({ scanRoots: [tmp], currentRoot: repo, refresh: true });
      assert.equal(discovered.length, 1);
      assert.equal(discovered[0].name, 'poly-root');
    } finally {
      if (prevCache === undefined) delete process.env.PORTAL_CACHE_DIR;
      else process.env.PORTAL_CACHE_DIR = prevCache;
      rmSync(tmp, { recursive: true, force: true });
      rmSync(cacheDir, { recursive: true, force: true });
    }
  });
});
