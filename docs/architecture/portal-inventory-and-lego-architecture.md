---
title: "Sovereign Dev Portal — Full Inventory, Lego Atomicity & Capability Hierarchy"
status: "active"
created: 2026-12-22
updated: 2026-12-22
author: "Naveen"
scribe: "Antigravity"
tags: [portal, idp, inventory, architecture, modularity, lego]
---

# Sovereign Dev Portal — Full Inventory & Lego Architecture

> **Single source of truth** for everything inside the Sovereign Dev Portal (`http://localhost:4242`), its scattered CLI/lib scripts, modularity/atomicity audit, capability hierarchy coverage in [`packages/core/src/flows/pjc/idp.portal.yaml`](../../packages/core/src/flows/pjc/idp.portal.yaml), and the **`code-erd.mjs` git-history recovery proposal**.

---

## 1. Reusable "Lego" Primitives (Zero-Dependency, Plug-in Anywhere)

> **Wiring audit:** **9 / 10** bricks are actively wired across the portal (`auditPin`, `typeLab`, `sidePanel`, `shell` globally; `statsGrid` ×6, `freshnessBanner` ×4, `dataTable` ×1, `fileExplorer` ×1, `unifiedSearch` ×1). Only `graphCanvas.js` has 0 importers (kept under Deletion Veto).
> **Auto-enabled tabs on any repo (5 / 10):** `walkthrough`, `deps`, `drift`, `docs`, `intel`.

| Lego Brick | Location | Lines | Reusable outside Portal? | Contract / API | Registered in `idp.portal.yaml`? |
| :--- | :--- | ---: | :--- | :--- | :--- |
| **Contextual Comment Pins** | `tooling/portal/ui/components/auditPin.js` | 744 | **Yes** — zero deps, configurable `apiBase` & `storagePrefix` + localStorage fallback | `initAuditPin({ apiBase, storagePrefix })` | Registered under `intent:idp.contextual_feedback` |
| **Type & Space Lab** | `tooling/portal/ui/components/typeLab.js` | 574 | **Yes** — live typography/APCA inspector | `initTypeLab(sidePanel)` | Registered as `binding:idp.type_lab` |
| **Universal Side Panel** | `tooling/portal/ui/components/sidePanel.js` | 223 | **Yes** — resizable, persisted in `localStorage`, file/markdown/raw viewer | `new SidePanel()`, `.open(path)` | Registered as `binding:idp.side_panel` |
| **Unified Search Bar** | `tooling/portal/ui/components/unifiedSearch.js` | ~110 | **Yes** — queries code symbols + LikeC4 (`docs/**/*.c4`) + `README.md`/`docs/`/`AGENTS.md` in parallel | `mountUnifiedSearch({ el, sidePanel, onPickSymbol })` | Registered under `intent:idp.code_intelligence` |
| **Freshness Banner** | `tooling/portal/ui/components/freshnessBanner.js` | ~50 | **Yes** — reads `/api/reports-meta?name=...`, flags `>7d` stale / missing | `mountFreshnessBanner({ el, reportNames, onRefresh })` | Registered as `binding:idp.freshness_banner` |
| **File Explorer** | `tooling/portal/ui/components/fileExplorer.js` | 140 | Yes | File tree + search filter | Implicit |
| **Shell (Tabs + Theme)** | `tooling/portal/ui/components/shell.js` | 90 | Yes | `new Shell({ tabs, onTabChange, onThemeChange })` | Core shell |
| **Graph Canvas** | `tooling/portal/ui/components/graphCanvas.js` | 89 | Yes | Canvas primitive | **Unused** (0 importers; kept under Deletion Veto) |
| **Data Table / Stats Grid** | `dataTable.js` (26), `statsGrid.js` (23) | 49 | Yes | Table / KPI renderers | Core UI |

---

## 2. Full File Inventory (50 Active Files Across 3 Areas)

### A. Portal Server & UI (`tooling/portal/`)
| File | Lines | KB | Role | Modularity Verdict |
| :--- | ---: | ---: | :--- | :--- |
| `tooling/portal/server/portalServer.mjs` | 146 | — | Thin HTTP bootstrap, project switching, central cache paths, static UI | Atomic bootstrap (**down from 2,035 → 1,718 → 146 lines!**) |
| `tooling/portal/server/routes/http.mjs` | 18 | — | Shared `sendJson` / `readBody` helpers | Atomic Lego helper |
| `tooling/portal/server/routes/projects.mjs` | 150 | — | `/api/host/capabilities`, `/api/projects*`, `/api/project/graph`, `/api/portal/config` | Atomic Lego route |
| `tooling/portal/server/routes/files.mjs` | 192 | — | `/api/files`, `/api/file` | Atomic Lego route |
| `tooling/portal/server/routes/reports.mjs` | 74 | — | `/api/reports-meta`, `/api/reports/*`, `/api/anatomy` | Atomic Lego route |
| `tooling/portal/server/routes/notes.mjs` | 109 | — | `/api/portal/notes` CRUD (repo `docs/infra` or central cache fallback) | Atomic Lego route |
| `tooling/portal/server/routes/intel.mjs` | 164 | — | All `/api/intel/*` routes (config-driven `githubRepo` for DeepWiki) | Atomic Lego route |
| `tooling/portal/server/routes/platform.mjs` | 259 | — | `/api/walkthrough`, `/api/crosswire`, `/api/drift`, `/api/modules` | Atomic Lego route |
| `tooling/portal/server/routes/deps.mjs` | 438 | — | `/api/dep-profile`, `/api/dependencies`, `/api/deps/*` | Atomic Lego route |
| `tooling/portal/ui/components/callGraphSvg.js` | 107 | — | 3-column interactive SVG Call Graph | Atomic Lego brick |
| `tooling/portal/ui/components/useCaseWorkbench.js` | 188 | — | Real-tool runner (`fallow`, `ast-grep`, `aislop`) | Atomic Lego brick |
| `tooling/portal/ui/components/deepwikiPanel.js` | 89 | — | Official DeepWiki MCP browser & Q&A | Atomic Lego brick |
| `tooling/portal/ui/views/intelView.js` | 364 | — | Thin shell composing 4 Lego bricks (down from 1,074L!) | Atomic shell |
| `tooling/portal/ui/views/erdView.js` | 150 | — | Real-AST **Anatomy & Layers** explorer (`scripts/lib/intel-anatomy.mjs`) | Atomic (Swiss-Silk) |
| `scripts/lib/intel-anatomy.mjs` | 283 | — | Official TypeScript compiler AST (`ts.createSourceFile`) topology builder | Atomic, zero regex |
| `tooling/portal/server/auditLinkIntegrity.mjs` | 70 | 2.6 | Checks live API links | Atomic |
| `tooling/portal/server/testResolver.mjs` | 20 | 0.7 | Small smoke test helper | Atomic |
| `tooling/portal/server/axe.min.js` | 12 | 540.3 | Vendored axe-core bundle | External asset |
| `tooling/portal/ui/index.html` | 736 | 25.5 | Shell markup + inline CSS + module bootstrap | Extract inline CSS to `styles/components.css` |
| `tooling/portal/ui/styles/base.css` | 268 | 6.6 | Layout & header styles | Clean |
| `tooling/portal/ui/styles/theme.css` | 588 | 15.5 | 8-role Swiss-Silk APCA tokens + `.ed-*` primitives | Clean |
| `tooling/portal/ui/views/depsView.js` | 848 | 48.7 | Dependencies stack/capability view | Large (split sub-views when touched) |
| `tooling/portal/ui/views/upgradeCockpit.js` | 731 | 47.9 | `#deps/upgrades` cockpit | Large (split Overview/Packages/Toolchain/History) |
| `tooling/portal/ui/views/matrixView.js` | 522 | 27.9 | SDLC matrix | Clean |
| `tooling/portal/ui/views/docsView.js` | 469 | 26.6 | Docs & curated tracks | Clean (still has 1 hero banner) |
| `tooling/portal/ui/views/webStateView.js` | 132 | 6.8 | Crawler round-trip report + freshness banner | Atomic (Swiss-Silk) |
| `tooling/portal/ui/views/walkthroughView.js` | 115 | 5.8 | Platform Map | Atomic (Swiss-Silk) |
| `tooling/portal/ui/views/driftView.js` | 113 | 5.8 | Drift sentinel | Atomic (Swiss-Silk) |
| `tooling/portal/ui/views/topologicalDagView.js` | 92 | 4.3 | Tiers & layers + freshness banner | Atomic (legacy hero banner) |
| `tooling/portal/ui/views/permissionsView.js` | 84 | 4.1 | Permission graph + freshness banner | Atomic (legacy hero banner) |

### B. CLIs (`scripts/`)
| File | Lines | KB | Role |
| :--- | ---: | ---: | :--- |
| `scripts/deps-cli.mjs` | 645 | 34.4 | Self-describing Dependency & Upgrade CLI (`pnpm run deps`) |
| `scripts/intel-cli.mjs` | 283 | 14.1 | Self-describing zero-regex Code Intel CLI (`pnpm run intel` / `codegraph`) |
| `scripts/simulate-impact.mjs` | 68 | 3.0 | Delegator → GitNexus + `fallow inspect` (keeps MCP `simulate` contract) |
| `scripts/trace-deletion-impact.mjs` | 62 | 2.7 | Delegator → GitNexus + `fallow dead-code --trace` |
| `scripts/portal.mjs` | 13 | 0.5 | Launcher wrapper → `portalServer.mjs` |
| `scripts/serve-dashboard.mjs` | 14 | 0.6 | Legacy alias launcher → `portalServer.mjs` |

### C. Atomic Domain Libraries (`scripts/lib/`)
| File | Lines | KB | Role |
| :--- | ---: | ---: | :--- |
| `scripts/lib/shiny-tools.mjs` | 605 | 21.2 | Global Rust/CLI toolchain detector |
| `scripts/lib/deps-delta-dossier.mjs` | 557 | 23.4 | Cumulative changelog research dossier |
| `scripts/lib/deps-engine.mjs` | 518 | 20.5 | `taze` + cohorts + atomic upgrade apply |
| `scripts/lib/intel-pilot.mjs` | 449 | 15.9 | GitNexus index/query/explore/browse + DeepWiki MCP client |
| `scripts/lib/deps-inventory.mjs` | 436 | 19.5 | Manifest, override, peer, patch, exclusion inventory |
| `scripts/lib/deps-toolchain.mjs` | 417 | 18.8 | Local / global (`mise`) / CI / prune scope controller |
| `scripts/lib/deps-ledger.mjs` | 334 | 13.5 | Persistent upgrade decision ledger (`docs/infra/deps-decisions.json`) |
| `scripts/lib/intel-usecases.mjs` | 322 | 13.1 | Unified real-tool router (`GitNexus`, `fallow`, `ast-grep`, `aislop`) |
| `scripts/lib/project-graph.mjs` | 419 | — | Real AST/native workspace ingestion (`pnpm list -r --json`, catalogs, `pnpm-python` vs `uv`, Flutter, Rust) |
| `scripts/lib/project-registry.mjs` | 145 | — | Multi-project discovery, dedup, and central cache (`~/.cache/sovereign-portal/<id>/`) |
| `scripts/lib/host-env.mjs` | 245 | — | Cross-OS / WSL / shell / package-manager capability probe & install planner |
| `scripts/lib/structured-parsers.mjs` | 240 | — | Pure-JS AST parsers (`yaml@2.9.1`, `smol-toml@1.9.1`, `jsonc-parser@3.3.1`) |
| `scripts/lib/adapters/registry.mjs` | 84 | — | Ecosystem adapter registry & active-adapter resolver |
| `scripts/lib/adapters/pnpm-node.mjs` | 48 | — | `pnpm` / Node ecosystem adapter |
| `scripts/lib/adapters/dart-flutter.mjs` | 244 | — | Read-only Dart / Flutter (`pubspec.yaml`, `dart pub outdated --json`) adapter |
| `scripts/lib/adapters/python-uv.mjs` | 206 | — | Read-only Python adapter (distinguishes `pnpm-python` v12 native vs standalone `uv`) |
| `scripts/lib/portal-config.mjs` | 280 | — | Portal configuration loader & auto-detector (default 5 tabs incl. `intel`) |
| `scripts/lib/ontology-deps.mjs` | 189 | 6.0 | Dependency ontology metadata |
| `scripts/lib/deps-capability-map.mjs` | 168 | 7.7 | Human capability taxonomy for packages |
| `scripts/lib/portal-copy-audit.mjs` | 155 | 7.0 | Duplicate/copy audit helper |
| `scripts/lib/intel-unified-search.mjs` | 110 | — | Atomic parallel search (GitNexus symbols + dynamic `docs/**/*.c4` + `README.md`/`docs/`/`AGENTS.md`) |
| `scripts/lib/dependency-cohorts.mjs` | 23 | 0.8 | Package cohort grouping rules |

### D. Runtime Ledgers & Data Anchors
- `docs/infra/deps-decisions.json` — upgrade decisions, scopes, comments, run history (central cache fallback on external repos)
- `docs/infra/portal-notes.json` — contextual right-click comment threads (`auditPin.js`; central cache fallback on external repos)
- `~/.cache/sovereign-portal/<slug-hash>/` — central `project-graph.json`, `deps-decisions.json`, and `portal-notes.json` for external repos (zero target-repo pollution)
- `.gitnexus/lbug` — local Tree-sitter AST knowledge graph (`--index-only --skip-fts`, `.gitnexusignore` includes tests)
- `packages/core/src/flows/pjc/idp.portal.yaml` — PJC capability hierarchy for the Portal

---

## 3. Recommended Target Layout (Future Consolidation — Move Only, Zero Breaking Changes)

Today Portal code is split across `tooling/portal/`, `scripts/`, and `scripts/lib/`. Keep the clean split of **pure libs** vs **server** vs **UI** when refactoring:

```text
tooling/portal/
  server/
    portalServer.mjs         # thin HTTP bootstrap (146 lines)
    routes/
      http.mjs               # shared sendJson/readBody helpers
      projects.mjs           # /api/host/capabilities, /api/projects*, /api/project/graph, /api/portal/config
      files.mjs              # /api/files + /api/file
      reports.mjs            # /api/reports/* + /api/reports-meta + /api/anatomy
      notes.mjs              # /api/portal/notes (central cache fallback)
      intel.mjs              # /api/intel/* (config-driven githubRepo)
      platform.mjs           # /api/walkthrough, /api/crosswire, /api/drift, /api/modules
      deps.mjs               # /api/dep-profile, /api/dependencies, /api/deps/*
  ui/
    components/              # reusable zero-dep Lego bricks (auditPin, typeLab, sidePanel, unifiedSearch, freshnessBanner, callGraphSvg, useCaseWorkbench, deepwikiPanel)
    views/                   # thin page shells composing bricks (<200 lines each)
    styles/
  lib/ (or keep scripts/lib/) # keep pure Node libs importable by both CLI and server
```

---

## 4. `scripts/code-erd.mjs` — Git-History Finding & Upgrade Proposal

From `git show HEAD:scripts/code-erd.mjs` (759 lines, added in commit `f39bb906`):
- **What it really was:** NOT a Postgres database ERD! It was a **rooted transitive file anatomy & topological layer explorer**:
  - Took `--target <file_or_dir>` (default `useSanctuaryFeature.ts`).
  - Crawled `@repo/core/`, `@repo/ui/`, and relative imports transitively.
  - Extracted every file's **internal anatomy** (functions + params, interfaces, types, constants).
  - Computed **topological layer depth from bedrock leaves** (`out-degree === 0` → Layer 0, upward to screens/hooks).
  - Generated an interactive HTML card explorer (`reports/code-erd-explorer.html`).
- **Why it broke down:** regex extraction + hardcoded alias resolution + static HTML output that drifted out of date.
- **Proposed next step (pick A or B):**
  - **Option A (Quick restore):** `git checkout HEAD -- scripts/code-erd.mjs` to restore the original standalone HTML generator immediately.
  - **Option B (Recommended — Real-AST "Code Anatomy & Layers" Explorer):** Rebuild that *exact* concept as an interactive Portal tab (**Anatomy** / **Layers**, replacing the stale `erdView.js`) using **`fallow` (real transitive module resolver)** + **GitNexus (real Tree-sitter function/interface/type/const anatomy)** — pick *any* file/directory in the Portal and view **ERD-style anatomy cards stacked from Bedrock L0 upward**, live with zero stale JSON!
