#!/usr/bin/env node
/**
 * scripts/deps-cli.mjs
 *
 * One-command Dependency & Upgrade Operations CLI backed by atomic modules:
 *   - scripts/lib/deps-inventory.mjs (overrides, exclusions, patches, ontology, redundancy map)
 *   - scripts/lib/deps-toolchain.mjs (local, global mise, CI workflows, external apps, shiny tools)
 *   - scripts/lib/deps-engine.mjs    (taze + dist-tags + cohorts + atomic apply)
 *   - scripts/lib/deps-ledger.mjs    (scoped decisions, comments, history, links, git/convo ctx)
 *
 * Usage:
 *   pnpm run deps                                                  # Launch Portal on #deps/upgrades
 *   node scripts/deps-cli.mjs audit [--json]                       # Layer 1 blind-spot & overlap audit (<1s)
 *   node scripts/deps-cli.mjs drift [--json]                       # Override + CI + ontology drift check
 *   node scripts/deps-cli.mjs toolchain [--no-remote] [--json]     # Inspect local / global / CI / tools
 *   node scripts/deps-cli.mjs sync --scope=local|ci|global|prune|all [--dry-run] [--node=X] [--pnpm=Y]
 *   node scripts/deps-cli.mjs scan [--json]                        # Live taze + cohort + radar scan
 *   node scripts/deps-cli.mjs apply --safe [--dry-run]             # Atomic apply + history log
 *   node scripts/deps-cli.mjs decide <pkg> <status> [--scope=local|global|ci|both] [comment...]
 *   node scripts/deps-cli.mjs history [--json]                     # Runs + git commits + local convos
 */

import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { collectCapabilityMap } from './lib/deps-capability-map.mjs';
import { buildDeltaDossier, enrichDossierWithLocalDb, extractExamplesAndDocs, scanImportScopedImpact } from './lib/deps-delta-dossier.mjs';
import { applyUpgrades, scanDependencies } from './lib/deps-engine.mjs';
import { collectGovernanceInventory } from './lib/deps-inventory.mjs';
import {
  DECISION_SCOPES,
  DECISION_STATUSES,
  loadDecisionsLedger,
  loadUpgradeContext,
  recordDecision,
} from './lib/deps-ledger.mjs';
import { applyToolchainSync, inspectToolchain } from './lib/deps-toolchain.mjs';
import { collectEcosystemInventories, describeActiveAdapters, scanSupplementaryAdapters } from './lib/adapters/registry.mjs';
import { getHostEnv } from './lib/host-env.mjs';
import { loadPortalConfig, parsePortalArgs } from './lib/portal-config.mjs';
import { discoverProjects, getOrIngestProject } from './lib/project-registry.mjs';
import { auditAllShinyTools } from './lib/shiny-tools.mjs';
import { fileURLToPath } from 'node:url';

const portalCliArgs = parsePortalArgs(process.argv.slice(2));
const targetRoot = portalCliArgs.rootDir;
const portalConfig = loadPortalConfig(targetRoot, { configPath: portalCliArgs.configPath });
const scriptRepoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const args = process.argv.slice(2);
const positionalArgs = args.filter((a, i) => {
  if (['--root', '--port', '--config', '--scan-roots'].includes(a)) return false;
  if (a.startsWith('--root=') || a.startsWith('--port=') || a.startsWith('--config=') || a.startsWith('--scan-roots=')) return false;
  if (i > 0 && ['--root', '--port', '--config', '--scan-roots'].includes(args[i - 1])) return false;
  return true;
});
const rawFirst = positionalArgs[0];
const command = rawFirst === '--help' || rawFirst === '-h'
  ? 'help'
  : rawFirst === '--version' || rawFirst === '-v'
  ? 'version'
  : rawFirst && !rawFirst.startsWith('-')
  ? rawFirst
  : 'scan';
const isJson = args.includes('--json');
const isSafe = args.includes('--safe');
const isDryRun = args.includes('--dry-run');
const noRemote = args.includes('--no-remote');
const getFlag = (prefix) => {
  const hit = args.find((a) => a.startsWith(`--${prefix}=`));
  return hit ? hit.slice(prefix.length + 3) : null;
};

const CLI_VERSION = '2.0.0';
const CAPABILITIES = [
  { command: 'ui', aliases: ['cockpit', 'dashboard'], flags: [], summary: 'Start Sovereign Portal (if stopped) and open #deps/upgrades cockpit.' },
  { command: 'audit', aliases: [], flags: ['--no-remote', '--json'], summary: 'Layer 1 blind-spot audit: overrides, selectors, patches, excludes, CI drift, legacy redundancy.' },
  { command: 'drift', aliases: [], flags: ['--json'], summary: 'Fast CI-gate check for override, patch, CI, and stale ontology drift (exits 1 on drift).' },
  { command: 'toolchain', aliases: [], flags: ['--no-remote', '--json'], summary: 'Side-by-side matrix of local, global (mise), remote latest, read-only app binaries, and shiny tools.' },
  { command: 'sync', aliases: [], flags: ['--scope=local|ci|global|prune|all', '--dry-run', '--node=X', '--pnpm=Y', '--bun=Z', '--workflows=auto|pin', '--json'], summary: 'Atomically sync an explicit toolchain scope without touching unrelated scopes.' },
  { command: 'scan', aliases: [], flags: ['--json'], summary: 'Full live taze + cohort + prerelease radar + links + decision ledger scan.' },
  { command: 'apply', aliases: [], flags: ['--safe', '--dry-run'], summary: 'Apply safe updates atomically and log outcome to docs/infra/deps-decisions.json.' },
  { command: 'decide', aliases: [], flags: ['--scope=local|global|ci|both'], summary: 'Record decision status (none|approve|hold|skip|watch|ask_ai) and comment for a package.' },
  { command: 'history', aliases: [], flags: ['--json'], summary: 'Show recorded upgrade runs, git manifest commits, and local Antigravity conversation counts.' },
  { command: 'map', aliases: ['by-capability'], flags: ['--role=X', '--cohort=X', '--json'], summary: 'Day-1 ontology-backed capability map (role, cohort incl. BEDROCK_BABEL_7, live versions, CLI/Rust tools).' },
  { command: 'dossier', aliases: [], flags: ['--live', '--refresh', '--json'], summary: 'Sovereign-First 3-tier upgrade dossier: deps dossier <pkg> [from] [to] [--live] [--refresh].' },
  { command: 'notes', aliases: [], flags: ['--refresh', '--json'], summary: 'Heading-aware intermediate release notes compressor: deps notes <pkg> <from> <to>.' },
  { command: 'impact', aliases: [], flags: ['--json'], summary: 'Import-scoped call-site blast radius (ignores comments, follows aliases): deps impact <pkg> <sym...>.' },
  { command: 'examples', aliases: [], flags: ['--live', '--json'], summary: 'Extract code examples and doc links from README + release notes: deps examples <pkg> [from] [to].' },
  { command: 'host', aliases: ['doctor'], flags: ['--json'], summary: 'Show host OS, detected package managers, active repo adapters, and missing tool install hints.' },
  { command: 'projects', aliases: ['repos'], flags: ['--scan-roots=a,b', '--refresh', '--json'], summary: 'Auto-discover projects across scan roots (deduplicates nested workspace packages).' },
  { command: 'ingest', aliases: ['graph'], flags: ['--root=dir', '--refresh', '--json'], summary: 'Run deep AST/resolver project ingestion (pnpm list -r, YAML/TOML/JSONC) and cache snapshot.' },
  { command: 'capabilities', aliases: ['info'], flags: ['--json'], summary: 'Print machine-readable capabilities, modules, scopes, and ledger paths.' },
  { command: 'help', aliases: ['--help', '-h'], flags: [], summary: 'Print CLI usage and examples.' },
  { command: 'version', aliases: ['--version', '-v'], flags: [], summary: 'Print deps-cli version.' },
];

const PORT = portalCliArgs.port || portalConfig.port || 4242;
const TARGET_URL = `http://localhost:${PORT}/#deps/upgrades`;

async function isPortalAlive() {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 800);
    const res = await fetch(`http://localhost:${PORT}/api/deps/inventory`, { signal: controller.signal });
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
}

function openBrowser(url) {
  if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
}

async function launchUi() {
  let alive = await isPortalAlive();
  if (!alive) {
    const serverScript = path.join(scriptRepoRoot, 'tooling', 'portal', 'server', 'portalServer.mjs');
    console.log(`Starting Sovereign Portal for ${portalConfig.name} at http://localhost:${PORT}/ ...`);
    const serverArgs = [serverScript, `--root=${targetRoot}`, `--port=${PORT}`];
    if (portalCliArgs.configPath) serverArgs.push(`--config=${portalCliArgs.configPath}`);
    const child = spawn(process.execPath, serverArgs, {
      cwd: scriptRepoRoot,
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 300));
      if (await isPortalAlive()) {
        alive = true;
        break;
      }
    }
  }
  console.log(alive ? `Opening Upgrade Cockpit: ${TARGET_URL}` : `Portal did not respond yet; open ${TARGET_URL} manually.`);
  openBrowser(TARGET_URL);
}

async function main() {
  if (command === 'version') {
    console.log(`deps-cli v${CLI_VERSION}`);
    return;
  }

  if (command === 'help') {
    console.log(`\n=== Sovereign Dependency & Upgrade Operations CLI (v${CLI_VERSION}) ===`);
    console.log('Entrypoint: pnpm run deps (UI) | node scripts/deps-cli.mjs <command> [flags]\n');
    for (const c of CAPABILITIES) {
      const aliasStr = c.aliases.length ? ` (${c.aliases.join(', ')})` : '';
      const flagStr = c.flags.length ? ` ${c.flags.join(' ')}` : '';
      console.log(`  ${(c.command + aliasStr).padEnd(28)}${c.summary}`);
      if (flagStr) console.log(`  ${''.padEnd(28)}Flags:${flagStr}`);
    }
    console.log('\nExamples:');
    console.log('  pnpm run deps');
    console.log('  node scripts/deps-cli.mjs audit');
    console.log('  node scripts/deps-cli.mjs sync --scope=ci --dry-run');
    console.log('  node scripts/deps-cli.mjs decide expo-video-thumbnails hold "Unused; Deletion Veto"');
    return;
  }

  if (command === 'capabilities' || command === 'info') {
    const payload = {
      name: 'deps-cli',
      version: CLI_VERSION,
      portalUrl: TARGET_URL,
      ledgerPath: 'docs/infra/deps-decisions.json',
      atomicModules: [
        'scripts/lib/deps-inventory.mjs',
        'scripts/lib/deps-toolchain.mjs',
        'scripts/lib/deps-engine.mjs',
        'scripts/lib/deps-ledger.mjs',
      ],
      scopes: DECISION_SCOPES,
      decisionStatuses: DECISION_STATUSES,
      syncScopes: ['local', 'ci', 'global', 'prune', 'all'],
      commands: CAPABILITIES,
    };
    if (isJson) {
      console.log(JSON.stringify(payload, null, 2));
      return;
    }
    console.log(`\n=== deps-cli v${CLI_VERSION} Info & Capabilities ===`);
    console.log(`Portal Cockpit : ${payload.portalUrl}`);
    console.log(`Decision Ledger: ${payload.ledgerPath}`);
    console.log(`Atomic Modules : ${payload.atomicModules.join(', ')}`);
    console.log(`Sync Scopes    : ${payload.syncScopes.join(' | ')}`);
    console.log(`Decision States: ${payload.decisionStatuses.join(' | ')}`);
    console.log(`Decision Scopes: ${payload.scopes.join(' | ')}`);
    console.log(`Commands (${CAPABILITIES.length}): ${CAPABILITIES.map((c) => c.command).join(', ')}`);
    console.log('\nRun "node scripts/deps-cli.mjs help" for flags & examples.');
    return;
  }

  if (command === 'ui' || command === 'cockpit' || command === 'dashboard') {
    await launchUi();
    return;
  }

  if (command === 'projects' || command === 'repos') {
    const scanRootsFlag = getFlag('scan-roots');
    const explicitRoots = scanRootsFlag ? scanRootsFlag.split(',').map((s) => s.trim()).filter(Boolean) : null;
    const refresh = args.includes('--refresh');
    const list = discoverProjects({ scanRoots: explicitRoots, currentRoot: targetRoot, refresh, hostEnv: getHostEnv() });
    if (isJson) {
      console.log(JSON.stringify({ count: list.length, projects: list.map(({ graph, ...s }) => s) }, null, 2));
      return;
    }
    console.log(`\n=== Discovered Projects (${list.length}) ===`);
    for (const p of list) {
      const extras = [];
      if (p.workspaceCount) extras.push(`${p.workspaceCount} ws pkg(s)`);
      if (p.pythonCount) extras.push(`${p.pythonCount} py`);
      if (p.flutterCount) extras.push(`${p.flutterCount} pubspec`);
      if (p.rustCrates) extras.push(`${p.rustCrates} crate(s)`);
      console.log(`  - ${p.name} [${p.adapters.join(', ') || 'none'}]${extras.length ? ` (${extras.join(', ')})` : ''} -> ${p.rootDir}`);
    }
    return;
  }

  if (command === 'ingest' || command === 'graph') {
    const refresh = args.includes('--refresh');
    const graph = getOrIngestProject(targetRoot, { refresh, hostEnv: getHostEnv() });
    if (isJson) {
      console.log(JSON.stringify(graph, null, 2));
      return;
    }
    console.log(`\n=== Project Graph: ${graph.name} (${graph.rootDir}) ===`);
    console.log(`Cache      : ${graph._cache?.hit ? 'HIT' : 'MISS'} -> ${graph._cache?.path || 'none'}`);
    console.log(`Adapters   : ${graph.adapters.join(', ') || 'none'}`);
    console.log(`Frameworks : ${graph.frameworks.join(', ') || 'none'}`);
    console.log(`Workspace  : ${graph.workspace.count} pkg(s) via ${graph.workspace.source}${graph.workspace.polyglot.pythonEnabled ? ' [python enabled]' : ''}`);
    for (const p of graph.workspace.packages.slice(0, 12)) {
      console.log(`  · ${p.name} (${p.relDir})`);
    }
    if (graph.python.count) {
      console.log(`Python     : ${graph.python.count} manifest(s) (${graph.python.packages.map((p) => `${p.file}:${p.dependencyCount}`).join(', ')})`);
    }
    if (graph.flutter.count) {
      console.log(`Flutter    : ${graph.flutter.count} pubspec(s) (${graph.flutter.packages.map((p) => `${p.file}:${p.dependencyCount}`).join(', ')})`);
    }
    if (graph.rust) {
      console.log(`Rust       : ${graph.rust.crateCount} crate(s) via ${graph.rust.metadataSource}`);
    }
    return;
  }

  if (command === 'host' || command === 'doctor') {
    const hostEnv = getHostEnv({ refresh: true });
    const tools = await auditAllShinyTools({ autoPrompt: false, categories: portalConfig.toolCategories, hostEnv });
    const adapters = describeActiveAdapters(portalConfig);
    const missing = Object.values(tools).filter((t) => t.status === 'missing');
    const payload = {
      repo: {
        name: portalConfig.name,
        rootDir: portalConfig.rootDir,
        configPath: portalConfig.configPath,
        adapters,
      },
      host: hostEnv,
      tools,
      missingTools: missing.map((t) => ({ name: t.name, category: t.category, installHint: t.installHint, fallback: t.fallback || null })),
    };
    if (isJson) {
      console.log(JSON.stringify(payload, null, 2));
      return;
    }
    console.log(`\n=== Portal Host & Repo Capability Check ===`);
    console.log(`Repo     : ${portalConfig.name} (${portalConfig.rootDir})`);
    console.log(`Config   : ${portalConfig.configPath || 'auto-detected'}`);
    console.log(`Adapters : ${adapters.map((a) => `${a.id} (${a.ecosystem})`).join(', ') || 'none'}`);
    console.log(`Host OS  : ${hostEnv.osLabel} ${hostEnv.arch} | Node ${hostEnv.nodeVersion}`);
    console.log(`Managers : ${hostEnv.availableManagers.join(', ') || 'none'}`);
    console.log(`Tools    : ${Object.values(tools).filter((t) => t.installed).length}/${Object.keys(tools).length} installed`);
    if (missing.length > 0) {
      console.log('\nMissing Tools (OS-appropriate hints):');
      for (const m of missing) {
        const mgrNote = m.installPlan?.managerMissing ? ` [requires ${m.installPlan.manager}]` : '';
        console.log(`  - ${m.name} (${m.category})${m.fallback ? ` [fallback: ${m.fallback}]` : ''}${mgrNote}: ${m.installHint || 'see docs'}`);
      }
    }
    return;
  }

  if (command === 'audit') {
    const hostEnv = getHostEnv();
    const inv = collectGovernanceInventory(targetRoot, { config: portalConfig });
    const ecosystems = collectEcosystemInventories(portalConfig, hostEnv);
    const tc = await inspectToolchain(targetRoot, { checkRemote: !noRemote, config: portalConfig, hostEnv });
    const payload = { repo: portalConfig.name, rootDir: targetRoot, adapters: describeActiveAdapters(portalConfig), inventory: inv, ecosystems, toolchain: tc };
    if (isJson) {
      console.log(JSON.stringify(payload, null, 2));
      return;
    }
    const s = inv.summary;
    console.log(`\n=== Layer 1 Governance & Blind-Spot Audit (${portalConfig.name}) ===`);
    console.log(`Adapters: ${payload.adapters.map((a) => a.id).join(', ') || 'none'} | Host: ${hostEnv.osLabel} ${hostEnv.arch}`);
    console.log(`Manifests: ${s.manifestCount} | Direct Overrides: ${s.directOverrideCount} | Selector (>): ${s.selectorOverrideCount} | Aliases: ${s.aliasOverrideCount} | Removed: ${s.removedOverrideCount}`);
    console.log(`Override Mismatches: ${s.overrideMismatchCount} | Engine Mismatches: ${s.engineMismatchCount} | Stale Ontology Pins: ${s.staleOntologyPinCount}`);
    console.log(`Release-Age Excludes: ${s.releaseAgeExcludeCount} (${s.staleExcludeCount} stale exact pins) | Patches: ${s.patchCount} (${s.patchMismatchCount} version/file mismatches)`);
    console.log(`Expo Install Excludes: ${s.expoInstallExcludeCount} | Expo Doctor Excludes: ${s.expoDoctorExcludeCount} (${s.unusedDoctorExcludeCount} unused) | Sacred Pins: ${s.sacredPinCount}`);
    if (ecosystems['dart-flutter']) {
      const fl = ecosystems['dart-flutter'];
      console.log(`Flutter Pubspecs: ${fl.manifestCount} | dependency_overrides: ${fl.overrideCount}`);
    }
    console.log(`CI Drift: ${tc.summary.ciDriftedCount} (${tc.summary.hardcodedWorkflowCount} hardcoded pnpm workflows) | mise: ${tc.global.miseStatus} | Prunable mise copies: ${tc.summary.prunableCount}`);
    if (inv.exclusions.patchedDependencies.some((p) => p.versionMismatch)) {
      console.log('\nPatch Mismatches:');
      for (const p of inv.exclusions.patchedDependencies.filter((x) => x.versionMismatch)) {
        console.log(`  ! ${p.spec} -> ${p.patchPath} (patch file is ${p.patchFileVersion})`);
      }
    }
    if (inv.legacyScriptOverlap.length > 0) {
      console.log('\nLegacy Script Redundancy vs Unique Capabilities:');
      for (const l of inv.legacyScriptOverlap) {
        const uniq = l.uniqueCapabilities.length ? ` | UNIQUE: ${l.uniqueCapabilities.join('; ')}` : '';
        console.log(`  [${l.status}] ${l.script}${uniq}`);
      }
    }
    return;
  }

  if (command === 'toolchain') {
    const tc = await inspectToolchain(targetRoot, { checkRemote: !noRemote, config: portalConfig, hostEnv: getHostEnv() });
    if (isJson) {
      console.log(JSON.stringify(tc, null, 2));
      return;
    }
    console.log('\n=== Toolchain Matrix (Local vs Global vs Remote) ===');
    for (const row of tc.matrix) {
      console.log(
        `  ${row.tool.padEnd(6)} local=${row.local || 'n/a'} | global=${row.global || 'n/a'} | latest=${row.remoteLatest || 'n/a'} | old=${row.prunableCount}`
      );
    }
    if (tc.global.externalApps.length > 0) {
      console.log('\nRead-Only App-Bundled Binaries:');
      for (const app of tc.global.externalApps) {
        console.log(`  [read-only] ${app.tool} ${app.version} -> ${app.path}`);
      }
    }
    console.log(`\nCI Workflow Drift: ${tc.summary.ciDriftedCount} target(s) (${tc.summary.hardcodedWorkflowCount} hardcoded pnpm workflows)`);
    return;
  }

  if (command === 'sync') {
    const scope = getFlag('scope') || 'local';
    const workflowMode = getFlag('workflows') || 'auto';
    const targets = {};
    if (getFlag('node')) targets.node = getFlag('node');
    if (getFlag('pnpm')) targets.pnpm = getFlag('pnpm');
    if (getFlag('bun')) targets.bun = getFlag('bun');
    const res = applyToolchainSync(targetRoot, { scope, targets, dryRun: isDryRun, workflowMode });
    if (isJson) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    console.log(`\n=== Toolchain Sync (scope=${scope}, dryRun=${isDryRun}) ===`);
    for (const a of res.actions.filter((x) => x.changed)) {
      console.log(`  ${isDryRun ? '[DRY]' : '[OK]'} ${a.file || a.command} (${a.label})`);
    }
    if (res.changedCount === 0) console.log('  Already aligned — no changes needed.');
    return;
  }

  if (command === 'drift') {
    const inv = collectGovernanceInventory(targetRoot, { config: portalConfig });
    const tc = await inspectToolchain(targetRoot, { checkRemote: false, config: portalConfig, hostEnv: getHostEnv() });
    let likec4Drifted = false;
    let likec4Detail = 'not-configured';
    const hasC4Script = existsSync(path.join(targetRoot, 'scripts', 'audit-c4-versions.mjs'));
    if (hasC4Script) {
      likec4Detail = 'ok';
      try {
        execFileSync(process.execPath, ['scripts/audit-c4-versions.mjs'], {
          cwd: targetRoot,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (err) {
        likec4Drifted = true;
        likec4Detail = String(err.stderr || err.message || 'drifted').trim();
      }
    }
    const out = {
      overrideMismatches: inv.overrideMismatches,
      staleOntologyPins: inv.exclusions.staleOntologyPins,
      ciDrifted: tc.ci.targets.filter((t) => t.drifted),
      patchMismatches: inv.exclusions.patchedDependencies.filter((p) => p.versionMismatch || !p.fileExists),
      likec4Drifted,
      likec4Detail,
    };
    if (isJson) {
      console.log(JSON.stringify(out, null, 2));
      return;
    }
    const total = out.overrideMismatches.length + out.ciDrifted.length + out.staleOntologyPins.length + out.patchMismatches.length + (likec4Drifted ? 1 : 0);
    if (total === 0) {
      console.log('Zero override, CI, ontology, patch, or LikeC4 drift detected.');
      return;
    }
    if (likec4Drifted) {
      console.log('LikeC4 drift:');
      console.log(`  ! ${likec4Detail.split(/\r?\n/)[0]}`);
    }
    if (out.overrideMismatches.length) {
      console.log(`Override mismatches (${out.overrideMismatches.length}):`);
      for (const m of out.overrideMismatches) console.log(`  ! ${m.name}: override=${m.override} vs ${m.file} [${m.section}]=${m.declared}`);
    }
    if (out.patchMismatches.length) {
      console.log(`Patch mismatches (${out.patchMismatches.length}):`);
      for (const p of out.patchMismatches) console.log(`  ! ${p.spec}: file=${p.patchPath} exists=${p.fileExists}`);
    }
    if (out.ciDrifted.length) {
      console.log(`CI drift (${out.ciDrifted.length}):`);
      for (const c of out.ciDrifted) console.log(`  ! ${c.file}: ${c.detail}`);
    }
    if (out.staleOntologyPins.length) {
      console.log(`Stale ontology pins (${out.staleOntologyPins.length}):`);
      for (const o of out.staleOntologyPins.slice(0, 15)) console.log(`  ! ${o.name}: ontology=${o.ontologyCanonical} vs ${o.file}=${o.manifestVersion}`);
      if (out.staleOntologyPins.length > 15) console.log(`  ...and ${out.staleOntologyPins.length - 15} more`);
    }
    process.exitCode = 1;
    return;
  }

  if (command === 'decide') {
    const pkgName = positionalArgs[1];
    const status = positionalArgs[2];
    const scope = getFlag('scope') || 'local';
    const text = positionalArgs.slice(3).filter((a) => !a.startsWith('--')).join(' ').trim();
    if (!pkgName || !status || !DECISION_STATUSES.includes(status) || !DECISION_SCOPES.includes(scope)) {
      console.error(`Usage: node scripts/deps-cli.mjs decide <pkg> <${DECISION_STATUSES.join('|')}> [--scope=${DECISION_SCOPES.join('|')}] [comment...]`);
      process.exit(1);
    }
    const result = recordDecision(targetRoot, {
      config: portalConfig,
      pkgName,
      status,
      scope,
      note: text || undefined,
      comment: text || undefined,
      author: 'cli',
    });
    console.log(`Saved decision for ${result.pkgName}: ${result.decision?.status || 'none'} (scope=${result.decision?.scope || 'local'})`);
    if (result.decision?.note) console.log(`  Note: ${result.decision.note}`);
    return;
  }

  if (command === 'history') {
    const ledger = loadDecisionsLedger(targetRoot, { config: portalConfig });
    const ctx = loadUpgradeContext(targetRoot, { config: portalConfig });
    if (isJson) {
      console.log(JSON.stringify({ ...ledger, ...ctx }, null, 2));
      return;
    }
    console.log('\n=== Upgrade Operations History ===');
    console.log(`Decisions tracked: ${Object.keys(ledger.decisions).length} | Recorded runs: ${ledger.history.length}`);
    console.log(`Recent git dep commits: ${ctx.gitCommitCount} | Matching local convos: ${ctx.conversationCount}\n`);
    for (const h of ledger.history.slice(0, 10)) {
      console.log(`  [${h.status.toUpperCase()}] ${h.at.slice(0, 16)} (${h.source}) — ${h.summary}`);
    }
    if (ctx.gitCommits.length > 0) {
      console.log('\nRecent Git Commits (package.json / pnpm-workspace.yaml):');
      for (const c of ctx.gitCommits.slice(0, 10)) {
        console.log(`  ${c.date} ${c.hash} ${c.subject}`);
      }
    }
    return;
  }

  if (command === 'scan') {
    const hostEnv = getHostEnv();
    const baseReport = await scanDependencies({ rootDir: targetRoot, includePrerelease: true, config: portalConfig });
    const supp = await scanSupplementaryAdapters(portalConfig, hostEnv, { includePrerelease: true });
    const report = {
      ...baseReport,
      candidates: [...baseReport.candidates, ...supp.candidates],
      adapters: supp.reports,
      summary: {
        ...baseReport.summary,
        totalUpdates: baseReport.candidates.length + supp.candidates.length,
        flutterUpdatesCount: supp.candidates.filter((c) => c.ecosystem === 'pub').length,
      },
    };
    if (isJson) {
      console.log(JSON.stringify(report, null, 2));
      return;
    }
    console.log('\n=== Sovereign Dependency Scan ===');
    console.log(`Toolchain: Node ${report.toolchain.node} | ${report.toolchain.pnpm}`);
    console.log(
      `Summary: ${report.summary.totalUpdates} updates | ${report.summary.safeCount} safe | ` +
        `${report.summary.blocked24hCount} <24h | ${report.summary.majorCount} major | ` +
        `${report.summary.heldOrSacredCount} held/sacred | ${report.summary.prereleaseCount} radar | ` +
        `${report.summary.overrideMismatchCount} override drift | ${report.summary.patchMismatchCount} patch drift | ` +
        `${report.summary.staleOntologyPinCount} stale ontology | ${report.summary.decidedCount} decided\n`
    );
    for (const c of report.candidates) {
      const dec = c.decision?.status && c.decision.status !== 'none' ? ` [${c.decision.status.toUpperCase()}]` : '';
      console.log(`  [${c.bucket}]${dec} ${c.name}: ${c.current} -> ${c.target} (${c.reason})`);
    }
    if (report.prereleases.length > 0) {
      console.log('\nPrerelease Radar:');
      for (const p of report.prereleases) {
        console.log(`  [${p.previewTag}] ${p.name}: ${p.current} | latest=${p.latest} | preview=${p.preview}`);
      }
    }
    console.log('\nOpen interactive cockpit: pnpm run deps');
    return;
  }

  if (command === 'map' || command === 'by-capability') {
    const data = await collectCapabilityMap(targetRoot, { config: portalConfig });
    const roleFilter = getFlag('role');
    const cohortFilter = getFlag('cohort');
    if (isJson) {
      console.log(JSON.stringify(data, null, 2));
      return;
    }
    console.log(`\n=== Ontology Capability Map (${data.packageCount} deps · ${data.capabilityCount} roles) ===`);
    console.log(`Source: ${data.source}`);
    console.log(`CLI / Rust Tools: ${data.tools.installedCount}/${data.tools.total} installed\n`);
    for (const cap of data.capabilities) {
      if (roleFilter && cap.id !== roleFilter) continue;
      const pkgs = cohortFilter ? cap.packages.filter((p) => p.cohort === cohortFilter) : cap.packages;
      if (cohortFilter && pkgs.length === 0) continue;
      console.log(`  ${cap.label} (${cap.id}) — ${pkgs.length}`);
      for (const p of pkgs.slice(0, 8)) {
        const cohortTag = p.cohort ? ` [${p.cohort}]` : '';
        console.log(`    · ${p.name}: ${p.versions.join(', ') || p.resolvedVersion || '?'}${cohortTag}`);
      }
      if (pkgs.length > 8) console.log(`    … +${pkgs.length - 8} more`);
    }
    return;
  }

  if (command === 'dossier') {
    const pkgName = positionalArgs[1];
    const fromVersion = positionalArgs[2] && !positionalArgs[2].startsWith('-') ? positionalArgs[2] : '';
    const toVersion = positionalArgs[3] && !positionalArgs[3].startsWith('-') ? positionalArgs[3] : '';
    if (!pkgName || pkgName.startsWith('-')) {
      console.error('Usage: node scripts/deps-cli.mjs dossier <pkg> [from] [to] [--live] [--refresh] [--json]');
      process.exit(1);
    }
    const fetchLive = args.includes('--live');
    const refresh = args.includes('--refresh');
    const dossier = await enrichDossierWithLocalDb(
      buildDeltaDossier({ name: pkgName, fromVersion, toVersion, rootDir: targetRoot, fetchLive, refresh, config: portalConfig }),
      { config: portalConfig }
    );
    if (isJson) {
      console.log(JSON.stringify(dossier, null, 2));
      return;
    }
    console.log(`\n=== Delta Dossier: ${dossier.name} (${dossier.gap.from || '?'} → ${dossier.gap.to || '?'} · ${dossier.gap.kind}) ===`);
    const ont = dossier.tiers.tier1_local.ontology;
    if (ont) console.log(`Tier 1 (Ontology): role=${ont.role} | gov=${ont.governance}${ont.cohort ? ` | cohort=${ont.cohort.id}` : ''}`);
    if (dossier.tiers.tier1_local.sqlite) console.log(`Tier 1 (rn_packages.db): latest=${dossier.tiers.tier1_local.sqlite.latest_version} | new_arch=${dossier.tiers.tier1_local.sqlite.new_arch_support}`);
    console.log(`Tier 2 (GitHub Releases): fetched=${dossier.tiers.tier2_releases.fetched} (${dossier.tiers.tier2_releases.reason}) | cache=${dossier.cache.hit ? 'HIT' : 'MISS'}`);
    if (dossier.tiers.tier2_releases.compressed) {
      const c = dossier.tiers.tier2_releases.compressed;
      console.log(`  Bullets parsed: ${c.totalBulletsParsed} | Breaking: ${c.breaking.length} | Deprecations: ${c.deprecations.length} | Features: ${c.features.length} | Fixes/Sec: ${c.fixesAndSecurity.length}`);
    }
    if (dossier.links.compare) console.log(`Compare: ${dossier.links.compare}`);
    if (dossier.context7.upgradeGuideCmd) console.log(`Tier 3 (Context7 optional): ${dossier.context7.upgradeGuideCmd}`);
    return;
  }

  if (command === 'notes') {
    const pkgName = positionalArgs[1];
    const fromVersion = positionalArgs[2] && !positionalArgs[2].startsWith('-') ? positionalArgs[2] : '';
    const toVersion = positionalArgs[3] && !positionalArgs[3].startsWith('-') ? positionalArgs[3] : '';
    if (!pkgName || !fromVersion || !toVersion) {
      console.error('Usage: node scripts/deps-cli.mjs notes <pkg> <from> <to> [--refresh] [--json]');
      process.exit(1);
    }
    const dos = buildDeltaDossier({ name: pkgName, fromVersion, toVersion, rootDir: targetRoot, fetchLive: true, refresh: args.includes('--refresh'), config: portalConfig });
    const rel = dos.tiers.tier2_releases;
    const comp = rel.compressed || { breaking: [], deprecations: [], features: [], fixesAndSecurity: [], totalBulletsParsed: 0, docLinks: [], examples: [] };
    if (isJson) {
      console.log(JSON.stringify({ name: pkgName, gap: dos.gap, matchedCount: rel.matchedCount, cache: dos.cache, ...comp }, null, 2));
      return;
    }
    console.log(`\n=== Release Notes: ${pkgName} (${fromVersion} → ${toVersion}) · ${rel.matchedCount} releases · ${comp.totalBulletsParsed} bullets ===`);
    for (const [k, label] of [['breaking', 'Breaking'], ['deprecations', 'Deprecations'], ['features', 'Features'], ['fixesAndSecurity', 'Fixes & Security']]) {
      console.log(`\n${label} (${comp[k].length}):`);
      for (const l of comp[k].slice(0, 12)) console.log(`  · ${l}`);
      if (comp[k].length > 12) console.log(`  … +${comp[k].length - 12} more`);
    }
    return;
  }

  if (command === 'impact') {
    const pkgName = positionalArgs[1];
    const symbols = positionalArgs.slice(2).filter((a) => !a.startsWith('-'));
    if (!pkgName) {
      console.error('Usage: node scripts/deps-cli.mjs impact <pkg> <sym1> [sym2...] [--json]');
      process.exit(1);
    }
    const res = scanImportScopedImpact({ pkgName, symbols, projectRoot: targetRoot });
    if (isJson) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    console.log(`\n=== Import-Scoped Impact: ${pkgName} (aliases: ${res.importNames.join(', ')}) ===`);
    console.log(`Files actually importing package: ${res.importingFileCount}`);
    for (const m of res.matches) {
      console.log(`  · ${m.symbol} (${m.hits.length} hit(s))`);
      for (const h of m.hits) console.log(`      ${h}`);
    }
    if (symbols.length > 0 && res.matches.length === 0) console.log('  Zero non-comment call sites matched inside importing files.');
    return;
  }

  if (command === 'examples') {
    const pkgName = positionalArgs[1];
    const fromVersion = positionalArgs[2] && !positionalArgs[2].startsWith('-') ? positionalArgs[2] : '';
    const toVersion = positionalArgs[3] && !positionalArgs[3].startsWith('-') ? positionalArgs[3] : '';
    if (!pkgName) {
      console.error('Usage: node scripts/deps-cli.mjs examples <pkg> [from] [to] [--live] [--json]');
      process.exit(1);
    }
    const res = extractExamplesAndDocs({ name: pkgName, fromVersion, toVersion, rootDir: targetRoot, fetchLive: args.includes('--live') });
    if (isJson) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    console.log(`\n=== Examples & Docs: ${pkgName} (README: ${res.readmeFound ? res.readmePath : 'not found'}) ===`);
    console.log(`Doc links (${res.docLinks.length}):`);
    for (const u of res.docLinks.slice(0, 8)) console.log(`  · ${u}`);
    console.log(`Code examples (${res.examples.length}):`);
    for (const ex of res.examples.slice(0, 5)) console.log(`  [${ex.source} · ${ex.lang}]\n${ex.snippet.split('\n').slice(0, 6).map((l) => '    ' + l).join('\n')}`);
    return;
  }

  if (command === 'apply') {
    const report = await scanDependencies({ rootDir: targetRoot, includePrerelease: false, config: portalConfig });
    const selections = isSafe ? report.candidates.filter((c) => c.safeToAutoApply) : [];
    if (selections.length === 0) {
      console.log('No eligible safe updates to apply.');
      return;
    }
    console.log(`${isDryRun ? '[DRY RUN] Would apply' : 'Applying'} ${selections.length} safe updates...`);
    const result = await applyUpgrades({
      rootDir: targetRoot,
      config: portalConfig,
      selections,
      dryRun: isDryRun,
      onProgress: (ev) => {
        if (ev.step) console.log(`[${ev.status.toUpperCase()}] ${ev.step}`);
        if (ev.log) process.stdout.write(ev.log);
      },
    });
    if (isDryRun) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    if (!result.ok) process.exit(1);
    return;
  }

  console.error(`Unknown command: ${command}. Run 'node scripts/deps-cli.mjs help' for all commands and flags.`);
  process.exit(1);
}

main();
