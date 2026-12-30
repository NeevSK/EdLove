---
title: "Dependencies"
status: "active"
created: 2026-11-06
updated: 2026-11-08
author: "Naveen"
scribe: "Claude"
tags: [architecture, dependencies, upgrades, babel, esm, vitest, reference]
---

# Dependencies

The one place to read before updating anything. It says where versions live, what is held
back and why, and when to re-check. It holds no version table on purpose, because copies of
versions in docs are what went stale last time.

## Where versions live

| Question | Source |
| --- | --- |
| What does a package declare? | Its `package.json` |
| What is forced across the workspace? | `overrides` in `pnpm-workspace.yaml` |
| Which versions move together? | [`scripts/lib/dependency-cohorts.mjs`](../../scripts/lib/dependency-cohorts.mjs), read by the harmonizer, drift gate and radar |
| What is actually installed? | `pnpm-lock.yaml` |
| Rules, tiers and native integrity | [`AGENTS.md`](../../AGENTS.md) section 2 |

Never write a version number into a doc or a skill. Point here instead.

## How to update

1. Run `pnpm outdated -r --format json` to list what's behind.
2. Change `package.json`, the matching `overrides` entry and the cohort file together.
3. Run `pnpm install --no-frozen-lockfile`, then `pnpm dedupe`.
4. Run `pnpm run deps:check` and fix what it reports. `harmonize --write` moves manifests to the
   cohort values, so a stale cohort downgrades real packages.
5. Check nothing moved backwards. `pnpm outdated` follows the `latest` tag, so it will suggest
   going down from a prerelease we chose on purpose (this happened to Hono).
   The target is the newest release **in the channel we already use** (beta, rc, preview or
   stable), and every workspace is synced to the highest version any of them uses. Read it with
   `npm view <pkg> dist-tags`, not `latest`.
6. Typecheck and test the API, web and mobile, then run the Android Metro bundle.

**`deps:upgrade` only scans.** Despite its name, `smart-upgrade-deps.mjs` runs a `taze` scan and
`syncpack fix`. It doesn't apply upgrades.

A 24-hour release-age guard (`minimumReleaseAge`) blocks brand-new versions. Owner-approved
exceptions sit at the top of `minimumReleaseAgeExclude`, with a comment. Remove those once the
packages have matured.

## Held back, and why

| Package | Held at | Why | Re-check when |
| --- | --- | --- | --- |
| `@op-engineering/op-sqlite`, `@journeyapps/wa-sqlite`, `@powersync/*`, `expo-sqlite` | Current | Owner decision. These move together with the sync work (`@powersync/react-native` also requires `op-sqlite <19.0.0`) | Sync connector is rebuilt |
| `@babel/*` | 7.x | See [Babel 8](#babel-8) | Metro depends on `@babel/core ^8` |
| `@sentry/browser` | 10.x | `@sentry/react-native` is built on the 10 line; v11 would put two Sentry cores in one tree | `@sentry/react-native` moves to 11 |
| `react-native-web` | 0.21 | Latest, and pulled in by Expo. Brings `inline-style-prefixer`, which looks old but is its latest (last published 2024) | RN Web is retired |
| TypeScript 6 alias | `overrides` | ESLint (typescript-eslint and `eslint-plugin-sonarjs`) and ZenStack tooling need the TS 6 API. Everything else is on 7. Without the sonarjs alias, ESLint crashes on every file (`TypeFlags` undefined) | Those tools support 7 |

Duplicates that remain come from tools, not the app: `eas-cli` brings older `@expo/*` packages,
`vercel` brings its own `esbuild`, `rolldown` and `@types/node`, and `@rozenite/ui` brings older
`lucide-react` and `tailwindcss`. `devalue`, `glob`, and `katex` are pinned via `pnpm-workspace.yaml` `overrides` (pulled by `astro`/`svelte`, `@expo/config`/`jest`/`rimraf`, and `react-native-enriched-markdown`/`remark-math` respectively).

## Hono 5 everywhere

Decided by the owner on 2026-11-11: nothing in the tree uses Hono 4. The API and `@repo/core`
pin `hono` 5.0.0-rc.1 (the newest v5). `pnpm-workspace.yaml` overrides `hono` to 5.0.0-rc.1 and
`@hono/node-server` to `^2.1.6` (the first line that accepts Hono 5) for every dependency.

Some tools declare Hono 4 themselves and are forced onto 5 by that override. They use Hono only
for HTTP serving, never for the stdio paths the repo runs:

| Tool | Where it uses Hono | Checked on Hono 5 |
| --- | --- | --- |
| `@modelcontextprotocol/sdk` 1.26+ (via promptfoo, aislop, argent, sequential-thinking) | `server/streamableHttp.js` | `initialize` and a tool call over HTTP |
| `@modelcontextprotocol/node` 2.x (via the Supabase MCP server) | Node HTTP adapter | Same round trip |
| `@zenstackhq/cli` (`zen proxy` only) and `@zenstackhq/server/hono` | Proxy server | Needed a patch: Hono 5 removed `c.req.routePath`. `patches/@zenstackhq__server@3.10.1.patch` uses `routePath(c)` from `hono/route`. `zen generate` doesn't touch Hono |
| promptfoo | `promptfoo mcp` over HTTP | Loads; same `getRequestListener` as the SDK |

Re-check when Hono 5 is stable, when any of these tools publishes a version that accepts Hono 5
(then remove the override for it), and whenever ZenStack moves (rebuild or drop the patch).

## XState 6 beta

`xstate@6.0.0-beta.2` and `@xstate/effect@1.0.0-beta.1`, exact pins, in every package that uses XState. Taken inside the 24-hour window with the owner's approval (2026-11-11); drop the `minimumReleaseAgeExclude` entries once both are older than a day. Persisted actors restore through `xstate/persist`; see the statechart ADR, section 6.

## Babel 8

**Not possible yet. Checked 2026-11-06, against upstream as well as releases.**

Babel 7 plugins peer on `@babel/core ^7` and Babel 8 plugins on `^8`, so the two can't share a
transform, and an override would break the build. These all still need Babel 7, on their `main`
branches and newest builds as well as their published versions:

| Package | Depends on |
| --- | --- |
| `metro`, `metro-transform-worker` | `@babel/core ^7.25.2` and `@babel/traverse ^7` |
| `@react-native/babel-preset` | `@babel/core ^7.25.2` |
| `babel-preset-expo` | `@babel/core ^7.26.0` |
| `react-native-worklets` | `@babel/traverse ^7.27.1` |
| `react-native-css-interop` | `@babel/traverse ^7.23.0` |

Going ESM doesn't change this. The blocker is those packages' dependencies, not our module type.
To re-check, run this, then look at the same field on Metro's `main`:

```bash
npm view metro dependencies --json
```

The direct `@babel/traverse` in `apps/gurudevi-mobile` and `packages/ui` stays until Worklets
resolves it itself. Its plugin requires it from the consumer, which pnpm's strict layout blocks.

## ESM

Every package under `packages/` and the web and API apps are `"type": "module"` (G4 Metro bundle
verified on 2026-11-06). What stays CommonJS, and why:

- `apps/gurudevi-mobile`, until Expo's handling of an `.mjs` Metro config and Babel config is
  verified. The Worklets Babel plugin is a CommonJS bundle.
- Tool config that only supports CommonJS, named `.cjs` so it stays explicit.

## Tests

- **Vitest is the only test runner.** Jest was removed on 2026-11-06. No script or workflow ran
  it. Its three test files moved to Vitest.
- **`jsdom` is declared by every package whose Vitest config sets `environment: 'jsdom'`**:
  `packages/ui`, `apps/gurudevi-mobile` and `apps/gurudevi-web`. Vitest lists it only as an optional
  peer, so nothing installs it unless a package asks. No package did: it came in through
  `jest-expo` → `jest-environment-jsdom`. After Jest was removed (2026-11-06) the old lockfile entry
  kept it installed, until the lockfile was re-resolved on 2026-12-14 (`71180b5d2`) and dropped it.
  From then on a clean install could not start those three suites (`Cannot find package 'jsdom'`),
  while a machine with an older `node_modules` could still pass. Pinned at 26.1.0, the version
  the suites ran on before. Do not remove it as unused: no source file imports it.
- `vitest.config.mts` in the mobile app runs most tests, with hand-written native mocks.
- `*.rn.test.tsx` files run through `vitest.native.config.mts`, on `vitest-native`. The two there
  fail today: `vi.mock` doesn't reach modules loaded with `require()` under the native engine.
  No script ran them under Jest either.
- `*.native.test.tsx` is an older naming convention that runs under jsdom in the main config. The
  name is misleading; don't assume those files use a native engine.

## Architecture and supply-chain tools

Dev tools, not shipped. How to use them: [system model](model/README.md).

| Tool | Installed as | Why |
| --- | --- | --- |
| `likec4`, `@likec4/mcp` | root devDependencies (exact pins) | C4 model as code; `validate` checks it; the MCP server lets agents query it |
| `syft` | winget binary on the developer machine | CycloneDX bill of materials from `pnpm-lock.yaml` |
| `squawk-cli` | root devDependency (exact pin) | Migration safety lint. History has 1,423 findings in 209 of 222 files; gate new migrations only |
| PowerSync CLI | `pnpm dlx powersync@<version>` | Instance status, config diff, deploy |
| `k6` | not installed (installer needs administrator approval) | Load and latency, the morning burst |

The first bill of materials (2026-11-11) showed 479 of 3,315 packages present in more than one
version. Hono 4 comes only from tooling (MCP SDK, LikeC4 MCP, ZenStack CLI); the API resolves
Hono 5.

## Traps already hit

- **Lucide renamed icons.** `*-alert` became `*-exclamation-point` in per-icon paths, while the
  barrel kept the old names as aliases. Mobile imports per-icon paths, so these break at bundle
  time. Run `scripts/check-icons.mjs` after a Lucide upgrade.
- **`pnpm outdated` follows `latest`.** See Hono above.
- **Old store folders.** `node_modules/.pnpm` keeps folders from earlier installs that the
  lockfile no longer lists. They look like ghost versions. The lockfile is the truth.
- **pnpm 12's lockfile has two YAML documents.** Tools that read it must use the second.
- **`allowBuilds` also lists package names.** A scripted edit of `pnpm-workspace.yaml` can hit
  the wrong block.
- **Hono was split across majors** (2026-11-08): the API on the 5 release candidate, `@repo/core`
  on 4. It is now in the `ORPC_FOUNDATION` cohort so the harmonizer keeps one version. Hono 5
  types `c.req.json()` as `unknown`, which only the frozen legacy `packages/core/src/api/handlers`
  trip over. `@zenstackhq/server` still lists `hono ^4.6.0` as an optional adapter peer; core
  doesn't import it, so `pnpm peers check` warns and nothing breaks. Re-check when ZenStack
  widens the range.
