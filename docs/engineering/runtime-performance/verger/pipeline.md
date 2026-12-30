---
title: "Verger: the pipeline, needed against built, and requisite variety"
status: active
created: 2026-10-24
updated: 2026-10-28
owners: [Naveen]
tags: [verger, adaptive-runtime, architecture, status]
---

# Verger: the pipeline, needed against built

One page for the whole of verger, top-down, so work on any stage can be checked against the
whole. Three checks: what each stage needs against what is built; whether verger has **requisite
variety** (Ashby: a regulator can counter only the disturbances it can both see and act on); and
whether the stage gives the people working on it **full affordance** (see, change, replay,
compare). Update this page whenever a stage changes. Doctrine:
[stage-and-chairs.md](stage-and-chairs.md), [second-order-loop.md](second-order-loop.md).

## Build plan and progress

**2026-10-29 sources and one clock:** Every signal source (RN DevTools CDP, in-app performance APIs, Expo Observe, `@expo/devtools`, Android) mapped against what Verger captures, with one monotonic join key: RN 0.88's `performance.now()` is `steady_clock`, the clock of `System.nanoTime()` and CDP traces. Build order and open choices: [sources and one timeline](2026-10-29-sources-and-one-timeline.md). Steps 1 to 3 built the same day (one clock, in-app timings, decisions as DevTools marks and Perfetto counters); the clock equality still needs a phone check.

**2026-10-29 consolidation:** Verger code from every branch, backup ref and WSL copy was compared by function, not by date. Restored: the mobile JS device signals that merge `d85db3aae` had truncated, and the Hermes heap compaction on memory pressure, now driven by `snapshot.memory`. Brought in: the Android binding rewritten on Expo Modules API 2.0 (Verger itself is not versioned 2). Routed through verger: the web world scene (`WorldGroundSurface`) and the embers (`FloorAtmosphere`). `verger:check` is now required in `pr-guard`. Full map, evidence and what still needs a decision: [consolidation map](2026-10-29-consolidation-map.md).

**2026-10-27 Android binding candidate:** Expo Modules 2.0 binding implemented in an isolated worktree; main keeps the DSL binding. Real native compilation/AAR packaging and 48 JVM cases establish boundary/compiler parity; live client/device acceptance remains open. [Evidence and remaining gates](2026-10-27-android-modules-v2-implementation.md). No control policy or sensor cadence changed. (Brought into the main checkout 2026-10-29.)

**2026-10-27 device follow-up:** Complete isolated debug client built and installed alongside the original app. A52/API 34 Hermes smoke checks cover nine methods, eleven subscription names, ten observed event channels, stop/restart, sensor disablement, background/foreground, removal and two deliberate reloads. Actual client JVM graph: 48/48; final Verger gate: ALL_PASS=1. Full qualification remains open (API 36 CPU headroom, positive CPU hints, lower-memory comparison, release shrinking and retention analysis). [Detailed evidence](2026-10-27-android-modules-v2-implementation.md).

**Current intent and refinement order:** See [intent, evidence and refinement roadmap](2026-10-28-intent-to-evidence-and-refinement-roadmap.md) for the P0 journey, source fidelity, explainable decisions, graduated sensing and controlled experiments. It reconciles later work with historical gap tables below.

**2026-10-28 journal integrity:** Backfill retains valid records from a damaged JSONL journal,
but now marks its source `failed` and reports the number of malformed or invalid lines instead
of claiming completeness. Existing imported source metadata is updated on the next backfill;
this count does not detect records lost before reaching the journal. G1 / Vitest, substituted
filesystem and database: local telemetry 15/15. This is not physical-device validation.

**2026-10-28 interaction clock correction:** Event Timing rows retain the entry's original
monotonic start rather than the observer callback time. When no wall timestamp was supplied,
the wall time is estimated from the callback's clock pair and marked
`wall_clock_basis=estimated-from-observation`; clock adjustments and scheduling uncertainty
remain, so it is not an independently measured cross-source correlation. G1 / Vitest with a
substituted observer and filesystem: startup and local telemetry 22/22. Existing captured
rows are not retroactively corrected, and device event completeness remains unverified.
The Event Timing source also retains `capped` after observer shutdown when its 2,048-entry
limit is exceeded; it does not count events missed after disconnect. G1 / Vitest startup and
local telemetry contracts: 23/23 with substituted observer and storage.

**2026-10-28 readiness analysis integrity:** A screen-ready marker without a retained bootstrap
anchor, or preceding it, is now reported as an unestablished interval instead of a missing marker
or a zero-duration launch. G1 / Vitest: 11/11 insight cases on synthetic persisted rows;
this does not establish clock correlation or physical-device startup behavior.

**2026-10-28 input-to-snapshot link:** An opt-in development callback records the accepted input
that produced each published snapshot change, together with snapshot versions, action, prior and
current published levels, proposed levels and mode. Shadow proposals remain distinct from applied
levels. The record is privacy-filtered, explicitly says the textual reason was not recorded, and
does not capture unchanged reductions, candidate evaluation, actuator success, or later outcomes.
G1 / Vitest: controller self-cost 5/5 and local telemetry 16/16 using substituted ports and storage.
This does not prove phone capture or complete decision explanations.

Selected frame-budget and thread-saturation reason templates now also retain their numeric
evidence and recognized detail as structured fields. `reason_changed` distinguishes the last
known reason from one changed by the current input; unrecognized or route-derived reasons remain
unrecorded. G1 / Vitest: local telemetry 16/16 with substituted storage and a privacy check.

**2026-10-28 A52 transition receipt (G5):** Android 14 development client, isolated shadow,
session `mvri9vdl-cucgsxxq`. The returning guest reached Self; tapping Show Identity changed the
visible list to Journey. The JSONL journal contained a `long-task` input of 7,198.7 ms joined to
snapshot version 2 → 3: action decrease, structured JS saturation reason (3 long tasks),
proposed list-window level 1 while the published level stayed 0. Later tick version 3 → 4 kept
the same reason (`reason_changed=false`) and proposed level 2. The recorder reported 198 written,
0 pending, 0 JSONL drops, 0 SQLite drops and no recorded write error at the inspection point.
Two Event Timing entries were persisted with original source times and estimated wall-clock
labels; their correspondence to the tap has not been established because clock alignment and
delivery timing are not validated. Early JS marker to Self-ready was 20,874.0 ms, and Router
entry to first effect was 10,624.4 ms; this development run includes Metro and instrumentation,
not OS cold-launch TTI. Duplicate startup effects/launch plans were observed. Shadow proves a
proposal and record, not actuator effects, native source completeness, or release performance.

**2026-10-28 A52 React profile:** A 16.8-second development/Hermes capture of the returning
guest Self screen and one Show Wellbeing tap recorded 17 commits, 16 above the profiler's 16 ms
floor, and 1,585 CPU samples. Large commits occurred before the tap; in the 12–16 second window
commit #7 was 595.0 ms at 12.859 s and commit #8 was 833.5 ms at 13.818 s; the tap annotation
was at 12.792 s. The profiler reports repeated View/CssInterop context/style cascades and
`TabsLayoutContent`; this is a profiling hypothesis, not proof of a single root cause or release
performance. Native profiler attachment failed because Android package listing hit user 150's
permission restriction. No native correlation, startup CPU attribution, or before/after fix has
been established from this recording.

**2026-10-28 A52 theme-marker experiment:** Tested the installed `react-native-css` suggested
`will-change-variable` marker on the shared Circadian provider and then removed this experimental
change. Warnings and broad render cascades persisted. A second development profile of the same
Identity → Wellbeing action recorded 19 commits, 16 above 16 ms; the tap window contained
568.8 ms, 1,280.6 ms and 826.4 ms commits. The first profile recorded 17 commits, 16 above
16 ms, with 595.0 ms and 833.5 ms commits near the tap. Different window lengths, system load,
and instrumentation preclude a controlled performance comparison; the experiment did not
establish benefit. The second profile files were saved by Argent under session
`20261028-024534` in `/tmp/argent-profiler-cwd/` on the profiler host. No controller rule changed.

**2026-10-28 launch visibility:** The A52's persisted recovery record is at rung 4 with four
relapses, so the recovery policy holds the runtime off. The retained record does not establish
the individual causes. Development capture now records the resolved launch runtime, rung and
reason and marks inputs disabled when launch is refused; an unset build mode is labeled unset.
G1 / Vitest: local telemetry 15/15, including the rung-4 refusal; serialized Verger gate
ALL_PASS=1. These checks do not prove the device received the new launch event or that the
native sensors are working. Do not reset the ladder or attribute its relapses without evidence.

**2026-10-28 isolated lab** (replaced 2026-10-29 by the exhaustive level: development builds are
exhaustive and keep their own recovery ladder; the env flag below no longer exists. See
`resolveVergerLevel` in `@repo/core/verger`.) For a disposable development-only shadow session, start Metro with
`EXPO_PUBLIC_GURUDEVI_VERGER_ISOLATED=true` and `EXPO_PUBLIC_GURUDEVI_RUNTIME=shadow`.
This uses no recovery store and does not erase the normal ladder; an off switch still wins.
The A52 recorded a shadow/rung-0/no-store launch and JS-side inputs including long tasks,
event-loop lag, battery and power. This proves those recorded paths only, not native frame or
CPU sensors. The post-change gate reported a 5,000 ms timeout in the deterministic plant test
under concurrent Metro bundling; the gate ended ALL_PASS=0, so this change is not gate-green.
Subsequent serialized checks on 2026-10-28 completed ALL_PASS=1; the timeout remains a
test-reliability observation, not proof of a failed determinism assertion.

**2026-10-28 priority:** P0 is a working app journey: cold and returning launches must reach
the correct public, guest, authenticated, or recovery destination as applicable, load usable
screen content, and complete an interaction; required startup failures must offer actionable
recovery. A shell render, route decision, or telemetry event alone does not prove readiness.
The onboarding/booting mismatch below remains open until verified on the current device build.
After P0, prioritize capture integrity and clock correlation; joined interaction, frame, CPU,
and Verger decision evidence; JS/React, memory, storage, sync and network attribution; thermal,
power, device context and failures; then specialized profiles. Detailed development capture
remains separate from bounded field telemetry. See the [coverage contract](../../../../apps/gurudevi-mobile/docs/architecture/2026-10-27-verger-expo-devtools-coverage.md).

**2026-10-27 diagnostic artifact import:** Local development sessions now accept explicit
React Native DevTools performance trace-event JSON and Perfetto Chrome JSON imports and support
removing a stopped session. The importer stores trace-clock timestamps plus original event fields
in a separate SQLite session; it rejects invalid/oversized traces rather than truncating. A52 G5
evidence: 3 imported DevTools rows were queried back from SQLite; latest live session returned
38 rows, 0 pending/dropped, and no SQLite write error. A 14.9 s Perfetto trace was parsed on
Windows; its screen-sharing-contaminated 33-frame sample is not an optimization baseline. Current
onboarding form is visible while route admission is still `booting`, and the screen-interactive
event is absent for onboarding in this older bundle. This does not prove all DevTools panels,
raw Perfetto binary ingestion, profiler/heap exports, or onboarding TTI; trace files remain local
and may contain sensitive values. [Coverage and limits](../../../../apps/gurudevi-mobile/docs/architecture/2026-10-27-verger-expo-devtools-coverage.md) and [device evidence](../../../../apps/gurudevi-mobile/docs/architecture/2026-10-27-verger-diagnostics-integration-plan.md).

**2026-10-27 query completeness follow-up:** Development diagnostics now queries persisted event
totals by source independently of the visible timeline page and filters. Engineering findings
inspect the latest bounded 10,000-row window and disclose when a session contains earlier rows;
these totals are not source availability claims. G1 / Vitest contracts cover the unbounded
per-session SQL aggregation and bounded-window disclosure. This improves evidence accounting,
not data retention or startup performance; the development SQLite database remains locally
unbounded and that storage quota is an open item.

**2026-10-27 native diagnostics:** Mobile presence reuses the existing RNGH root;
the generic Verger boundary remains the default fallback. RNGH 3.4 hook lifecycle
repairs and local development JSONL capture are implemented. A52 G5 receipt:
21 runtime records persisted, zero drops; optional CPU/network/heap/native trace
ingestion remains planned. No control policy changed. [Plan and evidence](../../../../apps/gurudevi-mobile/docs/architecture/2026-10-27-verger-diagnostics-integration-plan.md).

**2026-10-27 host integration:** Gurudevi web feeds Verger from the same NetworkManager observation as the connection UI, bus and query scheduler. Generic browser sampling remains the standalone default. Serialized gate: ALL_PASS=1, 517 cases; no control policy changed. [Implementation and evidence](../../../current_progress/2026-10-27-network-world-verger-followup.md), including Expo Modules 2.0 limits and the outstanding exact-source native build.

**Prior art and requisite variety:** [what verger lacks against Unity, ADPF, Unreal, APT and the rest](2026-10-25-prior-art-and-requisite-variety.md) (R1 to R12) Built: R1 heat trend; P5 heat time-scale separation (latch, rate-limited climb, derivative gate); pressure causes; three pre-existing bugs found by 3000-case runs fixed and pinned. Then R2 proportional lowering, R3 screen annotations (wired in both apps), R4 screen memory; lowering no longer spends steps on sleeping levers; gain estimates unbiased (steps given back measured too). R5 energy setpoint (hours left at the measured drain against a reserve). R6 gains kept across launches. R7 the relief check judges mid-screen stress by quality spent; the simulator runs loop 2; the stability suite has no exemptions. R8 recovery review items: relapses decay, native module looked up lazily, kill switch read live. R9 no CPU boost without frame reports (refined: it waits for the first report, so deaf equals silent). R10 Compute Pressure on the web, as a lowered bar for long-task contention, never alone. R11 Android CPU headroom (API 36) by the same rule; this app's bytes counted (B3.1) into the day's ledger and the data budget, allowance left to the chair. R12 web visual-detail setting; retention metrics record verger's metered reading (was always false). R1 to R12 done; what remains needs a phone, a Mac or a chair.

**Control review and plan:** [verger as a control system](2026-10-25-control-review-and-plan.md) (missing, sound, P1 to P8). Built: P1 simulator, P2 control metrics, P3 stability suite in the gate, P4 thermal and storage hysteresis, P8 relief check in the frames loop, P6 lever gain estimation (`snapshot.gains`), P7 gain-guided choice in p5, P5 as a guard (no thermal limit cycle, bounded in P3). Next: phase F fits the plant to phone recordings.

**Latest review:** [hostile review, 2026-10-25](2026-10-25-hostile-review.md) (configuration doors, findings, Expo Modules 2.0, remaining work in order).

**Continuing this work?** Start with the [playbook](playbook/README.md) (rules, nuances, one
guide per remaining phase) and run `pnpm verger:check`. Remaining, in order of leverage: F
(phones), C (envelope), B3 (data budget), D (loops 2 and 3), the rest of B.

The one place the plan is tracked; update it with every phase. Verification rides with each item
(`verification.md`); evidence levels as in AGENTS.md section 6.

| Phase | Item | State | Evidence |
|---|---|---|---|
| A. Core stage | activation, policy contract, demand and accounts, outcome ledger, invariants | done | G2: properties, mutation check |
| A. Core stage | recovery ladder against its model | done (found a rung-4 hole, fixed) | G2: model-based |
| B. Sensing | B1 network and Data Saver | in code; metered treated as home | G2 contract (Kotlin and TS); Android part compiles, not proven on a phone |
| B. Sensing | B2 battery level, plugged in, temperature; heat fallback below API 29 | in code; low battery is a lever-declared limit | G2 contract (Kotlin and TS), properties; temperature unit to verify on a phone; Android part compiles, not proven on a phone |
| B. Sensing | B3 data budget: no network assumed free; daily allowances for metered and unmetered; Wi-Fi or night window. **Accounting core done** (`dataBudget.ts`: ledger across reboots and local midnight, budget state, wrapping night window). **Reducer limit done** (both policies): a `data-budget` event (heard through the network sensor; `unknown` until reported, forgotten when the sensor goes deaf) sets the snapshot's `dataBudget`; levers declare `whenDataBudgetSpent` (Gurudevi: prefetch 2), a limit like Data Saver; `admitWork` reads the snapshot's budget; the network account reads spent as overdrawn. **Next:** the Android byte counter (TrafficStats) that sends the event, and the allowances as host config (playbook/B3-data-budget.md) | in progress | G1: `dataBudget.test.ts` 6/6, `dataBudgetLimit.test.ts` 4/4 (spent holds the lever under p4 and p5 with only the floors running; unknown never a limit; deaf and forgotten; admission and account); G2: the data budget is in the generated streams, with the deaf-sensor invariant extended |
| B. Sensing | JS stalls (vision's signal table): an event-loop lag sampler (verger-react `observeEventLoopLag`: a 500 ms timer's lateness, worst per 5 s window, paused while hidden and on the first tick back) and Hermes GC pressure (`observeJsHeap`: `js_gcTime`, cumulative seconds per Hermes' `GCBase::getGCTime`, as a share of each 10 s window; inert off Hermes) feed contention as stall evidence beside long tasks and input delay (`eventLoopLagLongMs` 100, `gcPauseShareStall` 0.05, provisional). GC pressure is not sent to memory levers: image caches do not relieve the JS collector; pausing deferrable work does. Both shells run them while verger runs. G1: samplers 4/4 (lag window, hidden and first tick back, GC share in seconds, inert off Hermes), thresholds; G2: both events in the generated streams. B4 storage and B7 input delay **in both policies**: a `storage` sensor (in every preset that senses, and in the floors) and event (free bytes, `null` when unknown) sets the snapshot's `storage` (`unknown`, `ample`, `low` below config `storageLowBytes`, 512 MiB provisional); levers declare `whenStorageLow` (Gurudevi: prefetch 2), a limit; the storage account reads it. An `input-delay` event (heard with long tasks) at or above config `inputDelayLongMs` (100 ms, provisional) counts as a long task for contention. Admission does not hold storage-spending work on low storage: eviction frees space and sync carries the attendance upload, so which work should wait is a chair for Naveen. Platform sources in JavaScript: mobile reads `Paths.availableDiskSpace` (expo-file-system 58; the old `getFreeDiskStorageAsync` throws) at start and on every return to the front, and in background tasks; the web reads the origin's `navigator.storage.estimate()` (quota minus usage: a web app's limit is its quota, not the disk) at start and on focus; both shells observe Event Timing (`observeInputDelay` in verger-react, `processingStart − startTime`, React Native 0.88's `PerformanceEventTiming` and the browsers', inert elsewhere) while verger runs. **Next:** Android `StatFs` natively, if the JS read proves too coarse. B5 verger's own cost: see D3 | in progress | G1: web mappings, focus re-read and the Event Timing observer (verger-web 11/11), mobile mapping (deviceSignals 4/4); `storageAndInput.test.ts` 6/6 (limit under p4 and p5 with the floors, unknown and deaf, account, invalid readings rejected, delay threshold, deaf long-task sensor); G2: both events in the generated streams, the deaf-sensor invariant extended to storage |
| G. Everywhere | G1 verger-core: platforms declare native sensors (`senses`); hosts feed JS readings with `Verger.signal` (floors always hear them, a running verger only where the platform lacks the sensor); the floors hear the network (`FLOORS_ACTIVATION`); `vergerFloors` for headless work; `admitWork` (class and accounts; metered is home) | done | G1: verger-core tests |
| G. Everywhere | G2 provider-less React: `@repo/verger-react` hooks over the process's verger (`useSyncExternalStore`, no Context), bound by a platform shell; `@repo/verger-react-native` `VergerRoot` | done | G1/G3: hooks under `VergerRoot` |
| G. Everywhere | G3 mobile downstream of verger: NetInfo and expo-battery as verger signals (`deviceSignals`), online status from `networkLimit`, background sync and compaction through `admitBackgroundWork`, wallpaper through `wallpaperOf`; `NetworkStatusSync` removed | done | G1: mappings, admission |
| G. Everywhere | G4 web: `@repo/verger-web` (browser platform, `browserSignals`, `localStorage` store, `VergerBrowser`), `GURUDEVI_WEB_HOST`, mounted in the sanctuary layout; the web wallpaper reads verger; `useBrowserVisualBudget` and all of `@repo/core/efficiency` removed. See [everywhere.md](everywhere.md) | done | G1: verger-web tests; web wallpaper test |
| G. Everywhere | G5 Flutter, measuring only: `packages/verger-flutter` (frames from `FrameTiming` through the shared estimator; the Android sensors of `verger-android` unchanged behind Flutter channels; recordings the TypeScript policies replay), `/verger-lab` in `apps/gurudevi-flutter` outside release builds. No decisions, no levers | done; porting the decisions waits until Flutter is a product | G0: debug APK holds the plugin; G1/G2: golden vectors, event contract, recording replayed in verger-core. Not run on a phone |
| C. Envelope | C1 done: floors split into `limitFloors` and `classFloors`; every snapshot publishes `envelope` (limit, ceiling, home, floor per lever). C2/C3 in code: `VERGER_POLICY_P5` (not the default) expands each lever on its own evidence (no relieved account strained, at least one ample with confidence ≥ `expandMinConfidence`, sustained `wait / confidence`), with per-lever back-off on a failed expansion. C5: `comparePolicies` (verger-core) replays one stream through each policy and reports strain, quality given up (overall and while calm), worst quality and moves; open loop, so it compares decisions, not effects. **Next:** run it on phone recordings (D1, D5), then Naveen decides the default | in progress | G1: p4 unchanged (all suites green); `p5.test.ts` 3/3 (frame-bound levers return while memory stays strained, where p4 holds all; deaf sensors give exactly p4; envelope ordered and every level inside it); G2: p5 under the generated property suite (every invariant, ordered envelope, determinism), 2000 cases per property; per-lever back-off: a failed expansion doubles only that lever's wait, the global wait stays; mutation check: p5 expanding past its ceiling, a lying envelope and an unordered envelope are each caught (envelope invariants in `checkSnapshot`); `compare.test.ts` 3/3 (on the p5 story p5 gives up less quality than p4 with the same strain; deterministic and input-order independent; nothing happening gives no moves) |
| D. Loop 2 and 3 | D2 web lab in code: `/verger-lab` in the sanctuary (404 in a production build): the same read-out and lever table, the patch kept in `localStorage` only if it applied (read at the next launch as `localPatch`), thresholds, and the recording downloaded as JSON. D2 mobile lab in code: the development-only route `/verger-lab` (`VergerLabScreen`: the read-out from `labSections`, every lever's level, proposal, envelope, pressure and findings; activation patch applied live and saved only if it applied; thresholds tuned through validation; the session recording shared as JSON for `pnpm compare`; every refusal shown). D2 lab model in code: `labReport` (verger-core: plan, activation, snapshot, every lever with its envelope, pressure and loop 2 findings, accounts, quality cost, outcomes and their totals, self-cost, recorded events), `labConfigure` and `labTune` (the strict parsers; a refusal is returned with its reason, never swallowed), `useVergerLab` (verger-react, live); development builds record sessions (`VERGER_LAB_RECORD_EVENTS`) and keep the lab's patch under `VERGER_LAB_PATCH_KEY`: the web reads it synchronously into `localPatch`, mobile applies it live once verger runs (AsyncStorage is asynchronous). D4 self-budget rule in code: `selfBudget` (a `createVerger` option, `maxDutyRatio` over `windowMs`; unset by default, a chair until a phone is measured) judges each window's reducer share; the first window over sheds the contention sensors (`SELF_BUDGET_SHED`: per-thread CPU and long tasks, kept on top of any `configure` patch), the next hands the session to the floors (verger stops cleanly); it never steps back within a session; each step sends `verger_self_budget`. D4 flapping rule in code (p5 only, inside the reducer): a lever lowered again after its own expansion `flapCycles` (3) times within `flapWindowMs` (2 min), judged as of its last lowering, waits `maxUpgradeAfterMs` over its confidence before it returns, with no decay, and starts over after a whole window without a flap; the expansion's reason says so. This covers slow flaps the C3 back-off misses (it sees only a lowering within 10 s of the expansion, and decays after 30 s). Found while testing: a sliding window lifted the rule during the very calm it should lengthen. D4 first rule in code (p5 only): the launcher reads the outcome ledger (`ineffectiveFindings`: a lever judged not-relieved for a target `INEFFECTIVE_AFTER_MOVES` = 3 times, never relieved, heat and storage never learned from) and sends each finding once as a `lever-ineffective` event, after the current dispatch; p5 stops lowering that lever for that target for the session and publishes `ineffective` in the snapshot; p4 ignores it. Being an event, the rule is recorded and replays. A two-step lever fails at most twice per strain episode, so the rule needs at least two episodes (intended). D2 seam in code: `resolveVergerLaunch` takes `localPatch` (the lab's saved patch), honoured only in a development build, under the remote patch (remote still overrules it; the kill switch beats both), rejected whole and reported as `rejectedLocal`; the lab screens and the stored patch are not built yet. D1 in code: `recordEvents` (a `createVerger` and controller option, development only) records the creation options and every reduced event in reduction order, head kept and drops counted; `Verger.recording()` returns it as plain JSON and `replayRecording` reproduces it (refusing another policy version). D3 in code: the controller measures every reduction (a `measure` clock, `performance.now()` by default) and counts timer wake-ups; `Verger.selfCost()` reports events, wake-ups, events per minute, reducer mean, max and p95 (bounded histogram) and duty ratio. No budget yet: measure on a phone first. Comparison: `comparePolicies` (C5). **Next:** D2 lab screens (show the snapshot, envelope, accounts, outcomes, self-cost, findings; export the recording; save the lab patch), D5 run on phone recordings (the script exists: `pnpm --filter @repo/verger-core compare <recording.json>...` replays each through off (floors only), p4 and p5; the floors are deaf to frames, memory and heat, so their strain prints as `deaf`) | in progress | G4: `/verger-lab` in Chromium under `next dev` (Turbopack) at 390 px on 2026-10-25: 200, every block shown, no horizontal scroll, a malformed patch refused with its reason, a valid one applied and kept in localStorage, no page errors (found and fixed: the lever table's headings ran together); G3: `vergerLab.test.tsx` 2/2 (jsdom: the page's real verger, every layer and lever shown; a patch kept only when it applied, full storage reported); G1: `VergerLabScreen.test.tsx` 2/2 (save only on apply, a failed save reported; every layer of a real bound verger rendered); G1: `lab.test.ts` 4/4 (with the read-out) (floors before start, the whole stage while running with ordered envelopes; configure and tune refuse malformed input whole, with the reason); G1: `selfBudget.test.ts` 3/3 (window arithmetic, one step per window over, never down, refused budgets; a running verger sheds, keeps the shed through `configure`, then hands over to the floors, reporting both); G1: `flapping.test.ts` 3/3 (slow flaps: ordinary returns, then the longest wait on the third, then a fresh start; flaps wider than the window are not flapping; p4 unchanged; fails with the rule disabled); G2: p5 with generated findings keeps every invariant and never lowers by pressure a lever marked for all it relieves (the property fails with the rule disabled); G1: `selfRules.test.ts` 6/6 (finder bounds; the rule in p5, p4 unchanged, no-op findings); launcher: three unrelieved strain episodes produce findings, each sent once, in the recording; G1: `launch.test.ts` 12/12 (lab patch applies in development, ignored in a release even malformed, remote overrules it, kill switch beats both, a malformed one reported apart); G2: a recording replays to exactly the snapshots the controller published, p4 and p5, over the generated streams (property; a recorder that drops trims is caught); G1: `recording.test.ts` 4/4 (bound, version refusal, reduction order differs from sorted replay, JSON round trip); G1: `selfCost.test.ts` 4/4 (counts, rates, duty ratio; p95 within a factor of two and never above the maximum, an outlier in the open last bucket reported at its true size; clock faults cost nothing; the controller times each reduction and counts a wake-up) |
| E. Cut-off | E1 floors without native code: while verger is off (mode off, kill switch, rung 4, launch error, before start, after stop) the host's policy runs under the `static` preset on JS-only facts (`facts`, Gurudevi: expo-device memory) | done | G1: verger tests (floors before start, kill switch, after stop, stable identity, facts that throw) |
| E. Cut-off | E2 drift test: the old governor as the differential oracle, every input it distinguishes (2,880 cases) against verger's static decision read through Gurudevi's view (`experienceOf`); every difference named with its cause: six intended (low fidelity honoured, reduce motion keeps blur, saver stills ambient, saver stops prefetch, low-phone blur named, safe mode respects the user), two to decide (3–6 GB class floor, slow network and prefetch: open chairs) | done | G1: exhaustive, with a planted mutant caught (480 cases) |
| E. Cut-off | Decisions from E2 built: capacity classes (low under 5 GiB, mid under 9 GiB, config; levers' `whenMidCapacity`; earned back by `capacityGrant`) and weak links (slow or back from offline under a minute; levers' `whenSlowNetwork`; one optional job at a time); snapshot carries `capacityClass` and `networkLimit`; the estimator reads the same limit | done | G1: class and network tests; drift test on six phone sizes (5,760 cases), no open difference, planted mutant caught |
| E. Cut-off | E3 view: `experienceOf` (levels to the fields consumers read, tier from verger's class; quiet, sound, haptics and safe mode as settings); the user's fidelity reaches verger (B6) | done | the drift test; G0 for the React shell |
| E. Cut-off | E4 `GurudeviVerger` mounted in `EntryShell`. Activation from configuration (`resolveVergerLaunch`): build preset `EXPO_PUBLIC_GURUDEVI_VERGER_PRESET` (`active`, `shadow`, `static`, `lab`); a development build defaults to `lab`; a release with nothing set stays off (floors only) until its preset is chosen; mode override `__GURUDEVI_RUNTIME_MODE__` (`off` is the kill switch); remote patch `__GURUDEVI_VERGER_ACTIVATION__`, parsed strictly, ignored whole if malformed. `useVerger` exposes `configure`, `tune`, `outcomes` | done | G1: launch resolution 8/8; mobile suite unchanged (20 failures in 8 files, identical before the change) |
| E. Cut-off | E5a every component that reads `useVisualCapabilities` (and `useEnvironment().visualCapabilities`) now reads verger inside its provider, through `experienceOf`; the old governor answers only outside a verger provider. The mobile host governs the seven levers the view reads (`EXPERIENCE_LEVER_IDS`), no lever nobody applies | done | G1/G3: hook under a real `VergerProvider` 3/3; ui suite and mobile suite: the same failures as before the change (ui 1 in 2 files, mobile 20 in 8 files) |
| E. Cut-off | E5b direct readers: optional startup work admitted by verger's `optionalConcurrency` (the registry's `optional-startup`); the mobile workspace wallpaper's budget from verger's readings (`visualSignalsOf`, the shared budget contract kept for the web); battery saver reaches the floors in JavaScript (`signals`, from the device adapter) so it holds while verger is off | done | G1/G3: hook tests 4/4; ui and mobile suites unchanged from before |
| E. Cut-off | E5c the old governor removed (signed off 2026-10-24): `RealityProvider`, `realitySignals`, `visualPolicy`, `experiencePolicy`, `applyVisualSafeMode`, the device and network detection in `utils`, `workAdmission`, and their tests; online status moved to `NetworkStatusSync`; components outside verger's provider get the view of an unknown phone. Kept, as not the governor: the web app's budget in `@repo/core/efficiency`, background tasks' efficiency policy, the user's settings, the safe-mode flag. What changed, and why: [drift-record.md](drift-record.md) | done | G1/G3: core 1067/1067; ui and mobile suites: the same failures as before, fewer tests by exactly the removed ones; ui type errors 88 before and after |
| E. Cut-off | E6 the name retired: `VergerEvent`, `VergerSnapshot`, `VergerState`, `VergerConfig`, `DEFAULT_VERGER_CONFIG`, `RunMode`, `createVergerState`, `reduceVerger`, `replayVerger`, `toVergerEvent`, `VergerTelemetry*`, `VERGER_POLICY_VERSION`; telemetry events `verger_started`, `verger_summary`, `verger_state`, `verger_lever`; `verger-core/src/reducer.ts`; Gurudevi's host at `@repo/core/verger` (`packages/core/src/verger`). "Governor" remains only in history (the ADR, the drift record, "the old governor") | done | G0: every package's typecheck as before; G1: suites as before; JVM 30/30 |
| P. Control | P1 plant simulator (`verger-core/src/sim/`: three phones, five sessions, seeded noise); P2 control metrics and `compareClosedLoop`; P3 stability suite in the gate; P4 thermal hysteresis (exit bands, 20 s dwell; lowering on the raw reading) and a storage exit band; P8 relief check in the frames loop; P6 lever gain estimation (`snapshot.gains`, both labs); P7 gain-guided choice in p5; P5 as a guard (no thermal limit cycle). Found on the way: the ledger misfiled gesture-held lowerings, and heat relief needed the dwell in its judge window. Guide: [playbook/P-control.md](playbook/P-control.md) | done in the model; phase F fits the model | G2 model-based closed loop: stability suite (every phone, session, edge, seeds 1 to 3), convergence of gains (seeds 1 to 3); G1: hysteresis 11, relief 4, gains 7, choice 7, ledger regression. Not proven: real phones have these dynamics |
| F. Phones | before phones (2026-10-25): every Kotlin file but the Expo binding compiles against `android.jar` 35 and 34 JUnit tests pass on the JVM (`pnpm verger:android-jvm`, G0/G2); foreground and background come from the platform's activity callbacks (`Presence.kt`), not Expo hooks. Then: first Gradle build; dev client on the A52, A24 and a 2–4 GB phone; Maestro CLI flows; Stryker | needs the laptop | — |

## The pipeline

Green: built and tested (G2). Amber: partly built. Red: missing.

```mermaid
flowchart LR
  classDef built fill:#d3f9d8,stroke:#2b8a3e,color:#1b1b1b
  classDef partial fill:#fff3bf,stroke:#e67700,color:#1b1b1b
  classDef missing fill:#ffe3e3,stroke:#c92a2a,color:#1b1b1b

  phone(["phone: OS and hardware"])
  subgraph L1["Loop 1 · adapt the app · seconds"]
    S1["1 Sense<br/>platform port"]:::partial
    S2["2 Estimate<br/>accounts + confidence"]:::partial
    S3["3 Decide<br/>policy, envelope"]:::partial
    S4["4 Act<br/>levers, hardware, admission"]:::partial
  end
  subgraph L2["Loop 2 · adapt verger · seconds to sessions"]
    S5["5 Judge<br/>outcome ledger"]:::built
    S6["6 Self-cost"]:::missing
    S7["7 Adapt self<br/>declared rules"]:::partial
  end
  subgraph L3["Loop 3 · change the rules · people"]
    S8["8 Record and report"]:::partial
    S9["9 Compare<br/>policies, verger vs off"]:::partial
    S10["10 New policy version"]:::partial
  end
  ACT["Activate"]:::built
  REC["Recover: ladder"]:::built
  VER["Verify: invariants, properties, mutation"]:::built

  phone --> S1 --> S2 --> S3 --> S4 --> phone
  S3 -- snapshots --> S5 --> S7
  S6 --> S7 --> S3
  S5 --> S8 --> S9 --> S10 --> S3
  ACT -.-> S1 & S3 & S4
  REC -.-> L1
  VER -.-> S3 & S5
```

Stage 4 is amber: inside verger's provider every component that reads visual capabilities
reads verger's levels (E5a); direct readers of the old governor move next (E5b). The full
sensing layer is specified in [sensing.md](sensing.md); verification in
[verification.md](verification.md).

## Needed against built

| # | Stage | Needed | Built | Gap |
|---|---|---|---|---|
| 1 | Sense ([spec](sensing.md)) | every disturbance below seen, each sensor switchable, cost-bounded, Android 9 to 16 | frames, thermal and headroom, trims and polled memory, battery saver, per-thread CPU, JS long tasks, app state, touches, reduce motion; switchable natively | network and Data Saver; battery level and temperature; storage; the user's fidelity (sent as `auto`); heat fallback below API 29 |
| 2 | Estimate | seven accounts, each with a state and a confidence | `estimateAccounts` (read model) | network and storage unknown; confidences provisional; no policy reads it yet |
| 3 | Decide | a swappable policy inside the envelope (limit, ceiling, home, floor); compress and expand | `VergerPolicy`, verger-p4: compresses, returns to start; static floors; live tuning | home, ceiling and in-session expansion (verger-p5) |
| 4 | Act | every lever reaches a component; hardware levers; deferrable work admitted | refresh cap and CPU hints (native), global reduced motion (React, and a document attribute on the web); on mobile every governed lever has a reader through `experienceOf`: ambient motion, transitions, blur, particles, prefetch, image cache and decode (expo-image), and since the stage 4 audit loading shimmer (`ShimmerBlock` holds still) and the list window (`SovereignVirtualList` passes FlashList's `drawDistance`: its own default, half, a quarter); the web governs only what its pages read (`WEB_VIEW_LEVER_IDS`: blur, plus app-wide motion); admission: optional startup (`optionalConcurrency`), background sync and storage eviction (`admitBackgroundWork`) | `glass-material` has no consumer (no refraction component exists), so no host governs it; `transitions` at level 1 (short fades) reads the same as 0; lists outside `SovereignVirtualList` keep their own window |
| 5 | Judge | every move judged: relieved, held or withdrawn, agility, quality cost | **outcome ledger** (`outcomes.ts`): every applied move by pressure judged; floor moves counted; joint attribution; kept by every launch, read with `Verger.outcomes()`; windows from config (`outcomeJudgeWindowMs`, `outcomeHoldWindowMs`, one source); every verdict joins the flight recorder (`verdictLine`); `verger_outcomes` (totals, agility, the lever failing most, self-cost) sent on going to the background and at stop; loop 2 reads it (D4) | shadow proposals are not judged, by nature: a move never applied cannot relieve anything, so judging it needs an experiment arm (A/B), not the ledger; a window changed by `tune` applies from the next launch |
| 6 | Self-cost | verger's own wakeups, CPU, bridge events, memory, against off | reducer time, events and wake-ups (`Verger.selfCost()`); native thread CPU not yet | self-cost meter on a phone; a budget |
| 7 | Adapt self | declared rules: stop unhelpful moves, slow flapping, withdraw failed growth, own budget | recovery ladder (on harm), failed-raise back-off, contention stop | the rules for every account |
| 8 | Record and report | telemetry sink, observe levels, session recordings, flight recorder | telemetry events defined, capped; flight recorder (48 lines); quality meter; session report | no sink connected; no session recording or export |
| 9 | Compare | two policies, or verger and off, on one recording | `replayVerger(options, events, policy)` | comparison report; recordings to feed it |
| 10 | New version | versioned policies, deterministic experiment arms | policy versions, `assignExperiment`, ladder keyed by policy | not called from the app |
| — | Activate | what may run, live, capped by the ladder | done; from build and remote configuration in Gurudevi | a local (lab) layer, written by the dev lab |
| — | Recover | the ladder, trust, growth across launches | done (G2) | open review items in the handoff note; ladder not yet under generated death schedules |
| — | Verify ([strategy](verification.md)) | invariants over generated streams, metamorphic relations, mutation adequacy, recordings, phones | `invariants.ts`; property suite with mutation check (G2) | controller and recovery properties; golden recorded sessions (G3); phones (G5) |

## Requisite variety: every disturbance, seen and countered

A disturbance verger cannot see, it cannot counter; one it can see but has no lever for, it can
only report. Each row is one source of variety on the phone.

| Disturbance | Seen by | Countered by | State |
|---|---|---|---|
| GPU-bound frames | frame stages (GPU time from API 31) | blur, glass, particles, ambient motion, refresh cap | seen; countered only by the refresh cap until components read levers |
| UI or render thread busy | frame stages, main-thread load | list window, transitions, refresh cap | seen; same gap |
| JS thread saturated | thread load, long tasks | CPU-primary levers; deferrable work paused; then "needs a code fix" | seen; same gap; admission unread |
| Heat | thermal status (API 29), headroom (API 30); battery temperature where the platform gives neither | everything warm-floored, refresh cap, no CPU boost | seen on every API level (the fallback is a weaker witness, confidence 0.4) |
| Memory pressure | trims, polled free memory | image decode and cache, list window | seen; levers unread |
| Battery saver | power broadcast | ambient and energy levers, GPU floors | seen |
| Battery low over a school day | battery level and plug state (in code) | levers' `whenBatteryLow` (Gurudevi: ambient motion, particles, prefetch); the school-day energy goal is not built | seen; countered by floors |
| Poor, metered or saved network | network callback, Data Saver status (in code) | levers' `whenMetered`, `whenDataSaver`, `whenOffline` (Gurudevi: prefetch); no optional work under Data Saver or offline | seen and countered in the reducer; native part awaits a phone |
| Storage low | **not sensed** | eviction, caches | unseen |
| Other apps competing | free-memory trend, process CPU | as memory and CPU | partly seen |
| OS update, uncompiled code | build fingerprint (profile relearned) | the profile's caution | seen at launch; compile state unverified |
| User's choices (fidelity, quiet) | reduce motion only | limits in the envelope | **fidelity not sent** |
| Verger's own failure | exits, markers | the recovery ladder | seen and countered |
| Verger's own cost | **not measured** | its own budget rules | unseen |
| Moves that do not help | the outcome ledger, every account | stop rules (loop 2, phase 3) | seen; not yet countered except for contention |

## Affordance: what the stage lets people do

| Affordance | For | State |
|---|---|---|
| See every layer live | developers | the dev lab (`/verger-lab` on mobile and web, development builds only) |
| Change activation and thresholds live | developers | the lab's controls (`labConfigure`, `labTune`), saved for the next launch |
| Record a session and replay it | developers, loop 3 | development builds record; the lab exports; `replayRecording` reproduces it exactly |
| Compare policies, or verger against off | loop 3 | `pnpm --filter @repo/verger-core compare <recording.json>` (off, p4, p5) |
| Bring a new policy | loop 3 | the `VergerPolicy` contract |
| Switch off everything at once | operations | kill switch, rung 4 |
| See why every decision was made | everyone | reasons on every snapshot; flight recorder |

## What the outcome ledger is, in this picture

Stage 5. It sits beside the policy, not inside it: it watches the published snapshots of any
policy, so it judges p4, p5 or a policy someone else brings by the same rule. Loop 2's rules and
loop 3's comparisons both read it, which is why it comes first.
