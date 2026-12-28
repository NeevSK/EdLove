/**
 * scripts/lib/host-env.mjs
 *
 * Cross-OS Host Environment, Package Manager & Tool Capability Probe.
 * Single source of truth for OS detection, shell awareness, binary resolution,
 * and OS-appropriate install hints (winget / scoop / choco / brew / apt / dnf / pacman / cargo / npm / mise).
 */

import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

let cachedHostEnv = null;
const PACKAGE_MANAGERS = [
  { id: 'mise', cmd: 'mise', platforms: ['win32', 'darwin', 'linux'] },
  { id: 'winget', cmd: 'winget', platforms: ['win32'] },
  { id: 'scoop', cmd: 'scoop', platforms: ['win32'] },
  { id: 'choco', cmd: 'choco', platforms: ['win32'] },
  { id: 'brew', cmd: 'brew', platforms: ['darwin', 'linux'] },
  { id: 'apt', cmd: 'apt-get', platforms: ['linux'] },
  { id: 'dnf', cmd: 'dnf', platforms: ['linux'] },
  { id: 'pacman', cmd: 'pacman', platforms: ['linux'] },
  { id: 'cargo', cmd: 'cargo', platforms: ['win32', 'darwin', 'linux'] },
  { id: 'npm', cmd: 'npm', platforms: ['win32', 'darwin', 'linux'] },
  { id: 'pnpm', cmd: 'pnpm', platforms: ['win32', 'darwin', 'linux'] },
];

function detectWsl() {
  if (process.platform !== 'linux') return false;
  if (process.env.WSL_DISTRO_NAME || process.env.WSL_INTEROP) return true;
  try {
    return fs.readFileSync('/proc/version', 'utf8').toLowerCase().includes('microsoft');
  } catch {
    return false;
  }
}

/**
 * Locate an executable on PATH without spawning a heavy shell when possible.
 * Returns { found: boolean, binary: string | null, source: string | null }.
 */
export function locateBinary(cmd, { timeout = 2000, wingetId = null } = {}) {
  const finder = process.platform === 'win32' ? 'where.exe' : 'which';
  try {
    const out = execFileSync(finder, [cmd], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout,
    }).trim();
    if (out) {
      const first = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)[0];
      if (first) return { found: true, binary: first, source: 'path' };
    }
  } catch {
    // Continue to OS fallbacks
  }

  // Windows WinGet Packages directory fallback (when PATH wasn't refreshed)
  if (process.platform === 'win32' && process.env.LOCALAPPDATA && wingetId) {
    const wingetDir = path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages');
    if (fs.existsSync(wingetDir)) {
      try {
        const matched = fs.readdirSync(wingetDir).find((d) => d.toLowerCase().startsWith(wingetId.toLowerCase()));
        if (matched) {
          const candidateBin = path.join(wingetDir, matched, `${cmd}.exe`);
          if (fs.existsSync(candidateBin)) {
            return { found: true, binary: candidateBin, source: 'winget-packages' };
          }
        }
      } catch {}
    }
  }

  return { found: false, binary: null, source: null };
}

/** Quick version probe with safe timeout and optional cwd override (defaults to homedir for global CLIs). */
export function probeCommandVersion(checkCmd, { timeout = 3000, cwd = os.homedir() } = {}) {
  try {
    const out = execSync(checkCmd, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout,
    }).trim();
    return { ok: true, version: out.split(/\r?\n/)[0] || '' };
  } catch {
    return { ok: false, version: '' };
  }
}

/** Return cached host environment facts & available package managers. */
export function getHostEnv({ refresh = false } = {}) {
  if (cachedHostEnv && !refresh) return cachedHostEnv;

  const platform = process.platform;
  const isWindows = platform === 'win32';
  const isMac = platform === 'darwin';
  const isLinux = platform === 'linux';
  const isWsl = detectWsl();
  const shell = isWindows
    ? (process.env.ComSpec || 'powershell.exe')
    : (process.env.SHELL || '/bin/sh');

  const packageManagers = {};
  const availableManagers = [];

  for (const pm of PACKAGE_MANAGERS) {
    if (!pm.platforms.includes(platform)) continue;
    const hit = locateBinary(pm.cmd, { timeout: 1500 });
    let installed = hit.found;
    let binary = hit.binary;
    // On Windows some tools (e.g., mise) may live as shims or PowerShell aliases; confirm quickly
    if (!installed && isWindows && (pm.id === 'mise' || pm.id === 'winget')) {
      const ver = probeCommandVersion(`${pm.cmd} --version`, { timeout: 1500 });
      if (ver.ok) {
        installed = true;
        binary = pm.cmd;
      }
    }
    packageManagers[pm.id] = { id: pm.id, cmd: pm.cmd, installed, binary };
    if (installed) availableManagers.push(pm.id);
  }

  cachedHostEnv = {
    platform,
    osLabel: isWindows ? 'Windows' : isMac ? 'macOS' : isWsl ? 'Linux (WSL)' : isLinux ? 'Linux' : platform,
    arch: process.arch,
    isWindows,
    isMac,
    isLinux,
    isWsl,
    nodeVersion: process.version,
    homeDir: os.homedir(),
    shell,
    packageManagers,
    availableManagers,
    detectedAt: new Date().toISOString(),
  };
  return cachedHostEnv;
}

/** Build a structured installer plan for a tool spec matching the given (or current) hostEnv. */
export function resolveInstallPlan(toolSpec, hostEnv = getHostEnv()) {
  if (!toolSpec) return null;
  const platform = hostEnv?.platform || process.platform;
  const allowedPlatforms = toolSpec.platforms || ['win32', 'darwin', 'linux'];
  if (!allowedPlatforms.includes(platform)) {
    return { status: 'unsupported_os', manager: null, cmd: null, args: [], display: `Not supported on ${platform}` };
  }

  const installers = toolSpec.installers || {};
  const avail = new Set(hostEnv?.availableManagers || []);

  // Preferred installer order per OS (pnpm before npm for JS tools)
  const orderByPlatform = {
    win32: ['winget', 'scoop', 'choco', 'mise', 'pnpm', 'npm', 'cargo', 'manual'],
    darwin: ['brew', 'mise', 'pnpm', 'npm', 'cargo', 'manual'],
    linux: ['mise', 'apt', 'dnf', 'pacman', 'brew', 'pnpm', 'npm', 'cargo', 'manual'],
  };
  const order = orderByPlatform[platform] || ['mise', 'pnpm', 'npm', 'cargo', 'manual'];

  // First pass: installer whose package manager is actually present on this host
  for (const mgr of order) {
    const spec = installers[mgr];
    if (!spec) continue;
    if (mgr === 'manual' || avail.has(mgr)) {
      return toInstallPlanObject(mgr, spec);
    }
  }

  // Second pass: prefer direct/official manual hint over suggesting an uninstalled manager
  if (installers.manual) {
    return toInstallPlanObject('manual', installers.manual, false);
  }
  for (const mgr of order) {
    const spec = installers[mgr];
    if (spec) return toInstallPlanObject(mgr, spec, true);
  }

  // Legacy fallback: only honor wingetId on Windows
  if (platform === 'win32' && toolSpec.wingetId) {
    return {
      manager: 'winget',
      cmd: 'winget',
      args: ['install', '--id', toolSpec.wingetId, '-e', '--accept-package-agreements', '--accept-source-agreements'],
      display: `winget install --id ${toolSpec.wingetId} -e`,
      managerMissing: !avail.has('winget'),
    };
  }
  if (toolSpec.npmPkg) {
    if (avail.has('pnpm') && toolSpec.npmPkg !== 'pnpm') {
      return {
        manager: 'pnpm',
        cmd: 'pnpm',
        args: ['add', '-g', toolSpec.npmPkg],
        display: `pnpm add -g ${toolSpec.npmPkg}`,
        managerMissing: false,
      };
    }
    return {
      manager: 'npm',
      cmd: 'npm',
      args: ['install', '-g', toolSpec.npmPkg],
      display: `npm install -g ${toolSpec.npmPkg}`,
      managerMissing: !avail.has('npm'),
    };
  }
  if (toolSpec.cargo) {
    return {
      manager: 'cargo',
      cmd: 'cargo',
      args: ['install', toolSpec.cargo],
      display: `cargo install ${toolSpec.cargo}`,
      managerMissing: !avail.has('cargo'),
    };
  }

  return toolSpec.installHint && (!toolSpec.installHint.startsWith('winget ') || platform === 'win32')
    ? { manager: 'manual', cmd: null, args: [], display: toolSpec.installHint, managerMissing: false }
    : null;
}

function toInstallPlanObject(manager, spec, managerMissing = false) {
  if (typeof spec === 'string') {
    const parts = spec.trim().split(/\s+/);
    return {
      manager,
      cmd: manager === 'manual' ? null : parts[0],
      args: manager === 'manual' ? [] : parts.slice(1),
      display: spec,
      managerMissing,
    };
  }
  return {
    manager,
    cmd: spec.cmd || null,
    args: Array.isArray(spec.args) ? spec.args : [],
    display: spec.display || [spec.cmd, ...(spec.args || [])].filter(Boolean).join(' '),
    managerMissing,
  };
}

/** Check if a command exists on the current host (cached lightweight helper). */
export function isCommandAvailable(cmd, options = {}) {
  const hit = locateBinary(cmd, options);
  if (hit.found) return true;
  if (process.platform === 'win32') {
    return probeCommandVersion(`${cmd} --version`, { timeout: options.timeout || 1500 }).ok;
  }
  return false;
}
