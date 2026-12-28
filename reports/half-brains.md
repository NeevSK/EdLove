# Temporal Half-Brain Audit

- **Generated:** 2026-12-28T10:40:42.284Z
- **Files scanned (HEAD):** 2979
- **Stubs detected:** 12
- **Workbench files:** 27
- **Compare ref:** refs/remotes/origin/claude/project-thread-g4vy3a
- **Clusters found:** 140
- **History window:** 2026-09-08 → HEAD (279 commits)
- **Deleted files missing from HEAD:** 614
- **Deleted files migrated/renamed:** 266

## Summary by Kind

| Kind | Count |
| :--- | ---: |
| `WORKBENCH_SHADOW` | 8 |
| `STUB_VS_BRANCH_IMPL` | 3 |
| `DUPLICATE_NAME_ACROSS_ROOTS` | 128 |
| `CAPABILITY_OVERLAP` | 1 |

## STUB_VS_BRANCH_IMPL (3)

### `community` (score: 1, severity: high)
HEAD stub is older than compare-ref implementation (route:community)

- `2026-11-06` (`308aa4f3`) **stub** — `apps/gurudevi-mobile/app/(tabs)/community/index.tsx`
- `2026-11-12` (`e415971b`) **branch-only** — `apps/gurudevi-mobile/app/(tabs)/community/feed.tsx`
- `2026-11-12` (`e415971b`) **branch-only** — `apps/gurudevi-mobile/app/(tabs)/community/groups.tsx`
- `2026-11-15` (`30a9f943`) **branch-only** — `apps/gurudevi-mobile/src/components/rooms/community/CommunityRoom.tsx`

### `library` (score: 1, severity: high)
HEAD stub is older than compare-ref implementation (tokens:library)

- `2026-11-06` (`308aa4f3`) **stub** — `apps/gurudevi-mobile/app/(tabs)/library/index.tsx`
- `2026-11-12` (`b91155c2`) **branch-only** — `apps/gurudevi-mobile/app/(tabs)/library/item/[id].tsx`
- `2026-11-12` (`b91155c2`) **branch-only** — `apps/gurudevi-mobile/src/components/rooms/library/LibraryItem.tsx`
- `2026-11-14` (`81ed174b`) **branch-only** — `apps/gurudevi-mobile/src/components/rooms/library/LibraryRoom.tsx`

### `profile` (score: 1, severity: high)
HEAD stub is older than compare-ref implementation (route:profile)

- `2026-11-06` (`308aa4f3`) **stub** — `apps/gurudevi-mobile/app/(tabs)/profile/index.tsx`
- `2026-11-14` (`81ed174b`) **branch-only** — `apps/gurudevi-mobile/src/components/rooms/profile/ProfileRoom.tsx`

## WORKBENCH_SHADOW (8)

### `CircadianClockDial.tsx` (score: 1, severity: warn)
Workbench draft shares basename with 1 live file(s)

- `2026-11-06` (`308aa4f3`) **live** — `packages/ui/src/components/web/Time/CircadianClockDial.tsx`
- `2026-11-13` (`7da13272`) **workbench** — `apps/gurudevi-web/app/(sanctuary)/components/workbench/CircadianClockDial.tsx`

### `Date.tsx` (score: 1, severity: warn)
Workbench draft shares basename with 2 live file(s)

- `2026-11-06` (`308aa4f3`) **live** — `packages/ui/src/components/native/Time/Date.tsx`
- `2026-11-06` (`308aa4f3`) **live** — `packages/ui/src/components/web/Time/Date.tsx`
- `2026-11-13` (`7da13272`) **workbench** — `apps/gurudevi-web/app/(sanctuary)/components/workbench/Date.tsx`

### `DateTimeCombo.tsx` (score: 1, severity: warn)
Workbench draft shares basename with 2 live file(s)

- `2026-11-06` (`308aa4f3`) **live** — `packages/ui/src/components/native/Time/DateTimeCombo.tsx`
- `2026-11-06` (`308aa4f3`) **live** — `packages/ui/src/components/web/Time/DateTimeCombo.tsx`
- `2026-11-13` (`7da13272`) **workbench** — `apps/gurudevi-web/app/(sanctuary)/components/workbench/DateTimeCombo.tsx`

### `QuickAccessRail.tsx` (score: 1, severity: warn)
Workbench draft shares basename with 1 live file(s)

- `2026-11-13` (`7da13272`) **live** — `apps/gurudevi-web/app/(sanctuary)/components/QuickAccessRail.tsx`
- `2026-11-13` (`7da13272`) **workbench** — `apps/gurudevi-web/app/(sanctuary)/components/workbench/QuickAccessRail.tsx`

### `TaskStrip.tsx` (score: 1, severity: warn)
Workbench draft shares basename with 1 live file(s)

- `2026-11-13` (`7da13272`) **live** — `apps/gurudevi-web/app/(sanctuary)/components/TaskStrip.tsx`
- `2026-11-13` (`7da13272`) **workbench** — `apps/gurudevi-web/app/(sanctuary)/components/workbench/TaskStrip.tsx`

### `Time.tsx` (score: 1, severity: warn)
Workbench draft shares basename with 2 live file(s)

- `2026-11-06` (`308aa4f3`) **live** — `packages/ui/src/components/native/Time/Time.tsx`
- `2026-11-06` (`308aa4f3`) **live** — `packages/ui/src/components/web/Time/Time.tsx`
- `2026-11-13` (`7da13272`) **workbench** — `apps/gurudevi-web/app/(sanctuary)/components/workbench/Time.tsx`

### `WorkspaceRouteTabs.tsx` (score: 1, severity: warn)
Workbench draft shares basename with 1 live file(s)

- `2026-11-13` (`7da13272`) **workbench** — `apps/gurudevi-web/app/(sanctuary)/components/workbench/WorkspaceRouteTabs.tsx`
- `2026-11-13` (`6f8d3a8c`) **live** — `apps/gurudevi-web/app/(sanctuary)/components/WorkspaceRouteTabs.tsx`

### `quick-access-rail.module.css` (score: 1, severity: warn)
Workbench draft shares basename with 1 live file(s)

- `2026-10-20` (`b901da05`) **workbench** — `apps/gurudevi-web/app/(sanctuary)/components/workbench/quick-access-rail.module.css`
- `2026-11-06` (`6283a037`) **live** — `apps/gurudevi-web/app/(sanctuary)/components/quick-access-rail.module.css`

## CAPABILITY_OVERLAP (1)

### `DocumentReaderDesk <-> VideoPlayerDesk` (score: 0.83, severity: warn)
Shared I/O signals (orpc:library.engage, orpc:library.getResource, port:@repo/core/api/library, port:@repo/core/api/orpcClient, port:@repo/core/api/sandboxDataset)

- `2026-11-13` (`7da13272`) **live** — `apps/gurudevi-web/app/(sanctuary)/library/video/[videoId]/VideoPlayerDesk.tsx`
- `2026-11-24` (`e2d29f04`) **live** — `apps/gurudevi-web/app/(sanctuary)/library/reader/[bookId]/DocumentReaderDesk.tsx`

## DUPLICATE_NAME_ACROSS_ROOTS (128)

### `ThemeProvider` (score: 1, severity: info)
Same component/module name in 2 distinct source roots

- `2026-10-15` (`190614ac`) **live** — `apps/edlove-web/app/components/ThemeProvider.tsx`
- `2026-11-12` (`c58a8a4d`) **live** — `packages/ui/src/context/ThemeProvider.tsx`

### `sitemap` (score: 1, severity: info)
Same component/module name in 2 distinct source roots

- `2026-10-15` (`190614ac`) **live** — `apps/edlove-web/app/sitemap.ts`
- `2026-11-12` (`6dc87181`) **live** — `apps/gurudevi-public/src/lib/sitemap.ts`

### `editorial` (score: 1, severity: info)
Same component/module name in 2 distinct source roots

- `2026-10-15` (`190614ac`) **live** — `apps/edlove-web/lib/editorial.ts`
- `2026-11-24` (`e2d29f04`) **live** — `apps/gurudevi-web/spa/routes/_app/workspace/editorial.tsx`

### `api` (score: 1, severity: info)
Same component/module name in 3 distinct source roots

- `unknown` (`-`) **live** — `packages/admin/src/document-workflow/api.ts`
- `unknown` (`-`) **live** — `packages/ai/src/api.ts`
- `2026-10-17` (`225d277d`) **live** — `apps/edlove-web/src/lib/api.ts`
- `2026-11-12` (`6a6e68fd`) **live** — `packages/admin/src/analytics/api.ts`
- `2026-11-18` (`a38369d4`) **live** — `packages/admin/src/api.ts`

### `site` (score: 1, severity: info)
Same component/module name in 3 distinct source roots

- `2026-11-12` (`6dc87181`) **live** — `apps/gurudevi-public/src/site.ts`
- `2026-11-13` (`7da13272`) **live** — `packages/core/src/site.ts`
- `2026-11-22` (`1edb08a0`) **live** — `apps/edlove-web/src/lib/site.ts`

### `feed.xml` (score: 1, severity: info)
Same component/module name in 2 distinct source roots

- `2026-10-17` (`225d277d`) **live** — `apps/edlove-web/src/pages/feed.xml.ts`
- `2026-10-17` (`225d277d`) **live** — `apps/edlove-web/src/pages/journal/feed.xml.ts`
- `2026-11-12` (`6dc87181`) **live** — `apps/gurudevi-public/src/pages/journal/feed.xml.ts`

### `knowledge.json` (score: 1, severity: info)
Same component/module name in 2 distinct source roots

- `2026-10-17` (`225d277d`) **live** — `apps/edlove-web/src/pages/knowledge.json.ts`
- `2026-11-12` (`6dc87181`) **live** — `apps/gurudevi-public/src/pages/knowledge.json.ts`

### `llms-full.txt` (score: 1, severity: info)
Same component/module name in 2 distinct source roots

- `2026-11-12` (`6dc87181`) **live** — `apps/gurudevi-public/src/pages/llms-full.txt.ts`
- `2026-11-22` (`1edb08a0`) **live** — `apps/edlove-web/src/pages/llms-full.txt.ts`

### `llms.txt` (score: 1, severity: info)
Same component/module name in 2 distinct source roots

- `2026-11-12` (`6dc87181`) **live** — `apps/gurudevi-public/src/pages/llms.txt.ts`
- `2026-11-22` (`1edb08a0`) **live** — `apps/edlove-web/src/pages/llms.txt.ts`

### `robots.txt` (score: 1, severity: info)
Same component/module name in 2 distinct source roots

- `2026-11-13` (`7da13272`) **live** — `apps/gurudevi-public/src/pages/robots.txt.ts`
- `2026-11-24` (`e2d29f04`) **live** — `apps/edlove-web/src/pages/robots.txt.ts`

### `notifications` (score: 1, severity: info)
Same component/module name in 4 distinct source roots

- `unknown` (`-`) **live** — `apps/gurudevi-mobile/app/(tabs)/notifications.tsx`
- `unknown` (`-`) **live** — `packages/core/src/types/notifications.ts`
- `2026-10-31` (`598c80c0`) **live** — `packages/ui/src/components/shared/notifications.ts`
- `2026-11-12` (`e3d89ea1`) **live** — `packages/core/src/effect/bindings/notifications.ts`
- `2026-11-24` (`e2d29f04`) **live** — `apps/gurudevi-web/spa/routes/_app/notifications.tsx`

### `settings` (score: 1, severity: info)
Same component/module name in 2 distinct source roots

- `unknown` (`-`) **live** — `apps/gurudevi-mobile/app/(tabs)/settings.tsx`
- `2026-11-24` (`e2d29f04`) **live** — `apps/gurudevi-web/spa/routes/_app/settings.tsx`

### `atlas` (score: 1, severity: info)
Same component/module name in 2 distinct source roots

- `2026-10-17` (`225d277d`) **live** — `apps/gurudevi-mobile/app/(tabs)/workspace/atlas.tsx`
- `2026-10-17` (`225d277d`) **live** — `apps/gurudevi-mobile/app/atlas.tsx`
- `2026-11-12` (`e95f9e1c`) **live** — `apps/gurudevi-web/spa/routes/_app/workspace/atlas.tsx`
- `2026-11-24` (`e2d29f04`) **live** — `apps/gurudevi-web/spa/routes/_app/atlas.tsx`

### `events` (score: 1, severity: info)
Same component/module name in 2 distinct source roots

- `2026-11-13` (`6f8d3a8c`) **live** — `apps/gurudevi-mobile/app/(tabs)/workspace/events.tsx`
- `2026-11-24` (`e2d29f04`) **live** — `apps/gurudevi-web/spa/routes/_app/workspace/events.tsx`

### `inventory` (score: 1, severity: info)
Same component/module name in 2 distinct source roots

- `2026-10-17` (`27608dca`) **live** — `packages/core/src/api/inventory.ts`
- `2026-11-10` (`a9d1dc60`) **live** — `apps/gurudevi-mobile/app/(tabs)/workspace/inventory.tsx`

### `account-recovery` (score: 1, severity: info)
Same component/module name in 2 distinct source roots

- `2026-11-13` (`6f8d3a8c`) **live** — `apps/gurudevi-mobile/app/account-recovery.tsx`
- `2026-11-24` (`e2d29f04`) **live** — `apps/gurudevi-web/spa/routes/_account/account-recovery.tsx`

### `auth` (score: 1, severity: info)
Same component/module name in 2 distinct source roots

- `2026-11-12` (`334cd970`) **live** — `packages/core/src/api/auth.ts`
- `2026-11-12` (`c58a8a4d`) **live** — `packages/core/src/auth.ts`
- `2026-11-12` (`e3d89ea1`) **live** — `packages/core/src/effect/bindings/auth.ts`
- `2026-11-13` (`6f8d3a8c`) **live** — `apps/gurudevi-mobile/app/auth.tsx`

### `callback` (score: 1, severity: info)
Same component/module name in 2 distinct source roots

- `2026-11-13` (`6f8d3a8c`) **live** — `apps/gurudevi-mobile/app/auth/callback.tsx`
- `2026-11-13` (`7da13272`) **live** — `apps/gurudevi-web/spa/routes/_account/auth/callback.tsx`

### `icon-lab` (score: 1, severity: info)
Same component/module name in 2 distinct source roots

- `unknown` (`-`) **live** — `apps/gurudevi-mobile/app/icon-lab.tsx`
- `2026-11-24` (`e2d29f04`) **live** — `apps/gurudevi-web/spa/routes/_app/icon-lab.tsx`

### `onboarding` (score: 1, severity: info)
Same component/module name in 4 distinct source roots

- `2026-11-06` (`308aa4f3`) **live** — `packages/community/src/onboarding.ts`
- `2026-11-12` (`4fa9a682`) **live** — `packages/core/src/api/onboarding.ts`
- `2026-11-12` (`4fa9a682`) **live** — `packages/core/src/logic/domains/profile/onboarding.ts`
- `2026-11-24` (`e2d29f04`) **live** — `apps/gurudevi-web/spa/routes/_account/onboarding.tsx`
- `2026-11-25` (`57b7f128`) **live** — `apps/gurudevi-mobile/app/onboarding.tsx`

### `verger-lab` (score: 1, severity: info)
Same component/module name in 2 distinct source roots

- `2026-10-27` (`9f37c05a`) **live** — `apps/gurudevi-mobile/app/verger-lab.tsx`
- `2026-11-24` (`e2d29f04`) **live** — `apps/gurudevi-web/spa/routes/_dev/verger-lab.tsx`

### `welcome` (score: 1, severity: info)
Same component/module name in 2 distinct source roots

- `2026-11-24` (`e2d29f04`) **live** — `apps/gurudevi-web/spa/routes/welcome.tsx`
- `2026-11-25` (`57b7f128`) **live** — `apps/gurudevi-mobile/app/welcome.tsx`

### `PreferredNameEntry` (score: 1, severity: info)
Same component/module name in 2 distinct source roots

- `2026-11-06` (`308aa4f3`) **live** — `apps/gurudevi-mobile/src/components/PreferredNameEntry.tsx`
- `2026-11-13` (`7da13272`) **live** — `apps/gurudevi-web/app/(sanctuary)/components/PreferredNameEntry.tsx`

### `RoleCardGrid` (score: 1, severity: info)
Same component/module name in 2 distinct source roots

- `2026-11-06` (`308aa4f3`) **live** — `apps/gurudevi-mobile/src/components/RoleCardGrid.tsx`
- `2026-11-13` (`7da13272`) **live** — `apps/gurudevi-web/app/(sanctuary)/components/RoleCardGrid.tsx`

### `SyncStatusIndicator` (score: 1, severity: info)
Same component/module name in 2 distinct source roots

- `unknown` (`-`) **live** — `apps/gurudevi-mobile/src/components/SyncStatusIndicator.tsx`
- `2026-11-12` (`c58a8a4d`) **live** — `packages/ui/src/components/SyncStatusIndicator.tsx`

### `StepBasicInfo` (score: 1, severity: info)
Same component/module name in 2 distinct source roots

- `2026-11-06` (`308aa4f3`) **live** — `apps/gurudevi-mobile/src/components/school/StepBasicInfo.tsx`
- `2026-11-06` (`308aa4f3`) **live** — `packages/admin/src/components/school/StepBasicInfo.tsx`

### `StepDemographics` (score: 1, severity: info)
Same component/module name in 2 distinct source roots

- `2026-11-06` (`308aa4f3`) **live** — `apps/gurudevi-mobile/src/components/school/StepDemographics.tsx`
- `2026-11-06` (`308aa4f3`) **live** — `packages/admin/src/components/school/StepDemographics.tsx`

### `StepHierarchy` (score: 1, severity: info)
Same component/module name in 2 distinct source roots

- `2026-11-06` (`308aa4f3`) **live** — `apps/gurudevi-mobile/src/components/school/StepHierarchy.tsx`
- `2026-11-06` (`308aa4f3`) **live** — `packages/admin/src/components/school/StepHierarchy.tsx`

### `StepLocation` (score: 1, severity: info)
Same component/module name in 2 distinct source roots

- `2026-11-06` (`308aa4f3`) **live** — `apps/gurudevi-mobile/src/components/school/StepLocation.tsx`
- `2026-11-06` (`308aa4f3`) **live** — `packages/admin/src/components/school/StepLocation.tsx`

### `SelfFloor` (score: 1, severity: info)
Same component/module name in 2 distinct source roots

- `2026-11-11` (`30e03044`) **live** — `apps/gurudevi-mobile/src/components/self/SelfFloor.tsx`
- `2026-11-24` (`e2d29f04`) **live** — `apps/gurudevi-web/app/(sanctuary)/self/SelfFloor.tsx`

## History: MISSING_FROM_HEAD / STUBBED_IN_HEAD (614)

- `2026-11-22` (`621dea24`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/src/boot/runtimeGovernorTelemetry.ts` _(chore(deps): upgrade expo 58 matrix, sacred native pins (skia 3.11.0), async-storage 3.1.1, i18next 27, supabase 3.2 & radar tooling)_
- `2026-11-22` (`621dea24`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/src/boot/runtimePressureRecovery.ts` _(chore(deps): upgrade expo 58 matrix, sacred native pins (skia 3.11.0), async-storage 3.1.1, i18next 27, supabase 3.2 & radar tooling)_
- `2026-11-13` (`7da13272`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/(sanctuary)/architecture/actions.ts` _(web: remove Next; one Vite app with typed routes and a v1 home for its server work)_
- `2026-11-13` (`85c0fe1e`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/(sanctuary)/components/RoleLensSwitcher.tsx` _(Every capacity has its own Workspace floor, from one catalog in core)_
- `2026-11-13` (`7da13272`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/(sanctuary)/workspace/WorkspaceState.tsx` _(web: remove Next; one Vite app with typed routes and a v1 home for its server work)_
- `2026-11-13` (`7da13272`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/lib/sanctuary/authorizedEntry.ts` _(web: remove Next; one Vite app with typed routes and a v1 home for its server work)_
- `2026-11-13` (`85c0fe1e`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/lib/sanctuary/capacityAccess.ts` _(Every capacity has its own Workspace floor, from one catalog in core)_
- `2026-11-13` (`7da13272`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/lib/sanctuary/sessionSecurity.adapter.ts` _(web: remove Next; one Vite app with typed routes and a v1 home for its server work)_
- `2026-11-13` (`7da13272`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/proxy.ts` _(web: remove Next; one Vite app with typed routes and a v1 home for its server work)_
- `2026-11-13` (`7da13272`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/spa/next/image.tsx` _(web: remove Next; one Vite app with typed routes and a v1 home for its server work)_
- `2026-11-13` (`85c0fe1e`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/spa/surface/audience.tsx` _(Every capacity has its own Workspace floor, from one catalog in core)_
- `2026-11-13` (`6a8274c4`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/spa/surface/CapacityGate.tsx` _(Explore is for four roles; .lk emails; security headers in the client builds)_
- `2026-11-13` (`664e641a`) **MISSING_FROM_HEAD** — `packages/core/src/lib/mediaUploadPolicy.ts` _(feat(files): one file policy for every picker, input and upload)_
- `2026-11-12` (`6dc87181`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/(marketing)/(editorial)/journal/[slug]/page.tsx` _(feat(web): the public site lives in Astro; shared web foundation in @repo/ui and @repo/core)_
- `2026-11-12` (`6dc87181`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/(marketing)/(editorial)/journal/page.tsx` _(feat(web): the public site lives in Astro; shared web foundation in @repo/ui and @repo/core)_
- `2026-11-12` (`6dc87181`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/(marketing)/(info)/faq/page.tsx` _(feat(web): the public site lives in Astro; shared web foundation in @repo/ui and @repo/core)_
- `2026-11-12` (`6dc87181`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/(marketing)/(info)/status/page.tsx` _(feat(web): the public site lives in Astro; shared web foundation in @repo/ui and @repo/core)_
- `2026-11-12` (`6dc87181`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/(marketing)/(info)/thuthimal/page.tsx` _(feat(web): the public site lives in Astro; shared web foundation in @repo/ui and @repo/core)_
- `2026-11-12` (`6dc87181`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/(marketing)/(legal)/contact.ts` _(feat(web): the public site lives in Astro; shared web foundation in @repo/ui and @repo/core)_
- `2026-11-12` (`6dc87181`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/(marketing)/about/page.tsx` _(feat(web): the public site lives in Astro; shared web foundation in @repo/ui and @repo/core)_
- `2026-11-12` (`6dc87181`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/(marketing)/intro/page.tsx` _(feat(web): the public site lives in Astro; shared web foundation in @repo/ui and @repo/core)_
- `2026-11-12` (`6dc87181`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/(marketing)/MarketingClient.tsx` _(feat(web): the public site lives in Astro; shared web foundation in @repo/ui and @repo/core)_
- `2026-11-12` (`6dc87181`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/(marketing)/MarketingFooter.tsx` _(feat(web): the public site lives in Astro; shared web foundation in @repo/ui and @repo/core)_
- `2026-11-12` (`6dc87181`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/(marketing)/MarketingHeader.tsx` _(feat(web): the public site lives in Astro; shared web foundation in @repo/ui and @repo/core)_
- `2026-11-12` (`6dc87181`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/(marketing)/RoadmapSection.tsx` _(feat(web): the public site lives in Astro; shared web foundation in @repo/ui and @repo/core)_
- `2026-11-12` (`6dc87181`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/seo.ts` _(feat(web): the public site lives in Astro; shared web foundation in @repo/ui and @repo/core)_
- `2026-11-12` (`6dc87181`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/si/[section]/page.tsx` _(feat(web): the public site lives in Astro; shared web foundation in @repo/ui and @repo/core)_
- `2026-11-12` (`6dc87181`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/si/page.tsx` _(feat(web): the public site lives in Astro; shared web foundation in @repo/ui and @repo/core)_
- `2026-11-12` (`6dc87181`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/ta/[section]/page.tsx` _(feat(web): the public site lives in Astro; shared web foundation in @repo/ui and @repo/core)_
- `2026-11-12` (`6dc87181`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/ta/page.tsx` _(feat(web): the public site lives in Astro; shared web foundation in @repo/ui and @repo/core)_
- `2026-11-12` (`21cf9892`) **MISSING_FROM_HEAD** — `packages/core/src/flows/pjc.ts` _(refactor(core): retire 28 pass-through barrels (same public surface), name adapter React bindings *.react.ts)_
- `2026-11-12` (`21cf9892`) **MISSING_FROM_HEAD** — `packages/core/src/logic/forms/dynamic-loader.ts` _(refactor(core): retire 28 pass-through barrels (same public surface), name adapter React bindings *.react.ts)_
- `2026-11-12` (`21cf9892`) **MISSING_FROM_HEAD** — `packages/core/src/logic/forms/form-engine.ts` _(refactor(core): retire 28 pass-through barrels (same public surface), name adapter React bindings *.react.ts)_
- `2026-11-12` (`21cf9892`) **MISSING_FROM_HEAD** — `packages/core/src/logic/utils/uuid.ts` _(refactor(core): retire 28 pass-through barrels (same public surface), name adapter React bindings *.react.ts)_
- `2026-11-12` (`6a6e68fd`) **MISSING_FROM_HEAD** — `packages/library/src/constants/categories.ts` _(refactor: one owner per contract for analytics, audit, sync, storage; wire the admin analytics screen to its real API)_
- `2026-11-12` (`6a6e68fd`) **MISSING_FROM_HEAD** — `packages/schema/input.ts` _(refactor: one owner per contract for analytics, audit, sync, storage; wire the admin analytics screen to its real API)_
- `2026-11-12` (`6a6e68fd`) **MISSING_FROM_HEAD** — `packages/schema/models.ts` _(refactor: one owner per contract for analytics, audit, sync, storage; wire the admin analytics screen to its real API)_
- `2026-11-11` (`bf002e8b`) **MISSING_FROM_HEAD** — `packages/analytics/src/types/AnalyticsTypes.js` _(refactor: core owns the analytics and graphics contracts; drop analytics' committed build output)_
- `2026-11-11` (`bf002e8b`) **MISSING_FROM_HEAD** — `packages/analytics/src/types/GradingTypes.js` _(refactor: core owns the analytics and graphics contracts; drop analytics' committed build output)_
- `2026-11-11` (`bf002e8b`) **MISSING_FROM_HEAD** — `packages/analytics/src/types/GradingTypes.ts` _(refactor: core owns the analytics and graphics contracts; drop analytics' committed build output)_
- `2026-11-11` (`f387e054`) **MISSING_FROM_HEAD** — `packages/core/src/api/handlers/admin.ts` _(refactor(core)!: retire pre-v1 API handlers; Hono 5 across the whole tree)_
- `2026-11-11` (`f387e054`) **MISSING_FROM_HEAD** — `packages/core/src/api/handlers/sync.ts` _(refactor(core)!: retire pre-v1 API handlers; Hono 5 across the whole tree)_
- `2026-11-11` (`f387e054`) **MISSING_FROM_HEAD** — `packages/core/src/api/serverAdapter.ts` _(refactor(core)!: retire pre-v1 API handlers; Hono 5 across the whole tree)_
- `2026-11-11` (`4b147dad`) **MISSING_FROM_HEAD** — `packages/core/src/logic/ports/growth.tags.ts` _(refactor(core): settle Tier 0 and Tier 1 bottom-up)_
- `2026-11-11` (`4b147dad`) **MISSING_FROM_HEAD** — `packages/core/src/types/AcademicLifecycle.ts` _(refactor(core): settle Tier 0 and Tier 1 bottom-up)_
- `2026-11-11` (`4b147dad`) **MISSING_FROM_HEAD** — `packages/core/src/types/GradeDomain.ts` _(refactor(core): settle Tier 0 and Tier 1 bottom-up)_
- `2026-11-11` (`bf002e8b`) **MISSING_FROM_HEAD** — `packages/graphics/src/types/PerspectiveRenderer.ts` _(refactor: core owns the analytics and graphics contracts; drop analytics' committed build output)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/(modal)/app-settings.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/(modal)/create-group.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/(modal)/create-post.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/(tabs)/community/direct-messages.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/(tabs)/community/direct-messages/[conversationId].tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/(tabs)/community/groups/[groupId].tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/(tabs)/library/document-scanner.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/(tabs)/library/document/[resourceId].tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/(tabs)/library/resource/[resourceId].tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/(tabs)/library/tools/cloud-export.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/(tabs)/library/tools/pdf-editor.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/(tabs)/profile/mute-hub.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/(tabs)/profile/privacy-ledger.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/(tabs)/self/ai-assistant.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/(tabs)/workspace/admin.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/(tabs)/workspace/classroom/index.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/(tabs)/workspace/classroom/reflect.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/(tabs)/workspace/classroom/student/[classroomId].tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/(tabs)/workspace/founder/[schoolId].tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/(tabs)/workspace/grade-head.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/(tabs)/workspace/guardian/[studentId].tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/(tabs)/workspace/guardian/bridge.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/(tabs)/workspace/guardian/students.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/(tabs)/workspace/section-head.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/durable-agents.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/qr.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/school-creation.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/app/thuthimal-claim.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/jest-native-setup.js` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/jest-setup.ts` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/src/entry/AuthenticatedSyncService.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/src/entry/GuestLeaseBoundary.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/src/features/scanner/OCRScannerBridge.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/src/lib/deepLinks/installReferrerBridge.ts` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/src/lib/inngestEvents.ts` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/src/navigation/registries/profileRegistry.ts` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/src/routes/AIAssistantRouteContent.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/src/screens/community/AnnouncementsScreen.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/src/screens/DocumentScannerScreen.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/src/screens/DurableAgentsScreen.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/src/screens/InvitationWelcomeScreen.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/src/screens/profile/FullProfileScreen.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/src/screens/QRHandlerScreen.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/src/screens/SchoolCreationScreen.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`308aa4f3`) **MISSING_FROM_HEAD** — `apps/gurudevi-mobile/src/screens/ThuthimalClaimScreen.tsx` _(feat(mobile): Arrive journey on the v1 API)_
- `2026-11-06` (`6283a037`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/(sanctuary)/agent-lab/assistant/AIAssistantFloor.tsx` _(chore: checkpoint current integration WIP)_
- `2026-11-06` (`6283a037`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/(sanctuary)/agent-lab/assistant/page.tsx` _(chore: checkpoint current integration WIP)_
- `2026-11-06` (`6283a037`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/(sanctuary)/components/explore-museum-modal.module.css` _(chore: checkpoint current integration WIP)_
- `2026-11-06` (`6283a037`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/(sanctuary)/components/ExploreMuseumModal.tsx` _(chore: checkpoint current integration WIP)_
- `2026-11-06` (`6283a037`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/(sanctuary)/components/language-toggle.module.css` _(chore: checkpoint current integration WIP)_
- `2026-11-06` (`6283a037`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/(sanctuary)/components/LanguageToggle.tsx` _(chore: checkpoint current integration WIP)_
- `2026-11-06` (`6283a037`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/(sanctuary)/components/theme-toggle.module.css` _(chore: checkpoint current integration WIP)_
- `2026-11-06` (`6283a037`) **MISSING_FROM_HEAD** — `apps/gurudevi-web/app/(sanctuary)/components/workbench/TemporalHorizon.tsx` _(chore: checkpoint current integration WIP)_

