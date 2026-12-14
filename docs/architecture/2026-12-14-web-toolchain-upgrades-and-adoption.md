---
title: "Web Toolchain Upgrades & New Capabilities Adoption (TS 7.1 RC, Astro 7.5, Vite 8.4)"
status: "active"
created: 2026-12-14
updated: 2026-12-14
author: "Naveen"
scribe: "Antigravity"
tags: [architecture, typescript, astro, vite, upgrades, changelog]
---

# Web Toolchain Upgrades & New Capabilities Adoption

This document records the December 2026 web toolchain upgrades (`typescript@7.1.1-rc`, `astro@7.5.1`, `vite@8.4.3`, `@tanstack/react-router@1.171.0`) and maps their new capabilities to concrete adoption opportunities across `apps/gurudevi-public` and `apps/gurudevi-web`.

---

## 1. Upgraded Versions

| Package | Previous | Upgraded | Scope |
| :--- | :--- | :--- | :--- |
| `typescript` | `7.1.0-beta` | `7.1.1-rc` | Monorepo cohort (`scripts/lib/dependency-cohorts.mjs` + 35 manifests) |
| `astro` | `^7.4.13` | `^7.5.1` | `apps/gurudevi-public` |
| `@astrojs/react` | `7.1.9` | `7.1.10` | `apps/gurudevi-public` |
| `@astrojs/sitemap` | `^3.7.6` | `^3.7.8` | `apps/gurudevi-public` |
| `@astrojs/ts-content-mapper` | `^0.2.0` | `^0.2.1` | `apps/gurudevi-public` |
| `vite` | `8.3.8` | `8.4.3` | `apps/gurudevi-web` |
| `@vitejs/plugin-react` | `6.3.0` | `6.3.1` | `apps/gurudevi-web` |
| `@tanstack/react-router` | `1.170.46` | `1.171.0` | `apps/gurudevi-web` |
| `@tanstack/router-plugin` | `1.169.0` | `1.170.1` | `apps/gurudevi-web` |

---

## 2. TypeScript `7.1.1-rc` — What Changed & What We Can Utilize

- **Modular Programmatic API (`typescript/sync`, `typescript/async`, `typescript/ast`)**: Monorepo tooling scripts (such as `scripts/typecheck-engine.mjs` and AST/audit scripts) can migrate off TS 6 overrides onto native TS 7.1 programmatic entry points with reusable `snapshot.update(...)` incremental edits.
- **Native Content Mappers (`--runExternalCode`)**: Used by `apps/gurudevi-public` via `@astrojs/ts-content-mapper` (`0.2.1`) to type-check `.astro` files directly inside `tsc`.
- **Stable `es2026` Target & Lib**: Enables `Error.isError()` (safer cross-realm error guards in `packages/core`), `Map.prototype.getOrInsert()` / `getOrInsertComputed()`, `Math.sumPrecise()`, and `Iterator.concat()`.
- **20–40% Memory & Speed Improvements**: Balanced import affinity and streamlined checker side-tables accelerate monorepo `tsc --noEmit` runs.

---

## 3. Astro `7.5.1` — What Changed & What We Can Utilize

- **Portable Build Output**: Server/build paths resolve relative to the entrypoint, allowing `dist/` artifacts built in CI to be deployed or previewed across environments without path-coupled rebuilds.
- **Rust N-API Image Service (`@astrojs/image-napi`)**: Can replace/augment image optimization in `apps/gurudevi-public` for faster AVIF/WebP generation on editorial and journal imagery.
- **`serverIslands.routePrefix` & Collection Storage Drivers**: Ready if `gurudevi-public` scales journal/innovation archives beyond in-memory static collections.

---

## 4. Vite `8.4.3` — What Changed & What We Can Utilize

- **Retryable Dynamic Imports & CSS Preload Recovery**: Directly benefits Sri Lankan school deployments on intermittent 2G/3G networks—lazy-loaded route chunks and their CSS can retry after transient fetch failures or stale deployment rollovers.
- **Config Modernization (Applied)**: `apps/gurudevi-web/vite.config.ts` now uses `import.meta.dirname` and explicit `.ts` extensions for `configLoader: 'native'` compatibility.
- **`server.fs.strict: 'extended'`**: Available as an opt-in allow-list security mode for dev servers (note: monorepo workspace roots outside `spa/` must be explicitly listed in `server.fs.allow` before enabling).
- **CSS Subpath Imports & Empty CSS Elision**: `#alias` subpath imports work inside CSS `url()`, and production builds skip emitting empty CSS chunks.
