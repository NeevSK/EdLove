import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  applyToolchainSync,
  automateWorkflowPnpmSetup,
  parseMiseTools,
  pinWorkflowPnpmSetup,
  updateMiseToml,
} from '../lib/deps-toolchain.mjs';

describe('deps-toolchain', () => {
  it('parses and updates mise.toml without touching other keys', () => {
    const raw = '[tools]\nnode = "24.22.3"\npnpm = "12.29.0"\nbun = "1.4.5"\n';
    assert.deepEqual(parseMiseTools(raw), { node: '24.22.3', pnpm: '12.29.0', bun: '1.4.5' });
    const next = updateMiseToml(raw, { node: 'v24.24.0', pnpm: '^12.30.1' });
    assert.match(next, /node = "24\.24\.0"/);
    assert.match(next, /pnpm = "12\.30\.1"/);
    assert.match(next, /bun = "1\.4\.5"/);
  });

  it('converts hardcoded pnpm/action-setup version to auto packageManager mode and supports explicit pin mode', () => {
    const wf = [
      '      - name: Setup pnpm',
      '        uses: pnpm/action-setup@b906affcce14559ad1aafd4ab0e942779e9f58b1',
      '        with:',
      '          version: 12.16.1',
      '',
      '      - name: Setup Node',
    ].join('\n');

    const auto = automateWorkflowPnpmSetup(wf);
    assert.doesNotMatch(auto, /version:\s*12\.16\.1/);
    assert.match(auto, /uses: pnpm\/action-setup@b906aff/);
    assert.match(auto, /Setup Node/);

    const pinned = pinWorkflowPnpmSetup(wf, '12.30.1');
    assert.match(pinned, /version: 12\.30\.1/);
  });

  it('respects dryRun and explicit scope isolation in applyToolchainSync', () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'deps-tc-'));
    try {
      mkdirSync(path.join(tmp, '.github', 'workflows'), { recursive: true });
      writeFileSync(path.join(tmp, '.nvmrc'), '24.22.3\n', 'utf8');
      writeFileSync(path.join(tmp, 'mise.toml'), '[tools]\nnode = "24.22.3"\npnpm = "12.30.1"\n', 'utf8');
      writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ packageManager: 'pnpm@12.30.1' }), 'utf8');
      writeFileSync(
        path.join(tmp, '.github', 'workflows', 'ci.yml'),
        '      - uses: pnpm/action-setup@abc\n        with:\n          version: 12.16.1\n',
        'utf8'
      );

      // Dry-run changes nothing on disk
      const dry = applyToolchainSync(tmp, { scope: 'ci', dryRun: true, workflowMode: 'auto' });
      assert.equal(dry.changedCount, 1);
      assert.match(readFileSync(path.join(tmp, '.github', 'workflows', 'ci.yml'), 'utf8'), /12\.16\.1/);

      // Local scope does not touch CI workflows
      applyToolchainSync(tmp, { scope: 'local', targets: { node: '24.24.0' }, dryRun: false });
      assert.equal(readFileSync(path.join(tmp, '.nvmrc'), 'utf8').trim(), '24.24.0');
      assert.match(readFileSync(path.join(tmp, '.github', 'workflows', 'ci.yml'), 'utf8'), /12\.16\.1/);

      // CI scope converts workflow cleanly
      applyToolchainSync(tmp, { scope: 'ci', dryRun: false, workflowMode: 'auto' });
      assert.doesNotMatch(readFileSync(path.join(tmp, '.github', 'workflows', 'ci.yml'), 'utf8'), /12\.16\.1/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
