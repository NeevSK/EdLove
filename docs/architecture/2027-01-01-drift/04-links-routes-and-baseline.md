# Joining routes, features and the pre-pivot list into the links graph

The links graph (`ontology/scripts/links.py`, joins in `ontology/links/links.yaml`) already runs the chain
reality → ontology → table → capability → policy → screen feature. This change adds the last two joins the drift
work needs, in the same file and the same gap-and-ceiling style, so nothing new sits beside it.

## What is new

| Gap code | Meaning | Count on the line | Ceiling |
|---|---|---:|---:|
| `ROUTE_NO_FEATURE` | a phone or web route that no catalog feature opens and that is not a shell route | 50 | 50 |
| `FEATURE_ROUTE_GONE` | a catalog feature opens a route that neither app has any more | 11 | 11 |
| `BASELINE_NO_HOME` | a data function screens used before the 6 Nov pivot that has no built v1 capability and no decision | 378 | 378 |

Ceilings are in `tooling/ratchet.json` (`ontologyLinkGaps`), so each count can only go down.
`python -I ontology/scripts/links.py impact route:/workspace/attendance` now shows what a change to a route touches.

- **Routes** come from `packages/core/src/routing/routeCatalog.generated.ts` (regenerated here; it was out of date).
  Features open routes through what their registry entry already says (`journey.entryRoute`, `journey.sequence[].route`,
  and `routes: [...]` when PR #160's catalog lands). Route spellings are made one (`/(tabs)/workspace/[id]`,
  `/_app/workspace/$id` and `/workspace/:id` are the same route).
- **Shell routes** (sign-in, accounts, public pages, developer labs) are listed in `links.yaml` `shell_routes`, each
  with a reason, so they are a decision, not a gap.
- **The pre-pivot list** is the frozen [`before-pivot-functions.json`](./before-pivot-functions.json). Where each one
  lives now is written once, in `links.yaml` `before_pivot`: a v1 capability, or `kept:` / `retired:` with a reason.
  Today: 49 point at a capability on the line, 7 at capabilities PR #162 builds (so they still count until it merges),
  22 are Supabase Auth calls marked `kept`. When the API thread builds a capability, it adds the functions it replaces
  here and the count falls.

## Catalog features that open routes that are gone

These features in `packages/*/src/constants/*Registry.ts` still send a person to a screen that the 6 Nov change
removed. This is the catalog drifting from what really works.

| Route | Opened by |
|---|---|
| `/community/circles` | community/hearth |
| `/library/resource/:` | library/archive |
| `/qr` | admin/guardian-workspace |
| `/school-creation` | admin/principal |
| `/workspace/classroom` | classroom/teacher |
| `/workspace/classroom/:/attendance` | classroom/teacher |
| `/workspace/classroom/:/gradebook` | classroom/teacher |
| `/workspace/classroom/student` | classroom/student |
| `/workspace/classroom/student/:` | classroom/student |
| `/workspace/guardian/:` | admin/guardian-workspace |
| `/workspace/principal` | admin/principal |

## Routes that no feature opens

50 routes, mostly the Workspace tools on the web (`/workspace/attendance`, `/gradebook`, `/timetable`, `/tuition`,
`/kiosk`, ...), the Library sub-screens (`/library/map`, `/reader/:`, `/tools`, ...), Community chat and DMs, and
the web `/admin/*` pages. PR #160 gives catalog entries a `routes` list; filling it for these is the consolidation
step that brings this count down. Full list: run `python -I ontology/scripts/links.py build` and read
`ontology/links/out/links.md` (section `ROUTE_NO_FEATURE`).

## Still to join

A feature that names a capability but whose screens call something else (legacy code or Supabase directly). That needs
the screens' import walk; the coupling audit's `liveAppFiles()` (`scripts/lib/reachability.mjs`, PR #161) already has
it, so it joins here next rather than being rebuilt.
