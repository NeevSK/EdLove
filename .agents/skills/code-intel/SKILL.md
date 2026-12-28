---
name: code-intel
description: |
  Use-case router and blind-spot rules for codebase intelligence in this monorepo.
  Activate when checking blast radius before editing/deleting a symbol, tracing
  package usage (require/dynamic import/type-only), searching structural AST
  patterns, tracing module paths, finding complexity hotspots or cycles, or
  running AI-slop scans. Prefer `node scripts/intel-cli.mjs` over ad-hoc grep or
  regex scripts.
---

# Code Intel Skill (Zero-Regex Tool Router)

Run `node scripts/intel-cli.mjs guide` or `node scripts/intel-cli.mjs status` for live capabilities.

## Use-Case Commands

| Need | Command | Engine |
| :--- | :--- | :--- |
| Before editing a symbol | `node scripts/intel-cli.mjs before-edit <symbol> [--file=<path>]` | GitNexus + `fallow inspect` |
| Before deleting an export | `node scripts/intel-cli.mjs before-delete <symbol> [--file=<path>]` | GitNexus + `fallow dead-code --trace` |
| Every usage of an npm package | `node scripts/intel-cli.mjs pkg-sites <packageName>` | `fallow trace --dependency --sites` |
| Structural AST pattern search | `node scripts/intel-cli.mjs pattern '<pattern>' --lang=tsx --target=<dir>` | `ast-grep` (Tree-sitter) |
| Import chain A → B | `node scripts/intel-cli.mjs path <from> <to>` | `fallow trace --path` |
| Complexity hotspots | `node scripts/intel-cli.mjs hotspots` | `fallow health --hotspots --targets` |
| Import cycles / boundaries | `node scripts/intel-cli.mjs cycles` | `fallow architecture` |
| AI slop in current diff | `node scripts/intel-cli.mjs slop` | `aislop scan --changes` |
| Interactive visual playground | `node scripts/intel-cli.mjs ui` (`http://localhost:4242/#intel`) | Sovereign Portal + DeepWiki MCP |

Pass `--json` for machine-readable output.

## Proven Blind-Spot Rules (Do Not Violate)

1. **`fallow dead-code --type-aware --symbol-impact` is single-`tsconfig` only.** Never trust its `no-consumers-found` / `confidence: "high"` across workspace boundaries (it missed every cross-workspace caller of `packages/core/src/routing/internalHref.ts:checkInternalHref`). Use it only for deep intra-package `via` chains (`FALLOW_TYPE_AWARE_BIN=node_modules/.bin/fallow-type-aware.cmd`).
2. **Pair GitNexus + `fallow` for cross-workspace safety.** GitNexus gives ~1.7s multi-hop blast radius & execution flows; `fallow dead-code --trace` gives exact cross-workspace imports (`type-only`, `require()`, `dynamic_import()`, and unit tests).
3. **Never use regex for code syntax.** Use `ast-grep` (`pattern '$X.value = $Y'`, `runOnJS($$$)`, `Alert.alert($$$)`) — avoids `===` and comment false positives.
4. **Refresh GitNexus after large structural changes:** `pnpm --allow-build=@ladybugdb/core --allow-build=gitnexus --allow-build=tree-sitter dlx gitnexus@1.6.12 analyze --index-only --skip-fts` (`--index-only` leaves `AGENTS.md` untouched; `.gitnexusignore` includes tests).
5. **For local docs/ADRs/LikeC4 keyword search:** use `ScoutService` (`sovereign_discovery` `scout`) or `scripts/search-docs.ps1`.
