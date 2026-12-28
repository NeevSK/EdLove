/**
 * scripts/lib/deps-toolchain.mjs
 *
 * Atomic Scoped Toolchain Manager (local | global | ci | external_app | shinyTools).
 * Single owner for:
 *   - Local repo pins: .nvmrc, mise.toml, package.json (packageManager, engines.node), packages/*\/package.json
 *   - Global laptop state: ~/.config/mise/config.toml, mise ls, unused prunable copies, PATH order
 *   - CI / Env files: .devcontainer/*, dagger.ts, scripts/setup-wsl-native.sh, issue template,
 *     and .github/workflows/*.yml (node-version + pnpm/action-setup version -> auto packageManager mode)
 *   - Read-only awareness of external_app binaries (e.g., OpenAI Codex bundled node.exe)
 *   - Shiny Tools detection (delegated to scripts/lib/shiny-tools.mjs)
 */

import { execFileSync, execSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { auditAllShinyTools } from './shiny-tools.mjs';
import { listWorkspaceManifestPaths } from './deps-inventory.mjs';
import { getHostEnv, isCommandAvailable, resolveInstallPlan } from './host-env.mjs';
import { SHINY_TOOLS } from './shiny-tools.mjs';
import { inspectWorkflowYaml, parseToml, updateTomlTools, updateWorkflowPnpmSetupAst } from './structured-parsers.mjs';

/** Parse `[tools]` entries from a mise TOML file using `smol-toml`. */
export function parseMiseTools(tomlText = '') {
  try {
    const data = parseToml(tomlText);
    const tools = data?.tools;
    if (!tools || typeof tools !== 'object') return {};
    const out = {};
    for (const [k, v] of Object.entries(tools)) {
      out[k] = typeof v === 'string' ? v : (v?.version ? String(v.version) : String(v));
    }
    return out;
  } catch {
    return {};
  }
}

/** Update `key = "val"` inside `[tools]` of a mise TOML file using `smol-toml` validation. */
export function updateMiseToml(tomlText, updates = {}) {
  return updateTomlTools(tomlText, updates);
}

/**
 * Strip hardcoded `with.version` under `pnpm/action-setup@...` via YAML AST so GitHub Actions
 * automatically reads `packageManager` from root package.json (zero future CI drift).
 */
export function automateWorkflowPnpmSetup(yamlText) {
  return updateWorkflowPnpmSetupAst(yamlText, 'auto');
}

/** Replace hardcoded `with.version` under `pnpm/action-setup@...` with an explicit version via YAML AST. */
export function pinWorkflowPnpmSetup(yamlText, pnpmVersion) {
  return updateWorkflowPnpmSetupAst(yamlText, 'pin', pnpmVersion);
}

function safeRun(cmd, args, cwd, timeout = 4000) {
  try {
    return execFileSync(cmd, args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout,
      shell: false,
    }).trim();
  } catch {
    return null;
  }
}

function readLocalSsot(rootDir) {
  const pkgPath = path.join(rootDir, 'package.json');
  const pkg = existsSync(pkgPath) ? JSON.parse(readFileSync(pkgPath, 'utf8')) : {};
  const nvmrcPath = path.join(rootDir, '.nvmrc');
  const misePath = path.join(rootDir, 'mise.toml');
  const rustPath = path.join(rootDir, 'rust-toolchain.toml');

  const node = existsSync(nvmrcPath) ? readFileSync(nvmrcPath, 'utf8').trim() : null;
  const nodeMajor = node ? node.split('.')[0] : null;
  const pnpm = pkg.packageManager?.match(/^pnpm@(.+)$/)?.[1] || null;
  const miseTools = existsSync(misePath) ? parseMiseTools(readFileSync(misePath, 'utf8')) : {};
  const bun = miseTools.bun || null;
  const typescript = (pkg.devDependencies?.typescript || '').replace(/^[\^~]/, '') || null;
  const turbo = (pkg.devDependencies?.turbo || '').replace(/^[\^~]/, '') || null;
  const rust = existsSync(rustPath)
    ? readFileSync(rustPath, 'utf8').match(/channel\s*=\s*"([^"]+)"/)?.[1] || null
    : null;

  return { node, nodeMajor, pnpm, bun, typescript, turbo, rust, miseTools, nodeEngine: pkg.engines?.node || null };
}

/** Detect hardcoded `pnpm/action-setup` version pins and node-version drift in CI workflows. */
export function inspectCiTargets(rootDir, ssot) {
  const targets = [];
  const checkTarget = (rel, checkFn) => {
    const abs = path.join(rootDir, rel);
    if (!existsSync(abs)) return;
    const raw = readFileSync(abs, 'utf8');
    const result = checkFn(raw);
    targets.push({ file: rel, ...result });
  };

  checkTarget('.devcontainer/Dockerfile', (c) => {
    const next = c
      .replace(/ARG NODE_VERSION=\d+/g, `ARG NODE_VERSION=${ssot.nodeMajor}`)
      .replace(/ARG PNPM_VERSION=[^\r\n]+/g, `ARG PNPM_VERSION=${ssot.pnpm}`)
      .replace(/# Base image with Node\.js \d+, pnpm [^,]+,/g, `# Base image with Node.js ${ssot.nodeMajor}, pnpm ${ssot.pnpm},`)
      .replace(/typescript@[^\s\r\n\\]+/g, `typescript@${ssot.typescript}`);
    return { scope: 'ci', label: 'devcontainer dockerfile', drifted: next !== c, detail: next !== c ? 'node/pnpm/ts pin differs from SSoT' : 'aligned' };
  });

  checkTarget('.devcontainer/devcontainer.json', (c) => {
    const next = c
      .replace(/"NODE_VERSION":\s*"[^"]+"/g, `"NODE_VERSION": "${ssot.nodeMajor}"`)
      .replace(/"PNPM_VERSION":\s*"[^"]+"/g, `"PNPM_VERSION": "${ssot.pnpm}"`);
    return { scope: 'ci', label: 'devcontainer json', drifted: next !== c, detail: next !== c ? 'NODE_VERSION/PNPM_VERSION differs' : 'aligned' };
  });

  checkTarget('dagger.ts', (c) => {
    const next = c.replace(/pnpm@\d+(\.\d+)*/g, `pnpm@${ssot.pnpm}`);
    return { scope: 'ci', label: 'dagger pipeline', drifted: next !== c, detail: next !== c ? 'pnpm@ version differs' : 'aligned' };
  });

  checkTarget('scripts/setup-wsl-native.sh', (c) => {
    const next = c
      .replace(/setup_\d+\.x/g, `setup_${ssot.nodeMajor}.x`)
      .replace(/Installing Node\.js \d+ & PNPM/g, `Installing Node.js ${ssot.nodeMajor} & PNPM`)
      .replace(/pnpm@\d+(\.\d+)*/g, `pnpm@${ssot.pnpm}`);
    return { scope: 'ci', label: 'wsl setup script', drifted: next !== c, detail: next !== c ? 'node/pnpm version differs' : 'aligned' };
  });

  checkTarget('.github/ISSUE_TEMPLATE/security_advisory.yml', (c) => {
    const next = c.replace(/- pnpm:\s*[^\r\n]+/g, `- pnpm: ${ssot.pnpm}`);
    return { scope: 'ci', label: 'issue template', drifted: next !== c, detail: next !== c ? 'pnpm version differs' : 'aligned' };
  });

  const wfDir = path.join(rootDir, '.github', 'workflows');
  const workflows = [];
  if (existsSync(wfDir)) {
    for (const wf of readdirSync(wfDir).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml')).sort()) {
      const rel = `.github/workflows/${wf}`;
      const raw = readFileSync(path.join(rootDir, rel), 'utf8');
      const wfInfo = inspectWorkflowYaml(raw);
      const hardcodedPnpm = wfInfo.hardcodedPnpm;
      const hasAutoPnpm = wfInfo.hasAutoPnpm;
      const nodeMatrixDrift = ssot.nodeMajor
        ? wfInfo.nodeVersions.some((v) => String(v) !== String(ssot.nodeMajor))
        : false;
      const drifted = hardcodedPnpm.length > 0 || nodeMatrixDrift;
      workflows.push({
        file: rel,
        pnpmMode: hardcodedPnpm.length > 0 ? 'hardcoded' : hasAutoPnpm ? 'auto_packageManager' : 'none',
        hardcodedPnpm,
        nodeMatrixDrift,
        drifted,
      });
      if (drifted) {
        targets.push({
          file: rel,
          scope: 'ci',
          label: `workflow ${wf}`,
          drifted: true,
          detail: hardcodedPnpm.length > 0 ? `hardcoded pnpm ${hardcodedPnpm.join(', ')} (can auto-read packageManager)` : 'node-version matrix differs',
        });
      }
    }
  }

  return { targets, workflows, driftedCount: targets.filter((t) => t.drifted).length };
}

/** Read global mise config, active/old installs, PATH binaries, and external app-bundled copies. */
function inspectGlobalMachine(rootDir, hostEnv = getHostEnv()) {
  const globalConfigPath = path.join(os.homedir(), '.config', 'mise', 'config.toml');
  const globalTools = existsSync(globalConfigPath) ? parseMiseTools(readFileSync(globalConfigPath, 'utf8')) : {};
  const miseInstalled = hostEnv?.packageManagers?.mise?.installed ?? isCommandAvailable('mise', { timeout: 1500 });

  let miseInstalls = [];
  let prunableInstalls = [];
  let miseStatus = miseInstalled ? 'installed' : 'not_installed';
  if (miseInstalled) {
    const miseJsonRaw = safeRun('mise', ['ls', '--json'], rootDir, 5000);
    if (miseJsonRaw) {
      try {
        const parsed = JSON.parse(miseJsonRaw);
        for (const [tool, list] of Object.entries(parsed)) {
          for (const item of list) {
            const entry = {
              tool,
              version: item.version,
              active: Boolean(item.active),
              requested: item.requested_version || null,
              source: item.source?.path || null,
            };
            miseInstalls.push(entry);
            if (!entry.active) prunableInstalls.push(entry);
          }
        }
      } catch {
        miseStatus = 'parse_error';
      }
    } else {
      miseStatus = 'unavailable';
    }
  }

  // Locate binaries on PATH to surface external_app copies (e.g., Codex's node.exe)
  const externalApps = [];
  const pathHits = {};
  const finder = hostEnv.isWindows ? 'where.exe' : 'which';
  for (const bin of ['node', 'pnpm', 'bun']) {
    const out = safeRun(finder, [bin], rootDir, 3000);
    if (!out) continue;
    const lines = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    pathHits[bin] = lines;
    for (const hit of lines) {
      const lower = hit.toLowerCase();
      if (lower.includes('mise')) continue;
      if (lower.includes('codex') || lower.includes('cursor') || lower.includes('vscode') || lower.includes('openai')) {
        const ver = safeRun(hit, ['-v'], rootDir, 2000);
        externalApps.push({ tool: bin, path: hit, version: ver, readOnly: true, note: 'App-bundled binary — never modify.' });
      }
    }
  }

  return {
    globalConfigPath,
    globalTools,
    miseInstalled,
    miseStatus,
    miseInstallHint: miseInstalled ? null : (resolveInstallPlan(SHINY_TOOLS.mise, hostEnv)?.display || null),
    miseInstalls,
    prunableInstalls,
    pathHits,
    externalApps,
  };
}

/** Query remote latest versions via mise (best-effort, derives major streams from repo SSoT/config). */
function fetchRemoteLatest(rootDir, ssot, { config = null, miseInstalled = false } = {}) {
  const remote = { node: null, pnpm: null, bun: null };
  if (!miseInstalled) return remote;
  const streams = {
    node: config?.toolchainStreams?.node || ssot.nodeMajor || '22',
    pnpm: config?.toolchainStreams?.pnpm || (ssot.pnpm ? ssot.pnpm.split('.')[0] : null),
    bun: config?.toolchainStreams?.bun || (ssot.bun ? ssot.bun.split('.')[0] : '1'),
  };
  for (const [tool, major] of Object.entries(streams)) {
    if (!major) continue;
    const out = safeRun('mise', ['ls-remote', tool, String(major)], rootDir, 5000);
    if (!out) continue;
    const lines = out.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^\d+\.\d+\.\d+$/.test(l));
    if (lines.length > 0) remote[tool] = lines[lines.length - 1];
  }
  return remote;
}

/** Full read-only toolchain inspection across local, global, CI, external apps, and shiny tools. */
export async function inspectToolchain(rootDir = process.cwd(), { checkRemote = true, config = null, hostEnv = null } = {}) {
  const env = hostEnv || getHostEnv();
  const ssot = readLocalSsot(rootDir);
  const global = inspectGlobalMachine(rootDir, env);
  const ci = inspectCiTargets(rootDir, ssot);
  const remoteLatest = checkRemote
    ? fetchRemoteLatest(rootDir, ssot, { config, miseInstalled: global.miseInstalled })
    : { node: null, pnpm: null, bun: null };

  // Package-level engines.node mismatches
  const engineMismatches = [];
  for (const rel of listWorkspaceManifestPaths(rootDir)) {
    if (rel === 'package.json') continue;
    try {
      const json = JSON.parse(readFileSync(path.join(rootDir, rel), 'utf8'));
      if (json.engines?.node && ssot.nodeEngine && json.engines.node !== ssot.nodeEngine) {
        engineMismatches.push({ file: rel, name: json.name || rel, declared: json.engines.node, expected: ssot.nodeEngine });
      }
    } catch {}
  }

  // Shiny tools status (non-interactive, OS-aware & filtered by config categories when provided)
  let shinyTools = {};
  try {
    shinyTools = await auditAllShinyTools({
      autoPrompt: false,
      categories: config?.toolCategories || null,
      hostEnv: env,
    });
    if (config && !config.enrichers?.rnTerrain?.enabled) delete shinyTools['rn-eval'];
  } catch {}

  const matrix = ['node', 'pnpm', 'bun'].map((tool) => ({
    tool,
    local: ssot[tool] || null,
    global: global.globalTools[tool] || null,
    remoteLatest: remoteLatest[tool] || null,
    prunableCount: global.prunableInstalls.filter((i) => i.tool === tool).length,
    alignedGlobalToLocal: Boolean(ssot[tool] && global.globalTools[tool] === ssot[tool]),
    behindLatest: Boolean(remoteLatest[tool] && (ssot[tool] !== remoteLatest[tool] || global.globalTools[tool] !== remoteLatest[tool])),
  }));

  return {
    generatedAt: new Date().toISOString(),
    host: {
      platform: env.platform,
      osLabel: env.osLabel,
      arch: env.arch,
      availableManagers: env.availableManagers,
    },
    ssot,
    matrix,
    local: {
      nvmrc: ssot.node,
      miseTools: ssot.miseTools,
      packageManager: ssot.pnpm ? `pnpm@${ssot.pnpm}` : null,
      enginesNode: ssot.nodeEngine,
      engineMismatches,
    },
    global,
    ci,
    shinyTools,
    summary: {
      ciDriftedCount: ci.driftedCount,
      hardcodedWorkflowCount: ci.workflows.filter((w) => w.hardcodedPnpm.length > 0).length,
      prunableCount: global.prunableInstalls.length,
      engineMismatchCount: engineMismatches.length,
      externalAppCount: global.externalApps.length,
      shinyMissingCount: Object.values(shinyTools).filter((t) => !t.installed).length,
    },
  };
}

/**
 * Atomically apply toolchain sync for an explicit scope:
 *   - local: .nvmrc, mise.toml, package.json (packageManager), optional engines.node
 *   - ci: .devcontainer/*, dagger.ts, setup-wsl-native.sh, issue template, workflows
 *   - global: runs `mise use -g <tool>@<ver>` (never touches external_app binaries)
 *   - prune: runs `mise prune -y` to remove inactive old mise installs
 */
export function applyToolchainSync(
  rootDir = process.cwd(),
  { scope = 'local', targets = {}, dryRun = false, workflowMode = 'auto' } = {}
) {
  const ssot = readLocalSsot(rootDir);
  const actions = [];

  const writeIfChanged = (rel, transformFn, label) => {
    const abs = path.join(rootDir, rel);
    if (!existsSync(abs)) return;
    const orig = readFileSync(abs, 'utf8');
    const next = transformFn(orig);
    if (next !== orig) {
      actions.push({ scope, file: rel, label, changed: true, applied: !dryRun });
      if (!dryRun) writeFileSync(abs, next, 'utf8');
    } else {
      actions.push({ scope, file: rel, label, changed: false, applied: false });
    }
  };

  if (scope === 'local' || scope === 'all') {
    const nextNode = targets.node ? String(targets.node).replace(/^v/, '') : ssot.node;
    const nextPnpm = targets.pnpm ? String(targets.pnpm).replace(/^[\^~]/, '') : ssot.pnpm;
    const nextBun = targets.bun ? String(targets.bun).replace(/^[\^~]/, '') : ssot.bun;

    if (nextNode) {
      writeIfChanged('.nvmrc', () => `${nextNode}\n`, `node -> ${nextNode}`);
    }
    if (nextPnpm) {
      writeIfChanged('package.json', (raw) => {
        const json = JSON.parse(raw);
        if (json.packageManager === `pnpm@${nextPnpm}`) return raw;
        json.packageManager = `pnpm@${nextPnpm}`;
        const eol = raw.includes('\r\n') ? '\r\n' : '\n';
        const trail = raw.endsWith('\n') ? eol : '';
        return JSON.stringify(json, null, 2).replace(/\n/g, eol) + trail;
      }, `packageManager -> pnpm@${nextPnpm}`);
    }
    writeIfChanged('mise.toml', (raw) => updateMiseToml(raw, { node: nextNode, pnpm: nextPnpm, bun: nextBun }), 'mise.toml');
    // Refresh ssot for chained `all` runs
    if (nextNode) {
      ssot.node = nextNode;
      ssot.nodeMajor = nextNode.split('.')[0];
    }
    if (nextPnpm) ssot.pnpm = nextPnpm;
    if (nextBun) ssot.bun = nextBun;
  }

  if (scope === 'ci' || scope === 'all') {
    writeIfChanged('.devcontainer/Dockerfile', (c) =>
      c
        .replace(/ARG NODE_VERSION=\d+/g, `ARG NODE_VERSION=${ssot.nodeMajor}`)
        .replace(/ARG PNPM_VERSION=[^\r\n]+/g, `ARG PNPM_VERSION=${ssot.pnpm}`)
        .replace(/# Base image with Node\.js \d+, pnpm [^,]+,/g, `# Base image with Node.js ${ssot.nodeMajor}, pnpm ${ssot.pnpm},`)
        .replace(/typescript@[^\s\r\n\\]+/g, `typescript@${ssot.typescript}`),
      'devcontainer dockerfile'
    );
    writeIfChanged('.devcontainer/devcontainer.json', (c) =>
      c
        .replace(/"NODE_VERSION":\s*"[^"]+"/g, `"NODE_VERSION": "${ssot.nodeMajor}"`)
        .replace(/"PNPM_VERSION":\s*"[^"]+"/g, `"PNPM_VERSION": "${ssot.pnpm}"`),
      'devcontainer json'
    );
    writeIfChanged('dagger.ts', (c) => c.replace(/pnpm@\d+(\.\d+)*/g, `pnpm@${ssot.pnpm}`), 'dagger pipeline');
    writeIfChanged('scripts/setup-wsl-native.sh', (c) =>
      c
        .replace(/setup_\d+\.x/g, `setup_${ssot.nodeMajor}.x`)
        .replace(/Installing Node\.js \d+ & PNPM/g, `Installing Node.js ${ssot.nodeMajor} & PNPM`)
        .replace(/pnpm@\d+(\.\d+)*/g, `pnpm@${ssot.pnpm}`),
      'wsl setup script'
    );
    writeIfChanged('.github/ISSUE_TEMPLATE/security_advisory.yml', (c) =>
      c.replace(/- pnpm:\s*[^\r\n]+/g, `- pnpm: ${ssot.pnpm}`),
      'issue template'
    );

    const wfDir = path.join(rootDir, '.github', 'workflows');
    if (existsSync(wfDir)) {
      for (const wf of readdirSync(wfDir).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml')).sort()) {
        const rel = `.github/workflows/${wf}`;
        writeIfChanged(rel, (c) => {
          let next = c
            .replace(/node-version:\s*\['\d+'\]/g, `node-version: ['${ssot.nodeMajor}']`)
            .replace(/node-version:\s*"\d+"/g, `node-version: "${ssot.nodeMajor}"`)
            .replace(/node-version:\s*\d+/g, `node-version: ${ssot.nodeMajor}`);
          next = workflowMode === 'pin' ? pinWorkflowPnpmSetup(next, ssot.pnpm) : automateWorkflowPnpmSetup(next);
          return next;
        }, `workflow ${wf} (pnpm=${workflowMode})`);
      }
    }
  }

  if (scope === 'global') {
    const specs = Object.entries(targets)
      .filter(([, v]) => Boolean(v))
      .map(([k, v]) => `${k}@${String(v).replace(/^v/, '').replace(/^[\^~]/, '')}`);
    if (specs.length > 0) {
      actions.push({ scope: 'global', command: `mise use -g ${specs.join(' ')}`, label: 'mise global update', changed: true, applied: !dryRun });
      if (!dryRun) {
        execSync(`mise use -g ${specs.join(' ')}`, { cwd: rootDir, stdio: 'inherit' });
      }
    }
  }

  if (scope === 'prune') {
    actions.push({ scope: 'prune', command: 'mise prune -y', label: 'mise prune inactive versions', changed: true, applied: !dryRun });
    if (!dryRun) {
      execSync('mise prune -y', { cwd: rootDir, stdio: 'inherit' });
    }
  }

  const changedCount = actions.filter((a) => a.changed).length;
  return { ok: true, scope, dryRun, changedCount, actions };
}
