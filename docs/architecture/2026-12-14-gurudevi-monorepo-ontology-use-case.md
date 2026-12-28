---
title: "Gurudevi (EdLove) Monorepo Use Case: Unified Ontology for Layers, Dependencies, Invariants, and Infra"
status: "active"
created: 2026-12-14
updated: 2026-12-14
author: "Naveen"
scribe: "Antigravity"
tags: [architecture, ontology, linkml, owl, shacl, edlove, gurudevi]
---

# Gurudevi (EdLove) Monorepo Use Case: Unified System Ontology

## 1. Current State & Why Prose `.md` Docs Drift

Today, Gurudevi / EdLove monorepo invariants live across several disconnected surfaces:
- **Prose rules:** [AGENTS.md](file:///c:/x/AGENTS.md) (monorepo boundaries, dependency tiers, dialect vetoes, naming taxonomy).
- **Architecture C4 model:** `docs/architecture/model/gurudevi.c4` (LikeC4 — models containers and runtime hops).
- **Capability & journey specs:** `apps/sanctuary-api/src/modules/catalog.ts`, `packages/core/src/flows/pjc/*.yaml`, `useFlowNavigator` / `FlowDAG`.
- **Ad-hoc JS/AST scripts:** `check-supabase-boundaries.mjs`, `check:ui-boundaries`, `audit:api-composition`, `scripts/ratchet.mjs`, `scripts/infra-doctor.mjs`.
- **Infrastructure registry:** [docs/infra/index.yaml](file:///c:/x/docs/infra/index.yaml) + `docs/infra/tools/*.yaml`.

Because these live in separate formats, an invariant written in `AGENTS.md` (e.g., *"Web apps never import `@repo/ui/components/native` or MMKV"*) must be **manually duplicated** in prose, ESLint/AST scripts, and agent prompts.

---

## 2. What an Ontology Unifies (Beyond Small Infra)

At **monorepo-wide scale**, an ontology models the **entire system graph**:

1. **Workspace Entities (`classes`):**
   - `AppSurface` (`gurudevi-mobile`, `gurudevi-web`, `apps-gurudevi-public`, `@repo/sanctuary-api`)
   - `WorkspacePackage` (`@repo/core`, `@repo/classroom`, `@repo/ui`, `@repo/platform-mcp`)
   - `ArchitectureLayer`, `CapabilityModule`, `BoundaryRule`, `VerificationGate`, `DecisionRecord`, `Provenance`, and external `docs/infra/tools/*.yaml` specs.
2. **Typed Relationships (`slots` / `edges`):**
   - `dependsOn` (package → package, app → package)
   - `hostedOn` (app → tool)
   - `enforcedBy` (boundary rule → verification gate)
   - `forbiddenNpmDeps` (transitive dependency guardrail)
3. **Formal Constraints (Closed-World & Graph):**
   - Every infra tool must have `provenance.verifiedAt` and zero PII/secrets.
   - `gurudevi-web` and pure domain packages may never transitively `dependsOn` native bindings (`react-native`, `expo`, `react-native-mmkv`, `@powersync/react-native`).
   - Every capability module maps to its admission status (`admitted`, `skeleton`, `retired`).

---

## 3. Recommended 2026 → 2027 Architecture for Gurudevi (EdLove)

Given our **TypeScript/pnpm monorepo** + **agentic CLI (`AGENTS.md`, `yq`, `@repo/platform-mcp`)** + your goal to unify layers, dependencies, invariants, and infra:

### Recommended Approach: **LinkML Authoring SSOT → Dual-Track Targets**

1. **Author the Metamodel Once in LinkML (`docs/architecture/ontology/gurudevi.linkml.yaml`):**
   - Clean, LLM-friendly YAML defining all `classes`, `slots`, `enums`, and `types`.
2. **Compile to Native TypeScript / CI Targets (`gen-json-schema`):**
   - Every YAML registry (`docs/infra/tools/*.yaml`, `monorepo-map.yaml`) gets validated in pure Node (`infra-doctor.mjs` / `plane.mjs`) with **zero Python runtime needed in CI or app builds**.
3. **Compile to Graph / Semantic Targets (`gen-owl`, `gen-shacl`) Only Where Graph Reasoning Pays Off:**
   - Export **OWL** + **SHACL** when running transitive graph reasoning/validation over extracted ABox facts.
4. **Keep AST / Code Checks in Rust/TS (`@repo/platform-mcp` / `rn-terrain`):**
   - Ontologies govern **declared relationships & architectural rules**; Tree-sitter / `tsc` / Biome still enforce **code-level syntax & imports**.

---

## 4. Implemented Spine (Live in Repo)

1. **Plane 1 LinkML Metamodel & Generated Artifacts:**
   - Metamodel: [gurudevi.linkml.yaml](file:///c:/x/docs/architecture/ontology/gurudevi.linkml.yaml)
   - Live ABox Map: [monorepo-map.yaml](file:///c:/x/docs/architecture/ontology/instances/monorepo-map.yaml)
   - Compiled Targets (`scripts/compile-ontology.ps1` / `pnpm ont:compile`): [gurudevi.schema.json](file:///c:/x/docs/architecture/ontology/generated/gurudevi.schema.json), [gurudevi.owl.ttl](file:///c:/x/docs/architecture/ontology/generated/gurudevi.owl.ttl), [gurudevi.shacl.ttl](file:///c:/x/docs/architecture/ontology/generated/gurudevi.shacl.ttl)
2. **Modular Three-Plane CLI (`scripts/plane.mjs` / `pnpm plane`):**
   - Reads `VerificationGate` nodes declaratively from `monorepo-map.yaml` so existing and future Plane 1 (`infra-doctor`, `likec4`, `check-supabase-boundaries`, `audit-api-composition`), Plane 2 (`pjc.ts`, `route-catalog.mjs`, `audit-flow-dag.mjs` / `FlowNavigator`), Plane 3 (`check-ui-boundaries`, `check-world`, `check-web-stack`, `verger-check`), and Cross-Plane Ratchets (`ratchet.mjs`) plug in via YAML without modifying CLI code.
3. **Infra Slice:** [docs/infra/index.yaml](file:///c:/x/docs/infra/index.yaml) + `docs/infra/tools/*.yaml`, enforced by [infra-doctor.mjs](file:///c:/x/scripts/infra-doctor.mjs).
