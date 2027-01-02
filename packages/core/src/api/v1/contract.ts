import { oc, type RouterContract, type RouterContractClient } from '@orpc/contract';
import { z } from 'zod';
import { isEdloveAccountId } from '../../logic/schemas/edloveUuidV8';
import { SchoolLevelSchema } from '../../logic/schemas/school.schema';
import { devicesContract } from './generated/devices';
import { notifyContract } from './generated/notify';
import { identityPreferencesContract } from './generated/identity.preferences';
import { opsAttendanceContract } from './generated/ops.attendance';
import { opsEventsContract } from './generated/ops.events';
import { opsInventoryContract } from './generated/ops.inventory';
import { opsEnrolmentContract } from './generated/ops.enrolment';
import { communityGroupsContract } from './generated/community.groups';
import { communityConversationsContract } from './generated/community.conversations';
import { communityModerationContract } from './generated/community.moderation';
import { communityNoticesContract } from './generated/community.notices';
import { communityPostsContract } from './generated/community.posts';
import { familyVerificationContract } from './generated/family.verification';
import { journeyProfileContract } from './generated/journey.profile';
import { wellbeingJournalContract } from './generated/wellbeing.journal';
import { wellbeingPracticeContract } from './generated/wellbeing.practice';
import { libraryCollectionsContract } from './generated/library.collections';
import { libraryResourcesContract } from './generated/library.resources';
import { opsInstitutionsContract } from './generated/ops.institutions';
import { opsStaffContract } from './generated/ops.staff';
import { learningAssignmentsContract } from './generated/learning.assignments';
import { learningClassroomsContract } from './generated/learning.classrooms';
import { learningGradingContract } from './generated/learning.grading';
import { learningLessonsContract } from './generated/learning.lessons';
import { learningNotesContract } from './generated/learning.notes';
import { learningRelationsContract } from './generated/learning.relations';

const foundation = oc.errors({
  UNAUTHORIZED: {},
  FORBIDDEN: {},
  SERVICE_UNAVAILABLE: {},
  TOO_MANY_REQUESTS: {},
});
// What a person may choose for themselves. Principals come by invite only; founder and
// admin bonds are provisioned by the server.
export const INITIAL_BOND_CAPACITIES = ['teacher', 'student', 'guardian'] as const;
export type InitialBondCapacity = (typeof INITIAL_BOND_CAPACITIES)[number];

export const InitialBondInput = z.strictObject({
  capacity: z.enum(INITIAL_BOND_CAPACITIES),
  displayName: z.string().trim().min(1).max(80),
});

// A sync grant: the signed token a device presents to the PowerSync service, for one account.
export const SyncGrant = z.strictObject({
  accountId: z.string().refine(isEdloveAccountId),
  endpoint: z.url(),
  token: z.string().min(1),
  expiresAt: z.number().int().positive(),
});
export type SyncGrant = z.infer<typeof SyncGrant>;

const scope = z.strictObject({
  bondId: z.uuid(),
  entityId: z.string(),
  entityType: z.string(),
  capacity: z.string(),
  citizenship: z.enum(['FIRST_CLASS', 'SECOND_CLASS', 'THIRD_CLASS']),
  admission: z.enum(['available', 'unsupported', 'denied']),
});

const DELETION_STATUSES = [
  'pending_verification',
  'scheduled',
  'cancelled',
  'completed',
  'blocked',
] as const;

/**
 * Where the account's deletion request stands. Requesting begins a review; it never erases the
 * account. `reason` says why the request is where it is (for example `fresh_authentication_required`).
 */
export const AccountDeletion = z.strictObject({
  status: z.enum(DELETION_STATUSES),
  requestId: z.uuid().nullable(),
  requestedAt: z.iso.datetime({ offset: true }).nullable(),
  scheduledFor: z.iso.datetime({ offset: true }).nullable(),
  reason: z.string(),
});
export type AccountDeletion = z.infer<typeof AccountDeletion>;

export const ProvisionSchoolInput = z.strictObject({
  name: z.string().trim().min(1).max(120),
  handle: z.string().trim().min(1).max(80),
  type: SchoolLevelSchema,
  idempotencyKey: z.string().uuid(),
});
export type ProvisionSchoolInput = z.infer<typeof ProvisionSchoolInput>;

export const ProvisionSchoolResult = z.strictObject({
  schoolId: z.string().uuid(),
  groupId: z.string().uuid().nullable().optional(),
  groupFailed: z.boolean().optional(),
});
export type ProvisionSchoolResult = z.infer<typeof ProvisionSchoolResult>;

export const HandleAvailableInput = z.strictObject({
  handle: z.string().trim().min(1).max(80),
});
export type HandleAvailableInput = z.infer<typeof HandleAvailableInput>;

export const HandleAvailableResult = z.strictObject({
  available: z.boolean(),
});
export type HandleAvailableResult = z.infer<typeof HandleAvailableResult>;

export const UpdateInstitutionInput = z.strictObject({
  schoolId: z.string().uuid(),
  name: z.string().trim().min(1).max(120).optional(),
  handle: z.string().trim().min(1).max(80).optional(),
  type: SchoolLevelSchema.optional(),
  avatarUrl: z.string().url().nullable().optional(),
  customBranding: z.record(z.string(), z.unknown()).nullable().optional(),
  timezone: z.string().min(1).max(80).optional(),
  guardianVerificationPolicy: z.enum(['open', 'strict']).optional(),
});
export type UpdateInstitutionInput = z.infer<typeof UpdateInstitutionInput>;

export const UpdateInstitutionResult = z.strictObject({
  success: z.boolean(),
  schoolId: z.string().uuid(),
});
export type UpdateInstitutionResult = z.infer<typeof UpdateInstitutionResult>;

export const CreateInviteCodeInput = z.strictObject({
  schoolId: z.string().uuid(),
  role: z.enum(['teacher', 'student', 'staff', 'guardian']),
  maxUses: z.number().int().positive().nullable().optional(),
  invitationText: z.string().max(255).optional(),
});
export type CreateInviteCodeInput = z.infer<typeof CreateInviteCodeInput>;

export const InviteCodeItem = z.strictObject({
  id: z.string().uuid(),
  schoolId: z.string().uuid(),
  code: z.string(),
  role: z.string(),
  maxUses: z.number().int().nullable(),
  usesCount: z.number().int(),
  invitationText: z.string().nullable(),
  isActive: z.boolean(),
  createdAt: z.string(),
});
export type InviteCodeItem = z.infer<typeof InviteCodeItem>;

export const CreateInviteCodeResult = z.strictObject({
  inviteCode: InviteCodeItem,
});
export type CreateInviteCodeResult = z.infer<typeof CreateInviteCodeResult>;

export const ListInviteCodesInput = z.strictObject({
  schoolId: z.string().uuid(),
});
export type ListInviteCodesInput = z.infer<typeof ListInviteCodesInput>;

export const ListInviteCodesResult = z.strictObject({
  inviteCodes: z.array(InviteCodeItem),
});
export type ListInviteCodesResult = z.infer<typeof ListInviteCodesResult>;

export const RevokeInviteCodeInput = z.strictObject({
  schoolId: z.string().uuid(),
  codeId: z.string().uuid(),
});
export type RevokeInviteCodeInput = z.infer<typeof RevokeInviteCodeInput>;

export const RevokeInviteCodeResult = z.strictObject({
  success: z.boolean(),
});
export type RevokeInviteCodeResult = z.infer<typeof RevokeInviteCodeResult>;

const libraryFoundation = oc.errors({
  UNAUTHORIZED: {},
  FORBIDDEN: {},
  NOT_FOUND: {},
  SERVICE_UNAVAILABLE: {},
  TOO_MANY_REQUESTS: {},
});

export const LibraryEngagementTypeSchema = z.enum(['view', 'use', 'endorse', 'bookmark']);
export type LibraryEngagementType = z.infer<typeof LibraryEngagementTypeSchema>;

export const LibraryResourceSummarySchema = z.strictObject({
  id: z.string().uuid(),
  title: z.string(),
  description: z.string().nullable(),
  type: z.string(),
  format: z.string(),
  url: z.string().nullable(),
  thumbnailUrl: z.string().nullable(),
  subjects: z.array(z.string()),
  topics: z.array(z.string()),
  grades: z.array(z.number().int()),
  verified: z.boolean(),
  visibility: z.string(),
  creatorName: z.string().nullable(),
  views: z.number().int().nonnegative(),
  usesCount: z.number().int().nonnegative(),
  endorsements: z.number().int().nonnegative(),
  bookmarks: z.number().int().nonnegative(),
});
export type LibraryResourceSummary = z.infer<typeof LibraryResourceSummarySchema>;

export const LibraryResourcesListInput = z.strictObject({
  query: z.string().trim().max(120).optional(),
  subject: z.string().trim().max(80).optional(),
  type: z.string().trim().max(60).optional(),
  grade: z.number().int().min(1).max(13).optional(),
  limit: z.number().int().min(1).max(100).default(24),
  offset: z.number().int().min(0).default(0),
});
export type LibraryResourcesListInput = z.infer<typeof LibraryResourcesListInput>;

export const LibraryResourcesListResult = z.strictObject({
  items: z.array(LibraryResourceSummarySchema),
  total: z.number().int().nonnegative(),
});
export type LibraryResourcesListResult = z.infer<typeof LibraryResourcesListResult>;

export const LibraryResourceGetInput = z.strictObject({
  id: z.string().uuid(),
});
export type LibraryResourceGetInput = z.infer<typeof LibraryResourceGetInput>;

export const LibraryEngageInput = z.strictObject({
  resourceId: z.string().uuid(),
  engagementType: LibraryEngagementTypeSchema,
  classroomId: z.string().uuid().optional(),
  idempotencyKey: z.string().uuid().optional(),
});
export type LibraryEngageInput = z.infer<typeof LibraryEngageInput>;

export const LibraryEngageResult = z.strictObject({
  success: z.boolean(),
});
export type LibraryEngageResult = z.infer<typeof LibraryEngageResult>;

export const LibraryCollectionSummarySchema = z.strictObject({
  id: z.string().uuid(),
  name: z.string(),
  description: z.string().nullable(),
  thumbnailUrl: z.string().nullable(),
  visibility: z.string(),
  subjects: z.array(z.string()),
  grades: z.array(z.number().int()),
  isOfficial: z.boolean(),
  resourceIds: z.array(z.string()),
  forks: z.number().int().nonnegative(),
  usedByCount: z.number().int().nonnegative(),
  endorsements: z.number().int().nonnegative(),
});
export type LibraryCollectionSummary = z.infer<typeof LibraryCollectionSummarySchema>;

export const LibraryCollectionsListInput = z.strictObject({
  subject: z.string().trim().max(80).optional(),
  limit: z.number().int().min(1).max(100).default(24),
  offset: z.number().int().min(0).default(0),
});
export type LibraryCollectionsListInput = z.infer<typeof LibraryCollectionsListInput>;

export const LibraryCollectionsListResult = z.strictObject({
  items: z.array(LibraryCollectionSummarySchema),
  total: z.number().int().nonnegative(),
});
export type LibraryCollectionsListResult = z.infer<typeof LibraryCollectionsListResult>;

export const LibraryCollectionGetInput = z.strictObject({
  id: z.string().uuid(),
});
export type LibraryCollectionGetInput = z.infer<typeof LibraryCollectionGetInput>;

export const LibraryCollectionDetailSchema = LibraryCollectionSummarySchema.extend({
  resources: z.array(LibraryResourceSummarySchema),
});
export type LibraryCollectionDetail = z.infer<typeof LibraryCollectionDetailSchema>;

export const LibraryBookmarkedListInput = z.strictObject({
  limit: z.number().int().min(1).max(100).default(40),
  offset: z.number().int().min(0).default(0),
});
export type LibraryBookmarkedListInput = z.infer<typeof LibraryBookmarkedListInput>;

export const LibraryCountsResult = z.strictObject({
  resources: z.number().int().nonnegative(),
  collections: z.number().int().nonnegative(),
});
export type LibraryCountsResult = z.infer<typeof LibraryCountsResult>;

export const LibraryCollectionForkInput = z.strictObject({
  id: z.string().uuid(),
  idempotencyKey: z.string().uuid().optional(),
});
export type LibraryCollectionForkInput = z.infer<typeof LibraryCollectionForkInput>;

export const LibraryCollectionForkResult = LibraryCollectionSummarySchema;
export type LibraryCollectionForkResult = z.infer<typeof LibraryCollectionForkResult>;

// ─── Wellbeing · Mood ────────────────────────────────────────────────────────
export const MoodLogItemSchema = z.strictObject({
  id: z.string().uuid(),
  moodScore: z.number().int(),
  mood: z.string().nullable(),
  note: z.string().nullable(),
  createdAt: z.string(),
});
export type MoodLogItem = z.infer<typeof MoodLogItemSchema>;

export const MoodListInput = z.strictObject({
  limit: z.number().int().min(1).max(100).default(30),
});
export type MoodListInput = z.infer<typeof MoodListInput>;

export const MoodListResult = z.strictObject({
  items: z.array(MoodLogItemSchema),
});
export type MoodListResult = z.infer<typeof MoodListResult>;

export const MoodLogInput = z.strictObject({
  moodScore: z.number().int().min(1).max(10),
  mood: z.string().trim().max(60).optional(),
  note: z.string().trim().max(1000).optional(),
  idempotencyKey: z.string().uuid().optional(),
});
export type MoodLogInput = z.infer<typeof MoodLogInput>;

// ─── Learning · Classrooms ───────────────────────────────────────────────────
export const ClassroomSummarySchema = z.strictObject({
  id: z.string().uuid(),
  schoolId: z.string().nullable(),
  teacherId: z.string().nullable(),
  name: z.string(),
  handle: z.string().nullable(),
  subject: z.string().nullable(),
  description: z.string().nullable(),
});
export type ClassroomSummary = z.infer<typeof ClassroomSummarySchema>;

export const ClassroomListInput = z.strictObject({
  schoolId: z.string().uuid().optional(),
  limit: z.number().int().min(1).max(100).default(40),
});
export type ClassroomListInput = z.infer<typeof ClassroomListInput>;

export const ClassroomListResult = z.strictObject({
  items: z.array(ClassroomSummarySchema),
});
export type ClassroomListResult = z.infer<typeof ClassroomListResult>;

// ─── Ops · Events ────────────────────────────────────────────────────────────
export const SchoolEventSummarySchema = z.strictObject({
  id: z.string().uuid(),
  schoolId: z.string().nullable(),
  title: z.string(),
  description: z.string().nullable(),
  date: z.string(),
  time: z.string().nullable(),
  location: z.string().nullable(),
  type: z.string(),
  requiresRsvp: z.boolean(),
});
export type SchoolEventSummary = z.infer<typeof SchoolEventSummarySchema>;

export const SchoolEventListInput = z.strictObject({
  schoolId: z.string().uuid().optional(),
  limit: z.number().int().min(1).max(100).default(30),
});
export type SchoolEventListInput = z.infer<typeof SchoolEventListInput>;

export const SchoolEventListResult = z.strictObject({
  items: z.array(SchoolEventSummarySchema),
});
export type SchoolEventListResult = z.infer<typeof SchoolEventListResult>;

// ─── Family · Access ─────────────────────────────────────────────────────────
export const FamilyLinkSummarySchema = z.strictObject({
  id: z.string().uuid(),
  studentId: z.string(),
  guardianId: z.string(),
  relationshipType: z.string(),
  verificationStatus: z.string(),
  createdAt: z.string(),
  /** The other person's shown name (the student for a guardian, the guardian for a student). */
  otherName: z.string().nullable(),
});
export type FamilyLinkSummary = z.infer<typeof FamilyLinkSummarySchema>;

export const FamilyAccessListResult = z.strictObject({
  items: z.array(FamilyLinkSummarySchema),
});
export type FamilyAccessListResult = z.infer<typeof FamilyAccessListResult>;

// ─── Community · Groups ──────────────────────────────────────────────────────
export const CommunityGroupSummarySchema = z.strictObject({
  id: z.string().uuid(),
  schoolId: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  groupType: z.string().nullable(),
  joinPolicy: z.string().nullable(),
  isPublic: z.boolean(),
});
export type CommunityGroupSummary = z.infer<typeof CommunityGroupSummarySchema>;

export const CommunityGroupListInput = z.strictObject({
  schoolId: z.string().uuid().optional(),
  limit: z.number().int().min(1).max(100).default(30),
});
export type CommunityGroupListInput = z.infer<typeof CommunityGroupListInput>;

export const CommunityGroupListResult = z.strictObject({
  items: z.array(CommunityGroupSummarySchema),
});
export type CommunityGroupListResult = z.infer<typeof CommunityGroupListResult>;

// ─── Journey · Record ────────────────────────────────────────────────────────
export const JourneyGrowthStateSchema = z.strictObject({
  bhumiStage: z.string(),
  banyanStage: z.string().nullable(),
  riverStage: z.string().nullable(),
  crystalTier: z.string().nullable(),
  presenceSignals: z.number().int().nonnegative(),
  nourishingSignals: z.number().int().nonnegative(),
  witnessingSignals: z.number().int().nonnegative(),
  weavingSignals: z.number().int().nonnegative(),
});
export type JourneyGrowthState = z.infer<typeof JourneyGrowthStateSchema>;

// ─── Rewards · Ledger ────────────────────────────────────────────────────────
export const RewardsBalanceSchema = z.strictObject({
  balance: z.number().int(),
  totalEarned: z.number().int().nonnegative(),
  totalSpent: z.number().int().nonnegative(),
  dailyCount: z.number().int().nonnegative(),
});
export type RewardsBalance = z.infer<typeof RewardsBalanceSchema>;

// ─── Agents · Memory ─────────────────────────────────────────────────────────
export const AgentMessageSummarySchema = z.strictObject({
  id: z.string().uuid(),
  threadId: z.string(),
  role: z.string(),
  content: z.string(),
  privacyMode: z.string(),
  createdAt: z.string(),
});
export type AgentMessageSummary = z.infer<typeof AgentMessageSummarySchema>;

export const AgentMemoryListInput = z.strictObject({
  threadId: z.string().trim().max(120).optional(),
  limit: z.number().int().min(1).max(100).default(40),
});
export type AgentMemoryListInput = z.infer<typeof AgentMemoryListInput>;

export const AgentMemoryListResult = z.strictObject({
  items: z.array(AgentMessageSummarySchema),
});
export type AgentMemoryListResult = z.infer<typeof AgentMemoryListResult>;

export const appContract = {
  identity: {
    session: foundation.input(z.undefined()).output(
      z.strictObject({
        accountId: z.string().refine(isEdloveAccountId),
        expiresAt: z.number().int().positive(),
      }),
    ),
    scopes: foundation.input(z.undefined()).output(z.strictObject({ scopes: z.array(scope) })),
    // What a client reads to enter. Which bond is active stays the client's choice among these;
    // every command re-checks the bond it names.
    entry: foundation.input(z.undefined()).output(
      z.strictObject({
        accountId: z.string().refine(isEdloveAccountId),
        displayName: z.string().nullable(),
        onboardingCompleted: z.boolean(),
        scopes: z.array(scope),
      }),
    ),
    // The one way a signed-in person gets in. Returns the existing personal bond on retry.
    createInitialBond: foundation.input(InitialBondInput).output(scope),
    // The short-lived token a device presents to the PowerSync service. Never outlives the
    // session that asked for it; the device asks again when PowerSync needs a fresh one.
    syncGrant: foundation.input(z.undefined()).output(SyncGrant),
    // The account's own deletion request. Asking again returns the open request.
    deletion: {
      status: foundation.input(z.undefined()).output(AccountDeletion.nullable()),
      request: foundation.input(z.undefined()).output(AccountDeletion),
      cancel: foundation.input(z.undefined()).output(AccountDeletion),
    },
    // Generated from ontology/api/platform/preferences.tsp; change the spec, not this.
    preferences: identityPreferencesContract,
  },
  authority: {
    // Issues the signed offline permission snapshot for one bond. The device stores it and
    // checks the signature before use, so this works without sync.
    refreshSnapshot: foundation.input(z.strictObject({ bondId: z.uuid() })).output(
      z.strictObject({
        generatedAt: z.iso.datetime(),
        expiresAt: z.iso.datetime(),
        userId: z.string(),
        activeBondId: z.uuid(),
        activeEntityId: z.string(),
        activeEntityType: z.string(),
        schoolId: z.string().nullable(),
        policyVersion: z.string().min(1),
        permissions: z.record(z.string(), z.record(z.string(), z.boolean())),
        temporalHints: z.record(
          z.string(),
          z.strictObject({ deadline: z.string().optional(), availableFrom: z.string().optional() }),
        ),
        signature: z.string().min(1),
      }),
    ),
  },
  ops: {
    institutions: {
      handleAvailable: foundation.input(HandleAvailableInput).output(HandleAvailableResult),
      provision: foundation.input(ProvisionSchoolInput).output(ProvisionSchoolResult),
      update: foundation.input(UpdateInstitutionInput).output(UpdateInstitutionResult),
      createInviteCode: foundation.input(CreateInviteCodeInput).output(CreateInviteCodeResult),
      listInviteCodes: foundation.input(ListInviteCodesInput).output(ListInviteCodesResult),
      revokeInviteCode: foundation.input(RevokeInviteCodeInput).output(RevokeInviteCodeResult),
      // The school's structure, generated from ontology/api/ops/institutions.tsp.
      ...opsInstitutionsContract,
    },
    events: {
      list: foundation.input(SchoolEventListInput).output(SchoolEventListResult),
      // Generated from ontology/api/ops/events.tsp; change the spec, not this.
      ...opsEventsContract,
    },
    // Generated from ontology/api/ops/staff.tsp; change the spec, not this.
    staff: opsStaffContract,
    // Generated from ontology/api/ops/attendance.tsp; change the spec, not this.
    attendance: opsAttendanceContract,
    // Generated from ontology/api/ops/inventory.tsp; change the spec, not this.
    inventory: opsInventoryContract,
    // Generated from ontology/api/ops/enrolment.tsp; change the spec, not this.
    enrolment: opsEnrolmentContract,
  },
  wellbeing: {
    mood: {
      list: foundation.input(MoodListInput).output(MoodListResult),
      log: foundation.input(MoodLogInput).output(MoodLogItemSchema),
    },
    // Generated from ontology/api/wellbeing/{journal,practice}.tsp; change the spec, not this.
    journal: wellbeingJournalContract,
    practice: wellbeingPracticeContract,
  },
  learning: {
    classrooms: {
      list: foundation.input(ClassroomListInput).output(ClassroomListResult),
      // Generated from ontology/api/learning/classrooms.tsp; change the spec, not this.
      ...learningClassroomsContract,
    },
    // Generated from ontology/api/learning/assignments.tsp; change the spec, not this.
    assignments: learningAssignmentsContract,
    // Generated from ontology/api/learning/grading.tsp; change the spec, not this.
    grading: learningGradingContract,
    // Generated from ontology/api/learning/lessons.tsp; change the spec, not this.
    lessons: learningLessonsContract,
    // Generated from ontology/api/learning/notes.tsp; change the spec, not this.
    notes: learningNotesContract,
    // Generated from ontology/api/learning/relations.tsp; change the spec, not this.
    relations: learningRelationsContract,
  },
  // Generated from ontology/api/platform/devices.tsp; change the spec, not this.
  devices: devicesContract,
  // Generated from ontology/api/platform/notify.tsp; change the spec, not this.
  notify: notifyContract,
  family: {
    verification: familyVerificationContract,
    access: {
      list: foundation.input(z.undefined()).output(FamilyAccessListResult),
    },
  },
  community: {
    groups: {
      list: foundation.input(CommunityGroupListInput).output(CommunityGroupListResult),
      // A group and its members, generated from ontology/api/community/groups.tsp.
      ...communityGroupsContract,
    },
    // Generated from ontology/api/community/posts.tsp; change the spec, not this.
    posts: communityPostsContract,
    // Generated from ontology/api/community/conversations.tsp; change the spec, not this.
    conversations: communityConversationsContract,
    // Generated from ontology/api/community/notices.tsp; change the spec, not this.
    notices: communityNoticesContract,
    // Generated from ontology/api/community/moderation.tsp; change the spec, not this.
    moderation: communityModerationContract,
  },
  journey: {
    profile: journeyProfileContract,
    record: {
      read: foundation.input(z.undefined()).output(JourneyGrowthStateSchema.nullable()),
    },
  },
  rewards: {
    ledger: {
      balance: foundation.input(z.undefined()).output(RewardsBalanceSchema.nullable()),
    },
  },
  agents: {
    memory: {
      list: foundation.input(AgentMemoryListInput).output(AgentMemoryListResult),
    },
  },
  library: {
    resources: {
      list: libraryFoundation.input(LibraryResourcesListInput).output(LibraryResourcesListResult),
      get: libraryFoundation.input(LibraryResourceGetInput).output(LibraryResourceSummarySchema),
      engage: libraryFoundation.input(LibraryEngageInput).output(LibraryEngageResult),
      bookmarked: libraryFoundation
        .input(LibraryBookmarkedListInput)
        .output(LibraryResourcesListResult),
      counts: libraryFoundation.input(z.undefined()).output(LibraryCountsResult),
      ...libraryResourcesContract,
    },
    collections: {
      list: libraryFoundation.input(LibraryCollectionsListInput).output(LibraryCollectionsListResult),
      get: libraryFoundation.input(LibraryCollectionGetInput).output(LibraryCollectionDetailSchema),
      fork: libraryFoundation
        .input(LibraryCollectionForkInput)
        .output(LibraryCollectionForkResult),
      ...libraryCollectionsContract,
    },
  },
} satisfies RouterContract;

export type AppContract = typeof appContract;
export type AppContractClient = RouterContractClient<AppContract>;
