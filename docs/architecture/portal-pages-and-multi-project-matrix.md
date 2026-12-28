---
title: "Sovereign Portal — Page-by-Page Architecture, Hardcodings & Multi-Project Matrix"
status: "active"
created: 2026-12-22
updated: 2026-12-22
author: "Naveen"
scribe: "Antigravity"
tags: [portal, idp, architecture, multi-project, hardcoding-audit, reference]
---

# Sovereign Portal — Page-by-Page Architecture, Hardcodings & Multi-Project Matrix

> Companion to [`portal-inventory-and-lego-architecture.md`](./portal-inventory-and-lego-architecture.md) (file inventory & Lego primitives) and [`packages/core/src/flows/pjc/idp.portal.yaml`](../../packages/core/src/flows/pjc/idp.portal.yaml) (PJC capability hierarchy).
> This document maps **every single Portal page**, every backing API route / script / data source, **every hardcoded Gurudevi coupling**, why each page matters, and what actually appears (or is missing and **why**) across `edlove` and the 5 other discovered repositories.

> [!TIP]
> **Implemented (2026-12-22):** All Portal hardcodes, `isGurudevi` branches, fake fallbacks, and the `"topological"` vs `"dag"` tab-hiding bug have been **eliminated** (`0` hits in the hardcode gate). `edlove`'s authored content now lives cleanly in `docs/infra/portal-{architecture,docs,sdlc,drift-rules}.json` referenced by `portal.config.json`. All other repos now get live workspace/file DAGs (`scripts/lib/intel-dag.mjs`), host `oxc-parser` JS/TS AST, and **Python `ast` (`3.14.0`)** (`scripts/lib/intel-py-ast.mjs`) with zero target-repo installs. See the historical baseline below for what motivated each change.

> [!IMPORTANT]
> **Original baseline finding (now fixed):**
> Previously `portal.config.json:84` granted tab ID `"topological"`, while `tooling/portal/ui/index.html:545,676,724` checked `data-tab="dag"`. This is now fixed (`"dag"`), so **all 10 tabs** render visibly on `edlove`.

---

## 1. End-to-End Portal Structure

```mermaid
flowchart TD
  subgraph UI["Browser UI (tooling/portal/ui/)"]
    Index["index.html (10 tab buttons, syncPortalHeaderAndTabs)"]
    Views["views/* (10 page views + upgradeCockpit.js)"]
    Lego["components/* (auditPin, typeLab, sidePanel, unifiedSearch, freshnessBanner, callGraphSvg, useCaseWorkbench, deepwikiPanel)"]
  end

  subgraph Server["HTTP Server (tooling/portal/server/)"]
    Boot["portalServer.mjs (147L bootstrap & project switch)"]
    RProj["routes/projects.mjs (/api/projects*, /api/portal/config, /api/host/capabilities)"]
    RPlat["routes/platform.mjs (/api/walkthrough, /api/crosswire, /api/drift, /api/modules)"]
    RDeps["routes/deps.mjs (/api/dep-profile, /api/dependencies, /api/deps/*)"]
    RFiles["routes/files.mjs (/api/files, /api/file)"]
    RRep["routes/reports.mjs (/api/anatomy, /api/reports-meta, /api/reports/*)"]
    RIntel["routes/intel.mjs (/api/intel/*)"]
    RNotes["routes/notes.mjs (/api/portal/notes)"]
  end

  subgraph Engines["Engines & Domain Libs (scripts/lib/)"]
    Cfg["portal-config.mjs + project-graph.mjs + project-registry.mjs"]
    Deps["deps-engine.mjs + deps-inventory.mjs + deps-toolchain.mjs + deps-delta-dossier.mjs + deps-ledger.mjs + deps-capability-map.mjs"]
    Adapters["adapters/{pnpm-node, dart-flutter, python-uv, registry}.mjs"]
    Intel["intel-pilot.mjs (GitNexus + DeepWiki MCP) + intel-usecases.mjs (fallow, ast-grep, aislop) + intel-unified-search.mjs + intel-anatomy.mjs (oxc-parser)"]
  end

  subgraph Data["Disk & Remote Data Sources"]
    Manifests["package.json, pnpm-workspace.yaml, pubspec.yaml, pyproject.toml, mise.toml"]
    Reports["reports/*.json (26d-old snapshots on C:\\x only)"]
    GN[".gitnexus/lbug (local AST graph)"]
    Ledgers["docs/infra/{deps-decisions, portal-notes}.json (or ~/.cache/sovereign-portal/<id>/)"]
    Remote["npm registry, DeepWiki MCP (mcp.deepwiki.com/mcp)"]
  end

  Index --> Views
  Views --> Lego
  Views --> Boot
  Boot --> RProj & RPlat & RDeps & RFiles & RRep & RIntel & RNotes
  RProj --> Cfg
  RPlat --> Cfg & Deps & Reports
  RDeps --> Deps & Adapters & Remote
  RFiles --> Manifests
  RRep --> Intel & Reports
  RIntel --> Intel & GN & Remote
  RNotes --> Ledgers
```

### How visibility & gating actually work
1. **Config loader (`scripts/lib/portal-config.mjs:220-260`)** resolves `<rootDir>/portal.config.json` (or `docs/infra/portal.config.json`), otherwise auto-detects signals.
2. **Default tabs for unconfigured repos (`portal-config.mjs:259`):** `['walkthrough', 'deps', 'drift', 'docs', 'intel']`.
3. **Ontology gate (`portal-config.mjs:146-148,220-225`):** `enrichers.ontology.enabled` defaults to the existence of `docs/architecture/ontology/instances/deps-map.yaml` or `generated/deps-map.json`. Routes (`routes/platform.mjs:122`, `routes/files.mjs:66`) and `docsView.js:206` treat `ontology.enabled` as the **`isGurudevi`** flag.
4. **Header tab filtering (`index.html:720-725`):** Fetches `/api/portal/config`, creates `allowedTabs`, always calls `allowedTabs.add('deps')`, and hides any `.tab-btn` whose `data-tab` is absent.

---

## 2. Direct Answer to New Comment (`note_1797929467007`)

> **Comment (`walkthrough` › `Platform layers6`):** *"hey why this platform layeers and code tiers nto appearing in other repos"*

In short: **they are NOT auto-derived from code yet — they are hardcoded in `buildGurudeviWalkthrough()` and gated behind `portalConfig.enrichers.ontology.enabled`.**

- In [`tooling/portal/server/routes/platform.mjs:122-127`](../../tooling/portal/server/routes/platform.mjs#L122-L127):
  - When `isGurudevi === true` (`enrichers.ontology.enabled`, which is only `true` on `edlove` because it has `portal.config.json` + `docs/architecture/ontology/.../deps-map.yaml`): `/api/walkthrough` calls **`buildGurudeviWalkthrough()`** (`platform.mjs:64-112`), returning **6 Macro Layers** (`Channels → Places → Business Domains → Platform Services → Runtime & Edge → Substrate`) and **8 Code Tiers** (`T0 Contracts → T6 Screens & Components`, plus `C Wiring`).
  - When `isGurudevi === false` (all 5 other repos): `/api/walkthrough` calls **`buildGenericWalkthrough()`** (`platform.mjs:16-62`). It only returns **4 detected metadata rows** (`Adapters`, `Frameworks`, `Workspace Resolver`, `Toolchain`) as `macroLayers`, and `microTiers` is **empty (`[]`)** unless the repo has a pnpm catalog (`CAT`), Python (`PY`), Flutter (`PUB`), or Rust (`RS`) — so `intuitui-web` and `neevsk-web` show **0 Code Tiers**, and `rn-terrain` shows `0` (unless catalog entries exist), none of which are real architectural layers.
- Meanwhile, [`walkthroughView.js:46-49`](../../tooling/portal/ui/views/walkthroughView.js#L46-L49) still shows the hardcoded subtitles `'iOS · Android · Web · API'`, `'Platform map'`, `'Contracts to screens'`, and `'End-to-end threads'` even on Python or Astro repos.

**Why it matters:** A repo without a Gurudevi ontology still has real code architecture (packages, entry points, import depth layers). Right now `Platform Map` either shows Gurudevi's mental model or generic manifest metadata — there is no middle ground.

---

## 3. Complete Page-by-Page Map (All 10 Portal Tabs)

| # | Tab Label (`data-tab` / Hash) | UI View File | API Endpoints Called | Backing Scripts / Engines | Data Sources | Enabled on `edlove`? | Default on Other Repos? |
| :-: | :--- | :--- | :--- | :--- | :--- | :-: | :-: |
| 1 | **Platform Map** (`walkthrough` / `#walkthrough`) | `ui/views/walkthroughView.js` | `GET /api/walkthrough`, `GET /api/crosswire` | `routes/platform.mjs`, `project-registry.mjs` | `apps/*/package.json` (live versions); hardcoded Gurudevi layers/tiers/traces | Yes | Yes (generic fallback) |
| 2 | **Dependencies** (`deps` / `#deps`, `#deps/upgrades`) | `ui/views/depsView.js` + `ui/views/upgradeCockpit.js` | `/api/dep-profile`, `/api/dependencies`, `/api/modules`, `/api/deps/{scan,apply,job,decisions,decision,history,inventory,capabilities,dossier,toolchain,toolchain/apply}`, `/api/host/capabilities`, `/api/portal/config` | `routes/deps.mjs`, `routes/platform.mjs`, `deps-engine.mjs`, `deps-inventory.mjs`, `deps-toolchain.mjs`, `deps-delta-dossier.mjs`, `deps-ledger.mjs`, `deps-capability-map.mjs`, `adapters/*`, `shiny-tools.mjs` | Live manifests, `pnpm`, npm registry, `mise.toml`, `docs/infra/deps-decisions.json` (or central cache), optional `reports/live-deprecations.json` & `rn-terrain-profiles.json` | Yes | **Always forced on** (`index.html:721`) |
| 3 | **Drift** (`drift` / `#drift`) | `ui/views/driftView.js` | `GET /api/drift` | `routes/platform.mjs`, `deps-inventory.mjs`, `deps-toolchain.mjs` | `edlove`: `reports/{tier-audit,permission-ecosystem-graph,live-deprecations}.json` (26d old) + hardcoded checks. Others: live override/patch/CI/stale-pin checks | Yes | Yes (live generic mode) |
| 4 | **SDLC** (`matrix` / `#matrix`) | `ui/views/matrixView.js` | **None** (100% static client data) | None | Hardcoded arrays: `SDLC_STAGES` (5), `PILLARS` (6), `REALITY_CHECKS` (5), `MATRIX_ROWS` (12) | Yes | No (hidden) |
| 5 | **Docs** (`docs` / `#docs`) | `ui/views/docsView.js` + `components/fileExplorer.js` | `GET /api/portal/config`, `GET /api/files`, `GET /api/file?path=...` | `routes/files.mjs` (`getGurudeviFileCategory` vs `getGenericFileCategory`) | Live FS walk (`.md`, `.c4`, `.ts`, `.yaml`, skills, scripts for Gurudevi; `.md/.mdx/.yml` + root manifests for others) | Yes | Yes (generic shelves) |
| 6 | **Tiers** (`dag` / `#dag`) | `ui/views/topologicalDagView.js` + `components/freshnessBanner.js` | `GET /api/reports/topological-layer-analysis`, `GET /api/reports/tier-audit`, `GET /api/reports-meta` | `routes/reports.mjs` | `reports/topological-layer-analysis.json` (181 KB, `2026-11-25`) & `reports/tier-audit.json` (59 KB, `2026-11-25`) | **BROKEN — hidden!** (`portal.config.json` says `"topological"`, UI uses `"dag"`) | No (hidden; reports missing) |
| 7 | **Anatomy** (`erd` / `#erd`) | `ui/views/erdView.js` | `GET /api/anatomy?target=...` | `routes/reports.mjs`, `scripts/lib/intel-anatomy.mjs` (native Rust `oxc-parser@0.162.0`) | **Live disk AST parse** (zero regex, zero stale cache) | Yes | No (hidden by default config even though it works on any TS/JS repo!) |
| 8 | **Permissions** (`permissions` / `#permissions`) | `ui/views/permissionsView.js` + `components/freshnessBanner.js` | `GET /api/reports/permission-ecosystem-graph`, `GET /api/reports-meta` | `routes/reports.mjs` | `reports/permission-ecosystem-graph.json` (138 KB, `2026-11-25`) | Yes | No (hidden; report missing) |
| 9 | **Web State** (`web-state` / `#web-state`) | `ui/views/webStateView.js` + `components/freshnessBanner.js` | `GET /api/reports/web-state-graph`, `GET /api/reports-meta` | `routes/reports.mjs` | `reports/web-state-graph.json` (34 KB, `2026-11-25`) | Yes | No (hidden; report missing) |
| 10 | **Code Intel** (`intel` / `#intel`) | `ui/views/intelView.js` + `components/{unifiedSearch, callGraphSvg, useCaseWorkbench, deepwikiPanel}.js` | `/api/intel/{search-all, usecases, usecase, overview, job}`, `/api/intel/gitnexus/{analyze, search, explore, browse, query}`, `/api/intel/deepwiki/{structure, contents, ask}` | `routes/intel.mjs`, `intel-pilot.mjs`, `intel-usecases.mjs`, `intel-unified-search.mjs` | Local `.gitnexus/lbug`, `fallow`, `ast-grep`, `aislop`, live `docs/**/*.c4` & `.md`, remote DeepWiki MCP (`githubRepo` from `portalConfig`) | Yes | Yes (works after indexing `.gitnexus/` & setting/detecting GitHub remote) |

### Global Lego Overlays (Available on Every Page)
| Overlay | File | API | Storage / Scope |
| :--- | :--- | :--- | :--- |
| **Contextual Comment Pins** | `ui/components/auditPin.js` | `GET/POST/PUT/DELETE /api/portal/notes` | `<repo>/docs/infra/portal-notes.json` (external repos fall back to `~/.cache/sovereign-portal/<id>/`) |
| **Type & Space Lab** (`Aa`) | `ui/components/typeLab.js` | Local only | Live typography/APCA inspector over `styles/theme.css` |
| **Universal Side Panel** | `ui/components/sidePanel.js` | `GET /api/file?path=...` | Resizable file/code/markdown viewer (`localStorage` width) |
| **Project Switcher** | `ui/index.html` (`syncPortalHeaderAndTabs`) | `GET /api/projects`, `POST /api/projects/select` | `listProjectsWithPinnedRoot()` in `routes/projects.mjs` keeps launch repo (`C:\x`) pinned |

---

## 4. Every Hardcoded Assumption & Gurudevi Coupling Found

### Server-side hardcodings
| File & Line(s) | What is hardcoded | Impact on `edlove` / other repos |
| :--- | :--- | :--- |
| `tooling/portal/server/routes/platform.mjs:64-112` | `buildGurudeviWalkthrough()` — 4 apps, hosted URLs, 4 invariants, **6 Macro Layers**, **8 Code Tiers (`T0`–`T6` + `C`)** | Only runs when `enrichers.ontology.enabled` is true. Other repos get `buildGenericWalkthrough()` (metadata only, no architectural layers/tiers). |
| `tooling/portal/server/routes/platform.mjs:114-119` | `GURUDEVI_TRACES` — 4 static end-to-end flow traces | Returns `[]` for all other repos. |
| `tooling/portal/server/routes/platform.mjs:171-184` | `specPipelineStatus: 'GREEN'` hardcoded (not checked!), 5 `bannedDialectChecks` with **stale text `'RN 0.88 findNodeHandle'` & `'RN 0.88 Alert.alert'`** (live RN is `0.89.1`) | Misleading static status on `edlove`; `[]` on other repos. |
| `tooling/portal/server/routes/platform.mjs:201-226` | `classifyArchetype()` & `getBoundaryRule()` hardcode `core`, `platform-mcp`, `database`, `schema`, `policies`, `types-shim`, `ui`, `graphics`, `form-builder`, `verger*`. Line 226 filters `internalDeps` strictly by `@repo/` prefix. | Breaks internal dependency graph for repos using other scopes (e.g., `@rn-terrain/*`, `@intuitui-labs/*`). |
| `tooling/portal/server/routes/deps.mjs:24,54` | `readMobileVersions()` reads `apps/gurudevi-mobile/package.json` (fallback `'0.89.x'`); `buildCuratedTerrainProfiles()` hardcodes stale `sacredPin: '4.7.1'` & `react-native-worklets@0.13.1` (vs 4.8 / 0.14 in `AGENTS.md`). | Stale pin labels on `edlove`; safe fallback only because `rnEnabled` gates profiles on other repos. |
| `tooling/portal/server/routes/files.mjs:35-53,67-76` | `getGurudeviFileCategory()` & walk paths (`apps/sanctuary-api/docs`, `packages/core/src/flows`, `packages/core/src/routing`, `.agents/skills`, `scripts`) | Gated by `ontology.enabled`; other repos fall back to basic `docs/`, `.github/workflows/`, and root manifests (misses `packages/*/README.md` and `src/` docs). |
| `tooling/portal/server/routes/reports.mjs:22` | Default `/api/anatomy` target is `'packages/core/src/routing/internalHref.ts'` | Returns HTTP 400 on other repos if called without `?target=`. |
| `tooling/portal/server/routes/intel.mjs:133,151` | *(Clean!)* Uses `portalConfig.githubRepo` (auto-detected via `git remote get-url origin`); no longer hardcodes `NeevSK/EdLove`. | Works on any GitHub-backed repo automatically. |
| `portal.config.json:84` vs `ui/index.html:545,676` | Tab name mismatch: `"topological"` in config vs `data-tab="dag"` in HTML | **Hides the `Tiers` tab even on `edlove`.** |

### UI-side hardcodings
| File & Line(s) | What is hardcoded | Impact on other repos |
| :--- | :--- | :--- |
| `ui/views/walkthroughView.js:46-49` | Metric subtitles: `'iOS · Android · Web · API'`, `'Platform map'`, `'Contracts to screens'`, `'End-to-end threads'` | Wrong labels on Python/Astro/tool repos (`gihini-research`, `intuitui-web`, `neevsk-web`). |
| `ui/views/depsView.js:41,53,572,616,672,845` | `activeAppId = 'gurudevi-mobile'`, `'Querying rn-terrain grounding...'`, `@repo/*` wording, `'14 RN-Terrain stack layers'` | Gurudevi/RN-specific copy leaks onto non-RN repos. |
| `ui/views/upgradeCockpit.js:361,498,652` | Always shows Expo exclude counters/copy even when `features.expo === false` | Minor clutter (`0 install · 0 doctor`) on non-Expo repos. |
| `ui/views/matrixView.js:4-272` | 100% static Gurudevi/Polymath AI SDLC doctrine & tool claims (0 `fetch()` calls) | Not driven by live repo config or scanners. |
| `ui/views/docsView.js:4,162` | Hardcoded `CURATED_TRACKS` & `PJC_CATALOGS` | Properly hidden when `!cfg?.features?.ontology` (`docsView.js:206`). |
| `ui/views/erdView.js:16-21` | `STARTERS` lists 4 Gurudevi file paths (`useSanctuaryFeature.ts`, `internalHref.ts`, `WorldFloor.tsx`, `deps-engine.mjs`) | On load in another repo, the initial `GET /api/anatomy?target=...` fails with 400 until the user types a real path in that repo. |
| `ui/views/intelView.js:40-45` | `STARTER_SYMBOLS` lists 4 Gurudevi symbols (`TabsLayoutContent`, `checkInternalHref`, `WorldFloor`, `useTrackLastVisitedPlace`) | Clicking starters in another repo returns "not found". |
| `ui/components/useCaseWorkbench.js:22-28` | Default inputs: `apps/gurudevi-mobile`, `app/(tabs)/_layout.tsx`, `storageDriver.ts`, `Alert.alert($$$)` | User must replace paths manually on non-Gurudevi repos. |
| `ui/views/{topologicalDag,permissions,webState}View.js` | Hardcoded report names (`topological-layer-analysis`, `tier-audit`, `permission-ecosystem-graph`, `web-state-graph`) | Only work where those exact snapshot JSONs exist (only `C:\x`, all **26 days old** from `2026-11-25`). |

---

## 5. Cross-Project Matrix (All 6 Discovered Repos)

Live audit snapshot from `http://localhost:4242/api/projects` + disk inspection on `2026-12-22`:

| Repo | Adapters / Workspaces | `portal.config.json` | Ontology (`deps-map`) | `.gitnexus/` | `reports/*.json` | `mise.toml` | `packages/` | `portal-notes.json` | GitHub Remote (DeepWiki) |
| :--- | :--- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :--- |
| **`edlove`** (`C:\x`) | `pnpm-node`, `expo-rn`, `dart-flutter` (40 ws, 1 fl) | Yes | Yes | **Yes** | **90 files** (key 6 are **26d old**, `2026-11-25`) | Yes | Yes | Yes (24 notes) | `NeevSK/EdLove` |
| **`rn-terrain`** (`C:\projects\rn-terrain`) | `pnpm-node` (9 ws) | No | No | No | None | Yes | Yes | Yes (3 notes, replied) | `Intuitui-Labs/rn-terrain` |
| **`@intuitui-labs/placid`** (`C:\projects\placid`) | `pnpm-node`, `pnpm-python` (2 ws, 1 py) | No | No | No | None | Yes | No | Central cache | `Intuitui-Labs/placid` |
| **`gihini-research`** (`C:\projects\gihini-research`) | `pnpm-node`, `python-uv` (1 ws, 2 py) | No | No | No | None | No | No | Central cache | `NeevSK/research` |
| **`intuitui-web`** (`C:\projects\intuitui-web`) | `pnpm-node` (1 ws) | No | No | No | None | No | No | Central cache | `Intuitui-Labs/intuitui-web` |
| **`neevsk-web`** (`C:\projects\neevsk-web`) | `pnpm-node` (1 ws) | No | No | No | None | No | No | Central cache | `NeevSK/neevsk-web` |

### Tab-by-Tab Status Across Projects

| Tab | `edlove` | `rn-terrain` | `placid` | `gihini-research` | `intuitui-web` | `neevsk-web` | Why it lacks / differs |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Platform Map** (`walkthrough`) | Full (6 Layers, 8 Tiers, 4 Traces, live app versions) | Generic metadata only (4 rows, 0–1 tier, 0 traces) | Generic + `PY` chip (0 traces) | Generic + `PY` chip (0 traces) | Generic metadata only (0 tiers, 0 traces) | Generic metadata only (0 tiers, 0 traces) | `buildGurudeviWalkthrough()` & `GURUDEVI_TRACES` are hardcoded behind `enrichers.ontology.enabled`. |
| **Dependencies** (`deps` + `#deps/upgrades`) | Full (npm + Flutter + RN-Terrain + live ledger + `mise` + CI) | Works (npm + `mise`); **no `@repo/*` Modules graph**; RN copy leaks | Works (npm + Python read-only + `mise`) | Works (npm + Python/`uv` read-only) | Works (npm single-package) | Works (npm single-package) | `routes/platform.mjs:226` assumes `@repo/` scope; `depsView.js` assumes `gurudevi-mobile` default & RN-Terrain wording. |
| **Drift** (`drift`) | Snapshot-backed (26d-old reports) + hardcoded RN 0.88 dialect text | **Live** override/patch/CI/stale-pin checks | **Live** override/patch/CI/stale-pin checks | **Live** override/patch/CI/stale-pin checks | **Live** override/patch/CI/stale-pin checks | **Live** override/patch/CI/stale-pin checks | Actually *fresher* on other repos for dependency drift! Only Gurudevi has banned-dialect & tier-audit report integration. |
| **SDLC** (`matrix`) | Static Gurudevi doctrine | Hidden | Hidden | Hidden | Hidden | Hidden | Default `tabs` excludes `matrix`; content is 100% hardcoded Polymath/Gurudevi doctrine. |
| **Docs** (`docs`) | Full (14 curated categories + tracks + PJC catalogs + scripts/skills) | Generic (`docs/`, ADRs, workflows, root manifests) | Generic | Generic | Generic | Generic | `getGurudeviFileCategory()` & `CURATED_TRACKS`/`PJC_CATALOGS` gated on `ontology.enabled`. |
| **Tiers** (`dag`) | **HIDDEN (bug: config says `"topological"`)**; reports 26d old | Hidden; no report | Hidden; no report | Hidden; no report | Hidden; no report | Hidden; no report | No live generator wired to Portal; reads static `reports/topological-layer-analysis.json` & `tier-audit.json`. |
| **Anatomy** (`erd`) | Live Oxc AST explorer (4 Gurudevi starters work) | **Hidden** (would work on TS/JS if enabled, starters 400) | **Hidden** (would work on TS/JS; ignores Python) | **Hidden** (mostly Python — `oxc-parser` is JS/TS only) | **Hidden** (would work on TS/JS/Astro scripts) | **Hidden** (would work on TS/JS/Astro scripts) | Excluded from default `tabs` in `portal-config.mjs:259` + Gurudevi default starter path. |
| **Permissions** (`permissions`) | Snapshot (26d old) | Hidden; no report | Hidden; no report | Hidden; no report | Hidden; no report | Hidden; no report | Gurudevi Cedar/authority domain graph; no generic concept or live generator. |
| **Web State** (`web-state`) | Snapshot (26d old) | Hidden; no report | Hidden; no report | Hidden; no report | Hidden; no report | Hidden; no report | Gurudevi Playwright spoke round-trip snapshot; no generic runner. |
| **Code Intel** (`intel`) | Full (`.gitnexus/lbug` + `fallow` + `ast-grep` + `aislop` + DeepWiki `NeevSK/EdLove`) | Tab visible, **unindexed** (no `.gitnexus/`); Gurudevi starters fail | Tab visible, **unindexed**; Python not in `oxc-parser` | Tab visible, **unindexed**; Python-heavy repo | Tab visible, **unindexed** | Tab visible, **unindexed** | Requires one-time `gitnexus analyze` per repo + dynamic starter symbols; DeepWiki requires public/indexed GitHub repo. |

---

## 6. Why Each Existing Page Matters (Job to Be Done)

| Page | Core Human / Agent Job | Verdict: Universal vs. Repo-Specific | Keep / Generalize / Rethink |
| :--- | :--- | :--- | :--- |
| **Dependencies** (`#deps`, `#deps/upgrades`) | Prevents blind upgrades, tracks overrides/patches/cohorts/toolchain drift, stores *why* each decision was made in a durable ledger. | **Universal** (every repo) | **Core pillar.** Remove hardcoded `gurudevi-mobile`, `@repo/`, and RN-Terrain strings. |
| **Code Intel** (`#intel`) | Real blast radius, call graph, dead-code/package tracing (`fallow`), structural AST queries (`ast-grep`), DeepWiki Q&A — zero regex. | **Universal** (JS/TS strongest; Python partial) | **Core pillar.** Derive starter symbols from `.gitnexus/` (top clusters/entry points) instead of hardcoding Gurudevi names. |
| **Anatomy** (`#erd`) | Live rooted dependency & symbol-member cards (Functions/Classes/Interfaces/Types) stacked from Bedrock Layer 0 upward via Rust `oxc-parser`. | **Universal** (for any TS/JS repo) | **Promote to default `tabs`!** Auto-pick repo entry point as starter when no `?target=` is given. |
| **Platform Map** (`#walkthrough`) | Instant mental model of a repo: what apps exist, what architectural layers govern them, and how requests flow end-to-end. | **Universal concept**, currently hardcoded content | **Generalize.** Support optional `layers` / `tiers` / `traces` in `portal.config.json` **plus** auto-derived workspace/folder layers when omitted. |
| **Docs** (`#docs`) | Browse architecture docs, ADRs, workflows, skills, and manifests in one searchable drawer. | **Universal** | **Keep.** Allow `docs.tracks` in `portal.config.json` and include `packages/*/README.md` in generic scan. |
| **Drift** (`#drift`) | Answer *"what drifted since last check?"* (overrides, patches, CI pins, banned dialects, unresolved imports). | **Universal** | **Keep & unify.** Run live dialect/override checks cleanly; fix stale `RN 0.88` labels and stop hardcoding `specPipelineStatus: 'GREEN'`. |
| **Tiers** (`#dag`) | Catch circular dependencies and inverted layer imports across the whole repo. | **Universal concept**, currently stale snapshot | **Fix `"topological"` → `"dag"` mismatch**, then replace stale JSON snapshot with live `fallow` / Oxc layer-DAG computation. |
| **Permissions** (`#permissions`) | Audit authority evaluators, Cedar policies, and phantom permission edges. | **Gurudevi-specific** (optional enricher) | **Keep optional** behind `enrichers.ontology` / `reports/permission-ecosystem-graph.json`. |
| **Web State** (`#web-state`) | Inspect automated Playwright route/spoke round-trip health and network errors. | **Gurudevi-specific** (optional enricher) | **Keep optional** until wired to a live Playwright crawler run per repo. |
| **SDLC** (`#matrix`) | Static manifesto explaining Polymath's 5-stage AI SDLC & tool reality checks. | **Internal doctrine** (doc, not live dashboard) | **Move into `Docs` (or keep optional)** — static essays age faster than live views and duplicate `AGENTS.md` / `docs/architecture/`. |

---

## 7. Prioritized Fix List (Smallest High-Leverage Steps)

1. **Fix silent bug:** Rename `"topological"` → `"dag"` in `portal.config.json:84` (or map alias in `index.html`) so **Tiers** actually renders on `edlove`.
2. **Generalize Platform Layers & Code Tiers:**
   - Option A (*declarative*): Read optional `layers[]`, `tiers[]`, `traces[]` from `portal.config.json` instead of only `buildGurudeviWalkthrough()`.
   - Option B (*auto-derived, zero-config*): Derive workspace-package layers (leaf → shared → app) and detect folder conventions (`routes/`, `components/`, `lib/`, `server/`, `scripts/`) directly from `project-graph.mjs` + `oxc-parser` / `fallow` so **every** repo gets meaningful layers/tiers without hand-maintained YAML.
3. **Remove Gurudevi leaks in universal views:**
   - Dynamic `internalScope` detection (from workspace package names instead of hardcoded `@repo/` in `routes/platform.mjs:226` and `depsView.js`).
   - Replace hardcoded `STARTERS` / `STARTER_SYMBOLS` / `useCaseWorkbench` defaults with live auto-detected entries per repo.
   - Fix `walkthroughView.js:46-49` hardcoded subtitles (`'iOS · Android · Web · API'`, etc.).
   - Gate `depsView.js` RN-Terrain copy on `features.rnTerrain` and `upgradeCockpit.js` Expo copy on `features.expo`.
4. **Fix stale hardcoded truths on `edlove`:**
   - `routes/platform.mjs:182-183`: `'RN 0.88'` → dynamic live RN version (`0.89.1`).
   - `routes/platform.mjs:172`: derive `specPipelineStatus` from actual finding counts instead of hardcoding `'GREEN'`.
   - `routes/deps.mjs:54`: refresh stale `sacredPin: '4.7.1'` / `worklets@0.13.1` or read live versions from `package.json`.
5. **Enable `Anatomy` (`erd`) in default `tabs`** for JS/TS repos (`portal-config.mjs:259`), since it already runs live with zero config via Rust `oxc-parser`.
