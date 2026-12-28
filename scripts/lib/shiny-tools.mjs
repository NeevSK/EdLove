/**
 * Sovereign Shiny Tools & CLI Registry (Multi-OS & Capability-Aware)
 *
 * Read-only detection + OS-appropriate install hints across:
 *   - rust: Rust / fast CLI utilities (rg, fd, sd, bat, delta, fzf, dust, tokei, hyperfine, eza, zoxide, sg, gitleaks, jq, oxlint, biome, cargo, rustc, yq)
 *   - runtime: Core runtimes & toolchain (node, pnpm, bun, mise, git, uv, turbo, taze, rn-eval, dart, flutter)
 *   - cloud: Cloud & platform CLIs (gh, doppler, render, supabase, wrangler, eas)
 *
 * Uses `scripts/lib/host-env.mjs` so macOS/Linux receive brew/apt/cargo/mise hints
 * instead of hardcoded Windows `winget` commands.
 */

import { execSync, spawnSync } from 'node:child_process';
import os from 'node:os';
import process from 'node:process';
import readline from 'node:readline';
import { getHostEnv, locateBinary, resolveInstallPlan } from './host-env.mjs';

export const SHINY_TOOLS = {
  // ── Rust / Fast CLI Utilities ──────────────────────────────────────────────
  rg: {
    name: 'rg', binary: 'rg', category: 'rust', scope: 'global',
    checkCmd: 'rg --version',
    purpose: 'Sub-millisecond text search (ripgrep)',
    wingetId: 'BurntSushi.ripgrep.MSVC',
    fallback: 'node-fs',
    installers: {
      winget: 'winget install --id BurntSushi.ripgrep.MSVC -e',
      scoop: 'scoop install ripgrep',
      brew: 'brew install ripgrep',
      apt: 'sudo apt-get install -y ripgrep',
      cargo: 'cargo install ripgrep',
    },
  },
  fd: {
    name: 'fd', binary: 'fd', category: 'rust', scope: 'global',
    checkCmd: 'fd --version', altCheckCmd: 'fdfind --version',
    purpose: 'Instant file discovery (fd-find)',
    wingetId: 'sharkdp.fd',
    fallback: 'node-fs',
    installers: {
      winget: 'winget install --id sharkdp.fd -e',
      scoop: 'scoop install fd',
      brew: 'brew install fd',
      apt: 'sudo apt-get install -y fd-find',
      cargo: 'cargo install fd-find',
    },
  },
  sd: {
    name: 'sd', binary: 'sd', category: 'rust', scope: 'global',
    checkCmd: 'sd --version',
    purpose: 'Fast find-and-replace (sd)',
    wingetId: 'chmln.sd', cargo: 'sd',
    installers: {
      winget: 'winget install --id chmln.sd -e',
      scoop: 'scoop install sd',
      brew: 'brew install sd',
      cargo: 'cargo install sd',
    },
  },
  bat: {
    name: 'bat', binary: 'bat', category: 'rust', scope: 'global',
    checkCmd: 'bat --version', altCheckCmd: 'batcat --version',
    purpose: 'Syntax-highlighted file viewer (bat)',
    wingetId: 'sharkdp.bat',
    installers: {
      winget: 'winget install --id sharkdp.bat -e',
      scoop: 'scoop install bat',
      brew: 'brew install bat',
      apt: 'sudo apt-get install -y bat',
      cargo: 'cargo install bat',
    },
  },
  delta: {
    name: 'delta', binary: 'delta', category: 'rust', scope: 'global',
    checkCmd: 'delta --version',
    purpose: 'Syntax-highlighting git diff pager (git-delta)',
    wingetId: 'dandavison.delta',
    installers: {
      winget: 'winget install --id dandavison.delta -e',
      scoop: 'scoop install delta',
      brew: 'brew install git-delta',
      apt: 'sudo apt-get install -y git-delta',
      cargo: 'cargo install git-delta',
    },
  },
  sg: {
    name: 'sg', binary: 'sg', category: 'rust', scope: 'global',
    checkCmd: 'sg --version', altCheckCmd: 'ast-grep --version',
    purpose: 'AST structural search and codemods (ast-grep)',
    wingetId: 'ast-grep.ast-grep', npmPkg: '@ast-grep/cli', cargo: 'ast-grep',
    installers: {
      winget: 'winget install --id ast-grep.ast-grep -e',
      scoop: 'scoop install ast-grep',
      brew: 'brew install ast-grep',
      pnpm: 'pnpm add -g @ast-grep/cli',
      cargo: 'cargo install ast-grep',
    },
  },
  gitleaks: {
    name: 'gitleaks', binary: 'gitleaks', category: 'rust', scope: 'global',
    checkCmd: 'gitleaks version',
    purpose: 'Hardcoded secrets and API token scanner',
    wingetId: 'Gitleaks.Gitleaks',
    installers: {
      winget: 'winget install --id Gitleaks.Gitleaks -e',
      scoop: 'scoop install gitleaks',
      brew: 'brew install gitleaks',
      manual: 'https://github.com/gitleaks/gitleaks/releases',
    },
  },
  fzf: {
    name: 'fzf', binary: 'fzf', category: 'rust', scope: 'global',
    checkCmd: 'fzf --version',
    purpose: 'Interactive fuzzy finder',
    wingetId: 'junegunn.fzf',
    installers: {
      winget: 'winget install --id junegunn.fzf -e',
      scoop: 'scoop install fzf',
      brew: 'brew install fzf',
      apt: 'sudo apt-get install -y fzf',
    },
  },
  dust: {
    name: 'dust', binary: 'dust', category: 'rust', scope: 'global',
    checkCmd: 'dust --version',
    purpose: 'Fast disk usage tree visualizer',
    wingetId: 'bootandy.dust',
    installers: {
      winget: 'winget install --id bootandy.dust -e',
      scoop: 'scoop install dust',
      brew: 'brew install dust',
      cargo: 'cargo install du-dust',
    },
  },
  tokei: {
    name: 'tokei', binary: 'tokei', category: 'rust', scope: 'global',
    checkCmd: 'tokei --version',
    purpose: 'Fast lines-of-code statistics',
    wingetId: 'XAMPPRocky.Tokei',
    installers: {
      winget: 'winget install --id XAMPPRocky.Tokei -e',
      scoop: 'scoop install tokei',
      brew: 'brew install tokei',
      cargo: 'cargo install tokei',
    },
  },
  hyperfine: {
    name: 'hyperfine', binary: 'hyperfine', category: 'rust', scope: 'global',
    checkCmd: 'hyperfine --version',
    purpose: 'Statistical CLI benchmarking tool',
    wingetId: 'sharkdp.hyperfine',
    installers: {
      winget: 'winget install --id sharkdp.hyperfine -e',
      scoop: 'scoop install hyperfine',
      brew: 'brew install hyperfine',
      apt: 'sudo apt-get install -y hyperfine',
      cargo: 'cargo install hyperfine',
    },
  },
  eza: {
    name: 'eza', binary: 'eza', category: 'rust', scope: 'global',
    checkCmd: 'eza --version',
    purpose: 'Modern ls replacement with git status',
    wingetId: 'eza-community.eza',
    installers: {
      winget: 'winget install --id eza-community.eza -e',
      scoop: 'scoop install eza',
      brew: 'brew install eza',
      apt: 'sudo apt-get install -y eza',
      cargo: 'cargo install eza',
    },
  },
  zoxide: {
    name: 'zoxide', binary: 'zoxide', category: 'rust', scope: 'global',
    checkCmd: 'zoxide --version',
    purpose: 'Smarter cd directory jumper',
    wingetId: 'ajeetdsouza.zoxide',
    installers: {
      winget: 'winget install --id ajeetdsouza.zoxide -e',
      scoop: 'scoop install zoxide',
      brew: 'brew install zoxide',
      apt: 'sudo apt-get install -y zoxide',
      cargo: 'cargo install zoxide',
    },
  },
  yq: {
    name: 'yq', binary: 'yq', category: 'rust', scope: 'global',
    checkCmd: 'yq --version',
    purpose: 'YAML processor (compiles ontology YAML -> JSON)',
    wingetId: 'MikeFarah.yq',
    installers: {
      winget: 'winget install --id MikeFarah.yq -e',
      scoop: 'scoop install yq',
      brew: 'brew install yq',
      mise: 'mise use -g yq@latest',
      manual: 'https://github.com/mikefarah/yq#install',
    },
  },
  jq: {
    name: 'jq', binary: 'jq', category: 'rust', scope: 'global',
    checkCmd: 'jq --version',
    purpose: 'JSON stream processor',
    wingetId: 'jqlang.jq',
    installers: {
      winget: 'winget install --id jqlang.jq -e',
      scoop: 'scoop install jq',
      brew: 'brew install jq',
      apt: 'sudo apt-get install -y jq',
    },
  },
  oxlint: {
    name: 'oxlint', binary: 'oxlint', category: 'rust', scope: 'global',
    checkCmd: 'oxlint --version',
    purpose: 'Oxc Rust linter (50-100x faster than ESLint)',
    wingetId: null, npmPkg: 'oxlint',
    installers: {
      pnpm: 'pnpm add -g oxlint',
      brew: 'brew install oxlint',
      manual: 'pnpm dlx oxlint --version',
    },
  },
  biome: {
    name: 'biome', binary: 'biome', category: 'rust', scope: 'local',
    checkCmd: 'biome --version',
    purpose: 'Fast Rust formatter & linter',
    wingetId: 'biomejs.biome', npmPkg: '@biomejs/biome',
    installers: {
      winget: 'winget install --id biomejs.biome -e',
      scoop: 'scoop install biome',
      brew: 'brew install biome',
      pnpm: 'pnpm add -g @biomejs/biome',
    },
  },
  cargo: {
    name: 'cargo', binary: 'cargo', category: 'rust', scope: 'global',
    checkCmd: 'cargo --version',
    purpose: 'Rust package manager & build tool',
    wingetId: 'Rustlang.Rustup',
    installers: {
      winget: 'winget install --id Rustlang.Rustup -e',
      brew: 'brew install rustup',
      mise: 'mise use -g rust@stable',
      manual: 'https://rustup.rs',
    },
  },
  rustc: {
    name: 'rustc', binary: 'rustc', category: 'rust', scope: 'global',
    checkCmd: 'rustc --version',
    purpose: 'Rust compiler',
    wingetId: 'Rustlang.Rustup',
    installers: {
      winget: 'winget install --id Rustlang.Rustup -e',
      brew: 'brew install rustup',
      mise: 'mise use -g rust@stable',
      manual: 'https://rustup.rs',
    },
  },

  // ── Core Runtimes & Toolchain ──────────────────────────────────────────────
  node: {
    name: 'node', binary: 'node', category: 'runtime', scope: 'global',
    checkCmd: 'node --version',
    purpose: 'Primary JS runtime',
    installers: {
      mise: 'mise use -g node@lts',
      brew: 'brew install node',
      winget: 'winget install --id OpenJS.NodeJS.LTS -e',
      apt: 'sudo apt-get install -y nodejs',
    },
  },
  pnpm: {
    name: 'pnpm', binary: 'pnpm', category: 'runtime', scope: 'global',
    checkCmd: 'pnpm --version', timeoutMs: 8000,
    purpose: 'Workspace package manager',
    installers: {
      mise: 'mise use -g pnpm@latest',
      npm: 'npm install -g pnpm',
      brew: 'brew install pnpm',
      winget: 'winget install --id pnpm.pnpm -e',
    },
  },
  bun: {
    name: 'bun', binary: 'bun', category: 'runtime', scope: 'global',
    checkCmd: 'bun --version',
    purpose: 'Secondary JS runtime / script runner',
    installers: {
      mise: 'mise use -g bun@latest',
      brew: 'brew install oven-sh/bun/bun',
      winget: 'winget install --id Oven-sh.Bun -e',
      manual: 'https://bun.sh/docs/installation',
    },
  },
  mise: {
    name: 'mise', binary: 'mise', category: 'runtime', scope: 'global',
    checkCmd: 'mise --version',
    purpose: 'Polyglot toolchain manager',
    wingetId: 'jdx.mise',
    installers: {
      winget: 'winget install --id jdx.mise -e',
      scoop: 'scoop install mise',
      brew: 'brew install mise',
      manual: 'https://mise.jdx.dev/getting-started.html',
    },
  },
  git: {
    name: 'git', binary: 'git', category: 'runtime', scope: 'global',
    checkCmd: 'git --version',
    purpose: 'Source control',
    wingetId: 'Git.Git',
    installers: {
      winget: 'winget install --id Git.Git -e',
      scoop: 'scoop install git',
      brew: 'brew install git',
      apt: 'sudo apt-get install -y git',
    },
  },
  uv: {
    name: 'uv', binary: 'uv', category: 'runtime', scope: 'global',
    checkCmd: 'uv --version',
    purpose: 'Fast Python/LinkML runner',
    wingetId: 'astral-sh.uv',
    installers: {
      winget: 'winget install --id astral-sh.uv -e',
      scoop: 'scoop install uv',
      brew: 'brew install uv',
      mise: 'mise use -g uv@latest',
      manual: 'https://docs.astral.sh/uv/getting-started/installation/',
    },
  },
  dart: {
    name: 'dart', binary: 'dart', category: 'runtime', scope: 'global',
    checkCmd: 'dart --version', timeoutMs: 10000,
    purpose: 'Dart SDK (used by dart-flutter adapter)',
    installers: {
      mise: 'mise use -g flutter@stable',
      brew: 'brew install --cask flutter',
      winget: 'winget install --id Google.Flutter -e',
      manual: 'https://docs.flutter.dev/get-started/install',
    },
  },
  flutter: {
    name: 'flutter', binary: 'flutter', category: 'runtime', scope: 'global',
    checkCmd: 'flutter --version', timeoutMs: 15000,
    purpose: 'Flutter SDK (used by dart-flutter adapter)',
    installers: {
      mise: 'mise use -g flutter@stable',
      brew: 'brew install --cask flutter',
      winget: 'winget install --id Google.Flutter -e',
      manual: 'https://docs.flutter.dev/get-started/install',
    },
  },
  turbo: {
    name: 'turbo', binary: 'turbo', category: 'runtime', scope: 'local',
    checkCmd: 'turbo --version',
    purpose: 'Monorepo task orchestrator (invoked via pnpm exec turbo)',
    installers: {
      pnpm: 'pnpm add -g turbo',
      manual: 'pnpm exec turbo --version',
    },
  },
  taze: {
    name: 'taze', binary: 'taze', category: 'runtime', scope: 'local',
    checkCmd: 'taze --version',
    purpose: 'Dependency update scanner (used via pnpm dlx taze)',
    installers: {
      pnpm: 'pnpm add -g taze',
      manual: 'pnpm dlx taze --version',
    },
  },
  'rn-eval': {
    name: 'rn-eval', binary: 'rn-eval', category: 'runtime', scope: 'optional',
    checkCmd: 'rn-eval --version',
    purpose: 'Optional React Native version-diff CLI (configure via RN_TERRAIN_ROOT or repo config)',
    installers: {
      manual: 'Set RN_TERRAIN_ROOT or configure enrichers.rnTerrain.cliPath in portal.config.json',
    },
  },

  // ── Cloud & Platform CLIs ──────────────────────────────────────────────────
  gh: {
    name: 'gh', binary: 'gh', category: 'cloud', scope: 'global',
    checkCmd: 'gh --version',
    purpose: 'GitHub CLI (intermediate release fetching; falls back to GitHub REST API)',
    wingetId: 'GitHub.cli',
    fallback: 'github-rest-api',
    installers: {
      winget: 'winget install --id GitHub.cli -e',
      scoop: 'scoop install gh',
      brew: 'brew install gh',
      apt: 'sudo apt-get install -y gh',
    },
  },
  doppler: {
    name: 'doppler', binary: 'doppler', category: 'cloud', scope: 'global',
    checkCmd: 'doppler --version',
    purpose: 'Secrets injection CLI',
    wingetId: 'Doppler.doppler',
    installers: {
      winget: 'winget install --id Doppler.doppler -e',
      scoop: 'scoop install doppler',
      brew: 'brew install dopplerhq/cli/doppler',
    },
  },
  render: {
    name: 'render', binary: 'render', category: 'cloud', scope: 'global',
    checkCmd: 'render --version',
    purpose: 'Render cloud deploy CLI',
    installers: {
      brew: 'brew install render',
      manual: 'See https://render.com/docs/cli',
    },
  },
  supabase: {
    name: 'supabase', binary: 'supabase', category: 'cloud', scope: 'global',
    checkCmd: 'supabase --version',
    purpose: 'Supabase local DB & migration CLI',
    installers: {
      scoop: 'scoop install supabase',
      brew: 'brew install supabase/tap/supabase',
      manual: 'pnpm dlx supabase --version',
    },
  },
  wrangler: {
    name: 'wrangler', binary: 'wrangler', category: 'cloud', scope: 'local',
    checkCmd: 'wrangler --version',
    purpose: 'Cloudflare Pages/Workers CLI',
    npmPkg: 'wrangler',
    installers: {
      pnpm: 'pnpm add -g wrangler',
      manual: 'pnpm dlx wrangler --version',
    },
  },
  eas: {
    name: 'eas', binary: 'eas', category: 'cloud', scope: 'local',
    checkCmd: 'eas --version',
    purpose: 'Expo EAS build & submit CLI',
    npmPkg: 'eas-cli',
    installers: {
      pnpm: 'pnpm add -g eas-cli',
      manual: 'pnpm dlx eas-cli --version',
    },
  },
};

const colors = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  dim: '\x1b[2m',
};

export function isInteractive() {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY && !process.env.CI);
}

export function checkShinyTool(key, { hostEnv = null } = {}) {
  const tool = SHINY_TOOLS[key];
  if (!tool) {
    return { installed: false, status: 'missing', version: '', error: `Unknown tool key: ${key}` };
  }

  const env = hostEnv || getHostEnv();
  const allowedPlatforms = tool.platforms || ['win32', 'darwin', 'linux'];
  if (!allowedPlatforms.includes(env.platform)) {
    return {
      installed: false,
      status: 'unsupported_os',
      version: '',
      binary: tool.binary,
      installPlan: resolveInstallPlan(tool, env),
      installHint: `Not supported on ${env.osLabel || env.platform}`,
    };
  }

  const installPlan = resolveInstallPlan(tool, env);
  const installHint = installPlan?.display || tool.installHint || '';
  const probeTimeout = tool.timeoutMs || 4000;
  const probeCwd = tool.scope === 'global' ? os.homedir() : process.cwd();

  try {
    const output = execSync(tool.checkCmd, { cwd: probeCwd, stdio: 'pipe', encoding: 'utf8', timeout: probeTimeout });
    const version = output.trim().split(/\r?\n/)[0];
    const located = locateBinary(tool.binary, { timeout: 1000, wingetId: tool.wingetId });
    return {
      installed: true,
      status: 'installed',
      version,
      binary: located.binary || tool.binary,
      source: located.source || 'shell',
      installPlan,
      installHint,
    };
  } catch {
    if (tool.altCheckCmd) {
      try {
        const output = execSync(tool.altCheckCmd, { cwd: probeCwd, stdio: 'pipe', encoding: 'utf8', timeout: probeTimeout });
        const version = output.trim().split(/\r?\n/)[0];
        const altBin = tool.altCheckCmd.split(/\s+/)[0];
        return {
          installed: true,
          status: 'installed',
          version,
          binary: altBin,
          source: 'alt-check',
          installPlan,
          installHint,
        };
      } catch {}
    }

    if (env.isWindows && tool.wingetId) {
      const located = locateBinary(tool.binary, { timeout: 1000, wingetId: tool.wingetId });
      if (located.found && located.source === 'winget-packages') {
        try {
          const output = execSync(`"${located.binary}" --version`, { cwd: probeCwd, stdio: 'pipe', encoding: 'utf8', timeout: probeTimeout });
          const version = output.trim().split(/\r?\n/)[0];
          return {
            installed: true,
            status: 'installed',
            version,
            binary: located.binary,
            source: 'winget-packages',
            installPlan,
            installHint,
          };
        } catch {}
      }
    }
  }

  return {
    installed: false,
    status: 'missing',
    version: '',
    binary: tool.binary,
    source: null,
    installPlan,
    installHint,
  };
}

export async function promptToInstallTool(key) {
  const tool = SHINY_TOOLS[key];
  if (!tool) return false;
  const hostEnv = getHostEnv();
  const installPlan = resolveInstallPlan(tool, hostEnv);
  if (!installPlan || installPlan.status === 'unsupported_os' || !installPlan.cmd) {
    console.log(`${colors.yellow}[Shiny Tools] Install hint for ${tool.name} (${hostEnv.osLabel}): ${installPlan?.display || 'see docs'}${colors.reset}`);
    return false;
  }
  if (!isInteractive()) {
    console.log(`${colors.dim}[Shiny Tools] '${tool.name}' missing on ${hostEnv.osLabel}. Hint: ${installPlan.display}${colors.reset}`);
    return false;
  }
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(`Install '${tool.name}' (${tool.purpose}) via '${installPlan.display}'? [Y/n] `, (answer) => {
      rl.close();
      const trimmed = (answer || '').trim().toLowerCase();
      if (trimmed === '' || trimmed === 'y' || trimmed === 'yes') {
        try {
          const res = spawnSync(installPlan.cmd, installPlan.args, { stdio: 'inherit', shell: hostEnv.isWindows });
          resolve(res.status === 0 && checkShinyTool(key, { hostEnv }).installed);
        } catch {
          resolve(false);
        }
      } else {
        resolve(false);
      }
    });
  });
}

export async function ensureShinyTool(key, options = {}) {
  const status = checkShinyTool(key);
  if (status.installed) return true;
  const installed = await promptToInstallTool(key);
  if (installed) return true;
  if (options.required) {
    const plan = resolveInstallPlan(SHINY_TOOLS[key]);
    throw new Error(`Required tool '${key}' missing. Hint: ${plan?.display || 'see docs'}`);
  }
  return false;
}

/** Strip non-matching OS installer metadata so Linux/macOS JSON responses stay clean. */
function serializeToolForHost(tool, status, env) {
  const { wingetId, installers, ...base } = tool;
  return {
    ...base,
    ...(env.isWindows && wingetId ? { wingetId } : {}),
    ...status,
  };
}

/** Read-only audit of registered Rust/shiny, runtime, and cloud CLI tools (OS-aware, filterable). */
export async function auditAllShinyTools({ autoPrompt = false, categories = null, names = null, hostEnv = null } = {}) {
  const env = hostEnv || getHostEnv();
  const catFilter = Array.isArray(categories) && categories.length > 0 ? new Set(categories) : null;
  const nameFilter = Array.isArray(names) && names.length > 0 ? new Set(names) : null;
  const results = {};

  for (const [key, tool] of Object.entries(SHINY_TOOLS)) {
    if (catFilter && !catFilter.has(tool.category)) continue;
    if (nameFilter && !nameFilter.has(key)) continue;
    const status = checkShinyTool(key, { hostEnv: env });
    results[key] = serializeToolForHost(tool, status, env);
  }

  if (autoPrompt && isInteractive()) {
    for (const [key, res] of Object.entries(results)) {
      if (res.status === 'missing') {
        const ok = await promptToInstallTool(key);
        if (ok) results[key] = serializeToolForHost(SHINY_TOOLS[key], checkShinyTool(key, { hostEnv: env }), env);
      }
    }
  }
  return results;
}
