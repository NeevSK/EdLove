#!/usr/bin/env node
/**
 * scripts/intel-cli.mjs
 *
 * Self-describing Code Intelligence CLI (zero regex) — sibling of scripts/deps-cli.mjs.
 * Routes each real engineering question to the empirically proven real tool:
 *   - GitNexus 1.6.12         (cross-workspace AST call graph, flows, blast radius)
 *   - fallow 3.57.0           (exact imports, tests, require/dynamic_import, package sites, paths, hotspots, cycles)
 *   - fallow-type-aware 3.57  (deep intra-package TS symbol impact — single tsconfig only!)
 *   - ast-grep 0.45.3         (Tree-sitter structural AST pattern search & codemods)
 *   - aislop 0.23.0           (deterministic AI-slop gate)
 *   - DeepWiki MCP            (public repo onboarding wiki & Q&A)
 *
 * Usage:
 *   node scripts/intel-cli.mjs help | info | capabilities | guide | status [--json]
 *   node scripts/intel-cli.mjs before-edit <symbol> [--file=<path>] [--json]
 *   node scripts/intel-cli.mjs before-delete <symbol> [--file=<path>] [--json]
 *   node scripts/intel-cli.mjs pkg-sites <packageName> [--json]
 *   node scripts/intel-cli.mjs pattern <astPattern> [--lang=tsx] [--target=path] [--json]
 *   node scripts/intel-cli.mjs path <fromFile> <toFile> [--json]
 *   node scripts/intel-cli.mjs hotspots [--json]
 *   node scripts/intel-cli.mjs cycles [--json]
 *   node scripts/intel-cli.mjs slop [--json]
 *   node scripts/intel-cli.mjs ui
 */

import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getIntelPilotOverview } from './lib/intel-pilot.mjs';
import { USE_CASE_CATALOG, runUseCase } from './lib/intel-usecases.mjs';

const CLI_VERSION = '1.0.0';
const PORTAL_PORT = 4242;
const PORTAL_URL = `http://localhost:${PORTAL_PORT}/#intel`;

const BLIND_SPOT_RULES = [
  'GitNexus (1.5-1.7s): best cross-workspace blast radius & execution flows; verify critical unit tests with fallow too.',
  'fallow dead-code --trace (7.5s): exact cross-workspace imports including type-only, require(), dynamic_import(), and tests.',
  'fallow --type-aware --symbol-impact (25-40s): EXCELLENT inside a single tsconfig.json, BLIND across workspace boundaries (can falsely report no-consumers-found on shared @repo/core exports!).',
  'ast-grep (sg): zero false positives on structural patterns like $X.value = $Y (regex hits === comparisons and comments).',
  'Never hand-roll git grep / regex scripts for impact, deletion, or dialect checks.',
];

const COMMAND_LIST = [
  { command: 'help', flags: [], summary: 'Show usage, commands, and quick examples.' },
  { command: 'info', aliases: ['capabilities'], flags: ['--json'], summary: 'Machine-readable catalog of real engines, use cases, and blind-spot rules.' },
  { command: 'guide', flags: [], summary: 'Decision matrix: which real tool to run for each engineering question.' },
  { command: 'status', flags: ['--json'], summary: 'Check live availability of GitNexus, fallow, fallow-type-aware, ast-grep, and aislop.' },
  { command: 'before-edit', flags: ['--file=<path>', '--json'], summary: 'AST callers/callees + risk (GitNexus) + file inspect/closure (fallow).' },
  { command: 'before-delete', flags: ['--file=<path>', '--json'], summary: 'Deletion safety check via GitNexus impact + fallow dead-code --trace.' },
  { command: 'pkg-sites', flags: ['--json'], summary: 'Every real importer & import mechanism (type/require/dynamic_import) of an npm package.' },
  { command: 'pattern', flags: ['--lang=tsx', '--target=dir', '--json'], summary: 'Tree-sitter AST structural search via ast-grep (zero regex).' },
  { command: 'path', flags: ['--json'], summary: 'Find real import chains from file A to file B (fallow trace --path).' },
  { command: 'hotspots', flags: ['--json'], summary: 'Complexity hotspots & refactor targets (fallow health).' },
  { command: 'cycles', flags: ['--json'], summary: 'Import cycles & architectural boundaries (fallow architecture).' },
  { command: 'slop', flags: ['--json'], summary: 'Scan changed files for AI slop (aislop scan --changes).' },
  { command: 'ui', aliases: ['cockpit', 'dashboard'], flags: [], summary: 'Open the Code Intel Playground in the Sovereign Portal (#intel).' },
  { command: 'version', flags: [], summary: 'Print intel-cli version.' },
];

const rawArgs = process.argv.slice(2);
const first = rawArgs[0];
const command =
  !first || first === '--help' || first === '-h'
    ? 'help'
    : first === '--version' || first === '-v'
      ? 'version'
      : first;
const asJson = rawArgs.includes('--json');
const getFlag = (name) => {
  const prefix = `--${name}=`;
  const hit = rawArgs.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : '';
};
const positionals = rawArgs.slice(1).filter((a) => !a.startsWith('--'));
const rootDir = process.cwd();

function probeVersion(cmd, args) {
  try {
    const out = execFileSync(cmd, args, { cwd: rootDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return { available: true, version: out.trim().split(/\r?\n/)[0] };
  } catch {
    return { available: false, version: null };
  }
}

function getLiveStatus() {
  const overview = getIntelPilotOverview(rootDir);
  const ftaShim = path.join(rootDir, 'node_modules', '.bin', process.platform === 'win32' ? 'fallow-type-aware.cmd' : 'fallow-type-aware');
  const fallowExe = (() => {
    const pnpmDir = path.join(rootDir, 'node_modules', '.pnpm');
    if (process.platform === 'win32' && fs.existsSync(pnpmDir)) {
      const dirs = fs.readdirSync(pnpmDir).filter((d) => d.startsWith('@fallow-cli+win32-x64-msvc@')).sort().reverse();
      for (const d of dirs) {
        const p = path.join(pnpmDir, d, 'node_modules', '@fallow-cli', 'win32-x64-msvc', 'fallow.exe');
        if (fs.existsSync(p)) return p;
      }
    }
    return 'fallow';
  })();
  const astGrepExe = (() => {
    if (process.platform === 'win32') {
      const base = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Packages');
      if (fs.existsSync(base)) {
        const hit = fs.readdirSync(base).find((d) => d.startsWith('ast-grep.ast-grep'));
        if (hit) {
          const p = path.join(base, hit, 'ast-grep.exe');
          if (fs.existsSync(p)) return p;
        }
      }
    }
    return 'ast-grep';
  })();

  return {
    cliVersion: CLI_VERSION,
    portalUrl: PORTAL_URL,
    engines: {
      gitnexus: {
        indexed: overview.gitnexus.indexed,
        version: overview.gitnexus.meta?.cliVersion || overview.gitnexus.version,
        files: overview.gitnexus.meta?.files ?? 0,
        nodes: overview.gitnexus.meta?.nodes ?? 0,
        edges: overview.gitnexus.meta?.edges ?? 0,
        clusters: overview.gitnexus.meta?.communities ?? 0,
        flows: overview.gitnexus.meta?.processes ?? 0,
        sizeMB: Number((overview.gitnexus.sizeBytes / (1024 * 1024)).toFixed(2)),
      },
      fallow: probeVersion(fallowExe, ['--version']),
      fallowTypeAware: {
        available: fs.existsSync(ftaShim),
        note: 'Single-tsconfig only — never use alone for cross-workspace @repo/core exports.',
        shim: path.relative(rootDir, ftaShim).replace(/\\/g, '/'),
      },
      astGrep: probeVersion(astGrepExe, ['--version']),
      deepwikiMcp: { available: true, url: overview.deepwiki.mcpUrl, repoSlug: overview.repoSlug },
    },
    blindSpotRules: BLIND_SPOT_RULES,
  };
}

function printHelp() {
  console.log(`intel-cli v${CLI_VERSION} — Zero-regex Code Intelligence Hub\n`);
  console.log('Commands:');
  for (const c of COMMAND_LIST) {
    const names = [c.command, ...(c.aliases || [])].join(' | ');
    const flags = c.flags.length ? ` [${c.flags.join(' ')}]` : '';
    console.log(`  ${names.padEnd(26)}${c.summary}${flags}`);
  }
  console.log('\nExamples:');
  console.log('  node scripts/intel-cli.mjs guide');
  console.log('  node scripts/intel-cli.mjs status');
  console.log('  node scripts/intel-cli.mjs before-edit checkInternalHref --file=packages/core/src/routing/internalHref.ts');
  console.log('  node scripts/intel-cli.mjs before-delete getIntelPilotOverview');
  console.log('  node scripts/intel-cli.mjs pkg-sites react-native-mmkv');
  console.log("  node scripts/intel-cli.mjs pattern '$X.value = $Y' --lang=tsx --target=apps/gurudevi-mobile/src");
  console.log('  node scripts/intel-cli.mjs ui');
}

function printGuide() {
  console.log('Code Intelligence Decision Matrix (Real Tools, Zero Regex)\n');
  console.log('Question                                  Run                                                      Watch out for');
  console.log('----------------------------------------  -------------------------------------------------------  --------------------------------------------');
  console.log('Before editing a symbol?                  intel-cli before-edit <sym> [--file=...]                 GitNexus misses some dynamic/cross-lang refs');
  console.log('Before deleting an export?                intel-cli before-delete <sym> [--file=...]               Combines GitNexus + fallow dead-code --trace');
  console.log('Where is npm pkg used (require/dynamic)?  intel-cli pkg-sites <pkg>                                Catches type-only, require(), dynamic_import');
  console.log('Find AST pattern (no === false alarms)?   intel-cli pattern "<pat>" --lang=tsx --target=<dir>      ast-grep Tree-sitter; never regex for syntax');
  console.log('How does file A reach file B?             intel-cli path <from> <to>                               Uses fallow trace --path');
  console.log('Complexity hotspots?                      intel-cli hotspots                                       Uses fallow health --hotspots --targets');
  console.log('Import cycles & boundaries?               intel-cli cycles                                         Uses fallow architecture');
  console.log('AI slop in current diff?                  intel-cli slop                                           Uses aislop scan --changes');
  console.log('Intra-package deep TS via-chain?          FALLOW_TYPE_AWARE_BIN=... fallow dead-code --type-aware  Single tsconfig ONLY (blind cross-workspace)');
  console.log('Visual graph / playground / DeepWiki?     intel-cli ui  (http://localhost:4242/#intel)             DeepWiki needs public repo indexed once');
  console.log('\nProven Blind-Spot Rules:');
  for (const r of BLIND_SPOT_RULES) console.log(`  - ${r}`);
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

async function main() {
  if (command === 'version') {
    console.log(`intel-cli v${CLI_VERSION}`);
    return;
  }
  if (command === 'help') {
    printHelp();
    return;
  }
  if (command === 'guide') {
    printGuide();
    return;
  }
  if (command === 'info' || command === 'capabilities') {
    const payload = {
      name: 'intel-cli',
      version: CLI_VERSION,
      commands: COMMAND_LIST,
      useCases: USE_CASE_CATALOG,
      blindSpotRules: BLIND_SPOT_RULES,
      portalUrl: PORTAL_URL,
      skill: '.agents/skills/code-intel/SKILL.md',
    };
    if (asJson) {
      console.log(JSON.stringify(payload, null, 2));
    } else {
      console.log(`intel-cli v${CLI_VERSION} — ${USE_CASE_CATALOG.length} real-tool use cases (skill: .agents/skills/code-intel/SKILL.md)\n`);
      for (const u of USE_CASE_CATALOG) {
        console.log(`- ${u.id.padEnd(20)} ${u.engines.padEnd(28)} ${u.description}`);
      }
      console.log('\nBlind-spot rules:');
      for (const r of BLIND_SPOT_RULES) console.log(`  * ${r}`);
    }
    return;
  }
  if (command === 'status') {
    const status = getLiveStatus();
    if (asJson) {
      console.log(JSON.stringify(status, null, 2));
    } else {
      console.log(`Code Intel Status (intel-cli v${CLI_VERSION})`);
      const gn = status.engines.gitnexus;
      console.log(`  GitNexus:          ${gn.indexed ? `OK (${gn.files} files, ${gn.nodes} nodes, ${gn.edges} edges, ${gn.flows} flows, ${gn.sizeMB} MB)` : 'UNINDEXED'}`);
      console.log(`  fallow:            ${status.engines.fallow.available ? `OK (${status.engines.fallow.version})` : 'MISSING'}`);
      console.log(`  fallow-type-aware: ${status.engines.fallowTypeAware.available ? 'INSTALLED (single-tsconfig only!)' : 'MISSING'}`);
      console.log(`  ast-grep:          ${status.engines.astGrep.available ? `OK (${status.engines.astGrep.version})` : 'MISSING'}`);
      console.log(`  DeepWiki MCP:      ${status.engines.deepwikiMcp.url} (${status.engines.deepwikiMcp.repoSlug})`);
      console.log(`  Portal UI:         ${status.portalUrl}`);
    }
    return;
  }
  if (command === 'ui' || command === 'cockpit' || command === 'dashboard') {
    console.log(`Opening Code Intel Playground: ${PORTAL_URL}`);
    openBrowser(PORTAL_URL);
    return;
  }

  let useCase;
  let params = {};
  switch (command) {
    case 'before-edit':
      useCase = 'before_edit';
      params = { symbol: positionals[0] || '', file: getFlag('file') };
      break;
    case 'before-delete':
      useCase = 'before_delete';
      params = { symbol: positionals[0] || '', file: getFlag('file') };
      break;
    case 'pkg-sites':
      useCase = 'migrate_package';
      params = { packageName: positionals[0] || '' };
      break;
    case 'pattern':
      useCase = 'find_pattern';
      params = {
        pattern: positionals[0] || '',
        lang: getFlag('lang') || 'tsx',
        target: getFlag('target') || 'apps/gurudevi-mobile',
      };
      break;
    case 'path':
      useCase = 'trace_path';
      params = { from: positionals[0] || '', to: positionals[1] || '' };
      break;
    case 'hotspots':
      useCase = 'health_hotspots';
      break;
    case 'cycles':
      useCase = 'architecture_cycles';
      break;
    case 'slop':
      useCase = 'ai_slop_scan';
      break;
    default:
      console.error(`Unknown command "${command}". Run: node scripts/intel-cli.mjs help`);
      process.exit(1);
  }

  const result = await runUseCase({ rootDir, useCase, params });
  if (asJson || useCase !== 'ai_slop_scan') {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(result.output);
  }
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
