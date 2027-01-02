# What worked before the 6 November pivot, and what became of it

Base: `308aa4f35^` (the tree just before "feat(mobile): Arrive journey on the v1 API", 6 Nov 2026).
Compared with: `feat/expo-59-rn-89-test` at `49fb0167` (Neev's current line) and draft PR #162 (learning area).
Data: [`before-pivot-functions.json`](./before-pivot-functions.json), one row per function.

## The pivot in numbers

- The commit changed 1,277 files: 542 deleted, 618 changed, 139 added (34k lines in, 104k out).
- The phone app had 92 route screens before it and has 48 now. **51 phone routes that screens could open were removed**;
  all of them are listed below under the function that they reached.
- Screens, hooks and feature code called **449 distinct data functions** before the pivot
  (`xxxAPI.method(`, `api.xxx.method(` and `orpcClient.xxx.method(` calls, outside `packages/core/src/api` itself).
  They call **114** today.
- Of the 449: **49** have a v1 capability on Neev's line, **7** more arrive with PR #162, **22** are Supabase Auth calls
  that stay as they are, and **371** have no v1 home yet. Many of those 371 are the same path under two or three
  names, one per wrapper layer (see "Repeats already visible"), so the real gap is smaller.

"Worked" here means "a screen could reach it". It does not prove the function returned live data: some screens fell back
to demo data (`getDemo*`, `MOCK_*`, `isDemo`). The route column over-counts a little, because the walk follows shared
files inside a feature package.

## What became of the screens

| Before 6 Nov (phone route) | Screen then | Now |
|---|---|---|
| Classroom: list, one classroom, attendance, gradebook, reflect, student view (`workspace/classroom/*`, `attendance`, `gradebook`) | `@repo/classroom` entrypoints `overview`, `teacher`, `attendance`, `gradebook`, `student` | **Screens deleted.** Web has `workspace/classroom/$id`, `attendance`, `gradebook` floors, but `classroomDomain.ts` feeds them sandbox samples. v1: `learning.classrooms.list` on the line, assignments and grading in PR #162. Attendance, roll, groups, notes: no v1. |
| Principal, founder, founder school, admin, section head, grade head dashboards (`workspace/*`) | `@repo/admin` screens | Principal, founder, admin screens **deleted**; section/grade head screens still in the package but **no route**. Web `admin/principal`, `admin/founder` floors run on `principalDomain.ts` sandbox samples. |
| Guardian dashboard, students, one student, events, notifications, bridge (`workspace/guardian/*`) | `@repo/admin` guardian screens | Four guardian screens **deleted**, the bridge screen kept with **no route**. v1: `family.access.list` only. |
| School creation wizard (`school-creation`) | `SchoolCreationScreen` | **Deleted** on the phone; the step components survive twice (`apps/gurudevi-mobile/src/components/school/*` and `packages/admin/src/components/school/*`). v1: `ops.institutions.provision`. |
| Plan bridge (`workspace/plan`) | `@repo/classroom/planBridge` | **Deleted** on the phone; web `workspace/plan` still calls the legacy `planBridgeAPI` (notices, events, grade classes). |
| Community: groups, one group, group chat, direct messages, announcements, create group, create post, member profile | `@repo/community` `groups`, `chat`, `feed`, `announcements`, `profile` | Routes **deleted**; `groups`, `chat`, `feed` screens still in the package with **no phone route**; `announcements` and `profile` deleted. Web has chat, DM, announcements floors. v1: `community.groups.list` only. |
| Library: collection, reader, video, resource, map, review, tools (OCR, PDF editor, image to PDF, spreadsheet, cloud export), scanner | `@repo/library` entrypoints | Routes **deleted**, every library entrypoint still in the package with **no phone route**. Web has them all. v1: resources list/get/engage/bookmarked/counts, collections list/get/fork. Create, edit, delete, add-to-collection, search, map, report link: no v1. |
| Profile: own full profile, public profile, settings, mute hub, privacy ledger, Thuthimal claim | `@repo/profile` `own`, `settings`; `@repo/self` `privacy` | `own`, `settings`, `privacy` **deleted**. v1: `journey.record.read` only. |
| Self: AI assistant, durable agents | mobile `AIAssistantRouteContent`, `DurableAgentsScreen` | **Deleted.** v1: `agents.memory.list` only. |
| Editorial (`workspace/editorial`) | route file calling `editorial.contract` | **Deleted** on the phone; web `workspace/editorial` exists. No v1. |
| Invitation welcome, QR pairing | `@repo/community/onboarding`, `@repo/scanner-kit` | Routes **deleted**, both modules still in their packages. |

## Repeats already visible in the list

These did the same job under two or more names before the pivot. Each needs one v1 capability, not two.
Two kinds are mixed here, and the half-brain auditor now tells them apart (see 03):
**layers**, where one name only calls the next (`@repo/community`'s `communityAPI` calls `@repo/core`'s
`communityAPI`, imported as `coreCommunityAPI`; `@repo/library`'s `rawLibraryAPI` calls `@repo/core`'s `libraryAPI`,
imported as `sanctuaryLibraryAPI`): one path, renamed at each layer; and **parallel** versions that reach the data on
their own. Only the parallel ones are true half-brains; the layers are names to drop.

| Job | Names | Kind | Proposed single home |
|---|---|---|---|
| Posts, comments, reactions, polls, DMs, group chat, official answer (18 functions) | `communityAPI.*` (community package) over `coreCommunityAPI.*` (core) | layers | community.posts / community.conversations |
| Notifications read, unread count, mark read, report content | `coreCommunityAPI.*` and `socialAPI.*` | to confirm | notify (platform) + community.moderation |
| Is this person blocked | `communityAPI`, `coreCommunityAPI`, `socialAPI` `.isBlockingActive` | to confirm | community.moderation |
| Library resources and collections (14 functions) | `rawLibraryAPI.*` / `libraryAPI` proxy (library package) over `libraryAPI.*` (core, imported as `sanctuaryLibraryAPI`) | layers | library.resources / library.collections (v1 already covers the reads) |
| Invite codes | `invitesAPI`, `principalWorkspaceAPI`, `schoolAPI` `.generateInviteCode/.getInviteCodes` | to confirm | `ops.institutions.*InviteCode` (built) |
| Staff presence, teacher carousel | `staffManagementAPI` and `staffOperationsAPI` | parallel (auditor: `classroomAnalyticsAPI`/`staffOperationsAPI` pulse) | ops.staff |
| Attendance report | `attendanceAPI` and `reportingAPI` | to confirm | ops.attendance |
| My grade classes | `attendanceAPI`, `orpcClient.attendance`, `planBridgeAPI` | to confirm | ops.attendance (or learning.classrooms) |
| Mood, burn journal | `selfAPI.*` and `orpcClient.self.*` | layers | `wellbeing.mood.*` (built), wellbeing.journal |
| Journal entries | `journalEntriesAPI`, `decisionJournalAPI`, `selfAPI.burnJournal` | to confirm | wellbeing.journal |
| Upcoming calendar events | `adminCalendarAPI.listUpcomingEvents`, `staffManagementAPI.getUpcomingCalendarEvents` | to confirm | `ops.events.list` (built) |
| School resource needs | `inventoryAPI.getSchoolResourceNeeds`, `adminInventoryAPI.getResourceNeeds` | to confirm | ops.inventory |
| Profile update | `profileAPI.updateProfile`, `orpcClient.profile`, `guardianAPI.updateProfile`, `identityAPI.modifyUserProfile` | to confirm | journey.profile |
| Classroom place claim (from the API thread) | `classroom_students.invite_code` via `enrollmentRepository.claimStudent`; `claim_student_profile` + `classroom_desk_passes`; `claim_invite_code` (school invites, similar name) | parallel (three paths) | one `learning.classrooms` claim on `claim_student_profile`, caller claims only for self |
| Classroom lists (from the API thread) | `classrooms.getByTeacher/getByStudent/getBySchool` before; v1 `learning.classrooms.list` (teacher only) now; `personal_classrooms` beside `classrooms` | parallel | `learning.classrooms.list` with a perspective |

## Every function, by area

The table for each area follows. "Status" is `on line`, `PR 162`, `Supabase Auth (kept)`, or `missing`.
"Still called now" counts call sites on Neev's line (a number here with `missing` means a live screen still calls
legacy code that has no v1 home: those are the side doors the coupling audit counted).

### learning (65 functions, 10 have a v1 home, 55 missing)

| Function before 6 Nov | v1 module | v1 capability | Status | Still called now | Phone routes that reached it |
|---|---|---|---|---|---|
| `teacherInsights.createStudentObservation` | learning (insights) |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `teacherInsights.listStudentObservations` | learning (insights) |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `paradigms.getAll` | learning (pedagogy) |  | missing | 1 | (no route reached it) |
| `assignments.create` | learning.assignments | `learning.assignments.create` | PR 162 |  | workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `assignments.getAll` | learning.assignments | `learning.assignments.list` | PR 162 |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `assignments.getRecentGradesOverviewForStudent` | learning.assignments | `learning.grading.mine` | PR 162 |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `assignments.getSubmissionHistoryForStudent` | learning.assignments |  | missing | 1 | workspace/classroom/reflect, workspace/classroom/student/[classroomId] |
| `assignments.getUpcomingForStudent` | learning.assignments |  | missing | 1 | (no route reached it) |
| `assignments.submitSubmission` | learning.assignments | `learning.assignments.submit` | PR 162 |  | workspace/classroom/index, workspace/classroom/reflect, workspace/classroom/student/[classroomId] |
| `tasks.create` | learning.assignments |  | missing |  | (no route reached it) |
| `tasks.delete` | learning.assignments |  | missing |  | (no route reached it) |
| `tasks.updateStatus` | learning.assignments |  | missing |  | (no route reached it) |
| `classroomGroups.create` | learning.classrooms |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `classroomGroups.delete` | learning.classrooms |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `classroomGroups.getAll` | learning.classrooms |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `classroomGroups.update` | learning.classrooms |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `classrooms.create` | learning.classrooms |  | missing |  | workspace/classroom/index |
| `classrooms.getAvailableByGrade` | learning.classrooms |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `classrooms.getById` | learning.classrooms |  | missing |  | workspace/classroom/index, workspace/classroom/reflect, workspace/classroom/student/[classroomId] |
| `classrooms.getBySchool` | learning.classrooms |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `classrooms.getByStudent` | learning.classrooms |  | missing | 1 | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `classrooms.getByTeacher` | learning.classrooms | `learning.classrooms.list` | on line | 1 | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `classrooms.getTeacherClassrooms` | learning.classrooms | `learning.classrooms.list` | on line |  | (no route reached it) |
| `classrooms.getTeacherStats` | learning.classrooms |  | missing | 1 | (no route reached it) |
| `classrooms.update` | learning.classrooms |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `classroomStudents.claimStudent` | learning.classrooms |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `classroomStudents.getAll` | learning.classrooms |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `orpc:educational.claimShadowStudent` | learning.classrooms |  | missing | 1 | (no route reached it) |
| `students.create` | learning.classrooms |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `students.getAll` | learning.classrooms |  | missing |  | workspace/classroom/[classroomId]/gradebook, workspace/classroom/[classroomId]/index, workspace/classroom/index +3 |
| `students.getClassroomLegacyHistory` | learning.classrooms |  | missing |  | community/profile/[id], profile/public/[id], workspace/classroom/[classroomId]/index +1 |
| `students.getHistoricalAcademicRecords` | learning.classrooms | `journey.record.read` | on line |  | community/profile/[id], profile/public/[id], workspace/classroom/[classroomId]/index +1 |
| `students.getHistoricalGovernanceRecords` | learning.classrooms |  | missing |  | community/profile/[id], profile/public/[id], workspace/classroom/[classroomId]/index +1 |
| `students.getHistoricalProfessionalRecords` | learning.classrooms |  | missing |  | community/profile/[id], profile/public/[id], workspace/classroom/[classroomId]/index +1 |
| `students.getSchoolLegacyHistory` | learning.classrooms |  | missing |  | community/profile/[id], profile/public/[id], workspace/classroom/[classroomId]/index +1 |
| `students.remove` | learning.classrooms |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `students.update` | learning.classrooms |  | missing |  | (no route reached it) |
| `grading.getGradebookSnapshot` | learning.grading | `learning.grading.gradebook` | PR 162 |  | workspace/classroom/[classroomId]/gradebook, workspace/classroom/[classroomId]/index, workspace/classroom/index +3 |
| `grading.getSchoolPublishedGradingCompletion` | learning.grading |  | missing |  | workspace/classroom/index |
| `grading.publishGrade` | learning.grading | `learning.grading.publish` | PR 162 |  | workspace/classroom/[classroomId]/gradebook, workspace/classroom/[classroomId]/index, workspace/classroom/index +3 |
| `grading.saveGradeDraft` | learning.grading | `learning.grading.give` | PR 162 |  | workspace/classroom/[classroomId]/gradebook, workspace/classroom/[classroomId]/index, workspace/classroom/index +3 |
| `grading.updateGradingSettings` | learning.grading |  | missing |  | workspace/classroom/[classroomId]/gradebook, workspace/classroom/[classroomId]/index, workspace/classroom/index +3 |
| `lessonMaterials.create` | learning.lessons |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `lessonMaterials.getAll` | learning.lessons |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `lessons.create` | learning.lessons |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `lessons.getAll` | learning.lessons |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `classroomNotes.create` | learning.notes |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `classroomNotes.delete` | learning.notes |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `classroomNotes.getAll` | learning.notes |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `classroomNotes.update` | learning.notes |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `observations.create` | learning.notes |  | missing |  | workspace/classroom/index |
| `observations.listByDate` | learning.notes |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `principalNotes.create` | learning.notes |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `principalNotes.delete` | learning.notes |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `principalNotes.getAll` | learning.notes |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `principalNotes.update` | learning.notes |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `studentObservations.delete` | learning.notes |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `studentObservations.getForClassroom` | learning.notes |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `studentObservations.getForEnrollment` | learning.notes |  | missing |  | workspace/classroom/reflect, workspace/classroom/student/[classroomId] |
| `echo.getEchoesByClassroom` | learning.relations |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `echo.markAsRead` | learning.relations |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `echo.respondToEcho` | learning.relations |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `echo.sendEcho` | learning.relations |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `teacherFeedback.listSentEchoes` | learning.relations |  | missing | 1 | community/profile/[id], profile/full/[id], profile/public/[id] +6 |
| `teacherFeedback.submitTeacherFeedback` | learning.relations |  | missing | 1 | community/profile/[id], profile/full/[id], profile/public/[id] +6 |

### notify (1 functions, 0 have a v1 home, 1 missing)

| Function before 6 Nov | v1 module | v1 capability | Status | Still called now | Phone routes that reached it |
|---|---|---|---|---|---|
| `notifications.registerToken` | notify |  | missing |  | (no route reached it) |

### ops (95 functions, 9 have a v1 home, 86 missing)

| Function before 6 Nov | v1 module | v1 capability | Status | Still called now | Phone routes that reached it |
|---|---|---|---|---|---|
| `doc.setAuthor` | ops (documents) |  | missing | 1 | library/tools/cloud-export, library/tools/image-to-pdf, library/tools/index +5 |
| `doc.setCreationDate` | ops (documents) |  | missing | 1 | library/tools/cloud-export, library/tools/image-to-pdf, library/tools/index +5 |
| `doc.setCreator` | ops (documents) |  | missing | 1 | library/tools/cloud-export, library/tools/image-to-pdf, library/tools/index +5 |
| `doc.setKeywords` | ops (documents) |  | missing | 1 | library/tools/cloud-export, library/tools/image-to-pdf, library/tools/index +5 |
| `doc.setModificationDate` | ops (documents) |  | missing | 1 | library/tools/cloud-export, library/tools/image-to-pdf, library/tools/index +5 |
| `doc.setProducer` | ops (documents) |  | missing | 1 | library/tools/cloud-export, library/tools/image-to-pdf, library/tools/index +5 |
| `doc.setSubject` | ops (documents) |  | missing | 1 | library/tools/cloud-export, library/tools/image-to-pdf, library/tools/index +5 |
| `doc.setTitle` | ops (documents) |  | missing | 1 | library/tools/cloud-export, library/tools/image-to-pdf, library/tools/index +5 |
| `documentWorkflow.getDocuments` | ops (documents) |  | missing | 2 | (no route reached it) |
| `documentWorkflow.getDocumentsForReview` | ops (documents) |  | missing | 2 | (no route reached it) |
| `forms.create` | ops (forms) |  | missing | 1 | (kept routes only) |
| `forms.getResponses` | ops (forms) |  | missing | 1 | (kept routes only) |
| `forms.update` | ops (forms) |  | missing | 1 | (kept routes only) |
| `insights.listCurriculumProgress` | ops (insights) |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `insights.listFeedbackEchoes` | ops (insights) |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `multiTenantAnalytics.aggregateTenantMetrics` | ops (insights) |  | missing | 1 | (no route reached it) |
| `multiTenantAnalytics.getLiveMetrics` | ops (insights) |  | missing | 1 | (no route reached it) |
| `principalWorkspace.createObservation` | ops (principal overview) |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `principalWorkspace.generateInviteCode` | ops (principal overview) |  | missing |  | workspace/classroom/index |
| `principalWorkspace.getGovernanceSnapshotAsOf` | ops (principal overview) |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `principalWorkspace.getGovernanceTimeline` | ops (principal overview) |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `principalWorkspace.listInviteCodes` | ops (principal overview) |  | missing |  | workspace/classroom/index |
| `principalWorkspace.listObservationsByDate` | ops (principal overview) |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `principalWorkspace.listRecentObservations` | ops (principal overview) |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `principalWorkspace.recordInviteEvent` | ops (principal overview) |  | missing |  | workspace/classroom/index |
| `principalWorkspace.recordObservationFollowUp` | ops (principal overview) |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `attendance.batchRecord` | ops.attendance |  | missing |  | workspace/classroom/[classroomId]/attendance, attendance |
| `attendance.getAttendanceReport` | ops.attendance |  | missing |  | workspace/classroom/[classroomId]/attendance, workspace/classroom/[classroomId]/index, workspace/classroom/index +1 |
| `attendance.getClassroomAttendanceSnapshot` | ops.attendance |  | missing |  | workspace/classroom/[classroomId]/attendance, workspace/classroom/[classroomId]/index, workspace/classroom/index +3 |
| `attendance.getGradeClassRoster` | ops.attendance |  | missing |  | workspace/classroom/[classroomId]/attendance, attendance |
| `attendance.getMyGradeClasses` | ops.attendance |  | missing |  | workspace/classroom/[classroomId]/attendance, attendance |
| `attendance.getSchoolAttendancePulse` | ops.attendance |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `attendance.upsertAttendanceRecord` | ops.attendance |  | missing |  | (no route reached it) |
| `orpc:attendance.batchRecord` | ops.attendance |  | missing | 2 | (no route reached it) |
| `orpc:attendance.getClassroomLinks` | ops.attendance |  | missing |  | (no route reached it) |
| `orpc:attendance.getMyGradeClasses` | ops.attendance |  | missing |  | (no route reached it) |
| `reporting.getAttendanceReport` | ops.attendance |  | missing |  | workspace/classroom/[classroomId]/attendance, workspace/classroom/[classroomId]/index, attendance |
| `adminCalendar.listUpcomingEvents` | ops.events | `ops.events.list` | on line |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `orpc:events.dispatch` | ops.events |  | missing |  | (no route reached it) |
| `accounting.getAccounts` | ops.finance |  | missing |  | (no route reached it) |
| `accounting.recordTransaction` | ops.finance |  | missing |  | (no route reached it) |
| `payments.finalizeTransaction` | ops.finance |  | missing |  | (no route reached it) |
| `payments.getTransactionById` | ops.finance |  | missing |  | (no route reached it) |
| `founder.createClassroom` | ops.institutions |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +4 |
| `founder.createSchool` | ops.institutions | `ops.institutions.provision` | on line |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +4 |
| `founder.getAllSchools` | ops.institutions |  | missing | 1 | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `founder.getEcosystemPulse` | ops.institutions |  | missing | 1 | (no route reached it) |
| `founder.getEcosystemStats` | ops.institutions |  | missing | 1 | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `founder.getSentinelGovernance` | ops.institutions |  | missing | 1 | (no route reached it) |
| `founder.listAllUsers` | ops.institutions |  | missing | 1 | (no route reached it) |
| `invites.generateInviteCode` | ops.institutions | `ops.institutions.createInviteCode` | on line |  | workspace/classroom/index |
| `invites.getInviteCodesBySchool` | ops.institutions | `ops.institutions.listInviteCodes` | on line |  | workspace/classroom/index |
| `invites.listInviteCodes` | ops.institutions | `ops.institutions.listInviteCodes` | on line |  | workspace/classroom/index |
| `invites.revokeInviteCode` | ops.institutions | `ops.institutions.revokeInviteCode` | on line |  | workspace/classroom/index |
| `school.create` | ops.institutions | `ops.institutions.provision` | on line |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +2 |
| `school.createGrade` | ops.institutions |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `school.createSection` | ops.institutions |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `school.generateInviteCode` | ops.institutions |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `school.getGrades` | ops.institutions |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +4 |
| `school.getInviteCodes` | ops.institutions |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `school.getSchool` | ops.institutions |  | missing |  | community/profile/[id], profile/public/[id], workspace/classroom/[classroomId]/index +4 |
| `school.getSchoolStats` | ops.institutions |  | missing |  | community/profile/[id], profile/public/[id], workspace/classroom/[classroomId]/index +4 |
| `school.getSections` | ops.institutions |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +4 |
| `school.searchSchools` | ops.institutions |  | missing |  | workspace/classroom/index |
| `school.update` | ops.institutions | `ops.institutions.update` | on line |  | community/profile/[id], profile/public/[id], workspace/classroom/[classroomId]/index +3 |
| `schoolForest.getForestOverview` | ops.institutions |  | missing |  | (no route reached it) |
| `sections.createSchoolSection` | ops.institutions |  | missing | 1 | workspace/classroom/index |
| `sections.listSchoolSections` | ops.institutions |  | missing | 1 | workspace/classroom/index |
| `adminInventory.getResourceNeeds` | ops.inventory |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `inventory.createRequest` | ops.inventory |  | missing |  | (no route reached it) |
| `inventory.getAll` | ops.inventory |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `inventory.getSchoolRequests` | ops.inventory |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `inventory.getSchoolResourceNeeds` | ops.inventory |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `inventory.update` | ops.inventory |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `approvals.listPendingLeaveApprovals` | ops.staff |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `staff.checkIn` | ops.staff |  | missing |  | community/profile/[id], profile/full/[id], profile/public/[id] +6 |
| `staff.checkOut` | ops.staff |  | missing |  | community/profile/[id], profile/full/[id], profile/public/[id] +6 |
| `staff.getAttendance` | ops.staff |  | missing |  | community/profile/[id], profile/full/[id], profile/public/[id] +6 |
| `staff.getLeaves` | ops.staff |  | missing |  | community/profile/[id], profile/full/[id], profile/public/[id] +6 |
| `staff.submitLeave` | ops.staff |  | missing |  | community/profile/[id], profile/full/[id], profile/public/[id] +6 |
| `staffManagement.approveLeave` | ops.staff |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `staffManagement.createCalendarEvent` | ops.staff |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `staffManagement.getPendingLeaves` | ops.staff |  | missing | 1 | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `staffManagement.getStaffPresenceSummary` | ops.staff |  | missing | 1 | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `staffManagement.getStudentAttendancePulse` | ops.staff |  | missing | 1 | (no route reached it) |
| `staffManagement.getTeacherCarousel` | ops.staff |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `staffManagement.getUpcomingCalendarEvents` | ops.staff | `ops.events.list` | on line |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `staffOperations.getStaffPresenceSummary` | ops.staff |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `staffOperations.getStudentPrincipalPulse` | ops.staff |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `staffOperations.getTeacherCarousel` | ops.staff |  | missing |  | workspace/classroom/index, workspace/founder, workspace/founder/[schoolId] +1 |
| `academicCycles.create` | ops.timetables |  | missing |  | workspace/classroom/index, workspace/principal |
| `academicCycles.delete` | ops.timetables |  | missing |  | workspace/classroom/index, workspace/principal |
| `academicCycles.getAll` | ops.timetables |  | missing |  | workspace/classroom/[classroomId]/attendance, workspace/classroom/[classroomId]/index, workspace/classroom/index +2 |
| `academicCycles.getCurrent` | ops.timetables |  | missing |  | workspace/classroom/[classroomId]/attendance, attendance |
| `academicCycles.update` | ops.timetables |  | missing |  | workspace/classroom/index, workspace/principal |

### community (94 functions, 1 have a v1 home, 93 missing)

| Function before 6 Nov | v1 module | v1 capability | Status | Still called now | Phone routes that reached it |
|---|---|---|---|---|---|
| `community.createComment` | community |  | missing | 1 | (no route reached it) |
| `community.createGroupWithOwner` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/chat/[conversationId] +12 |
| `community.createPost` | community |  | missing | 1 | (modal)/create-post, workspace/classroom/[classroomId]/index, workspace/classroom/index +6 |
| `community.deleteComment` | community |  | missing | 1 | (no route reached it) |
| `community.deletePost` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/chat/[conversationId] +12 |
| `community.getActiveMembers` | community |  | missing |  | (modal)/create-group, community/groups, community/groups/[groupId] +8 |
| `community.getComments` | community |  | missing | 1 | (no route reached it) |
| `community.getDirectConversations` | community |  | missing |  | (modal)/create-post, community/chat/[conversationId], community/direct-messages +9 |
| `community.getDirectMessages` | community |  | missing |  | community/chat/[conversationId], community/direct-messages, community/direct-messages/[conversationId] +8 |
| `community.getGroupById` | community |  | missing |  | (modal)/create-group, community/groups, community/groups/[groupId] +8 |
| `community.getGroupMessages` | community |  | missing |  | community/chat/[conversationId], community/direct-messages, community/direct-messages/[conversationId] +8 |
| `community.getOrCreateDirectConversation` | community |  | missing |  | community/profile/[id], profile/public/[id], workspace/classroom/[classroomId]/index +7 |
| `community.getPendingMembers` | community |  | missing |  | (modal)/create-group, community/groups, community/groups/[groupId] +8 |
| `community.getPollStatus` | community |  | missing |  | (no route reached it) |
| `community.getPosts` | community |  | missing | 1 | (no route reached it) |
| `community.handleMemberRequest` | community |  | missing |  | (modal)/create-group, community/groups, community/groups/[groupId] +8 |
| `community.isBlockingActive` | community |  | missing |  | community/chat/[conversationId], community/direct-messages, community/direct-messages/[conversationId] +8 |
| `community.joinGroup` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/chat/[conversationId] +12 |
| `community.markOfficialAnswer` | community |  | missing | 1 | (no route reached it) |
| `community.sendDirectMessage` | community |  | missing |  | (no route reached it) |
| `community.sendGroupMessage` | community |  | missing |  | (no route reached it) |
| `community.toggleCommentUpvote` | community |  | missing | 1 | (no route reached it) |
| `community.togglePostReaction` | community |  | missing | 1 | (modal)/create-group, (modal)/create-post, community/chat/[conversationId] +12 |
| `community.updateJoiningPolicy` | community |  | missing |  | (modal)/create-group, community/groups, community/groups/[groupId] +8 |
| `community.updateMemberCapacity` | community |  | missing |  | (modal)/create-group, community/groups, community/groups/[groupId] +8 |
| `community.voteInPoll` | community |  | missing | 2 | (no route reached it) |
| `coreCommunity.approveAllMembers` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `coreCommunity.createComment` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `coreCommunity.createPost` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `coreCommunity.deleteComment` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `coreCommunity.deletePost` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `coreCommunity.getComments` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `coreCommunity.getDirectConversations` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `coreCommunity.getDirectMessages` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `coreCommunity.getGroupMembers` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `coreCommunity.getGroupMessages` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `coreCommunity.getNotifications` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `coreCommunity.getOrCreateDirectConversation` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `coreCommunity.getPosts` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `coreCommunity.getUnreadNotificationCount` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `coreCommunity.isBlockingActive` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `coreCommunity.markAllNotificationsRead` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `coreCommunity.markNotificationRead` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `coreCommunity.markOfficialAnswer` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `coreCommunity.reportContent` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `coreCommunity.sendDirectMessage` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `coreCommunity.sendGroupMessage` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `coreCommunity.toggleCommentUpvote` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `coreCommunity.togglePostReaction` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `coreCommunity.updateGroupPolicy` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `coreCommunity.updateMemberRole` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `coreCommunity.updateMemberStatus` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `coreCommunity.updatePost` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `coreCommunity.voteInPoll` | community |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `orpc:community.joinGroup` | community |  | missing |  | (no route reached it) |
| `coreSacredMissions.create` | community (missions) |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +5 |
| `coreSacredMissions.endorse` | community (missions) |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +5 |
| `coreSacredMissions.list` | community (missions) |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +5 |
| `coreSacredMissions.unendorse` | community (missions) |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +5 |
| `sacredMissions.endorseManifesto` | community (missions) |  | missing | 1 | (no route reached it) |
| `sacredMissions.getManifestos` | community (missions) |  | missing | 1 | (no route reached it) |
| `sacredMissions.unendorseManifesto` | community (missions) |  | missing | 1 | (no route reached it) |
| `orpc:presence.getFallbackCount` | community (presence) |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `orpc:presence.markSeen` | community (presence) |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `presence.markUserPresenceSeen` | community (presence) |  | missing | 1 | (no route reached it) |
| `circle.getGroups` | community.groups |  | missing | 1 | (no route reached it) |
| `groups.create` | community.groups |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `groups.get` | community.groups |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `groups.getAll` | community.groups | `community.groups.list` | on line |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `groups.join` | community.groups |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `social.blockUser` | community.moderation |  | missing | 1 | (no route reached it) |
| `social.getCommunityResonance` | community.moderation |  | missing |  | community/profile/[id], profile/full/[id], profile/public/[id] +3 |
| `social.getMutedUsers` | community.moderation |  | missing |  | community/profile/[id], profile/mute-hub, profile/public/[id] +2 |
| `social.getNotifications` | community.moderation |  | missing |  | (no route reached it) |
| `social.getUnreadNotificationCount` | community.moderation |  | missing |  | (no route reached it) |
| `social.isBlockingActive` | community.moderation |  | missing |  | (no route reached it) |
| `social.markAllNotificationsRead` | community.moderation |  | missing |  | (no route reached it) |
| `social.markNotificationRead` | community.moderation |  | missing |  | (no route reached it) |
| `social.reportContent` | community.moderation |  | missing | 2 | (no route reached it) |
| `social.unblockUser` | community.moderation |  | missing | 1 | community/profile/[id], profile/mute-hub, profile/public/[id] +2 |
| `announcements.createAnnouncement` | community.notices |  | missing |  | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `announcements.getAnnouncements` | community.notices |  | missing | 1 | (modal)/create-group, (modal)/create-post, community/announcements +15 |
| `planBridge.cancelNotice` | community.notices / family |  | missing | 1 | workspace/plan |
| `planBridge.createEvent` | community.notices / family |  | missing | 1 | workspace/plan |
| `planBridge.getSettings` | community.notices / family |  | missing | 1 | workspace/classroom/index, workspace/plan, workspace/principal |
| `planBridge.listEvents` | community.notices / family |  | missing | 1 | workspace/plan |
| `planBridge.listGuardianLinks` | community.notices / family |  | missing |  | workspace/classroom/index, workspace/principal |
| `planBridge.listMyGradeClasses` | community.notices / family |  | missing | 1 | workspace/plan |
| `planBridge.listNotices` | community.notices / family |  | missing | 2 | workspace/plan |
| `planBridge.previewNotice` | community.notices / family |  | missing | 1 | workspace/plan |
| `planBridge.scheduleNotice` | community.notices / family |  | missing | 1 | workspace/plan |
| `planBridge.updateModePolicy` | community.notices / family |  | missing |  | workspace/classroom/index, workspace/principal |
| `planBridge.updateQuietHours` | community.notices / family |  | missing |  | workspace/plan |
| `planBridge.verifyGuardianLink` | community.notices / family |  | missing |  | workspace/classroom/index, workspace/principal |

### library (62 functions, 18 have a v1 home, 44 missing)

| Function before 6 Nov | v1 module | v1 capability | Status | Still called now | Phone routes that reached it |
|---|---|---|---|---|---|
| `library.addToCollection` | library |  | missing |  | library/collections/[id], library/resource/[resourceId], workspace/classroom/[classroomId]/index +1 |
| `library.bookmarkResource` | library | `library.resources.engage` | on line |  | library/collections/[id], library/resource/[resourceId], workspace/classroom/[classroomId]/index +1 |
| `library.createCollection` | library |  | missing |  | library/collections/[id], library/resource/[resourceId], workspace/classroom/[classroomId]/index +1 |
| `library.createResource` | library |  | missing |  | library/collections/[id], library/resource/[resourceId], workspace/classroom/[classroomId]/index +1 |
| `library.deleteCollection` | library |  | missing |  | library/collections/[id], library/resource/[resourceId], workspace/classroom/[classroomId]/index +1 |
| `library.deleteResource` | library |  | missing |  | library/review, workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `library.endorseResource` | library | `library.resources.engage` | on line |  | library/collections/[id], library/resource/[resourceId], workspace/classroom/[classroomId]/index +1 |
| `library.getBookmarkedResources` | library | `library.resources.bookmarked` | on line |  | library/collections/[id], library/resource/[resourceId], workspace/classroom/[classroomId]/index +1 |
| `library.getCollectionById` | library | `library.collections.get` | on line |  | library/collections/[id], library/resource/[resourceId], workspace/classroom/[classroomId]/index +1 |
| `library.getCollections` | library | `library.collections.list` | on line |  | library/collections/[id], library/resource/[resourceId], workspace/classroom/[classroomId]/index +1 |
| `library.getCollectionsCount` | library | `library.resources.counts` | on line |  | library/collections/[id], library/resource/[resourceId], workspace/classroom/[classroomId]/index +1 |
| `library.getMapTopology` | library |  | missing |  | library/map, workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `library.getResonantKnowledge` | library |  | missing |  | library/resource/[resourceId], workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `library.getResourceById` | library | `library.resources.get` | on line |  | library/resource/[resourceId], workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `library.getResources` | library | `library.resources.list` | on line |  | library/resource/[resourceId], library/review, workspace/classroom/[classroomId]/index +1 |
| `library.getResourcesCount` | library | `library.resources.counts` | on line |  | library/collections/[id], library/resource/[resourceId], workspace/classroom/[classroomId]/index +1 |
| `library.removeFromCollection` | library |  | missing |  | library/collections/[id], library/resource/[resourceId], workspace/classroom/[classroomId]/index +1 |
| `library.reportBrokenLink` | library |  | missing |  | library/resource/[resourceId], workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `library.searchLibrary` | library |  | missing |  | library/resource/[resourceId], workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `library.updateCollection` | library |  | missing |  | library/collections/[id], library/resource/[resourceId], workspace/classroom/[classroomId]/index +1 |
| `orpc:library.engage` | library |  | missing |  | (no route reached it) |
| `orpc:library.getCollection` | library |  | missing |  | (no route reached it) |
| `orpc:library.getCollections` | library |  | missing |  | (no route reached it) |
| `orpc:library.getResource` | library |  | missing |  | (no route reached it) |
| `orpc:library.getResources` | library | `library.resources.list` | on line |  | (no route reached it) |
| `sanctuaryLibrary.addToCollection` | library |  | missing |  | library/collections/[id], library/map, library/resource/[resourceId] +9 |
| `sanctuaryLibrary.createCollection` | library |  | missing |  | library/collections/[id], library/map, library/resource/[resourceId] +9 |
| `sanctuaryLibrary.createResource` | library |  | missing |  | library/collections/[id], library/map, library/resource/[resourceId] +9 |
| `sanctuaryLibrary.deleteCollection` | library |  | missing |  | library/collections/[id], library/map, library/resource/[resourceId] +9 |
| `sanctuaryLibrary.deleteResource` | library |  | missing |  | library/collections/[id], library/map, library/resource/[resourceId] +9 |
| `sanctuaryLibrary.fetchBookmarkedResources` | library | `library.resources.bookmarked` | on line |  | library/collections/[id], library/map, library/resource/[resourceId] +9 |
| `sanctuaryLibrary.fetchLibraryCounts` | library | `library.resources.counts` | on line |  | library/collections/[id], library/map, library/resource/[resourceId] +9 |
| `sanctuaryLibrary.fetchMapTopology` | library |  | missing |  | library/collections/[id], library/map, library/resource/[resourceId] +9 |
| `sanctuaryLibrary.fetchSovereignCollections` | library | `library.collections.list` | on line |  | library/collections/[id], library/map, library/resource/[resourceId] +9 |
| `sanctuaryLibrary.fetchSovereignResources` | library | `library.resources.list` | on line |  | library/collections/[id], library/map, library/resource/[resourceId] +9 |
| `sanctuaryLibrary.forkCollection` | library | `library.collections.fork` | on line |  | library/collections/[id], library/map, library/resource/[resourceId] +9 |
| `sanctuaryLibrary.identifyCollection` | library | `library.collections.get` | on line |  | library/collections/[id], library/map, library/resource/[resourceId] +9 |
| `sanctuaryLibrary.identifyResource` | library | `library.resources.get` | on line |  | library/collections/[id], library/map, library/resource/[resourceId] +9 |
| `sanctuaryLibrary.recordEngagement` | library | `library.resources.engage` | on line |  | library/collections/[id], library/map, library/resource/[resourceId] +9 |
| `sanctuaryLibrary.removeFromCollection` | library |  | missing |  | library/collections/[id], library/map, library/resource/[resourceId] +9 |
| `sanctuaryLibrary.reportBrokenLink` | library |  | missing |  | library/collections/[id], library/map, library/resource/[resourceId] +9 |
| `sanctuaryLibrary.searchLibrary` | library |  | missing |  | library/collections/[id], library/map, library/resource/[resourceId] +9 |
| `sanctuaryLibrary.updateCollection` | library |  | missing |  | library/collections/[id], library/map, library/resource/[resourceId] +9 |
| `sanctuaryLibrary.updateResource` | library |  | missing |  | library/collections/[id], library/map, library/resource/[resourceId] +9 |
| `sanctuaryLibrary.verifyResource` | library |  | missing |  | library/collections/[id], library/map, library/resource/[resourceId] +9 |
| `mapping.getById` | library (map) |  | missing |  | library/map, workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `mapping.getSchoolPulse` | library (map) |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/founder +2 |
| `mapping.upsert` | library (map) |  | missing |  | library/map, workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `annotations.createBookmark` | library.resources |  | missing | 1 | workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `annotations.createHighlight` | library.resources |  | missing | 1 | workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `annotations.createNote` | library.resources |  | missing | 1 | workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `annotations.deleteHighlight` | library.resources |  | missing | 1 | workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `annotations.deleteNote` | library.resources |  | missing | 1 | workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `annotations.getBookmarks` | library.resources |  | missing | 1 | workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `annotations.getHighlights` | library.resources |  | missing | 1 | workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `annotations.getNotes` | library.resources |  | missing | 1 | workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `annotations.getProgress` | library.resources |  | missing | 1 | workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `annotations.upsertProgress` | library.resources |  | missing | 1 | workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `resources.create` | library.resources |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `resources.delete` | library.resources |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `resources.getAll` | library.resources |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `resources.togglePin` | library.resources |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |

### wellbeing (22 functions, 4 have a v1 home, 18 missing)

| Function before 6 Nov | v1 module | v1 capability | Status | Still called now | Phone routes that reached it |
|---|---|---|---|---|---|
| `orpc:self.burnJournal` | wellbeing |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `orpc:self.completeThoughtRecordFollowUp` | wellbeing |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `orpc:self.getJournalHistory` | wellbeing |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `orpc:self.getMoodHistory` | wellbeing | `wellbeing.mood.list` | on line |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `orpc:self.getThoughtRecords` | wellbeing |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `orpc:self.getTodayMood` | wellbeing |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `orpc:self.logMood` | wellbeing | `wellbeing.mood.log` | on line |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `orpc:self.saveThoughtRecord` | wellbeing |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `orpc:self.updatePreferences` | wellbeing |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `self.burnJournal` | wellbeing |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `self.getBurnedHistory` | wellbeing |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `self.getMoodHistory` | wellbeing | `wellbeing.mood.list` | on line |  | workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `self.logMood` | wellbeing | `wellbeing.mood.log` | on line |  | workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `decisionJournal.create` | wellbeing.journal |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `decisionJournal.list` | wellbeing.journal |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `journalEntries.create` | wellbeing.journal |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `journalEntries.list` | wellbeing.journal |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `dailyContent.getTodaysContent` | wellbeing.practice |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index |
| `orpc:learningReflections.completeLearningReflectionFollowUp` | wellbeing.reflection |  | missing |  | workspace/classroom/index, workspace/classroom/reflect, workspace/classroom/student/[classroomId] |
| `orpc:learningReflections.getLearningReflections` | wellbeing.reflection |  | missing |  | workspace/classroom/index, workspace/classroom/reflect, workspace/classroom/student/[classroomId] |
| `orpc:learningReflections.saveLearningReflection` | wellbeing.reflection |  | missing |  | workspace/classroom/index, workspace/classroom/reflect, workspace/classroom/student/[classroomId] |
| `warmMirror.generateNarrativeEn` | wellbeing.reflection |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index |

### journey (20 functions, 1 have a v1 home, 19 missing)

| Function before 6 Nov | v1 module | v1 capability | Status | Still called now | Phone routes that reached it |
|---|---|---|---|---|---|
| `studentPotential.getAIInsights` | journey.portfolio |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `studentPotential.getForStudent` | journey.portfolio |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `studentPotential.upsert` | journey.portfolio |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `orpc:profile.updateProfile` | journey.profile |  | missing |  | (no route reached it) |
| `profile.deleteSocialLink` | journey.profile |  | missing |  | community/profile/[id], profile/full/[id], profile/public/[id] +3 |
| `profile.getCommunityProfile` | journey.profile |  | missing |  | community/profile/[id], profile/public/[id], workspace/classroom/[classroomId]/index +1 |
| `profile.getCommunityProfileAsOf` | journey.profile |  | missing |  | community/profile/[id], profile/public/[id], workspace/classroom/[classroomId]/index +1 |
| `profile.getCommunityProfileHistory` | journey.profile |  | missing |  | community/profile/[id], profile/public/[id], workspace/classroom/[classroomId]/index +1 |
| `profile.getJourneySnapshot` | journey.profile | `journey.record.read` | on line |  | community/profile/[id], profile/full/[id], profile/public/[id] +3 |
| `profile.getSchoolPulse` | journey.profile |  | missing |  | community/profile/[id], profile/public/[id], workspace/classroom/[classroomId]/index +1 |
| `profile.getSocialLinks` | journey.profile |  | missing |  | community/profile/[id], profile/full/[id], profile/public/[id] +3 |
| `profile.getUserProfile` | journey.profile |  | missing |  | community/profile/[id], profile/full/[id], profile/public/[id] +3 |
| `profile.getUserProfileAsOf` | journey.profile |  | missing |  | community/profile/[id], profile/full/[id], profile/public/[id] +3 |
| `profile.getUserProfileHistory` | journey.profile |  | missing |  | community/profile/[id], profile/public/[id], workspace/classroom/[classroomId]/index +1 |
| `profile.updateCommunityProfile` | journey.profile |  | missing |  | community/profile/[id], profile/public/[id], workspace/classroom/[classroomId]/index +1 |
| `profile.updateProfile` | journey.profile |  | missing |  | community/profile/[id], profile/full/[id], profile/public/[id] +3 |
| `profile.uploadAvatar` | journey.profile |  | missing |  | community/profile/[id], profile/full/[id], profile/public/[id] +3 |
| `profile.upsertSocialLink` | journey.profile |  | missing |  | community/profile/[id], profile/full/[id], profile/public/[id] +3 |
| `longitudinal.getStudentSnapshotAsOf` | journey.record |  | missing |  | workspace/classroom/reflect, workspace/classroom/student/[classroomId] |
| `longitudinal.getStudentTimeline` | journey.record |  | missing |  | workspace/classroom/reflect, workspace/classroom/student/[classroomId] |

### family (12 functions, 2 have a v1 home, 10 missing)

| Function before 6 Nov | v1 module | v1 capability | Status | Still called now | Phone routes that reached it |
|---|---|---|---|---|---|
| `guardian.createProfile` | family.access |  | missing |  | workspace/guardian, workspace/guardian/[studentId], workspace/guardian/events +2 |
| `guardian.getDashboard` | family.access | `family.access.list` | on line |  | workspace/guardian, workspace/guardian/[studentId], workspace/guardian/events +2 |
| `guardian.getGuardianDashboard` | family.access | `family.access.list` | on line |  | workspace/guardian, workspace/guardian/[studentId], workspace/guardian/events +2 |
| `guardian.getProfile` | family.access |  | missing |  | workspace/guardian, workspace/guardian/[studentId], workspace/guardian/events +2 |
| `guardian.getStudentGuardians` | family.access |  | missing |  | workspace/guardian, workspace/guardian/[studentId], workspace/guardian/events +2 |
| `guardian.getStudents` | family.access |  | missing |  | workspace/guardian, workspace/guardian/[studentId], workspace/guardian/events +2 |
| `guardian.linkGuardianToStudent` | family.access |  | missing |  | workspace/guardian, workspace/guardian/[studentId], workspace/guardian/events +2 |
| `guardian.terminateRelationship` | family.access |  | missing |  | workspace/guardian, workspace/guardian/[studentId], workspace/guardian/events +2 |
| `guardian.updateNotificationSettings` | family.access |  | missing |  | workspace/guardian, workspace/guardian/[studentId], workspace/guardian/events +2 |
| `guardian.updatePermissions` | family.access |  | missing |  | workspace/guardian, workspace/guardian/[studentId], workspace/guardian/events +2 |
| `guardian.updateProfile` | family.access |  | missing |  | workspace/guardian, workspace/guardian/[studentId], workspace/guardian/events +2 |
| `guardian.verifyGuardian` | family.access |  | missing |  | workspace/guardian, workspace/guardian/[studentId], workspace/guardian/events +2 |

### rewards (10 functions, 1 have a v1 home, 9 missing)

| Function before 6 Nov | v1 module | v1 capability | Status | Still called now | Phone routes that reached it |
|---|---|---|---|---|---|
| `thuthimal.claimGift` | rewards |  | missing | 1 | community/profile/[id], profile/full/[id], profile/public/[id] +3 |
| `thuthimal.createGift` | rewards |  | missing |  | community/profile/[id], profile/full/[id], profile/public/[id] +3 |
| `rewards.addPoints` | rewards.ledger |  | missing |  | library/collections/[id], library/map, library/resource/[resourceId] +9 |
| `rewards.awardBadge` | rewards.ledger |  | missing |  | (no route reached it) |
| `rewards.checkAndAwardAchievements` | rewards.ledger |  | missing |  | (no route reached it) |
| `rewards.getRewards` | rewards.ledger | `rewards.ledger.balance` | on line |  | (no route reached it) |
| `rewards.getRewardsAsOf` | rewards.ledger |  | missing |  | (no route reached it) |
| `rewards.getRewardsHistory` | rewards.ledger |  | missing |  | (no route reached it) |
| `rewards.getRewardsRangeHistory` | rewards.ledger |  | missing |  | (no route reached it) |
| `rewards.initializeRewards` | rewards.ledger |  | missing |  | (no route reached it) |

### identity (59 functions, 32 have a v1 home, 27 missing)

| Function before 6 Nov | v1 module | v1 capability | Status | Still called now | Phone routes that reached it |
|---|---|---|---|---|---|
| `identity.getClassroomCapacitySummary` | identity |  | missing |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `identity.getMyInternalId` | identity | `identity.session` | on line | 1 | (modal)/create-group, (modal)/create-post, community/announcements +23 |
| `identity.identifyActiveCitizen` | identity | `identity.session` | on line | 2 | (modal)/create-group, (modal)/create-post, community/groups +20 |
| `identity.modifyUserProfile` | identity |  | missing |  | (kept routes only) |
| `identity.resolveWorkspaceContext` | identity | `identity.scopes` | on line |  | (kept routes only) |
| `orpc:identity.identifyActiveCitizen` | identity |  | missing |  | (no route reached it) |
| `orpc:identity.modifyUserProfile` | identity |  | missing |  | (no route reached it) |
| `orpc:identity.selectActiveScope` | identity |  | missing |  | (no route reached it) |
| `auth.cancelAccountDeletionRequest` | identity (Supabase Auth) | `identity.deletion.cancel` | on line | 1 | (no route reached it) |
| `auth.challengeAndVerifyTotp` | identity (Supabase Auth) |  | Supabase Auth (kept) | 1 | (no route reached it) |
| `auth.getAccountLifecycleStatus` | identity (Supabase Auth) | `identity.deletion.status` | on line | 1 | (no route reached it) |
| `auth.getAuthSession` | identity (Supabase Auth) |  | Supabase Auth (kept) | 18 | (kept routes only) |
| `auth.isAnonymous` | identity (Supabase Auth) |  | Supabase Auth (kept) | 1 | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +1 |
| `auth.linkAnonymousEmail` | identity (Supabase Auth) |  | Supabase Auth (kept) | 2 | (kept routes only) |
| `auth.linkAnonymousToEmail` | identity (Supabase Auth) |  | Supabase Auth (kept) | 1 | (no route reached it) |
| `auth.linkGoogleIdentity` | identity (Supabase Auth) |  | Supabase Auth (kept) | 2 | (kept routes only) |
| `auth.linkOAuthIdentity` | identity (Supabase Auth) |  | Supabase Auth (kept) | 3 | (kept routes only) |
| `auth.listMfaFactors` | identity (Supabase Auth) |  | Supabase Auth (kept) | 1 | (no route reached it) |
| `auth.onAuthStateChange` | identity (Supabase Auth) |  | Supabase Auth (kept) | 2 | (no route reached it) |
| `auth.registerPasskey` | identity (Supabase Auth) |  | Supabase Auth (kept) | 1 | (no route reached it) |
| `auth.requestAccountDeletion` | identity (Supabase Auth) | `identity.deletion.request` | on line | 1 | (no route reached it) |
| `auth.requestPasswordReauthentication` | identity (Supabase Auth) |  | Supabase Auth (kept) | 1 | (no route reached it) |
| `auth.requestPasswordRecovery` | identity (Supabase Auth) |  | Supabase Auth (kept) | 1 | (kept routes only) |
| `auth.setSession` | identity (Supabase Auth) |  | Supabase Auth (kept) | 1 | (no route reached it) |
| `auth.signIn` | identity (Supabase Auth) |  | Supabase Auth (kept) | 3 | (kept routes only) |
| `auth.signInAnonymously` | identity (Supabase Auth) |  | Supabase Auth (kept) | 2 | (kept routes only) |
| `auth.signInWithGoogleIdToken` | identity (Supabase Auth) |  | Supabase Auth (kept) | 4 | (kept routes only) |
| `auth.signInWithMagicLink` | identity (Supabase Auth) |  | Supabase Auth (kept) | 2 | (kept routes only) |
| `auth.signInWithOAuth` | identity (Supabase Auth) |  | Supabase Auth (kept) | 3 | (kept routes only) |
| `auth.signInWithPasskey` | identity (Supabase Auth) |  | Supabase Auth (kept) | 1 | (no route reached it) |
| `auth.signOut` | identity (Supabase Auth) |  | Supabase Auth (kept) | 6 | (modal)/app-settings, profile/settings |
| `auth.signUp` | identity (Supabase Auth) |  | Supabase Auth (kept) | 1 | (no route reached it) |
| `auth.updatePassword` | identity (Supabase Auth) |  | Supabase Auth (kept) | 1 | (no route reached it) |
| `deviceTrust.getCurrentDeviceTrust` | identity / devices |  | missing | 1 | (no route reached it) |
| `deviceTrust.getInstallId` | identity / devices |  | missing | 3 | (no route reached it) |
| `deviceTrust.getSecuritySummary` | identity / devices |  | missing |  | (no route reached it) |
| `deviceTrust.isCurrentDeviceTrusted` | identity / devices |  | missing | 1 | (no route reached it) |
| `deviceTrust.logAuditEvent` | identity / devices |  | missing | 7 | (no route reached it) |
| `deviceTrust.performLogAuditEventIntent` | identity / devices |  | missing |  | (no route reached it) |
| `deviceTrust.performRevokeMyInstallSecuritySessionsIntent` | identity / devices |  | missing |  | (no route reached it) |
| `deviceTrust.performRevokeMyOtherSecuritySessionsIntent` | identity / devices |  | missing |  | (no route reached it) |
| `deviceTrust.performRevokeMySecuritySessionIntent` | identity / devices |  | missing |  | (no route reached it) |
| `deviceTrust.performUnlinkMyDeviceIntent` | identity / devices |  | missing |  | (no route reached it) |
| `deviceTrust.revokeAllSessions` | identity / devices |  | missing |  | (no route reached it) |
| `deviceTrust.revokeMyInstallSecuritySessions` | identity / devices |  | missing |  | (no route reached it) |
| `deviceTrust.revokeSession` | identity / devices |  | missing |  | (no route reached it) |
| `deviceTrust.syncCurrentAccountDevice` | identity / devices |  | missing | 1 | (no route reached it) |
| `deviceTrust.touchCurrentDevice` | identity / devices |  | missing | 1 | (no route reached it) |
| `deviceTrust.trustDevice` | identity / devices |  | missing |  | (no route reached it) |
| `deviceTrust.unlinkDevice` | identity / devices |  | missing |  | (no route reached it) |
| `deviceTrust.upsertCurrentSecuritySession` | identity / devices |  | missing |  | (no route reached it) |
| `onboarding.completeOnboarding` | identity / ops.enrolment | `identity.createInitialBond` | on line |  | (kept routes only) |
| `onboarding.createFounderSchoolBond` | identity / ops.enrolment | `ops.institutions.provision` | on line |  | workspace/classroom/[classroomId]/index, workspace/classroom/index, workspace/classroom/reflect +4 |
| `onboarding.createInitialBond` | identity / ops.enrolment | `identity.createInitialBond` | on line |  | (kept routes only) |
| `onboarding.getActivePerspective` | identity / ops.enrolment | `identity.entry` | on line |  | (kept routes only) |
| `onboarding.requestSchoolJoin` | identity / ops.enrolment |  | missing |  | workspace/classroom/index |
| `orpc:onboarding.completeOnboarding` | identity / ops.enrolment |  | missing |  | (no route reached it) |
| `orpc:onboarding.completeProfile` | identity / ops.enrolment |  | missing |  | (no route reached it) |
| `orpc:onboarding.createInitialBond` | identity / ops.enrolment |  | missing |  | (no route reached it) |

### consent (1 functions, 0 have a v1 home, 1 missing)

| Function before 6 Nov | v1 module | v1 capability | Status | Still called now | Phone routes that reached it |
|---|---|---|---|---|---|
| `privacy.getPrivacyLedger` | consent |  | missing |  | profile/privacy-ledger, workspace/classroom/[classroomId]/index, workspace/classroom/index |

### files (1 functions, 0 have a v1 home, 1 missing)

| Function before 6 Nov | v1 module | v1 capability | Status | Still called now | Phone routes that reached it |
|---|---|---|---|---|---|
| `media.upload` | files |  | missing |  | (no route reached it) |

### records (1 functions, 0 have a v1 home, 1 missing)

| Function before 6 Nov | v1 module | v1 capability | Status | Still called now | Phone routes that reached it |
|---|---|---|---|---|---|
| `history.getForRecord` | records |  | missing | 1 | workspace/admin |

### platform (5 functions, 0 have a v1 home, 5 missing)

| Function before 6 Nov | v1 module | v1 capability | Status | Still called now | Phone routes that reached it |
|---|---|---|---|---|---|
| `workspaceLayout.getWorkspaceLayout` | platform (layout) |  | missing |  | (no route reached it) |
| `growthSignals.emitSilent` | platform (signals) |  | missing | 1 | community/profile/[id], library/collections/[id], library/map +22 |
| `tracking.getExploredFeatures` | platform (signals) |  | missing |  | (no route reached it) |
| `tracking.logFeatureUsage` | platform (signals) |  | missing |  | (no route reached it) |
| `orpc:sync.uploadBatch` | platform (sync) |  | missing |  | (no route reached it) |

### none (1 functions, 0 have a v1 home, 1 missing)

| Function before 6 Nov | v1 module | v1 capability | Status | Still called now | Phone routes that reached it |
|---|---|---|---|---|---|
| `moonPhase.getCurrentMoonPhase` | none needed (computed) |  | missing | 1 | community/profile/[id], profile/full/[id], profile/public/[id] +6 |
