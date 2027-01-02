---
title: "Domain Index"
status: "active"
created: 2026-11-02
updated: 2026-11-02
author: "Naveen"
scribe: "Claude"
tags: [architecture, domains, subdomains, index, reference]
---

# Domain Index

Every domain and subdomain in Gurudevi, with the state of its card and module. This is
the list the module skeleton is built from (see [module structure](../module-structure.md)).
How to write a card is in the [domain design method](../domain-design-method.md). The
subdomains are a first draft from the [platform map](../platform-map.md); the owner
confirms or changes them before cards are written.

Status words: **skeleton** (framed in the module catalog with a default-deny Cedar
namespace, no card yet), **card** (card written, decisions open), **admitted** (card
approved, layers ready, contract and policy exist), **retired**.

The catalog that frames every module is `apps/sanctuary-api/src/modules/catalog.ts`.
Its fitness test fails if this index and the catalog disagree, if the router exposes a
namespace that isn't admitted, or if a domain lacks its Cedar namespace in
`packages/policies/src/modules/`.

## Business domains

| Domain | Namespace | Subdomain | Namespace | Status |
| --- | --- | --- | --- | --- |
| Wellbeing | `wellbeing` | Mood and energy | `wellbeing.mood` | admitted ([card](wellbeing/mood.md)) |
| | | Journals and thought records | `wellbeing.journal` | admitted ([card](wellbeing/journal.md)) |
| | | Reflection | `wellbeing.reflection` | skeleton |
| | | Practice and goals | `wellbeing.practice` | admitted ([card](wellbeing/practice.md)) |
| Learning | `learning` | Classrooms | `learning.classrooms` | admitted ([card](learning/classrooms.md)) |
| | | Teaching relations | `learning.relations` | admitted, moments only ([card](learning/relations.md)) |
| | | Lessons and materials | `learning.lessons` | admitted ([card](learning/lessons.md)) |
| | | Assignments and submissions | `learning.assignments` | admitted ([card](learning/assignments.md)) |
| | | Assessments and quizzes | `learning.assessments` | card ([draft](learning/assessments.md)) |
| | | Grading | `learning.grading` | admitted ([card](learning/grading.md)) |
| | | Classroom notes | `learning.notes` | admitted ([card](learning/notes.md)) |
| Institution operations | `ops` | Schools and academic structure | `ops.institutions` | admitted (`provision`, `handleAvailable`, `update`, `createInviteCode`, `listInviteCodes`, `revokeInviteCode`, `school`, `classrooms`, `everySchool`, `totals`, `structure`, `addSection`, `closeSection`, `addGrade`, `drawCycle`, `redrawCycle`, `openClass`, `closeClass`; [card](ops/institutions.md)) |
| | | Enrolment | `ops.enrolment` | admitted (`classMembers`, `unplaced`, `place`, `move`, `endPlacement`, `assignTeacher`, `endAssignment`; [card](ops/enrolment.md)) |
| | | Timetables | `ops.timetables` | skeleton |
| | | Attendance | `ops.attendance` | admitted (`myClasses`, `roll`, `markRoll`, `correctMark`, `history`, `mine`, `schoolDay`, `report`; [card](ops/attendance.md)) |
| | | Staff and workforce | `ops.staff` | admitted (`writeNote`, `pinNote`, `checkNote`, `withdrawNote`, `notes`, `checkIn`, `checkOut`, `myPresence`, `requestLeave`, `withdrawLeave`, `grantLeave`, `refuseLeave`, `myLeaves`, `schoolLeaves`, `today`; [card](ops/staff.md)) |
| | | Welfare | `ops.welfare` | skeleton |
| | | Inventory | `ops.inventory` | admitted ([card](ops/inventory.md)) |
| | | Events and forms | `ops.events` | admitted ([card](ops/events.md)) |
| | | Fees and accounting | `ops.finance` | skeleton |
| | | Tutoring institutes | `ops.tutoring` | skeleton |
| Family and guardianship | `family` | Guardian verification | `family.verification` | admitted ([card](family/verification.md)) |
| | | Guardian access | `family.access` | admitted ([card](family/access.md)) |
| Community and messaging | `community` | Groups | `community.groups` | admitted (`list`, `get`, `create`, `update`, `join`, `leave`, `members`, `decide`, `acceptAll`, `setRole`, `remove`; [card](community/groups.md)) |
| | | Posts and reactions | `community.posts` | admitted (`feed`, `write`, `edit`, `remove`, `comments`, `comment`, `removeComment`, `react`, `unreact`, `vote`, `missions`, `startMission`, `endorse`, `unendorse`, `resonance`; [card](community/posts.md)) |
| | | Conversations | `community.conversations` | admitted (`list`, `open`, `messages`, `send`, `unsend`, `groupMessages`, `sendToGroup`, `unsendInGroup`; [card](community/conversations.md)) |
| | | Notices | `community.notices` | admitted (`classes`, `settings`, `preview`, `list`, `board`, `schedule`, `reschedule`, `cancel`, `setQuietHours`; [card](community/notices.md)) |
| | | Moderation and safety | `community.moderation` | admitted (`block`, `unblock`, `blocked`, `blockStatus`, `report`, `reports`; [card](community/moderation.md)) |
| Library and commons | `library` | Resources | `library.resources` | admitted ([card](library/resources.md)) |
| | | Collections | `library.collections` | admitted ([card](library/collections.md)) |
| | | Authoring and review | `library.editorial` | skeleton |
| | | Media | `library.media` | skeleton |
| | | Public commons | `library.commons` | skeleton |
| Journey and profile | `journey` | Profile | `journey.profile` | admitted ([card](journey/profile.md)) |
| | | Life record | `journey.record` | admitted ([card](journey/record.md)) |
| | | Achievements and milestones | `journey.achievements` | skeleton |
| | | Careers and portfolio | `journey.portfolio` | skeleton |
| | | Transitions | `journey.transitions` | skeleton |
| Rewards | `rewards` | Ledger | `rewards.ledger` | admitted ([card](rewards/ledger.md)) |
| AI and agents | `agents` | Assistance | `agents.assist` | skeleton |
| | | Agent runs and proposals | `agents.runs` | skeleton |
| | | Delegation grants | `agents.delegation` | skeleton |
| | | Agent memory | `agents.memory` | admitted ([card](agents/memory.md)) |

## Platform modules

| Module | Namespace | Status |
| --- | --- | --- |
| Identity and accounts | `identity` | admitted (`session`, `scopes`, `entry`, `createInitialBond`, `syncGrant`, `deletion.status`, `deletion.request`, `deletion.cancel`, `preferences.get`, `preferences.update`, `preferences.layout`, `preferences.saveLayout`, `preferences.resetLayout`; [card](platform/identity.md)) |
| Bonds and authority | `authority` | admitted (`refreshSnapshot`; boundary in `security.ts`; domain namespaces permit nothing yet; [card](platform/authority.md)) |
| Durable operations | `operations` | skeleton (store and dispatcher implemented internally) |
| Request budgets | `budgets` | skeleton |
| Devices and trust | `devices` | admitted (`list`, `register`, `unlink`, `sessions`, `signOut`, `signOutOthers`, `events`, `setPushAddress`, `stopPush`; [card](platform/devices.md)) |
| Consent, privacy and minors | `consent` | skeleton |
| Audit | `audit` | skeleton |
| Records lifecycle | `records` | skeleton |
| Notifications and delivery | `notify` | admitted (`list`, `unreadCount`, `markRead`, `markAllRead`, `settings`, `updateSettings`; [card](platform/notify.md)) |
| Files and media | `files` | skeleton |
| Search | `search` | skeleton |
| Time and calendar | `calendar` | skeleton |
| Entitlements and billing | `entitlements` | skeleton |
| Integrations | `integrations` | skeleton |
| Exports | `exports` | skeleton |

## Channels

| Channel | Status |
| --- | --- |
| App (oRPC `/api/v1` for mobile and web) | admitted |
| Workers and schedules | skeleton |
| Messaging bots (WhatsApp and others) | skeleton |
| User MCP and external agents | skeleton |
| Partner standards (OneRoster, LTI …) | skeleton |
| Support and operators | skeleton |

How a channel is admitted, and the full list with WebMCP and others:
[channel admission model](../channel-admission-model.md).

## <a id="open-decisions"></a>Open decisions

- Attendance: owned by Learning or Institution operations.
- Rewards: its own domain or part of Journey.
- ~~Citizenship classes and names~~: decided. Citizenship is part of each bond
  (`FIRST_CLASS`, `SECOND_CLASS`, `THIRD_CLASS`); see the
  [authority model](../authority-model.md#citizenship-is-part-of-every-bond).
- The capacity list, as a decision record.
- One Postgres schema per domain or prefixed tables (see [module structure](../module-structure.md#decisions-for-the-owner)).
- Which vertical slice proves the frame first.
