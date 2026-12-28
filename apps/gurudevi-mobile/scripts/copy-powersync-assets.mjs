import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const target = path.resolve('public', '@powersync');

// The upstream copier is not idempotent: concurrent pnpm lifecycle hooks can
// both try to create the same directory and one exits with EEXIST. A present
// target means the workspace already has the generated worker assets.
if (!existsSync(target)) {
  const binName = process.platform === 'win32' ? 'powersync-web.cmd' : 'powersync-web';
  const candidates = [
    path.resolve('node_modules', '.bin', binName),
    path.resolve('..', '..', 'node_modules', '.bin', binName),
    path.resolve('..', '..', 'node_modules', '.pnpm', 'node_modules', '.bin', binName),
  ];
  const powersyncBin = candidates.find((p) => existsSync(p)) ?? binName;
  execFileSync(powersyncBin, ['copy-assets'], { stdio: 'inherit' });
}
