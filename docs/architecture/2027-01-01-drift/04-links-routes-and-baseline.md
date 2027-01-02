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

## What each feature's screens really call

`scripts/screen-calls.mjs` follows the imports of every route file (phone `apps/gurudevi-mobile/app`, web
`apps/gurudevi-web/spa/routes`) and writes what the code behind each route reaches to
`ontology/links/screen-calls.json`: v1 capabilities, pre-v1 calls (`orpc.*`, `xxxAPI.*`), tables read or written
directly and database functions. It reads calls with the repeat finder's `dataSignatureOf`, so the two tools
see calls the same way. A barrel (a file that only re-exports) is followed only through the names taken from
it; without that, importing one hook from `@repo/core` reached the whole package and every route looked alike.
A layout's calls wrap every route below it, so links.py takes them off those routes: on the phone the root
layout alone already reaches 28 tables (the growth, profile and experience adapters in `@repo/core`), and
charging those to every feature would hide what each screen adds.

links.py joins feature, route opened, calls reached, and names three new gaps:

| Gap | Meaning | Line today |
| --- | --- | --- |
| `FEATURE_CALLS_UNLISTED` | a feature's screens call a capability the feature does not name | 3 |
| `FEATURE_CAPABILITY_UNCALLED` | a feature names a capability none of its screens call | 0 |
| `FEATURE_OFF_API` | a feature's screens call the pre-v1 API or the database directly | 3 |

Only 7 of the 27 catalog features name a route on the line, and 4 of those open routes that are gone
(`FEATURE_ROUTE_GONE`), so the join covers three features today:

- `library/archive`: its screens call `library.collections.list`, `library.resources.bookmarked` and
  `library.resources.list`, and the feature names none of them. PR #160 names them (its `features:` block in
  links.yaml); this count drops to 0 when it lands.
- `self/pulse` (the phone Self screen): 23 direct table reads beyond the shared layout, among them
  `classrooms`, `journal_entries`, `mood_logs`, `student_goals`, `submissions`, `snapshot_moments`. These are the
  side doors the coupling audit's door ledger counts, now named per feature.
- `community/hearth` and `library/archive`: `user_workspace_layouts` read and written directly (the saved floor
  arrangement).

When PR #160 gives every catalog entry its routes, the join covers the rest without further work.

Catching it: adding one `v1.community.groups.list` call to the web Library screen made
`screen-calls --check` fail (file out of date) and, once regenerated, `FEATURE_CALLS_UNLISTED` go 3 to 4, above
its ceiling. The Ontology workflow now runs on changes to the screens and packages too, and installs only
oxc-parser for this step.
