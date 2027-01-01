# Repeats: the same job under another name, and which one stays

Found by Neev's half-brain auditor (`scripts/audit-half-brains.mjs`), extended in this change to look at functions,
not only files:

```
node scripts/audit-half-brains.mjs            # on the current tree (FUNCTION_OVERLAP and FUNCTION_ALIAS included)
node scripts/audit-half-brains.mjs --no-functions   # the old file-level report only
```

How the new part works (`scripts/lib/half-brain-engine.mjs`, section 5, parsed with `oxc-parser` 0.165.1):

1. Every top-level function, every method of a top-level object (`libraryAPI = { ... }`) and every class method gets a
   **data signature**: the table operations it runs (`classrooms.select`), database functions (`rpc:claim_invite_code`),
   legacy oRPC procedures (`orpc:library.getResources`) and v1 capabilities (`cap:library.resources.list`).
2. Calls through layers are followed (up to 4 deep), including renamed imports
   (`import { libraryAPI as sanctuaryLibraryAPI }`), so a wrapper carries the signature of what it wraps.
3. Two functions in different places with closely matching signatures (Jaccard at least 0.6, with a shared write or two
   shared operations) are a **repeat** (`FUNCTION_OVERLAP`), grouped by the two places they live in.
   A wrapper that calls the other is not a repeat. Two differently named API doors (`xxxAPI`, `...Repository`,
   `...Service`, `...Manager`) onto one lower function are an **alias** (`FUNCTION_ALIAS`).
4. Operations that most functions reach through one shared helper (the signed-in identity lookup, `users.select`) are
   ambient and not compared.

Before the change the auditor found 0 same-job repeats on the line; now it finds 14 groups there and 54 just before the
pivot. A test copy of a classroom query under a new name is found (see 02); the unit tests are in
`scripts/lib/__tests__/half-brain-engine.test.mjs`.

What it cannot see yet: repeats that differ in the table they use (two tables for one thing, such as
`classrooms` and `personal_classrooms`), and repeats across the API boundary (a screen doing in the client what a v1
capability does on the server). Those come from the links graph (04).

## Proposed survivor for each repeat on the line

Nothing is deleted here. Deleting a file needs Neev's yes; the list of files to delete comes to Neev first.

None of these is a plain move. A screen that reads a table itself (rows 3, 5, 6, 8) could call the legacy
function beside it, but new imports of the frozen pre-v1 `@repo/core/api/*` are ratcheted
(`legacyCoreApiImports`), so that would go the wrong way: those screens move to v1 when the capability is built.
The rest need Neev's yes to delete (rows 1, 2) or a v1 capability first (rows 4, 7, 10). Until then the repeat
ratchet (`audit-half-brains --ratchet`, FUNCTION_OVERLAP 14) keeps their number from growing.

| # | Repeat | Who calls which | Proposal |
|---|---|---|---|
| 1 | `DocumentWorkflowEngine` (class, `admin/src/document-workflow/engine.ts`) and `documentWorkflowAPI` (`admin/src/document-workflow/api.ts`): 22 function pairs writing `document_workflows` and `document_versions` | The class is used by no file; `documentWorkflowAPI` by 3 | Keep `documentWorkflowAPI`; delete `engine.ts` (ask Neev). Documents have no v1 area yet: they belong under ops when built. |
| 2 | `attendanceAPI` and `attendanceAPI$` in one file (`core/src/api/attendance.ts`): 8 pairs on the same legacy attendance procedures | `attendanceAPI$` is used only inside that file; the two Effect guides in `apps/gurudevi-mobile/docs` mention it | Keep `attendanceAPI` until ops.attendance exists in v1; drop `attendanceAPI$` (ask Neev). |
| 3 | `DocumentListScreen` reads `document_workflows` itself, beside `documentWorkflowAPI` | screen side door | Screen calls `documentWorkflowAPI` (then v1). |
| 4 | `markUserPresenceSeen` (`community/src/api/presence.ts`) writes `users` beside `SupabaseIdentityAdapter` | presence hooks | Presence belongs to identity; move the write behind the adapter, then a v1 identity command. |
| 5 | `onboardingAPI` reads and marks `notifications` beside `SupabaseNotificationAdapter` | onboarding | Onboarding uses the notification adapter (platform notify when built). |
| 6 | `CurriculumPulse` (component) reads `curriculum_progress` beside `insightsAPI.listCurriculumProgress` | component side door | Component calls `insightsAPI`. |
| 7 | Device trust in three places: `deviceTrustAPI` in `core/src/api/deviceTrust.ts` (full: devices, sessions, audit, offline queue), a smaller `deviceTrustAPI` in `core/src/native/deviceTrust.ts` (trust and audit only, no offline queue), and `SupabaseDeviceSecurityAdapter`, which the device security port (`effect/bindings/deviceSecurity.ts`, used by `useScopedDeviceSecurity`) is bound to and which refuses every call ("not admitted by the v1 foundation") | the four adapters use the native one; the security screens' port gets the refusing one; the full one is reachable only as `api.deviceTrust` | Not a move: the copies behave differently, so one cannot re-export another without changing behaviour. This is a half-brain left by the pivot: the device and session screens worked before 6 Nov and now always fail. Survivor: a v1 security capability set (devices, sessions, audit) that the port binds to; then the native copy and the legacy one go (ask Neev). Passed to the API thread. |
| 8 | `useTeacherProfessionalHistory` (web `lib/sanctuary`) reads `teacher_professional_records` beside `studentsAPI.getHistoricalProfessionalRecords` | web hook side door | Web hook calls the core function; both move to `journey.record` in v1. |
| 9 | `structureAPI.listGrades` and analytics `Predictor` both read `grades` | different purposes (list vs model input) | Keep both for now; the model should read through `learning.grading` once it has a read for analysts. Low priority. |
| 10 | Four places check "is this my classroom" by reading `classrooms` (`ai/src/api/agents.ts` TimetableScheduler, `ai/src/hooks/useAIAgent.ts`, `core/src/lib/authorization.adapter.ts` `requireClassroomAccess`, `core/src/logic/agents/reliefAgent.adapter.ts`) | each its own | One rule: authority is decided on the server (Cedar, `learning.classrooms`); client copies go. This is the "Authority read from client stores" ratchet's job too. |
| 11 | `DocumentReaderDesk` and `VideoPlayerDesk` (web) both get a resource and record engagement | two screens | Fine as two screens; share one hook if they grow. Not a half-brain. |

### Found while building the v1 API (from the API thread, 1 Jan 2027)

| # | Repeat or half | Proposal |
|---|---|---|
| 12 | A teacher's private notebook (`teacher_notes`, kinds venting / reflection / note; `teacherInsights.createPrivateNote`, `listPrivateNotes`, `deletePrivateNote`) beside the personal journals (`fire_journal_entries`, `decision_journal`, thought records, the other journal tables) | One personal journal: `wellbeing.journal` (already named in `catalog.ts`) with the notebook's kinds as entry kinds, writer-only under Neev's rule on personal notes. No second journal API. Folding the tables together is a data move, so it is for Neev to approve. |
| 13 | `classroom_legacy_records`, `school_legacy_records` (`getClassroomLegacyHistory`, `getSchoolLegacyHistory`, `ClassroomLegacyTimeline`, `SchoolLegacyTimeline`) | Read-only halves: nothing writes them and no migration creates them. Either a history capability that writes them is designed, or the two timelines go (ask Neev). |
| 14 | `teacher_insight_events`: full copies of teachers' private notes and observations, written from the client by the old `teacherInsightsRepository`, readable by the whole school's staff | A privacy leak, not only a repeat. Migration 20270101250000 on PR #162 makes it writer-only (not applied). |
| 15 | Device trust (row 7) | v1 devices and sessions are built on PR #162 (`ba9f15c2`). Once it lands: bind the device security port to v1 and move the four callers of `native/deviceTrust.ts` to `devices.register`. Then both copies can go, with Neev's yes. |
| 16 | Staff presence and leave: device-only check-ins (`people/src/staff.ts`) beside inserts into `staff_attendance` (`admin/src/api/staff.ts`) that the live policy refuses, so neither worked end to end; `getStaffPresenceSummary` and `getTeacherCarousel` under both `staffManagement` and `staffOperations`; `getPendingLeaves` and `approvals.listPendingLeaveApprovals`; `principalWorkspace.generateInviteCode`/`listInviteCodes` beside `ops.institutions` | Survivors are built on PR #162 (`877149f8`): `ops.staff.today`, `ops.staff.schoolLeaves`, `ops.institutions.createInviteCode`/`listInviteCodes`. The old callers move to these when their screens do. Privacy: the live `staff_leaves` policy lets a teacher approve their own leave, and migration 20270101260000 (not applied) fixes it. |
| 17 | Student attendance: the roll lived twice before the pivot (`core/src/api/handlers/operations.ts` upserted `public.attendance` by classroom; `core/src/api/attendance.ts` wrote `daily_attendance` by grade class through a contract no server answered); `upsertAttendanceRecord`, `upsertDailyRecord` and `record` are one write; `getClassroomAttendanceSnapshot` aliases `getGradeClassAttendanceSnapshot`; `getSchoolAttendancePulse`, `staffManagement.getStudentAttendancePulse` and `staffOperations.getStudentPrincipalPulse` are one read; `getAttendanceReport` sits under both attendance and reporting. Staff presence also has a third store: live `teacher_daily_attendance` and `teacher_attendance_sessions` sit beside `staff_attendance`, and nothing before the pivot seems to write them. | The survivors are on PR #162 (`af334fe9`): `ops.attendance.markRoll`, `roll`, `schoolDay` and `report`, all on `daily_attendance` only. `public.attendance` (with its longitudinal trigger) and the two teacher tables are untouched; retiring them needs Neev's yes. Privacy: live `daily_attendance` lets any school member, students included, read every child's marks, and live `has_capacity_in_school` counts ended bonds; migration 20270101270000 (not applied) narrows the roll. |
| 18 | School structure: grades live in two tables, `grade_levels` (zmodel Grade, unique per school, read by `classrooms.grade_id` and by the old `school.createGrade`/`getGrades`) and `academic_grade_levels` (zmodel GradeLevel, unique per section, the one `grade_classes` point to). `school.createSection`/`getSections` repeat `sections.createSchoolSection`/`listSchoolSections`. `academic_cycles` stores its span three ways: `start_date`/`end_date`, `starts_at`/`ends_at`, and a status plus `is_current`. | The survivors are on PR #162 (`d4434588`): `ops.institutions.addSection`, `addGrade` and `structure`, writing `academic_grade_levels` only. Cycles write dates and instants together, and the phase is worked out from the dates. Folding `grade_levels` into `academic_grade_levels` needs a data move and Neev's yes. The live `has_capacity_in_school` and `has_capacity` ignore bond status, so an ended bond still passes about 35 policies. That is a wide fix and is not made yet. |
| 19 | Who teaches and who is in a class: `classrooms.teacher_id` (one teacher per teaching classroom) beside `grade_class_teacher_assignments` (homeroom, subject, assistant per grade class), with nothing linking them; `classroom_students` (a classroom's roll) beside `student_grade_class_enrollments` (a grade class's place), which can disagree | `ops.enrolment` on PR #162 (`891579ea`) owns grade-class places and assignments (GradeClassTeacherAssignment moved there from learning.classrooms); `learning.classrooms` owns the classroom roll. Tying a classroom to its grade class (or folding one roll into the other) is a model decision for Neev. Live placement policy let any assigned teacher write places and both write policies counted ended bonds; migration 20270101280000 (not applied). |
| 20 | Community groups: built four times as `community.*`, `coreCommunity.*`, `groups.*` and `circle.*`, all doing the same join, members and policy work. Admin is spelled three ways: provisioning writes 'owner', `is_group_admin` checks 'admin', and the zmodel comment says owner/moderator. The zmodel has one membership per person and group (@@unique), but the live table doesn't. Four functions never worked, because their table or column never existed: `toggleCommentUpvote` (no `community_comment_upvotes` table), `getPosts` (no `community_posts_with_counts` view), the pre-pivot `group_members` table, and `markOfficialAnswer` (no `is_official` column on comments). | The survivor is the 10 `community.groups` operations on PR #162 (`255a17a8`). For now 'owner' counts as admin, and the spelling is left for Neev's naming sweep. Migration 20270101290000 (not applied) adds the unique rule. Posts and comments are built as row 21. |
| 21 | Community posts: posts, comments, reactions and polls were built twice before the pivot, as `community.*` and `coreCommunity.*`. Both had getPosts, createPost, deletePost, getComments, createComment, deleteComment, togglePostReaction and voteInPoll. Only coreCommunity had updatePost, and only community had getPollStatus. The zmodel CommunityComment carries is_anonymous, is_official_answer and upvote_count, which the live table lacks. | The survivor is the 10 `community.posts` operations on PR #162 (`dc482a3e`). is_edited and deleted_at are now added. toggleCommentUpvote and markOfficialAnswer never worked, so the extra zmodel fields wait on whether Neev wants upvotes and official answers. Migration 20270101300000 (not applied) closes four privacy holes. Every account could read every group's posts, because the block rule on community_posts was permissive. Anonymous users could read comments. Anyone could vote as anyone else. Every account could read the community_entity_versions snapshots. |

## Just before the pivot: the repeats that matter for getting back 1:1

From the same run on `308aa4f35^` (full table below). These are the ones the API thread should build **once**:

| Job | Places that did it | One v1 home |
|---|---|---|
| Teacher and school stats | `classroomsAPI.getTeacherStats`, `useTeacherStatsQuery`, `useSchoolStats` (admin **and** classroom packages), `useSchoolStatsQuery`, `useFounderSchoolStats`, `useSchoolProfile`, `schoolAPI` (7 places, one procedure `educational.getTeacherStats`) | one `learning.classrooms` or `ops.institutions` summary query |
| School attendance pulse | `attendanceAPI`, `attendanceAPI$`, `classroomAnalyticsAPI`, `staffOperationsAPI.getStudentPrincipalPulse` (alias of `getStudentAttendancePulse`), `StudentPulseSection` | one `ops.attendance` summary |
| Pending leaves | `approvalsAPI.listPendingApprovals`, `staffManagementAPI`, `useStaffResonance`, `LeaveApprovalSection`, two `MorningSituationalBrief` (web and admin) | one `ops.staff` query |
| Offline upload of queued changes | `GuestDataSync`, `GuestDataSyncModal`, `MUTATION_REGISTRY`, `SupabasePowerSyncConnector`, mobile `dispatchQueuedMutationToSovereignBus` (5 doors onto `sync.uploadBatch`) | one sync path (the coupling audit's "uploadData refuses writes" finding is the same place) |
| Group policy, members, join | `circleAPI` and `rawCommunityAPI` (6 alias pairs), `groupsAPI`, `FlowResolver`, `useCommunity` | `community.groups` |
| Attendance record | `attendanceAPI`, `attendanceAPI$`, `MUTATION_REGISTRY.updateAttendance`, web `saveAccountAttendance`, `KioskFloor`, `saveGradeClassRegister` | one `ops.attendance` command |
| Compiled copies | `analytics/src/engine/PerformanceAnalyzer.js` beside `.ts`, `analytics/src/ml/Predictor.js` beside `.ts` | already gone on the line (only the `.ts` files are left) |


### On the line today: 14 repeat groups, 0 alias groups (380 functions reach data)

| Kind | Places | Function pairs | Same data job |
|---|---|---|---|
| **repeat** | `admin/src/document-workflow/engine.ts`<br>`admin/src/document-workflow/api.ts` | `DocumentWorkflowEngine.approveDocument` = `documentWorkflowAPI.submitForReview`<br>`DocumentWorkflowEngine.rejectDocument` = `documentWorkflowAPI.submitForReview`<br>`DocumentWorkflowEngine.publishDocument` = `documentWorkflowAPI.submitForReview`<br>`DocumentWorkflowEngine.archiveDocument` = `documentWorkflowAPI.submitForReview`<br>+18 more | `document_workflows.update`, `document_versions.select` |
| **repeat** | `core/src/api/attendance.ts`<br>`core/src/api/attendance.ts` | `attendanceAPI.getGradeClassAttendanceSnapshot` = `attendanceAPI$.fetchClassroomAttendance`<br>`attendanceAPI.fetchClassroomAttendance` = `attendanceAPI$.fetchClassroomAttendance`<br>`attendanceAPI.upsertAttendanceRecord` = `attendanceAPI$.upsertAttendanceRecord`<br>`attendanceAPI.upsertAttendanceRecord` = `attendanceAPI$.upsertDailyRecord`<br>+4 more | `orpc:attendance.getByClassroom`, `orpc:attendance.record`, `orpc:attendance.getStudentHistory`, `orpc:attendance.getSchoolPulse`, `orpc:attendance.getReport` |
| **repeat** | `core/src/adapters/supabaseIdentity.adapter.ts`<br>`community/src/api/presence.ts` | `SupabaseIdentityAdapter.updateProfile` = `markUserPresenceSeen`<br>`SupabaseIdentityAdapter.completeProfile` = `markUserPresenceSeen`<br>`SupabaseIdentityAdapter.completeOnboarding` = `markUserPresenceSeen` | `users.update` |
| **repeat** | `admin/src/screens/DocumentListScreen.tsx`<br>`admin/src/document-workflow/api.ts` | `DocumentListScreen` = `documentWorkflowAPI.getDocument`<br>`DocumentListScreen` = `documentWorkflowAPI.getPublishedDocuments` | `document_workflows.select` |
| **repeat** | `analytics/src/ml/Predictor.ts`<br>`admin/src/structure.ts` | `Predictor.predictGPA` = `structureAPI.listGrades`<br>`Predictor.predictPerformanceTrend` = `structureAPI.listGrades` | `grades.select` |
| **repeat** | `core/src/adapters/supabaseNotification.adapter.ts`<br>`core/src/api/onboarding.ts` | `SupabaseNotificationAdapter.getUnreadCount` = `onboardingAPI.getNotifications`<br>`SupabaseNotificationAdapter.markAllRead` = `onboardingAPI.updateNotificationStatus` | `notifications.select`, `notifications.update` |
| repeat | `admin/src/components/principal/CurriculumPulse.tsx`<br>`admin/src/insights.ts` | `CurriculumPulse` = `insightsAPI.listCurriculumProgress` | `curriculum_progress.select` |
| repeat | `core/src/api/deviceTrust.ts`<br>`core/src/native/deviceTrust.ts` | `deviceTrustAPI.performLogAuditEventIntent` = `deviceTrustAPI.logAuditEvent` | `rpc:log_my_device_audit` |
| **repeat** | `gurudevi-web/app/(sanctuary)/library/reader/[bookId]/DocumentReaderDesk.tsx`<br>`gurudevi-web/app/(sanctuary)/library/video/[videoId]/VideoPlayerDesk.tsx` | `DocumentReaderDesk` = `VideoPlayerDesk` | `cap:library.resources.engage`, `cap:library.resources.get` |
| repeat | `core/src/api/classroom.ts`<br>`gurudevi-web/lib/sanctuary/useTeacherProfessionalHistory.ts` | `studentsAPI.getHistoricalProfessionalRecords` = `useTeacherProfessionalHistory` | `teacher_professional_records.select` |
| repeat | `core/src/adapters/supabaseIdentity.adapter.ts`<br>`community/src/api/presence.ts` | `SupabaseIdentityAdapter.getProfile` = `fetchPresenceFallbackCount` | `users.select` |
| repeat | `ai/src/api/agents.ts`<br>`core/src/lib/authorization.adapter.ts` | `TimetableScheduler.checkStructuralGaps` = `requireClassroomAccess` | `classrooms.select` |
| repeat | `core/src/logic/agents/reliefAgent.adapter.ts`<br>`ai/src/hooks/useAIAgent.ts` | `checkSectionReliefGapsEffect` = `useAIAgent` | `classrooms.select`, `users.select` |
| repeat | `ai/src/api/agents.ts`<br>`core/src/logic/agents/reliefAgent.adapter.ts` | `TimetableScheduler.generateDraft` = `checkSectionReliefGapsEffect` | `classrooms.select`, `users.select` |

### Just before the pivot (308aa4f35^): 54 repeat groups, 2 alias groups (585 functions reach data)

| Kind | Places | Function pairs | Same data job |
|---|---|---|---|
| **repeat** | `admin/src/document-workflow/engine.ts`<br>`admin/src/document-workflow/api.ts` | `DocumentWorkflowEngine.approveDocument` = `documentWorkflowAPI.submitForReview`<br>`DocumentWorkflowEngine.rejectDocument` = `documentWorkflowAPI.submitForReview`<br>`DocumentWorkflowEngine.publishDocument` = `documentWorkflowAPI.submitForReview`<br>`DocumentWorkflowEngine.archiveDocument` = `documentWorkflowAPI.submitForReview`<br>+18 more | `document_workflows.update`, `document_versions.select` |
| **repeat** | `core/src/api/attendance.ts`<br>`core/src/api/attendance.ts` | `attendanceAPI.getSchoolAttendancePulse` = `attendanceAPI$.getSchoolAttendancePulse`<br>`attendanceAPI.getAttendanceReport` = `attendanceAPI$.getAttendanceReport`<br>`attendanceAPI.getStudentAttendanceTimeline` = `attendanceAPI$.getForStudent`<br>`attendanceAPI.getStudentAttendanceTimeline` = `attendanceAPI$.getStudentAttendanceTimeline`<br>+4 more | `orpc:attendance.getSchoolPulse`, `orpc:attendance.getReport`, `orpc:attendance.getStudentHistory`, `orpc:attendance.getByClassroom`, `orpc:attendance.record` |
| **repeat** | `analytics/src/ml/Predictor.js`<br>`analytics/src/ml/Predictor.ts` | `Predictor.predictGPA` = `Predictor.predictGPA`<br>`Predictor.predictGPA` = `Predictor.predictPerformanceTrend`<br>`Predictor.predictDropoutRisk` = `Predictor.predictDropoutRisk`<br>`Predictor.predictPerformanceTrend` = `Predictor.predictGPA`<br>+1 more | `grades.select`, `attendance.select`, `student_profiles.select` |
| **repeat** | `admin/src/screens/DocumentListScreen.tsx`<br>`admin/src/document-workflow/api.ts` | `DocumentListScreen` = `documentWorkflowAPI.getDocument`<br>`DocumentListScreen` = `documentWorkflowAPI.getPublishedDocuments` | `document_workflows.select` |
| **repeat** | `core/src/native/guestDataSync.ts`<br>`core/src/lib/sync/registry.ts` | `GuestDataSync.syncAllData` = `MUTATION_REGISTRY.saveJournalEntry`<br>`GuestDataSync.syncAllData` = `MUTATION_REGISTRY.saveDecision` | `orpc:sync.uploadBatch` |
| **repeat** | `ui/src/components/GuestDataSyncModal.tsx`<br>`core/src/lib/sync/registry.ts` | `GuestDataSyncModal` = `MUTATION_REGISTRY.saveJournalEntry`<br>`GuestDataSyncModal` = `MUTATION_REGISTRY.saveDecision` | `orpc:sync.uploadBatch` |
| **repeat** | `core/src/lib/sync/registry.ts`<br>`core/src/api/attendance.ts` | `MUTATION_REGISTRY.updateAttendance` = `attendanceAPI$.upsertDailyRecord`<br>`MUTATION_REGISTRY.updateAttendance` = `attendanceAPI$.record` | `orpc:attendance.record` |
| **repeat** | `core/src/lib/sync/registry.ts`<br>`gurudevi-mobile/src/lib/inngestEvents.ts` | `MUTATION_REGISTRY.saveJournalEntry` = `dispatchQueuedMutationToSovereignBus`<br>`MUTATION_REGISTRY.saveDecision` = `dispatchQueuedMutationToSovereignBus` | `orpc:sync.uploadBatch` |
| **repeat** | `core/src/lib/sync/registry.ts`<br>`core/src/adapters/powersync/SupabasePowerSyncConnector.ts` | `MUTATION_REGISTRY.saveJournalEntry` = `SupabasePowerSyncConnector.uploadData`<br>`MUTATION_REGISTRY.saveDecision` = `SupabasePowerSyncConnector.uploadData` | `orpc:sync.uploadBatch` |
| **repeat** | `analytics/src/engine/PerformanceAnalyzer.js`<br>`analytics/src/engine/PerformanceAnalyzer.ts` | `PerformanceAnalyzer.analyzeStudentPerformance` = `PerformanceAnalyzer.analyzeStudentPerformance`<br>`PerformanceAnalyzer.analyzeClassPerformance` = `PerformanceAnalyzer.analyzeClassPerformance` | `assignments.select`, `attendance.select`, `grades.select`, `enrollments.select` |
| **repeat** | `analytics/src/ml/Predictor.js`<br>`admin/src/structure.ts` | `Predictor.predictGPA` = `structureAPI.listGrades`<br>`Predictor.predictPerformanceTrend` = `structureAPI.listGrades` | `grades.select` |
| **repeat** | `analytics/src/ml/Predictor.ts`<br>`admin/src/structure.ts` | `Predictor.predictGPA` = `structureAPI.listGrades`<br>`Predictor.predictPerformanceTrend` = `structureAPI.listGrades` | `grades.select` |
| **repeat** | `core/src/adapters/supabaseNotification.adapter.ts`<br>`core/src/api/onboarding.ts` | `SupabaseNotificationAdapter.getUnreadCount` = `onboardingAPI.getNotifications`<br>`SupabaseNotificationAdapter.markAllRead` = `onboardingAPI.updateNotificationStatus` | `notifications.select`, `notifications.update` |
| repeat | `admin/src/approvals.ts`<br>`admin/src/hooks/useDashboardHooks.ts` | `approvalsAPI.listPendingApprovals` = `useStaffResonance` | `orpc:admin.getPendingLeaves` |
| repeat | `core/src/api/classrooms.ts`<br>`admin/src/bridge/founderWorkspace.ts` | `classroomsAPI.getTeacherStats` = `useFounderSchoolStats` | `orpc:educational.getTeacherStats` |
| repeat | `core/src/api/classrooms.ts`<br>`profile/src/hooks/useSchoolProfile.ts` | `classroomsAPI.getTeacherStats` = `useSchoolProfile` | `orpc:educational.getTeacherStats` |
| repeat | `core/src/api/classrooms.ts`<br>`admin/src/hooks/useSchoolStats.ts` | `classroomsAPI.getTeacherStats` = `useSchoolStats` | `orpc:educational.getTeacherStats` |
| repeat | `core/src/api/classrooms.ts`<br>`classroom/src/hooks/useSchoolStats.ts` | `classroomsAPI.getTeacherStats` = `useSchoolStats` | `orpc:educational.getTeacherStats` |
| repeat | `core/src/api/classrooms.ts`<br>`admin/src/hooks/useDashboardHooks.ts` | `classroomsAPI.getTeacherStats` = `useSchoolStatsQuery` | `orpc:educational.getTeacherStats` |
| repeat | `library/src/screens/CuratorReviewScreen.tsx`<br>`library/src/api/library.ts` | `CuratorReviewScreen` = `rawLibraryAPI.searchResourcesLocal` | `orpc:library.getResources` |
| repeat | `admin/src/components/principal/CurriculumPulse.tsx`<br>`admin/src/insights.ts` | `CurriculumPulse` = `insightsAPI.listCurriculumProgress` | `curriculum_progress.select` |
| repeat | `core/src/api/deviceTrust.ts`<br>`core/src/native/deviceTrust.ts` | `deviceTrustAPI.performLogAuditEventIntent` = `deviceTrustAPI.logAuditEvent` | `rpc:log_my_device_audit` |
| repeat | `core/src/api/presence.ts`<br>`self/src/api/selfInsightsRepository.ts` | `fetchPresenceFallbackCount` = `fetchPresenceFallbackCount` | `orpc:presence.getFallbackCount` |
| repeat | `library/src/components/ResourceList.tsx`<br>`core/src/api/library.ts` | `FlashPlaySheet` = `libraryAPI.identifyResource` | `orpc:library.getResource` |
| repeat | `library/src/components/ResourceList.tsx`<br>`library/src/api/library.ts` | `FlashPlaySheet` = `rawLibraryAPI.getResourceById` | `orpc:library.getResource` |
| repeat | `core/src/native/guestDataSync.ts`<br>`gurudevi-mobile/src/lib/inngestEvents.ts` | `GuestDataSync.syncAllData` = `dispatchQueuedMutationToSovereignBus` | `orpc:sync.uploadBatch` |
| repeat | `core/src/native/guestDataSync.ts`<br>`core/src/adapters/powersync/SupabasePowerSyncConnector.ts` | `GuestDataSync.syncAllData` = `SupabasePowerSyncConnector.uploadData` | `orpc:sync.uploadBatch` |
| repeat | `ui/src/components/GuestDataSyncModal.tsx`<br>`gurudevi-mobile/src/lib/inngestEvents.ts` | `GuestDataSyncModal` = `dispatchQueuedMutationToSovereignBus` | `orpc:sync.uploadBatch` |
| repeat | `ui/src/components/GuestDataSyncModal.tsx`<br>`core/src/adapters/powersync/SupabasePowerSyncConnector.ts` | `GuestDataSyncModal` = `SupabasePowerSyncConnector.uploadData` | `orpc:sync.uploadBatch` |
| repeat | `community/src/screens/InvitationWelcomeScreen.tsx`<br>`community/src/api/presence.ts` | `InvitationWelcomeScreen` = `markUserPresenceSeen` | `users.update` |
| repeat | `core/src/api/library.ts`<br>`library/src/hooks/useLibrary.ts` | `libraryAPI.identifyCollection` = `useCollection` | `orpc:library.getCollection` |
| repeat | `library/src/screens/MapScreen.tsx`<br>`library/src/api/library.ts` | `MapScreen` = `rawLibraryAPI.getGeoTopology` | `orpc:library.getMapTopology` |
| repeat | `core/src/api/presence.ts`<br>`self/src/api/selfInsightsRepository.ts` | `markUserPresenceSeen` = `markUserPresenceSeen` | `orpc:presence.markSeen` |
| repeat | `core/src/lib/sync/registry.ts`<br>`core/src/native/deviceTrust.ts` | `MUTATION_REGISTRY.logDeviceAuditEvent` = `deviceTrustAPI.logAuditEvent` | `rpc:log_my_device_audit` |
| **repeat** | `gurudevi-web/app/(sanctuary)/library/reader/[bookId]/PDFReaderFloor.tsx`<br>`gurudevi-web/app/(sanctuary)/library/video/[videoId]/VideoPlayerFloor.tsx` | `PDFReaderFloor` = `VideoPlayerFloor` | `orpc:library.engage`, `orpc:library.getResource` |
| repeat | `gurudevi-web/lib/sanctuary/workspaceScopes.ts`<br>`ui/src/context/EnvironmentContext.tsx` | `selectWorkspaceScope` = `useEnvironment` | `orpc:identity.selectActiveScope` |
| repeat | `core/src/api/staffManagement.ts`<br>`admin/src/hooks/useDashboardHooks.ts` | `staffManagementAPI.getPendingLeaves` = `useStaffResonance` | `orpc:admin.getPendingLeaves` |
| repeat | `admin/src/components/principal/StudentEnrollmentPulse.tsx`<br>`core/src/api/attendance.ts` | `StudentPulseSection` = `attendanceAPI.getSchoolAttendancePulse` | `orpc:attendance.getSchoolPulse` |
| repeat | `admin/src/components/principal/StudentEnrollmentPulse.tsx`<br>`core/src/api/attendance.ts` | `StudentPulseSection` = `attendanceAPI$.getSchoolAttendancePulse` | `orpc:attendance.getSchoolPulse` |
| repeat | `admin/src/components/principal/StudentEnrollmentPulse.tsx`<br>`classroom/src/analytics.ts` | `StudentPulseSection` = `classroomAnalyticsAPI.getStudentAttendancePulse` | `orpc:attendance.getSchoolPulse` |
| repeat | `core/src/api/classroom.ts`<br>`gurudevi-web/lib/sanctuary/useTeacherProfessionalHistory.ts` | `studentsAPI.getHistoricalProfessionalRecords` = `useTeacherProfessionalHistory` | `teacher_professional_records.select` |
| repeat | `core/src/adapters/supabaseIdentity.adapter.ts`<br>`community/src/api/presence.ts` | `SupabaseIdentityAdapter.getProfile` = `fetchPresenceFallbackCount` | `users.select` |
| repeat | `core/src/adapters/supabaseIdentity.adapter.ts`<br>`gurudevi-web/lib/sanctuary/workspaceScopes.ts` | `SupabaseIdentityAdapter.switchPerspective` = `selectWorkspaceScope` | `orpc:identity.selectActiveScope` |
| repeat | `core/src/adapters/powersync/SupabasePowerSyncConnector.ts`<br>`gurudevi-mobile/src/lib/inngestEvents.ts` | `SupabasePowerSyncConnector.uploadData` = `dispatchQueuedMutationToSovereignBus` | `orpc:sync.uploadBatch` |
| repeat | `ai/src/api/agents.ts`<br>`core/src/lib/authorization.ts` | `TimetableScheduler.checkStructuralGaps` = `requireClassroomAccess` | `classrooms.select` |
| repeat | `admin/src/bridge/founderWorkspace.ts`<br>`core/src/api/hooks/classroom.hooks.ts` | `useFounderSchoolStats` = `useTeacherStatsQuery` | `orpc:educational.getTeacherStats` |
| repeat | `profile/src/hooks/useSchoolProfile.ts`<br>`core/src/api/hooks/classroom.hooks.ts` | `useSchoolProfile` = `useTeacherStatsQuery` | `orpc:educational.getTeacherStats` |
| repeat | `admin/src/hooks/useSchoolStats.ts`<br>`core/src/api/hooks/classroom.hooks.ts` | `useSchoolStats` = `useTeacherStatsQuery` | `orpc:educational.getTeacherStats` |
| repeat | `classroom/src/hooks/useSchoolStats.ts`<br>`core/src/api/hooks/classroom.hooks.ts` | `useSchoolStats` = `useTeacherStatsQuery` | `orpc:educational.getTeacherStats` |
| repeat | `admin/src/hooks/useDashboardHooks.ts`<br>`core/src/api/hooks/classroom.hooks.ts` | `useSchoolStatsQuery` = `useTeacherStatsQuery` | `orpc:educational.getTeacherStats` |
| repeat | `gurudevi-web/lib/sanctuary/useTeacherProfessionalHistory.ts`<br>`profile/src/hooks/useTeacherProfessionalHistory.ts` | `useTeacherProfessionalHistory` = `useTeacherProfessionalHistory` | `teacher_professional_records.select` |
| repeat | `core/src/logic/agents/reliefAgent.ts`<br>`admin/src/reporting.ts` | `checkSectionReliefGapsEffect` = `reportingAPI.getOperationalSnapshot` | `classrooms.select`, `staff_leaves.select`, `users.select` |
| repeat | `core/src/logic/agents/reliefAgent.ts`<br>`ai/src/hooks/useAIAgent.ts` | `checkSectionReliefGapsEffect` = `useAIAgent` | `classrooms.select`, `users.select` |
| repeat | `ai/src/api/agents.ts`<br>`core/src/logic/agents/reliefAgent.ts` | `TimetableScheduler.generateDraft` = `checkSectionReliefGapsEffect` | `classrooms.select`, `users.select` |
| alias | `core/src/api/circles.ts`<br>`community/src/api/community.ts` | `circleAPI.getGroupById` = `rawCommunityAPI.getGroupById`<br>`circleAPI.getGroupById` = `rawCommunityAPI.updateGroup`<br>`circleAPI.joinGroup` = `rawCommunityAPI.joinGroup`<br>`circleAPI.handleMemberRequest` = `rawCommunityAPI.handleMemberRequest`<br>+2 more | `groupsAPI.get`, `groupsAPI.join`, `communityAPI.updateMemberStatus`, `communityAPI.updateGroupPolicy` |
| alias | `classroom/src/analytics.ts`<br>`admin/src/staff.ts` | `classroomAnalyticsAPI.getStudentAttendancePulse` = `staffOperationsAPI.getStudentPrincipalPulse` | `attendanceAPI.getSchoolAttendancePulse` |
