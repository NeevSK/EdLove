---
title: "How decoupled is Gurudevi really? Database to clients, junction by junction"
status: "active"
created: 2026-12-30
updated: 2026-12-30
author: "Naveen"
scribe: "Claude"
tags: [architecture, api, coupling, audit]
---

# How decoupled is Gurudevi really? Database to clients, junction by junction

Checked on `feat/expo-59-rn-89-test` at `e83257bb9` (30 Dec 2026). Numbers come from reading the code and from following imports out from each app's real entry points (mobile `app/`, web `spa/` + `app/`, `sanctuary-api` entries), so dead files are not counted. Nothing was run on a device.

## Short answer

- **One junction is truly decoupled:** the server's v1 contract. It is hand-designed (strict Zod, camelCase, its own errors), and handlers translate rows into it. A table can change without any client noticing.
- **Everything around it is ceremonial.** The words are there (ports, adapters, boundaries, single source of truth, a boundary checker), but the substance isn't: the "ports" were typed with database row fields and wired to Supabase at import time, screens import data calls directly, and clients still go around the API to the database.
- **New database tomorrow?** A different *Postgres host* (Singapore, Neon, RDS, self-hosted): yes, hours. A different *engine*: no. Security lives inside Postgres (row-level policies, database functions, Supabase's `authenticated` role and `request.jwt.claims`), the server's "database port" is just a type alias for the `pg` driver, and offline sync streams Postgres tables straight to the phone.
- **Distributed?** Many copies of the API: yes (stateless, any JWKS issuer, idempotency keys on writes). Distributed *data* or split services: no; one Postgres is the heart and there are no events or outbox.
- **Other clients, MCP, third parties?** Not yet. The v1 wire is oRPC's RPC format, usable from TypeScript only. No OpenAPI or plain-HTTP form is served, so the Flutter app, a product MCP or a partner can't call it cleanly. (`platform-mcp` is a developer tool for docs and audits, not a door into the product.)

## What happened on 6 November

Commit `308aa4f35` ("Arrive journey on the v1 API") deleted **520 files** (~104k lines). Of the 449 deleted source files, **185 imported the old API barrel** (`@repo/core/api`, `api/client`), **200 imported `@repo/core/logic`**, and **58 touched Supabase directly**.

The old design *looked* hexagonal:

```
screen → @repo/core/api (barrel of ~40 *API objects)
       → api/runtimes/guardian.runtime.ts
           const repo = createSupabaseGuardianRepository(supabaseClient)   ← bound at import
       → logic/domains/guardian/ports.ts  GuardianRepository
           linkGuardianToStudent(..., relationshipType: GuardianIdentity['relationship_type'])  ← DB column name
```

The port existed, but it was shaped like the tables, it had one adapter, and that adapter was chosen at module load inside the client package. So when the backend moved to v1, the port had nothing to protect: every screen was wired through it to the old tables, and the screens had to go.

## Junction by junction

| # | Junction | Verdict | Evidence |
|---|---|---|---|
| 1 | Database engine ↔ server | **Welded to Postgres** | `apps/sanctuary-api/src/core/dbPort.ts`: `type DbClient = PoolClient` from `pg` (a renamed driver type, not a port). ~190 raw SQL calls across 15 domain modules. `platform.ts` sets `request.jwt.claims` and `set local role authenticated`, so every query depends on Postgres row-level security written in Supabase's style. Migrations (226 files) contain ~440 policy statements, ~240 functions, ~105 triggers, ~440 `auth.uid()` uses (cumulative across migrations, some replaced later). |
| 2 | Schema "single source" | **Ceremonial** | Six descriptions of the same things, none generated from another yet: Supabase migrations (hand-written), `packages/schema/schema.zmodel` (decided 26 Nov as the source, but `withAccountModel` is defined and used by no handler), PowerSync `sync-config.yaml`, the v1 Zod contract, 42 Zod files in `core/logic/schemas` (23 with snake_case database fields), and `ontology/gurudevi.yaml`. The existing `ontologyLinkGaps` ratchet already measures the drift: 92 tables with no ontology class, 34 slots not stored, 30 value lists that differ, 27 features with no capability. |
| 3 | Server ↔ wire contract (v1) | **Real** | `packages/core/src/api/v1/contract.ts` (24 procedures across identity, authority, ops, wellbeing, learning, library, community and the rest): strict objects, camelCase, declared errors. Handlers map rows to contract shapes. This is the layer that would survive a schema change. |
| 4 | Wire format ↔ non-TS clients | **TypeScript only** | `RPCHandler`/`RPCLink` only; no `@orpc/openapi` installed; only `/api/v1/*` served. Flutter app has no data access at all yet. |
| 5 | Auth provider | **Half real** | Server verifies any issuer through `AUTH_ISSUER` / `AUTH_JWKS_URL` / `AUTH_AUDIENCE` (provider-agnostic). Clients use an `AuthClient` port, but with a single `SupabaseAuthAdapter`, and database security still expects Supabase's claim shape. |
| 6 | Offline sync | **Tables mirrored to the phone** | `powersync/sync-config.yaml` streams `SELECT * FROM bonds / school_memberships / classroom_students / lists / todos`. The phone's SQLite has the server's column names, so renaming a column breaks offline clients. Writes: `v1Connector.adapter.ts` `uploadData` throws "No v1 capability accepts writes … kept queued", so offline writes never leave the phone today. |
| 7 | Clients going around the API | **Side doors still open** | Reachable from the mobile app: 29 files import the Supabase client, 16 read tables directly (`.from('curriculum_progress')`, `guardian_*`, `user_growth_state`, …), 5 call database functions. Reachable from web: 10 / 9 / 4. Three of the mobile ones are UI components in `packages/admin/src/components/principal/`. |
| 8 | Clients calling a contract nobody serves | **Dead wiring** | 17 files reachable from web (e.g. `workspace/plan/PlanFloor.tsx`, `notices/NoticesFloor.tsx`, `kiosk/KioskFloor.tsx`, `library/contribute/ContributeDesk.tsx`, `lib/workspace/attendance.ts`) still use the legacy `appContract`/`orpcClient` at `/api`. The server implements only the v1 contract at `/api/v1`, so nothing answers those calls. |
| 9 | Screens ↔ data | **No seam** | Screens call the wire directly, e.g. `library/LibraryFloor.tsx` uses `v1.library.resources.list` inside the component. There is no per-feature data piece between screen and contract, which is exactly how 6 Nov happened. Any rename in v1 will again reach into screens. |
| 10 | Authorization | **In three places** | Row-level policies in Postgres, permission SQL inside handlers, and Cedar. The 26 Nov evaluation found them disagreeing (for example `section_head`). |
| 11 | The guards | **Mixed** | Real: `scripts/ratchet.mjs` (in `check:anti-slop`, run by `pr-guard.yml`) freezes `supabaseFromSites` (277), `directRpcAndRealtimeSites` (31) and `legacyCoreApiImports` (79), so side doors can't grow. But it counts every file in the repo, dead or alive, so it can't tell you which side doors a real screen uses, and it doesn't count screens importing the wire. Ceremonial: `scripts/check-supabase-boundaries.mjs` only bans importing `@supabase/supabase-js` outside `core/src/adapters/`, while `adapters/supabaseClient.ts` re-exports the client, so a UI component (e.g. `CurriculumPulse.tsx`) can read tables and pass. It also isn't part of `check:anti-slop`, so its 4 current violations fail nothing. |
| 12 | Scaling out | **API yes, data no** | Stateless Hono + oRPC, JWKS auth, idempotency keys (institutions, library, wellbeing, operations): many copies can run. No events or outbox; one Postgres with row-level security is shared by all domains. |

## What "real decoupling" would take, cheapest first

Each step is reversible and uses what already exists. Nothing here deletes files.

1. **Teach the existing ratchet which doors are live.** Add to `scripts/ratchet.mjs` / `tooling/ratchet.json` (not a new checker) counts taken only over files reachable from each app's entry points: Supabase client reached from UI, direct table reads, database-function calls, legacy `/api` callers, and screens that import the wire directly. Done on 30 Dec as five `live*` / `screensCallingWire` ratchet metrics (baseline: 168 table reads, 11 database function calls, 31 Supabase-client files, 42 pre-v1 API files, 8 screens importing the v1 client). Then the numbers say what a real person's screen depends on, every PR.
2. **Close the side doors.** Move the 16 + 9 table reads and 5 + 4 function calls behind v1 capabilities, and retire the 17 legacy `/api` callers (they are already dead). Then the API is the only door.
3. **Give every feature one data piece.** Each AppCatalog feature gets one data file that is the only thing importing `v1`. Screens receive the feature's own view shapes. A contract change then touches those files, not screens. This is the piece that would have saved the 6 November screens.
4. **Sync shapes, not tables.** Stream named columns (or views) instead of `SELECT *`, and send offline writes through v1 commands. Then a column rename stays on the server.
5. **One door for other clients.** Serve a generated plain-HTTP/OpenAPI form of v1 next to RPC (already settled on 26 Nov). Flutter, a product MCP and partners can then use it, and the MCP can be generated from the same contract.
6. **One schema chain.** Generate migrations from the zmodel (decided 26 Nov, not live yet) and have handlers use it, so zmodel stops being just one more of the six descriptions.
7. **Decide the database honestly.** Abstracting away from Postgres would mean rewriting every handler and moving all row-level security into the API. Recommended: treat "Postgres family" as a fixed platform choice, make "new database" mean a new Postgres host, and spend the effort on steps 1 to 6, where the actual breakage came from.

## How this was checked

- `git diff --diff-filter=D 308aa4f35^ 308aa4f35` for the deletions, then the imports of each deleted file at the parent commit.
- An import walk from entry points (relative paths, `@/`, `@repo/<pkg>/…`, platform extensions, `require`, dynamic `import()`), tests excluded: mobile reaches 1,533 files, web 1,048, API 48.
- Pattern counts within those reachable sets; reading `router.ts`, `dbPort.ts`, `platform.ts`, `v1/client.ts`, `v1Connector.adapter.ts`, `sync-config.yaml`, and the boundary scripts.
- Not checked: runtime behaviour on a device, and whether each side-door file is actually rendered on some screen today (reachable means imported, not necessarily shown).
