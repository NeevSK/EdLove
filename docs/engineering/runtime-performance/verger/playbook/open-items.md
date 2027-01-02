---
title: "Verger playbook: open items and known hazards"
status: active
created: 2026-10-24
owners: [Naveen]
tags: [verger, playbook, risks]
---

# Open items and known hazards

Read before any phase. Mark an item resolved with its commit and evidence; never delete it.

## Unverified on a device (phase F resolves)

- **Resolved 2026-11-22:** `VergerSense.kt`, `VergerModule.kt` compile (evidence below). Was: never
  compiled (no Android SDK in the cloud session).
- Battery temperature assumed in tenths of a degree (`BatterySignals.temperatureC`).
- Reported total memory per phone size: only the A52's (7.3 GiB, 8 GB phone) is measured; the
  4, 6 and 12 GB figures in tests are typical values.
- Every threshold in `DEFAULT_VERGER_CONFIG` is provisional.

## The control layer (model evidence only, G2)

- The simulator's phones are guesses within the range phones show (thermal τ, rise per load,
  throttling onset, status bands, lever effects). Phase F fits them (F6) and reruns the suite.
- **Resolved 2026-10-25 (R7):** `P7_PENDING` removed; the stability suite has no exemptions. Was:
  the low phone's burst gave up too much quality while janking (its remaining levers were the
  costliest). The relief check now judges mid-screen episodes by quality spent, and the simulator
  runs loop 2.
- Mid phone heat chatter of 0.15 per minute at a status boundary: the model's OS status has no
  hysteresis (real HALs do). Measure the real status bands on a phone before acting on it.
- P5's constants are assumptions: `thermalTimeConstantMs` (120 s), `thermalStepMs` (60 s),
  `thermalRecoverMs` (60 s), `thermalPaceMs` (10 min). Phase F measures each phone's time
  constant and how fast its heat readings respond; until then recovery after heat is slow by
  design (7 to 9 minutes in the model).
- **Resolved 2026-10-25 (R6):** gains are kept across launches in the device's profile and fade
  when not measured again. Was: gains learned per session only. Whether real gains are stable
  across sessions is still for phase F to show.
- In touched use most steps publish batched by the gesture hold and are not measured; whether
  real sessions give enough samples for P7 is unknown until phase F.

## Found in the 2026-10-29 consolidation (need Naveen's decision)

- **Resolved 2026-11-22 (Naveen Deletion Veto sign-off):** Retired `apps/gurudevi-mobile/modules/runtime-pressure`
  (old governor's native module) so it no longer autolinks or registers duplicate memory-trim and thermal listeners.
  Verified with `pnpm verger:check` (`ALL_PASS=1`) and mobile `tsc` (0 broken references).
- **Resolved 2026-11-22 (Naveen Deletion Veto sign-off):** Retired `apps/gurudevi-mobile/src/boot/runtimePressureRecovery.ts`,
  `runtimeGovernorTelemetry.ts`, and their two architecture unit tests alongside `modules/runtime-pressure`.
- **Resolved 2026-11-22:** Verified the Expo Modules API 2.0 Android binding in this checkout against
  `expo-modules-core@58.0.30` / `expo-modules-v2-gradle-plugin:0.2.7` / Gradle 9.4.1:
  `pnpm verger:android-jvm` passed 42/42 (WSL Linux, API 36 `android.jar`) and
  `.\gradlew.bat :repo-verger-android:testDebugUnitTest` passed 48 executed / 49 total (0 failures, 0 errors;
  7/7 in `VergerModuleBindingTest`, 1 OS-gated skip in `ThreadCpuSamplerTest` on Windows without `/proc`).
  Does not replace a rebuilt physical-device client run.
- Uncommitted startup/splash edits in the `verger-android-v2` worktree (EntryShell,
  EntryStartupBoundary, SessionRouteGate, EntryLoadingSurface) are not verger work and were not
  brought in.

## Found on 2026-12-30

- **Resolved 2026-12-30:** on a clean install `pnpm verger:check` ended `ALL_PASS=0`: the UI, mobile
  and web suites never started, because `jsdom` was in no manifest. Now declared where it is used;
  cause and history in `docs/architecture/dependencies.md`, "Tests". A gate result from a machine
  with an old `node_modules` does not prove the lockfile: check on a clean install.
- **Open, needs Naveen's machine:** a clean checkout cannot build the mobile Android app. 26 files it
  needs are hidden by `.gitignore` and are in no commit, branch, tag or pull request on GitHub (full
  history searched 2027-01-02): the config plugins `withAndroidDebugTrustAnchors`,
  `withProfileableBuild`, `withGradleWrapperVersion` and `withSubprojectsBuildConfig`;
  `react-native.config.js`; `assets/splash-poster-line-draw-transparent.png`; 17 mascot images; two
  Tutii dance assets; and `assets/design-preview/garden-path.jpg`. All but the first are listed in
  `.easignore`. Originals were in `C:/x` on 2026-10-27, and copies in the WSL folder
  `/home/nsk/projects/verger-v2-verification-20261027/client`
  ([record](../2026-10-27-android-modules-v2-implementation.md), "Complete client staging"). Fix:
  `git add -f` them there.
- **Verified 2026-12-30:** the Expo binding compiles against `expo-modules-core@59.0.5` (Gradle 9.4.1)
  and `:repo-verger-android:testDebugUnitTest` passed 52/52, 7 of them on the binding. Built in a
  throwaway copy with stand-ins for the missing files above; not run on a phone.
- **Open:** Flutter is measured, not governed ([everywhere.md](../everywhere.md), "Flutter"). Not
  proven on a phone: that the readings arrive, the thread names, the cost of measuring.

## Unexplained

- **2026-10-28 baseline:** `pnpm verger:check` ended `ALL_PASS=0`: the Vitest
  `src/sim/plant.test.ts` test `is deterministic for a seed, and the seed matters` exceeded
  its 5,000 ms timeout; 303 of 304 verger-core tests passed. All later gate suites passed.
  The machine reported 100% CPU during the run and the test executes four full heat-soak
  simulations. The timeout does not establish a determinism failure or prove CPU contention
  was its sole cause. Preserve both assertions and investigate execution cost and repeatability
  before treating the baseline as green.

- **Resolved 2026-10-25:** the ladder's mutation checks relied on random search to find the broken ladders and occasionally missed; each now pins the sequence that exposes it (commit 2802d75). Was: **one failed run of `packages/core/src/verger` on 2026-10-24** (1 failed of 96), not kept. Every
  run since passed, including 3000 cases per property. If it recurs: keep the full output (the
  fast-check seed and counterexample), pin it, fix it. Never re-run until green.

- **Resolved 2026-10-25:** the ladder model test's coverage check ("every rung was reached")
  failed once because random search never reached rung 2 (output kept in the session's
  scratchpad: `gate-ladder-fail.log`). The invariants held; only coverage missed. A pinned
  example now climbs through rungs 1, 2 and 3 (verified alone with `numRuns: 2`). Rung 0, 4,
  recovery and the fault kinds are reached by every run so far; pin them too if one ever misses.

## Known gaps, by design or deferred

- **Resolved 2026-10-25 (R8):** the recovery ladder review items. Relapses now decay
  (`relapseDecayClean`, 20 clean sessions at rung 0 forgive one); the native module is looked up
  on first use, never at import (a kill-switched launch touches no native code); the kill switch is
  read live (`killed` on `VergerRoot` and `VergerBrowser`, checked on each return to the
  foreground). A `stopped` marker skipping the exit check is kept, by design: `stopped` means verger
  shut its native side down cleanly, so a later crash is code verger no longer runs, and charging it
  to verger would step healthy devices down the ladder.
- **Resolved 2026-10-25 (R9):** the ADPF CPU boost is never asked for with the frames sensor off (the reducer, and the native side refuses it too), since its session acts on reported frame work. Was: the boost got no frame reports when the frames sensor was off. Refined with R10: it waits for the first frame report instead of reading the switch, so a deaf sensor acts like a silent one.
- **Resolved 2026-10-26 (R12):** the web has a visual-detail setting (Settings, "Visual Detail"); the retention job's metered flag is verger's reading (it read a field expo-network does not have, so it was always false).
- **Resolved 2026-10-26 (R11):** Android CPU headroom feeds contention by R10's rule, and this app's bytes feed the day's data ledger. Open: the daily allowance (`dataAllowanceBytes`) is Naveen's chair; until set, the budget is `unknown`. The busy line (`cpuHeadroomBusyPercent` 10) waits for phone recordings. GPU headroom deliberately not read (per-frame GPU time already attributes GPU stress).
- **Resolved 2026-10-25 (R10):** Compute Pressure on the web feeds contention. Known limit: it is Chromium only, and a held state is never re-reported, so it only lowers the long-task bar; on a phone browser without it nothing changes.
- Web: no battery saver and no metered flag exist in browsers; Battery Status and Network
  Information are Chromium-only; device class is `unknown` where memory is hidden.
- Web has no fidelity setting yet (verger reads `auto`).
- Captive portals now read as offline on mobile (NetInfo `isInternetReachable` false), where the
  old status read only `isConnected`. Intended; watch for complaints.
- Retention scheduler metrics (`collectDeviceContextForMetrics`) still read expo-network's
  metered flag: metrics only, no decision.

## Pre-existing, not verger's (do not fix inside a verger phase)

- `packages/core` forms adapters: 20 type errors (a separate task card exists).
- ui suite: 1 failing test in 2 files; mobile: 20 in 8 files (for example an `expo-image` module
  that does not resolve in the test environment); web: about 30; type errors ui 88, mobile 38,
  web 1. Compare against a stashed baseline before claiming a regression.
- oxlint errors in `useFloorSlideshow.ts`, `ExternalLinkContext.tsx`, `retention-scheduler.ts`
  predate verger's changes.
