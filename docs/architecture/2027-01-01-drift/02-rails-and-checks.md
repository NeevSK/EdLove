# The rails and the checks that exist, and which of them really catch drift

Measured on Neev's line `feat/expo-59-rn-89-test` at `49fb0167`, 1 Jan 2027, with `pnpm install --ignore-scripts` on Node 22 (the repo asks for Node 24; none of the failures below names the Node version).
Full index of every script: [`checks-index.json`](./checks-index.json).

## Short answer

- The repo holds **437 scripts** (`scripts/`, `tooling/`, `ontology/scripts`, `apps/sanctuary-api/scripts`).
  **34** run from CI or a git hook, 80 only from a package.json script, 77 only from another script, and
  **246 are run by nothing**. 58 of the 246 are one-off codemods (`purge-*` 24, `fix-*` 12, `heal-*` 10, ...).
- **On Neev's line almost no drift check runs.** PRs into `feat/expo-59-rn-89-test` get only Ontology checks
  (path-filtered), Gitleaks, GitGuardian and actionlint. `pr-guard.yml` and `api-foundation-database.yml` trigger only
  for `main-dev`; `quality-gate.yml` runs weekly or by hand; `android-build`, `browser-e2e`, `web-deploy` only for `main`.
  PR #161 adds the line to `pr-guard.yml`, but it is not merged. Checked on the heads of PRs #160, #161 and #162.
- **Most checks that could catch drift are already red on the base line**, so a new drift changes nothing anyone sees.
  Of 28 drift checks run below, 17 fail before any change is made.
- The checks that really catch drift, when they are green and run, are the **ratchet** (`scripts/ratchet.mjs`),
  the **links graph** (`ontology/scripts/links.py`), the **half-brain auditor** (`scripts/audit-half-brains.mjs`),
  the **route catalogue** (`scripts/route-catalog.mjs --check`), `check-web-stack.mjs` and
  `check-supabase-boundaries.mjs --strict`. A test copy of a classroom query under a new name (below) was caught by
  two of them, and by nothing that runs on the line.

## The rails (lists that say what exists)

| Rail | Where | Says | State on the line |
|---|---|---|---|
| **AppCatalog** (Neev's one feature list per room, 14 Nov) | `packages/core/src/logic/registry/appCatalog.ts` + one `DomainEntry` registry per package (`packages/*/src/constants/*Registry.ts`) | features per room, roles, platforms, capability id | The consolidation Neev approved on 14 Nov (floor details, routes, one Workspace list) lives in **PR #160**, not on the line. The line still has `logic/places/workspaceCatalog.ts` beside it. |
| Other feature lists still beside it | `packages/self/src/features/featureCatalog.ts` (23), `logic/registry/featureLifecycleManifest.ts` (14), `logic/registry/capabilityManifest.ts` (practice policy per feature), `apps/gurudevi-mobile/src/navigation/registries/{self,workspace}Registry.ts`, `packages/admin/src/screens/AdminFeatureRegistry.tsx`, `principal/PrincipalFeatureRegistry.ts` | features, again | All still present on the line and on PR #160. `harvest-catalog-parity.mjs` counts AppCatalog 34, FeatureCatalog 23. |
| **API capability catalog** | `apps/sanctuary-api/src/modules/catalog.ts` | every v1 operation, its module, evidence level | 32 domain and foundation capabilities on the line, 16 more in PR #162. Fitness tests keep it equal to the router. |
| **Ontology** | `ontology/gurudevi.yaml` (+ `reality/`) | classes, lifecycles, capability ids | Real, generated downstream in PR #162. |
| **Links graph** | `ontology/links/links.yaml` + `links.py` | joins: class to table, capability to transition, **feature to capability** | `features: {}` is empty on the line; PR #160 adds the first entry (`library/archive`). |
| **Route catalogue** | `packages/core/src/routing/routeCatalog.generated.ts` from `scripts/route-catalog.mjs` | every route on phone and web | **Out of date** on the line (`--check` fails). |
| **Ratchet** | `tooling/ratchet.json` + `scripts/ratchet.mjs` | ceilings for 30 bad-pattern counts | Fails on the line (5 counts above ceiling). PR #161 re-baselines. |
| Journeys | `packages/core/src/flows/pjc/catalog.v2.json` | person journeys | 5 mapped flows. |

## Running the drift checks on the unchanged line

| Check | What it guards | Exit on the line | Note |
|---|---|---|---|
| `ratchet` | 30 counts against ceilings (any, .from() sites, legacy imports...) | **1 (fail)** |  |
| `route-catalog` | route list generated from the two route trees is current | **1 (fail)** |  |
| `half-brains` | repeats by name, workbench shadows, (weakly) same I/O | **1 (fail)** |  |
| `supabase-boundaries` | no Supabase client outside adapters | **1 (fail)** |  |
| `web-stack` | web talks only to allowed backends; surface branch ceiling | **1 (fail)** |  |
| `experience-contract` | sanctuary experience contract | **1 (fail)** | crashes: reads a file that no longer exists |
| `authorization-parity` | authorization parity web/phone | **1 (fail)** | crashes: reads a file that no longer exists |
| `platform-readiness` | required env files | 0 (pass) | checks config files only |
| `observability-boundaries` | Sentry/PostHog/OTel ownership | 0 (pass) |  |
| `api-quality` | API quality audit | **1 (fail)** | its contract audit (`apps/sanctuary-api/scripts/audit-contracts.ts`) throws "Legacy declaration at identity.deletion"; it also reads a missing `AuthClient.ts` |
| `test-evidence-levels` | every test names an evidence level | **1 (fail)** |  |
| `identity-alignment` | no auth.uid from session in domain logic | **1 (fail)** |  |
| `hygiene` | circular deps and hygiene bundle | **1 (fail)** |  |
| `icons` | icons only from @repo/ui/icons | **1 (fail)** |  |
| `ota-safety` | native fingerprint vs last production | 0 (pass) | no production fingerprint saved, so it saves one and passes |
| `i18n` | keys present in every language | **1 (fail)** |  |
| `world` | screens dressed by the world | **1 (fail)** |  |
| `schema-drift` | schema drift audit | **1 (fail)** |  |
| `hollow-stubs` | no hollow capability stubs | 0 (pass) | passes because it scans **0 files** |
| `registry-coverage` | registries cover routes | 0 (pass) | report only, exits 0 |
| `feature-visibility` | unwired components, authority bypasses | 0 (pass) | report only, exits 0 |
| `harvest-catalog-parity` | AppCatalog vs FeatureCatalog vs flows | 0 (pass) | report only, exits 0 |
| `monorepo-boundaries` | no direct Supabase in UI/hooks | **1 (fail)** |  |
| `deep-imports` | no deep /src/ imports | 0 (pass) |  |
| `two-self` | no legacy primitives in Self | 0 (pass) |  |
| `legacy-flag-schema` | feature_flags schema | 0 (pass) | prints SQL; needs a database |
| `semantic-overlaps` | known redundant helpers | 0 (pass) | prints five fixed redundancy notes; never fails |
| `links` | ontology joins, capability anchors, features to capabilities | **1 (fail)** |  |

`links.py check` fails on `CAPABILITY_UNANCHORED 17 > 0` and `CAPABILITY_TOUCHES_UNMODELLED 12 > 5` on the line
(PR #162 fixes both). It also reports `FEATURE_NO_CAPABILITY 27`: 27 catalog features name no API capability.

## Would they catch a repeat?

Test: add `packages/classroom/src/api/teacherRoomsLookup.ts`, a new function that runs the same
`classrooms where teacher_id = me` query that `packages/ai/src/hooks/useAIAgent.ts` already runs. Then remove it.

| Check | Before | After | Caught it? |
|---|---|---|---|
| `audit-half-brains.mjs` | 0 `CAPABILITY_OVERLAP` | 2 `CAPABILITY_OVERLAP` | **yes**, because the copy used the same tables (file-level Jaccard) |
| `ratchet.mjs` | `.from()` sites 277 / 277 | 279 / 277 REGRESSION | **yes**, as a count (but the gate already fails for other counts) |
| `check-web-stack.mjs` | 17 | 17 | no (web only) |
| `links.py` | unchanged | unchanged | no (it does not look at data calls) |
| anything in CI on the line | | | **no**: none of the above runs there |

What nothing catches today:

1. **The same job under another name through another door**, for example a v1 call beside a legacy call, or the same
   operation on a different table spelling. `audit-half-brains.mjs` compares whole files, so two functions inside
   bigger files rarely reach its 0.6 score: on the unchanged line it finds 0 overlaps.
2. **A screen or route that belongs to no catalog feature.** The route catalogue lists routes, the AppCatalog lists
   features, nothing joins the two. (PR #160's `DomainEntry.routes` is the field that can.)
3. **A feature whose screens call something other than the capabilities it names.** `links.py` knows which
   capabilities a feature names; nothing compares that with what its screens call.
4. **A function from before the pivot that quietly stays lost.** Nothing holds the list in
   [01-before-pivot-baseline.md](./01-before-pivot-baseline.md) against the v1 catalog.

## Proposal (built on what exists, nothing beside it)

| Gap | Where it goes | Why there |
|---|---|---|
| 1. Same job, another name | a function-level fingerprint in `scripts/lib/half-brain-engine.mjs` (new kind `FUNCTION_OVERLAP`) | Neev's own repeat finder already owns this question |
| 2. Route with no feature | `links.py`: join `routeCatalog.generated.ts` to `DomainEntry.routes`, gap `ROUTE_NO_FEATURE` | links.py already reads the registries and owns screen joins |
| 3. Feature calls what it does not name | `links.py`: gaps `FEATURE_CALLS_UNLISTED`, `FEATURE_CAPABILITY_UNCALLED`, `FEATURE_OFF_API`, reading `ontology/links/screen-calls.json` (`scripts/screen-calls.mjs`) | same place; the import walk follows barrels by name, which `liveAppFiles()` (PR #161, whole-app reach) does not need to |
| 4. Lost pre-pivot function | `links.yaml` section `before_pivot:` (function to capability, or `retired: reason`); gap `BASELINE_NO_HOME` | links.yaml is the one file for hand-written joins |
| 5. Nothing runs on the line | `pr-guard.yml` and `ontology.yml` trigger for `feat/expo-59-rn-89-test` (PR #161 started this); ratchet re-baselined once so it starts green | a red gate catches nothing |
| 6. Dead checks | a list of the 246 scripts nothing runs, grouped, with a keep / fold / archive proposal for Neev | deletions need Neev's yes |

Each new gap kind enters `tooling/ratchet.json` (`ontologyLinkGaps`) at today's count, so it can only go down.

## What runs on the line now (PR #164)

| Check | Where | Starts at |
|---|---|---|
| Route catalogue current (`route-catalog.mjs --check`) | pr-guard job `drift` | green after regenerating it (it was stale on the line) |
| What each screen calls current (`screen-calls.mjs --check`) | pr-guard `drift` and `ontology/check.sh` | green |
| Repeats (`audit-half-brains.mjs --ratchet`) | pr-guard `drift` | today's counts in `tooling/ratchet.json` `halfBrainClusters`: FUNCTION_OVERLAP 14, DUPLICATE_NAME_ACROSS_ROOTS 135, WORKBENCH_SHADOW 8 |
| Architectural ratchet (`ratchet.mjs`) | pr-guard `drift` | green after accepting five counts the line already had (below) |
| Links graph (`links.py check`) | Ontology workflow | red on two counts that PR #162 fixes (below) |

pr-guard now also triggers for `feat/expo-59-rn-89-test`, the same one-line change as PR #161, so the two merge
cleanly. The existing `guard` job (lint, type check, many audits) will run too and is red on the line for
reasons listed above; `drift` is its own job so its result reads on its own.

Accepted as starting counts (the line already had them; raised once, same values as PR #161):
`anyInSrc` 1251 to 1259, `lintSuppressions` 30 to 31, `sourceFilesOver800Loc` 38 to 39, `rootScripts` 166 to
175, `effectDependencyGaps` 90 to 91. Lowered to today's count at the same time: `tierImportViolations` 145 to 21,
`passThroughFiles` 15 to 2, `reactCompilerRuleHits` 186 to 157, `catchAndLogOnly` 158 to 157.

Not accepted: the links graph's `CAPABILITY_UNANCHORED` 17 (ceiling 0) and `CAPABILITY_TOUCHES_UNMODELLED` 12
(ceiling 5) stay red here, because PR #162 anchors those capabilities; raising the ceilings would hide that work.

Each was tried by adding a repeat: a second pair of functions calling the same two Library capabilities made
`--ratchet` fail (FUNCTION_OVERLAP 17 above 14), and a new Library screen call made `screen-calls --check` and
`FEATURE_CALLS_UNLISTED` fail.

## Index of the check and audit scripts

"Run by nothing" means no package.json script, workflow, git hook or other script names it.

| Script | Last changed | Run by | Can fail | What it says it does |
|---|---|---|---|---|
| `apps/sanctuary-api/scripts/test-foundation-database.ts` | 2026-11-06 | CI/hook: api-foundation-database.yml | yes | Only the new prefixed database is mutated. The configured DB supplies the |
| `ontology/scripts/links.py` | 2026-11-27 | CI/hook: ontology.yml | no | --------------------------------------------------------------------------------------- |
| `scripts/archive-growthbook-flags.mjs` | 2026-08-04 | CI/hook: quality-gate.yml | yes |  |
| `scripts/audit-api-quality.mjs` | 2026-11-06 | CI/hook: pr-guard.yml | yes | Production API quality gate. |
| `scripts/audit-feature-flags.mjs` | 2026-08-04 | CI/hook: quality-gate.yml | yes | Top-level object keys only: manifest flag keys are indented 2 spaces, while |
| `scripts/audit-growthbook-features.mjs` | 2026-08-04 | CI/hook: quality-gate.yml | yes |  |
| `scripts/audit-mobile-boundaries.mjs` | 2026-08-13 | CI/hook: android-build.yml | yes |  |
| `scripts/audit-test-evidence-levels.mjs` | 2026-10-06 | CI/hook: pr-guard.yml | yes |  |
| `scripts/check-authorization-parity.mjs` | 2026-11-16 | CI/hook: quality-gate.yml | yes | Fails closed when the shared authorization vocabulary drifts from Cedar, |
| `scripts/check-hygiene.mjs` | 2026-07-26 | CI/hook: .husky/pre-push | yes | Sovereign Hygiene Audit (Node.js version) |
| `scripts/check-hygiene.ps1` | 2026-04-30 | CI/hook: .husky/pre-push | yes | 1. Circular Dependencies |
| `scripts/check-icons.mjs` | 2026-10-06 | CI/hook: pr-guard.yml, quality-gate.yml | yes | Icon Bridge Contract Verifier |
| `scripts/check-identity-alignment.mjs` | 2026-10-27 | CI/hook: .husky/pre-push | yes | GuruDevi Identity Alignment Checker |
| `scripts/check-legacy-feature-flag-schema.mjs` | 2026-07-26 | CI/hook: quality-gate.yml | yes |  |
| `scripts/check-live-headers.mjs` | 2026-11-13 | CI/hook: gurudevi-web-deploy.yml | yes | Checks a deployed Gurudevi site answers as its build said it would: the security headers on |
| `scripts/check-observability-boundaries.mjs` | 2026-07-28 | CI/hook: pr-guard.yml, quality-gate.yml | yes |  |
| `scripts/check-platform-readiness.mjs` | 2026-08-13 | CI/hook: quality-gate.yml | yes |  |
| `scripts/check-sanctuary-experience-contract.mjs` | 2026-09-01 | CI/hook: pr-guard.yml, quality-gate.yml | yes |  |
| `scripts/check-toolchain.mjs` | 2026-08-13 | CI/hook: browser-e2e.yml, pr-guard.yml | yes |  |
| `scripts/check-web-stack.mjs` | 2026-11-13 | CI/hook: quality-gate.yml | yes | Web stack gate (decision: docs/decisions/2026-11-12-web-stack-astro-vite.md). |
| `scripts/commit-ledger.ps1` | 2026-04-29 | CI/hook: .husky/prepare-commit-msg | no | 1. Get staged changes |
| `scripts/i18n/check.mjs` | 2026-10-20 | CI/hook: ontology.yml, quality-gate.yml, .husky/pre-push | yes |  |
| `scripts/ota-safety-check.mjs` | 2026-12-28 | CI/hook: pr-guard.yml, quality-gate.yml | yes | OTA Safety Check — compares current fingerprint vs last-known-good production fingerprint. |
| `scripts/run-and-report.mjs` | 2026-09-12 | CI/hook: android-build.yml, api-foundation-database.yml, cloudflare-gurudevi-platform.yml, deploy-canary.yml, gurudevi-web-deploy.yml, pr-guard.yml, quality-gate.yml, release-sbom-provenance.yml, storage-contract.yml, web-deploy.yml, .husky/pre-push | yes | Parse arguments manually to handle flags and arbitrary trailing args cleanly |
| `scripts/run-and-report.ps1` | 2026-06-22 | CI/hook: android-build.yml, api-foundation-database.yml, cloudflare-gurudevi-platform.yml, deploy-canary.yml, gurudevi-web-deploy.yml, pr-guard.yml, quality-gate.yml, release-sbom-provenance.yml, storage-contract.yml, web-deploy.yml, .husky/pre-push | no | Force UTF8 for the session |
| `scripts/sovereign-audit.mjs` | 2026-07-08 | CI/hook: .husky/pre-push | yes | Sovereign Audit Sentinel (Node.js version) |
| `scripts/stack-map.mjs` | 2026-12-28 | CI/hook: storage-contract.yml | yes | stack-map.mjs — Stack Map generator for the Polymath monorepo. |
| `scripts/surgical-check.mjs` | 2026-06-09 | CI/hook: .lintstagedrc.cjs | yes | Surgical Sentinel (Pre-commit) |
| `scripts/surgical-push-check.mjs` | 2026-11-16 | CI/hook: .husky/pre-push | yes | Get changed files compared to remote tracking branch |
| `scripts/typecheck-engine.mjs` | 2026-12-14 | CI/hook: pr-guard.yml, quality-gate.yml, storage-contract.yml, .husky/pre-push | yes | Polymath Platform: Sovereign Dual-Engine Typechecker |
| `scripts/verger-check.mjs` | 2026-10-30 | CI/hook: pr-guard.yml | no | Simulator suites compete for CPU when each test file starts a worker. |
| `scripts/verger-check.sh` | 2026-10-27 | CI/hook: pr-guard.yml | yes | Verger's verification gate: every typecheck and test that guards verger, in one command. |
| `scripts/verify-doppler-config.mjs` | 2026-11-24 | CI/hook: doppler-contract.yml | yes |  |
| `tooling/oxlint-custom-rules/src/index.ts` | 2026-09-05 | CI/hook: android-build.yml, cloudflare-gurudevi-platform.yml, deploy-canary.yml, gurudevi-web-deploy.yml, release-sbom-provenance.yml, sentry-sourcemap-upload.yml, web-deploy.yml | no |  |
| `apps/sanctuary-api/scripts/audit-contracts.ts` | 2026-12-28 | script: audit-api-composition.mjs | yes |  |
| `ontology/scripts/check-examples.py` | 2026-11-26 | **nothing** | yes |  |
| `ontology/scripts/check-reality.py` | 2026-11-27 | **nothing** | yes |  |
| `scripts/audit-4-pillars.mjs` | 2026-10-22 | **nothing** | no | 4-Pillars Operationalized Health Matrix Scanner (Normalized Baseline) |
| `scripts/audit-a11ygate-substrate.mjs` | 2026-11-24 | npm: audit:a11y-radar | yes | scripts/audit-a11ygate-substrate.mjs |
| `scripts/audit-accessibility.ps1` | 2026-04-24 | **nothing** | no |  |
| `scripts/audit-api-composition.mjs` | 2026-11-26 | npm: audit:api-composition | yes | The short-lived PowerSync token (identity.syncGrant). |
| `scripts/audit-api-contracts.ts` | 2026-11-06 | npm: audit:api-contracts | no | Keep the workspace command stable; native SDK dependencies belong to the API package. |
| `scripts/audit-api-errors.mjs` | 2026-11-06 | npm: audit:api-errors | yes | Guard the API's public error boundary during the typed-error migration. |
| `scripts/audit-api-exceptions.mjs` | 2026-08-14 | npm: audit:api-exceptions | yes | Deliberate exceptions are reviewed architecture decisions, not an escape |
| `scripts/audit-archetype-hierarchy.mjs` | 2026-11-06 | script: bundle-tools-metamodel.mjs | no | Canonical 7-Tier Archetypes |
| `scripts/audit-archetype-violations.mjs` | 2026-11-12 | script: ratchet.mjs | no | Tier import audit: checks every import against the tier standard in |
| `scripts/audit-auth-in-degree.mjs` | 2026-11-06 | **nothing** | no |  |
| `scripts/audit-bundle-leak.mjs` | 2026-05-20 | **nothing** | no | Use rg to find imports of heavy libs |
| `scripts/audit-c4-versions.mjs` | 2026-12-28 | script: deps-cli.mjs | yes | scripts/audit-c4-versions.mjs |
| `scripts/audit-canonical-file-types.mjs` | 2026-11-06 | script: bundle-tools-metamodel.mjs, inspect-pareto-unclassified.mjs | no | ── CORE 12 ARCHETYPES ──────────────────────────────────────────────────── |
| `scripts/audit-cng-pipeline.mjs` | 2026-12-28 | npm: check:cng | yes | ============================================================================== |
| `scripts/audit-colors.js` | 2026-05-20 | **nothing** | no | Helper to check and record |
| `scripts/audit-data-boundaries.mjs` | 2026-11-06 | npm: audit:data-boundaries | yes | Inventory the data-access boundary. The Sanctuary HTTP app must use its |
| `scripts/audit-deprecations.ps1` | 2026-10-17 | npm: audit:deprecations | no | React 19 Deprecations & Removals |
| `scripts/audit-device-evidence.mjs` | 2026-10-17 | npm: audit:device-evidence | yes | ============================================================================== |
| `scripts/audit-ecosystem-radar.mjs` | 2026-11-22 | npm: deps:radar, deps:radar:all | no | scripts/audit-ecosystem-radar.mjs |
| `scripts/audit-errors.ps1` | 2026-04-27 | **nothing** | yes | Force UTF8 for the session |
| `scripts/audit-export-integrity.mjs` | 2026-05-20 | **nothing** | no | 1. Find all deep imports into this package from others |
| `scripts/audit-factory-callers.mjs` | 2026-11-06 | **nothing** | no | match import { ... s ... } from '@repo/core/logic' |
| `scripts/audit-feature-fidelity.mjs` | 2026-07-26 | **nothing** | yes | FEATURE FIDELITY MIRROR (POLYMATH EDITION) |
| `scripts/audit-feature-visibility-and-unwired-components.mjs` | 2026-11-18 | **nothing** | no | Feature Visibility, Authority Bypasses & Unwired Components Scanner |
| `scripts/audit-flow-dag.mjs` | 2026-11-06 | **nothing** | no | Mobile file-based routing: strip extension, keep route groups like (tabs) |
| `scripts/audit-folder-ontology.mjs` | 2026-11-06 | script: bundle-tools-metamodel.mjs | no | Group by immediate top-level folder |
| `scripts/audit-fullstack-cascade-layers.mjs` | 2026-11-18 | **nothing** | no | Full-Stack 5-Layer Invariant & Discrepancy Cascade Analyzer |
| `scripts/audit-half-brains.mjs` | 2026-12-28 | **nothing** | yes | Temporal Half-Brain Auditor |
| `scripts/audit-imports.mjs` | 2026-10-06 | **nothing** | yes | Try to use fd first |
| `scripts/audit-java-contamination.mjs` | 2026-11-06 | **nothing** | no | Find callers |
| `scripts/audit-knowledge-standards.py` | 2026-12-28 | **nothing** | no | Collect level-1 / notation classes (1-letter lowercase a..z or top classes) |
| `scripts/audit-layer-chronology.mjs` | 2026-11-06 | script: bundle-tools-metamodel.mjs | no | Load the graph files from code-erd logic |
| `scripts/audit-legacy-ui.ps1` | 2026-04-25 | **nothing** | no | Exclude the UI library itself and node_modules/dist |
| `scripts/audit-method-parity.mjs` | 2026-12-30 | **nothing** | no | AST Method-by-Method Parity Auditor (zero regex) |
| `scripts/audit-package-architecture.mjs` | 2026-05-22 | **nothing** | yes | SHINY OPTIMIZATION: Run one big rg pass for multiple patterns |
| `scripts/audit-permission-ecosystem-graph.mjs` | 2026-11-12 | **nothing** | no | Core files in the permission & identity subsystem |
| `scripts/audit-pjc-bidirectional-coverage.mjs` | 2026-11-18 | npm: apps/gurudevi-web:audit:pjc-coverage | no | Bidirectional PJC <-> Code Conformance & Reverse Coverage Analyzer |
| `scripts/audit-quarantine.mjs` | 2026-12-28 | **nothing** | no | Sovereign Supply-Chain Quarantine Auditor (pnpm v12) |
| `scripts/audit-registry-coverage.mjs` | 2026-11-12 | npm: audit:registry-coverage, audit:registry-coverage:strict | yes |  |
| `scripts/audit-route-inventory.mjs` | 2026-10-24 | script: generate-gate-d0-evidence-audit.mjs | yes | The inventory remains usable in exported source snapshots without Git metadata. |
| `scripts/audit-screen-reachability-and-journey-mapping.mjs` | 2026-11-18 | **nothing** | no | Screen Reachability, Island Detection & User Journey Mapping Analyzer |
| `scripts/audit-seams.mjs` | 2026-10-22 | npm: check:seams | yes | @file scripts/audit-seams.mjs |
| `scripts/audit-semantic-overlaps.mjs` | 2026-11-12 | script: bundle-tools-metamodel.mjs | no | Extract exported symbols from a file |
| `scripts/audit-state-architecture.mjs` | 2026-11-12 | npm: audit:state-architecture | no |  |
| `scripts/audit-tier-content.mjs` | 2026-11-18 | script: ratchet.mjs | no | Tier content audit: what each file actually contains, across every package and app. |
| `scripts/audit-tree-shaking.mjs` | 2026-08-13 | npm: apps/gurudevi-mobile:audit:tree-shaking | no |  |
| `scripts/audit-ui-api.mjs` | 2026-05-20 | **nothing** | yes | Look for exported interface or type ending in Props |
| `scripts/audit-version-drift.mjs` | 2026-12-28 | npm: check:version-drift, audit:version-drift | yes | audit-version-drift.mjs |
| `scripts/audit-web-wiring.mjs` | 2026-10-20 | npm: audit:web-wiring, audit:web-wiring:strict | yes | Might be relative or external |
| `scripts/audit-worker-parity.mjs` | 2026-08-14 | npm: audit:worker-parity, audit:worker-parity:strict | yes |  |
| `scripts/audit-wrapper.ps1` | 2026-04-27 | npm: audit:size | no | Robust PowerShell Audit Wrapper |
| `scripts/check_edu_manifests.py` | 2026-10-06 | **nothing** | no |  |
| `scripts/check_harvest_status.py` | 2026-10-06 | **nothing** | no |  |
| `scripts/check-a11y-systemic.mjs` | 2026-11-24 | npm: check:a11y-systemic | yes | Systemic Accessibility Gate (scripts/check-a11y-systemic.mjs) |
| `scripts/check-architectural-contamination.mjs` | 2026-11-06 | npm: audit:contamination, check:contamination | yes | RN Web (*.web.tsx) is migration source only, tracked under ui-legacy-ratchet.json |
| `scripts/check-classroom-boundaries.mjs` | 2026-05-20 | npm: check:classroom-boundaries | yes |  |
| `scripts/check-code.mjs` | 2026-06-13 | **nothing** | no |  |
| `scripts/check-database-drift.mjs` | 2026-12-28 | npm: audit:database-parity | yes |  |
| `scripts/check-db-behavior.mjs` | 2026-12-28 | npm: audit:db-behavior | yes |  |
| `scripts/check-db-trust.mjs` | 2026-12-28 | npm: audit:db-trust | yes |  |
| `scripts/check-deep-imports.mjs` | 2026-07-26 | npm: check:deep-imports | yes | Match import/export ... from '@repo/pkg/src/...' or '../../packages/pkg/src/...' |
| `scripts/check-editorial-content.mjs` | 2026-09-01 | npm: check:editorial | yes |  |
| `scripts/check-effect-boundaries.mjs` | 2026-11-16 | npm: check:effect-boundaries | yes |  |
| `scripts/check-gate-d0-capability-inventory.mjs` | 2026-10-24 | script: generate-gate-d0-evidence-audit.mjs | yes | This dependency-free checker enforces a documented structural subset of the |
| `scripts/check-gate-d0-scope-drift-register.mjs` | 2026-10-24 | **nothing** | yes |  |
| `scripts/check-hollow-stubs.mjs` | 2026-10-22 | npm: check:hollow-stubs | yes | ============================================================================== |
| `scripts/check-memory-sinks.ps1` | 2026-05-02 | **nothing** | no | Sovereign Memory Sink Auditor (Shiny Edition 2026) |
| `scripts/check-migration-state.mjs` | 2026-12-28 | npm: audit:migration-state | yes |  |
| `scripts/check-monorepo-boundaries.mjs` | 2026-05-22 | **nothing** | yes | --- Explicit Legit/Approved Infrastructure Exceptions --- |
| `scripts/check-native-slop.mjs` | 2026-10-22 | npm: check:native-slop | yes | ============================================================================== |
| `scripts/check-query-plans.mjs` | 2026-12-28 | npm: audit:query-plans | yes |  |
| `scripts/check-reference-only.mjs` | 2026-11-12 | script: ratchet.mjs, reference-only.mjs | yes | Keeps tooling/live-web-files.json honest. A `.web` file outside apps/gurudevi-web is |
| `scripts/check-route-intent-slice.mjs` | 2026-09-21 | npm: check:route-intent-slice | yes | git diff --no-index intentionally exits 1 when it finds the new file. |
| `scripts/check-schema-drift.mjs` | 2026-12-28 | **nothing** | yes | ⚖️ Sovereign Schema Drift & Deep Alignment Auditor |
| `scripts/check-self-boundaries.mjs` | 2026-05-20 | npm: check:self-boundaries | yes |  |
| `scripts/check-shiny-tools.mjs` | 2026-12-28 | script: deps-inventory.mjs | yes | In interactive mode, autoPrompt allows asking the user permission to download & install missing tools |
| `scripts/check-state-architecture-policy.mjs` | 2026-10-23 | npm: check:state-architecture-policy, test:state-architecture-policy | yes |  |
| `scripts/check-supabase-boundaries.mjs` | 2026-11-12 | npm: check:supabase-boundaries | yes | Architectural Boundary Linter for Supabase Decoupling (Hexagonal Architecture). |
| `scripts/check-supabase-migration-grants.mjs` | 2026-10-27 | npm: check:supabase-migration-grants | yes |  |
| `scripts/check-tcdi.mjs` | 2026-10-17 | npm: check:tcdi | yes | scripts/check-tcdi.mjs |
| `scripts/check-three-imports.mjs` | 2026-11-06 | **nothing** | no |  |
| `scripts/check-two-self.mjs` | 2026-11-06 | **nothing** | no |  |
| `scripts/check-ui-boundaries.mjs` | 2026-11-06 | npm: check:ui-boundaries | yes | UI boundaries (scripts/check-ui-boundaries.mjs) |
| `scripts/check-ui-internal-legacy.mjs` | 2026-11-06 | **nothing** | no |  |
| `scripts/check-ui-slop.mjs` | 2026-09-12 | **nothing** | yes |  |
| `scripts/check-world.mjs` | 2026-11-11 | npm: check:world | yes | World guardrail (scripts/check-world.mjs) |
| `scripts/i18n/audit-i18n.js` | 2026-05-20 | **nothing** | yes |  |
| `scripts/i18n/audit-keys.mjs` | 2026-05-20 | npm: i18n:audit | yes |  |
| `scripts/i18n/check-inline-fallbacks.js` | 2026-06-08 | npm: i18n:no-inline-fallbacks | yes |  |
| `scripts/i18n/check-orthography.mjs` | 2026-10-20 | script: check.mjs | yes | STRICT LINGUISTIC & PHILOSOPHICAL ORTHOGRAPHY SENTINEL |
| `scripts/refactor/check-barrel-imports.mjs` | 2026-05-20 | **nothing** | yes |  |
| `scripts/refactor/check-web-boundaries.mjs` | 2026-05-20 | npm: migration:web:check | yes | Remove comments and normalize whitespace for thin adapter detection |
