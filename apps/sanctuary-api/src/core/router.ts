import { implement, ORPCError } from '@orpc/server';
import { appContract } from '@repo/core/api/v1/contract';
import type { DbClient as PoolClient } from './dbPort';
import {
  checkHandleAvailable,
  createInviteCode,
  listInviteCodes,
  provisionInstitution,
  revokeInviteCode,
  updateInstitution,
} from '../institutions/institutions';
import { listAgentMemory } from '../agents/agents';
import {
  listAuthEvents,
  listDevices,
  listSessions,
  registerDevice,
  signOut,
  signOutOthers,
  unlinkDevice,
  setPushAddress,
  stopPush,
} from '../devices/devices';
import { listNotifications, markAllRead, markRead, unreadCount } from '../notify/notify';
import {
  getPreferences,
  notificationSettings,
  readLayout,
  resetLayout,
  saveLayout,
  updateNotificationSettings,
  updatePreferences,
} from '../preferences/preferences';
import { listCommunityGroups } from '../community/community';
import { listSchoolEvents } from '../events/events';
import { listFamilyLinks } from '../family/family';
import { claimStudent, endLink, schoolLinks, verifyLink } from '../family/verification';
import { readJourneyRecord } from '../journey/journey';
import * as journal from '../wellbeing/journal';
import {
  listLinks,
  myProfile,
  personCard,
  removeLink,
  setLink,
  updateProfile,
} from '../journey/profile';
import {
  checkLogbookNote,
  listLogbook,
  pinLogbookNote,
  withdrawLogbookNote,
  writeLogbookNote,
} from '../ops/staff';
import {
  checkIn,
  checkOut,
  grantLeave,
  myLeaves,
  myPresence,
  refuseLeave,
  requestLeave,
  schoolLeaves,
  schoolToday,
  withdrawLeave,
} from '../ops/presence';
import * as attendance from '../ops/attendance';
import * as inventory from '../ops/inventory';
import * as schoolEvents from '../ops/events';
import * as enrolment from '../ops/enrolment';
import * as groups from '../community/groups';
import * as conversations from '../community/conversations';
import * as moderation from '../community/moderation';
import * as notices from '../community/notices';
import * as missions from '../community/missions';
import * as posts from '../community/posts';
import * as structure from '../institutions/structure';
import * as schoolProfile from '../institutions/school';
import * as platformStaff from '../institutions/platform';
import {
  closeAssignment,
  createAssignment,
  getAssignment,
  handedInAssignments,
  listAssignments,
  listSubmissions,
  reopenAssignment,
  submitWork,
  updateAssignment,
  upcomingAssignments,
  withdrawAssignment,
} from '../learning/assignments';
import {
  claimPlace,
  closeClassroom,
  createClassroom,
  endPlace,
  getClassroom,
  placeStudent,
  readRoll,
  updateClassroom,
  updatePlace,
} from '../learning/classrooms';
import {
  addMaterial,
  getLesson,
  listLessons,
  listMaterials,
  publishLesson,
  removeMaterial,
  updateLesson,
  updateMaterial,
  withdrawLesson,
  writeLesson,
} from '../learning/lessons';
import {
  listNotes,
  pinNote,
  shareNote,
  unshareNote,
  withdrawNote,
  writeNote,
} from '../learning/notes';
import {
  correctRecord,
  listRecords,
  makeOfficial,
  respondToRecord,
  writeRecord,
} from '../learning/records';
import { listMoments, noteMoment, revealMoment, withdrawMoment } from '../learning/relations';
import {
  giveGrade,
  myGrades,
  publishGrades,
  readGradebook,
  withdrawGrade,
} from '../learning/grading';
import { listClassrooms } from '../learning/learning';
import {
  engageLibraryResource,
  forkLibraryCollection,
  getLibraryCollection,
  getLibraryCounts,
  getLibraryResource,
  listBookmarkedResources,
  listLibraryCollections,
  listLibraryResources,
} from '../library/library';
import {
  addToCollection,
  makeCollection,
  removeFromCollection,
  updateCollection,
  withdrawCollection,
} from '../library/collections';
import { listMaps, openMap, saveMap, shareMap, stopSharingMap } from '../library/maps';
import {
  addResource,
  libraryMap,
  relatedResources,
  reportBrokenLink,
  searchResources,
  updateResource,
  verifyResource,
  withdrawResource,
} from '../library/resources';
import { readRewardsBalance } from '../rewards/rewards';
import { listMoodLogs, logMood } from '../wellbeing/wellbeing';
import type { Platform } from '../platform';
import {
  cancelAccountDeletion,
  readAccountDeletion,
  requestAccountDeletion,
} from '../security/accountDeletion';
import type { AuthenticatedIdentity } from '../security/security';
import type { APIContext } from './context';

const api = implement(appContract)
  .$context<APIContext>()
  .use(({ context, next }) => {
    if (!context.identity || !context.platform) throw new ORPCError('UNAUTHORIZED');
    return next({ context: { identity: context.identity, platform: context.platform } });
  });

/** Account-only work as the account itself; a database failure reads as unavailable, never as detail. */
export async function asAccount<T>(
  context: {
    identity: AuthenticatedIdentity;
    platform: Pick<Platform, 'withAccountData'>;
  },
  signal: AbortSignal | undefined,
  work: (db: PoolClient) => Promise<T>,
): Promise<T> {
  try {
    return await context.platform.withAccountData(
      context.identity,
      signal ?? AbortSignal.timeout(5000),
      work,
    );
  } catch (error) {
    if (error instanceof ORPCError) throw error;
    throw new ORPCError('SERVICE_UNAVAILABLE');
  }
}

export const router = api.router({
  identity: {
    session: api.identity.session.handler(({ context }) => ({
      accountId: context.identity.accountId,
      expiresAt: context.identity.expiresAt,
    })),
    scopes: api.identity.scopes.handler(async ({ context, signal }) => ({
      scopes: await context.platform.security.listScopes(
        context.identity,
        signal ?? AbortSignal.timeout(5000),
      ),
    })),
    entry: api.identity.entry.handler(({ context, signal }) =>
      context.platform.security.readEntry(context.identity, signal ?? AbortSignal.timeout(5000)),
    ),
    createInitialBond: api.identity.createInitialBond.handler(({ input, context, signal }) =>
      context.platform.security.createInitialBond(
        context.identity,
        input,
        signal ?? AbortSignal.timeout(5000),
      ),
    ),
    syncGrant: api.identity.syncGrant.handler(({ context }) => {
      const grants = context.platform.syncGrants;
      if (!grants)
        throw new ORPCError('SERVICE_UNAVAILABLE', { message: 'Sync is not configured.' });
      return grants.issue(context.identity);
    }),
    deletion: {
      status: api.identity.deletion.status.handler(({ context, signal }) =>
        asAccount(context, signal, readAccountDeletion),
      ),
      request: api.identity.deletion.request.handler(({ context, signal }) =>
        asAccount(context, signal, requestAccountDeletion),
      ),
      cancel: api.identity.deletion.cancel.handler(({ context, signal }) =>
        asAccount(context, signal, cancelAccountDeletion),
      ),
    },
    preferences: {
      get: api.identity.preferences.get.handler(({ context, signal }) =>
        asAccount(context, signal, getPreferences),
      ),
      update: api.identity.preferences.update.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => updatePreferences(db, input)),
      ),
      layout: api.identity.preferences.layout.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => readLayout(db, input)),
      ),
      saveLayout: api.identity.preferences.saveLayout.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => saveLayout(db, input)),
      ),
      resetLayout: api.identity.preferences.resetLayout.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => resetLayout(db, input)),
      ),
    },
  },
  authority: {
    refreshSnapshot: api.authority.refreshSnapshot.handler(({ input, context, signal }) =>
      context.platform.security.issueSnapshot(
        context.identity,
        input.bondId,
        signal ?? AbortSignal.timeout(5000),
      ),
    ),
  },
  ops: {
    institutions: {
      handleAvailable: api.ops.institutions.handleAvailable.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => checkHandleAvailable(db, input)),
      ),
      provision: api.ops.institutions.provision.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) =>
          provisionInstitution(db, context.identity.accountId, input),
        ),
      ),
      update: api.ops.institutions.update.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) =>
          updateInstitution(db, context.identity.accountId, input),
        ),
      ),
      createInviteCode: api.ops.institutions.createInviteCode.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) =>
          createInviteCode(db, context.identity.accountId, input),
        ),
      ),
      listInviteCodes: api.ops.institutions.listInviteCodes.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) =>
          listInviteCodes(db, context.identity.accountId, input),
        ),
      ),
      revokeInviteCode: api.ops.institutions.revokeInviteCode.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) =>
          revokeInviteCode(db, context.identity.accountId, input),
        ),
      ),
      everySchool: api.ops.institutions.everySchool.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => platformStaff.everySchool(db, input)),
      ),
      totals: api.ops.institutions.totals.handler(({ context, signal }) =>
        asAccount(context, signal, platformStaff.totals),
      ),
      school: api.ops.institutions.school.handler(({ input, context, signal }) =>
        schoolProfile.school(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      classrooms: api.ops.institutions.classrooms.handler(({ input, context, signal }) =>
        schoolProfile.classrooms(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      structure: api.ops.institutions.structure.handler(({ input, context, signal }) =>
        structure.structure(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      addSection: api.ops.institutions.addSection.handler(({ input, context, signal }) =>
        structure.addSection(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      closeSection: api.ops.institutions.closeSection.handler(({ input, context, signal }) =>
        structure.closeSection(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      addGrade: api.ops.institutions.addGrade.handler(({ input, context, signal }) =>
        structure.addGrade(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      drawCycle: api.ops.institutions.drawCycle.handler(({ input, context, signal }) =>
        structure.drawCycle(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      redrawCycle: api.ops.institutions.redrawCycle.handler(({ input, context, signal }) =>
        structure.redrawCycle(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      openClass: api.ops.institutions.openClass.handler(({ input, context, signal }) =>
        structure.openClass(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      closeClass: api.ops.institutions.closeClass.handler(({ input, context, signal }) =>
        structure.closeClass(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
    },
    events: {
      list: api.ops.events.list.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) =>
          listSchoolEvents(db, context.identity.accountId, input),
        ),
      ),
      calendar: api.ops.events.calendar.handler(({ input, context, signal }) =>
        schoolEvents.calendar(context, input, signal),
      ),
      plan: api.ops.events.plan.handler(({ input, context, signal }) =>
        schoolEvents.plan(context, input, signal),
      ),
      change: api.ops.events.change.handler(({ input, context, signal }) =>
        schoolEvents.change(context, input, signal),
      ),
      cancel: api.ops.events.cancel.handler(({ input, context, signal }) =>
        schoolEvents.cancel(context, input, signal),
      ),
    },
    staff: {
      writeNote: api.ops.staff.writeNote.handler(({ input, context, signal }) =>
        writeLogbookNote(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      pinNote: api.ops.staff.pinNote.handler(({ input, context, signal }) =>
        pinLogbookNote(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      checkNote: api.ops.staff.checkNote.handler(({ input, context, signal }) =>
        checkLogbookNote(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      withdrawNote: api.ops.staff.withdrawNote.handler(({ input, context, signal }) =>
        withdrawLogbookNote(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      notes: api.ops.staff.notes.handler(({ input, context, signal }) =>
        listLogbook(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      checkIn: api.ops.staff.checkIn.handler(({ input, context, signal }) =>
        checkIn(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      checkOut: api.ops.staff.checkOut.handler(({ input, context, signal }) =>
        checkOut(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      myPresence: api.ops.staff.myPresence.handler(({ input, context, signal }) =>
        myPresence(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      requestLeave: api.ops.staff.requestLeave.handler(({ input, context, signal }) =>
        requestLeave(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      withdrawLeave: api.ops.staff.withdrawLeave.handler(({ input, context, signal }) =>
        withdrawLeave(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      grantLeave: api.ops.staff.grantLeave.handler(({ input, context, signal }) =>
        grantLeave(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      refuseLeave: api.ops.staff.refuseLeave.handler(({ input, context, signal }) =>
        refuseLeave(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      myLeaves: api.ops.staff.myLeaves.handler(({ input, context, signal }) =>
        myLeaves(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      schoolLeaves: api.ops.staff.schoolLeaves.handler(({ input, context, signal }) =>
        schoolLeaves(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      today: api.ops.staff.today.handler(({ input, context, signal }) =>
        schoolToday(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
    },
    inventory: {
      items: api.ops.inventory.items.handler(({ input, context, signal }) =>
        inventory.items(context, input, signal),
      ),
      addItem: api.ops.inventory.addItem.handler(({ input, context, signal }) =>
        inventory.addItem(context, input, signal),
      ),
      updateItem: api.ops.inventory.updateItem.handler(({ input, context, signal }) =>
        inventory.updateItem(context, input, signal),
      ),
      retireItem: api.ops.inventory.retireItem.handler(({ input, context, signal }) =>
        inventory.retireItem(context, input, signal),
      ),
      ask: api.ops.inventory.ask.handler(({ input, context, signal }) =>
        inventory.ask(context, input, signal),
      ),
      withdrawRequest: api.ops.inventory.withdrawRequest.handler(({ input, context, signal }) =>
        inventory.withdrawRequest(context, input, signal),
      ),
      approve: api.ops.inventory.approve.handler(({ input, context, signal }) =>
        inventory.approve(context, input, signal),
      ),
      refuse: api.ops.inventory.refuse.handler(({ input, context, signal }) =>
        inventory.refuse(context, input, signal),
      ),
      deliver: api.ops.inventory.deliver.handler(({ input, context, signal }) =>
        inventory.deliver(context, input, signal),
      ),
      myRequests: api.ops.inventory.myRequests.handler(({ input, context, signal }) =>
        inventory.myRequests(context, input, signal),
      ),
      schoolRequests: api.ops.inventory.schoolRequests.handler(({ input, context, signal }) =>
        inventory.schoolRequests(context, input, signal),
      ),
    },
    attendance: {
      myClasses: api.ops.attendance.myClasses.handler(({ input, context, signal }) =>
        attendance.myClasses(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      roll: api.ops.attendance.roll.handler(({ input, context, signal }) =>
        attendance.roll(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      markRoll: api.ops.attendance.markRoll.handler(({ input, context, signal }) =>
        attendance.markRoll(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      correctMark: api.ops.attendance.correctMark.handler(({ input, context, signal }) =>
        attendance.correctMark(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      history: api.ops.attendance.history.handler(({ input, context, signal }) =>
        attendance.history(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      mine: api.ops.attendance.mine.handler(({ input, context, signal }) =>
        attendance.mine(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      schoolDay: api.ops.attendance.schoolDay.handler(({ input, context, signal }) =>
        attendance.schoolDay(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      report: api.ops.attendance.report.handler(({ input, context, signal }) =>
        attendance.report(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
    },
    enrolment: {
      classMembers: api.ops.enrolment.classMembers.handler(({ input, context, signal }) =>
        enrolment.classMembers(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      unplaced: api.ops.enrolment.unplaced.handler(({ input, context, signal }) =>
        enrolment.unplaced(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      place: api.ops.enrolment.place.handler(({ input, context, signal }) =>
        enrolment.place(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      move: api.ops.enrolment.move.handler(({ input, context, signal }) =>
        enrolment.move(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      endPlacement: api.ops.enrolment.endPlacement.handler(({ input, context, signal }) =>
        enrolment.endPlacement(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      assignTeacher: api.ops.enrolment.assignTeacher.handler(({ input, context, signal }) =>
        enrolment.assignTeacher(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      endAssignment: api.ops.enrolment.endAssignment.handler(({ input, context, signal }) =>
        enrolment.endAssignment(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
    },
  },
  wellbeing: {
    mood: {
      list: api.wellbeing.mood.list.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => listMoodLogs(db, context.identity.accountId, input)),
      ),
      log: api.wellbeing.mood.log.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => logMood(db, context.identity.accountId, input)),
      ),
    },
    journal: {
      write: api.wellbeing.journal.write.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => journal.writeEntry(db, context.identity.accountId, input)),
      ),
      entries: api.wellbeing.journal.entries.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => journal.listEntries(db, context.identity.accountId, input)),
      ),
      noteDecision: api.wellbeing.journal.noteDecision.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => journal.noteDecision(db, context.identity.accountId, input)),
      ),
      decisions: api.wellbeing.journal.decisions.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => journal.listDecisions(db, context.identity.accountId, input)),
      ),
      review: api.wellbeing.journal.review.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => journal.reviewDecision(db, context.identity.accountId, input)),
      ),
      burn: api.wellbeing.journal.burn.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => journal.burn(db, context.identity.accountId, input)),
      ),
      burned: api.wellbeing.journal.burned.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => journal.listBurned(db, context.identity.accountId, input)),
      ),
    },
    practice: {
      today: api.wellbeing.practice.today.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => journal.todaysThoughts(db, input)),
      ),
    },
  },
  learning: {
    classrooms: {
      list: api.learning.classrooms.list.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) =>
          listClassrooms(db, context.identity.accountId, input),
        ),
      ),
      get: api.learning.classrooms.get.handler(({ input, context, signal }) =>
        getClassroom(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      roll: api.learning.classrooms.roll.handler(({ input, context, signal }) =>
        readRoll(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      create: api.learning.classrooms.create.handler(({ input, context, signal }) =>
        createClassroom(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      update: api.learning.classrooms.update.handler(({ input, context, signal }) =>
        updateClassroom(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      close: api.learning.classrooms.close.handler(({ input, context, signal }) =>
        closeClassroom(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      place: api.learning.classrooms.place.handler(({ input, context, signal }) =>
        placeStudent(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      updatePlace: api.learning.classrooms.updatePlace.handler(({ input, context, signal }) =>
        updatePlace(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      endPlace: api.learning.classrooms.endPlace.handler(({ input, context, signal }) =>
        endPlace(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      claim: api.learning.classrooms.claim.handler(({ input, context, signal }) =>
        claimPlace(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
    },
    assignments: {
      create: api.learning.assignments.create.handler(({ input, context, signal }) =>
        createAssignment(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      update: api.learning.assignments.update.handler(({ input, context, signal }) =>
        updateAssignment(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      close: api.learning.assignments.close.handler(({ input, context, signal }) =>
        closeAssignment(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      reopen: api.learning.assignments.reopen.handler(({ input, context, signal }) =>
        reopenAssignment(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      withdraw: api.learning.assignments.withdraw.handler(({ input, context, signal }) =>
        withdrawAssignment(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      submit: api.learning.assignments.submit.handler(({ input, context, signal }) =>
        submitWork(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      list: api.learning.assignments.list.handler(({ input, context, signal }) =>
        listAssignments(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      get: api.learning.assignments.get.handler(({ input, context, signal }) =>
        getAssignment(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      submissions: api.learning.assignments.submissions.handler(({ input, context, signal }) =>
        listSubmissions(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      upcoming: api.learning.assignments.upcoming.handler(({ input, context, signal }) =>
        upcomingAssignments(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      handedIn: api.learning.assignments.handedIn.handler(({ input, context, signal }) =>
        handedInAssignments(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
    },
    grading: {
      give: api.learning.grading.give.handler(({ input, context, signal }) =>
        giveGrade(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      publish: api.learning.grading.publish.handler(({ input, context, signal }) =>
        publishGrades(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      withdraw: api.learning.grading.withdraw.handler(({ input, context, signal }) =>
        withdrawGrade(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      gradebook: api.learning.grading.gradebook.handler(({ input, context, signal }) =>
        readGradebook(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      mine: api.learning.grading.mine.handler(({ input, context, signal }) =>
        myGrades(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
    },
    lessons: {
      write: api.learning.lessons.write.handler(({ input, context, signal }) =>
        writeLesson(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      update: api.learning.lessons.update.handler(({ input, context, signal }) =>
        updateLesson(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      publish: api.learning.lessons.publish.handler(({ input, context, signal }) =>
        publishLesson(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      withdraw: api.learning.lessons.withdraw.handler(({ input, context, signal }) =>
        withdrawLesson(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      list: api.learning.lessons.list.handler(({ input, context, signal }) =>
        listLessons(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      get: api.learning.lessons.get.handler(({ input, context, signal }) =>
        getLesson(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      materials: api.learning.lessons.materials.handler(({ input, context, signal }) =>
        listMaterials(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      addMaterial: api.learning.lessons.addMaterial.handler(({ input, context, signal }) =>
        addMaterial(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      updateMaterial: api.learning.lessons.updateMaterial.handler(({ input, context, signal }) =>
        updateMaterial(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      removeMaterial: api.learning.lessons.removeMaterial.handler(({ input, context, signal }) =>
        removeMaterial(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
    },
    notes: {
      write: api.learning.notes.write.handler(({ input, context, signal }) =>
        writeNote(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      pin: api.learning.notes.pin.handler(({ input, context, signal }) =>
        pinNote(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      withdraw: api.learning.notes.withdraw.handler(({ input, context, signal }) =>
        withdrawNote(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      share: api.learning.notes.share.handler(({ input, context, signal }) =>
        shareNote(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      unshare: api.learning.notes.unshare.handler(({ input, context, signal }) =>
        unshareNote(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      list: api.learning.notes.list.handler(({ input, context, signal }) =>
        listNotes(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      writeRecord: api.learning.notes.writeRecord.handler(({ input, context, signal }) =>
        writeRecord(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      makeOfficial: api.learning.notes.makeOfficial.handler(({ input, context, signal }) =>
        makeOfficial(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      correctRecord: api.learning.notes.correctRecord.handler(({ input, context, signal }) =>
        correctRecord(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      respond: api.learning.notes.respond.handler(({ input, context, signal }) =>
        respondToRecord(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      records: api.learning.notes.records.handler(({ input, context, signal }) =>
        listRecords(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
    },
    relations: {
      noteMoment: api.learning.relations.noteMoment.handler(({ input, context, signal }) =>
        noteMoment(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      reveal: api.learning.relations.reveal.handler(({ input, context, signal }) =>
        revealMoment(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      withdraw: api.learning.relations.withdraw.handler(({ input, context, signal }) =>
        withdrawMoment(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      moments: api.learning.relations.moments.handler(({ input, context, signal }) =>
        listMoments(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
    },
  },
  devices: {
    list: api.devices.list.handler(({ context, signal }) => asAccount(context, signal, listDevices)),
    register: api.devices.register.handler(({ input, context, signal }) =>
      asAccount(context, signal, (db) => registerDevice(db, input)),
    ),
    unlink: api.devices.unlink.handler(({ input, context, signal }) =>
      asAccount(context, signal, (db) => unlinkDevice(db, input)),
    ),
    setPushAddress: api.devices.setPushAddress.handler(({ input, context, signal }) =>
      asAccount(context, signal, (db) => setPushAddress(db, input)),
    ),
    stopPush: api.devices.stopPush.handler(({ input, context, signal }) =>
      asAccount(context, signal, (db) => stopPush(db, input)),
    ),
    sessions: api.devices.sessions.handler(({ context, signal }) =>
      asAccount(context, signal, (db) => listSessions(db, context.identity)),
    ),
    signOut: api.devices.signOut.handler(({ input, context, signal }) =>
      asAccount(context, signal, (db) => signOut(db, context.identity, input)),
    ),
    signOutOthers: api.devices.signOutOthers.handler(({ context, signal }) =>
      asAccount(context, signal, (db) => signOutOthers(db, context.identity)),
    ),
    events: api.devices.events.handler(({ input, context, signal }) =>
      asAccount(context, signal, (db) => listAuthEvents(db, input)),
    ),
  },
  notify: {
    settings: api.notify.settings.handler(({ context, signal }) =>
      asAccount(context, signal, notificationSettings),
    ),
    updateSettings: api.notify.updateSettings.handler(({ input, context, signal }) =>
      asAccount(context, signal, (db) => updateNotificationSettings(db, input)),
    ),
    list: api.notify.list.handler(({ input, context, signal }) =>
      asAccount(context, signal, (db) => listNotifications(db, input)),
    ),
    unreadCount: api.notify.unreadCount.handler(({ context, signal }) => asAccount(context, signal, unreadCount)),
    markRead: api.notify.markRead.handler(({ input, context, signal }) =>
      asAccount(context, signal, (db) => markRead(db, input)),
    ),
    markAllRead: api.notify.markAllRead.handler(({ context, signal }) => asAccount(context, signal, markAllRead)),
  },
  family: {
    verification: {
      claim: api.family.verification.claim.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => claimStudent(db, context.identity.accountId, input)),
      ),
      verify: api.family.verification.verify.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => verifyLink(db, context.identity.accountId, input)),
      ),
      end: api.family.verification.end.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => endLink(db, input)),
      ),
      schoolLinks: api.family.verification.schoolLinks.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => schoolLinks(db, input)),
      ),
    },
    access: {
      list: api.family.access.list.handler(({ context, signal }) =>
        asAccount(context, signal, (db) => listFamilyLinks(db, context.identity.accountId)),
      ),
    },
  },
  community: {
    groups: {
      list: api.community.groups.list.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) =>
          listCommunityGroups(db, context.identity.accountId, input),
        ),
      ),
      get: api.community.groups.get.handler(({ input, context, signal }) =>
        groups.get(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      create: api.community.groups.create.handler(({ input, context, signal }) =>
        groups.create(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      update: api.community.groups.update.handler(({ input, context, signal }) =>
        groups.update(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      join: api.community.groups.join.handler(({ input, context, signal }) =>
        groups.join(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      leave: api.community.groups.leave.handler(({ input, context, signal }) =>
        groups.leave(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      members: api.community.groups.members.handler(({ input, context, signal }) =>
        groups.members(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      decide: api.community.groups.decide.handler(({ input, context, signal }) =>
        groups.decide(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      acceptAll: api.community.groups.acceptAll.handler(({ input, context, signal }) =>
        groups.acceptAll(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      setRole: api.community.groups.setRole.handler(({ input, context, signal }) =>
        groups.setRole(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      remove: api.community.groups.remove.handler(({ input, context, signal }) =>
        groups.remove(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
    },
    posts: {
      feed: api.community.posts.feed.handler(({ input, context, signal }) =>
        posts.feed(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      write: api.community.posts.write.handler(({ input, context, signal }) =>
        posts.write(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      edit: api.community.posts.edit.handler(({ input, context, signal }) =>
        posts.edit(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      remove: api.community.posts.remove.handler(({ input, context, signal }) =>
        posts.remove(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      comments: api.community.posts.comments.handler(({ input, context, signal }) =>
        posts.comments(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      comment: api.community.posts.comment.handler(({ input, context, signal }) =>
        posts.comment(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      removeComment: api.community.posts.removeComment.handler(({ input, context, signal }) =>
        posts.removeComment(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      react: api.community.posts.react.handler(({ input, context, signal }) =>
        posts.react(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      unreact: api.community.posts.unreact.handler(({ input, context, signal }) =>
        posts.unreact(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      vote: api.community.posts.vote.handler(({ input, context, signal }) =>
        posts.vote(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      missions: api.community.posts.missions.handler(({ input, context, signal }) =>
        missions.missions(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      startMission: api.community.posts.startMission.handler(({ input, context, signal }) =>
        missions.startMission(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      endorse: api.community.posts.endorse.handler(({ input, context, signal }) =>
        missions.endorse(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      unendorse: api.community.posts.unendorse.handler(({ input, context, signal }) =>
        missions.unendorse(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      resonance: api.community.posts.resonance.handler(({ input, context, signal }) =>
        missions.resonance(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
    },
    conversations: {
      list: api.community.conversations.list.handler(({ input, context, signal }) =>
        conversations.list(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      open: api.community.conversations.open.handler(({ input, context, signal }) =>
        conversations.open(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      messages: api.community.conversations.messages.handler(({ input, context, signal }) =>
        conversations.messages(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      send: api.community.conversations.send.handler(({ input, context, signal }) =>
        conversations.send(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      unsend: api.community.conversations.unsend.handler(({ input, context, signal }) =>
        conversations.unsend(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      groupMessages: api.community.conversations.groupMessages.handler(({ input, context, signal }) =>
        conversations.groupMessages(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      sendToGroup: api.community.conversations.sendToGroup.handler(({ input, context, signal }) =>
        conversations.sendToGroup(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      unsendInGroup: api.community.conversations.unsendInGroup.handler(({ input, context, signal }) =>
        conversations.unsendInGroup(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
    },
    notices: {
      classes: api.community.notices.classes.handler(({ input, context, signal }) =>
        notices.classes(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      settings: api.community.notices.settings.handler(({ input, context, signal }) =>
        notices.settings(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      preview: api.community.notices.preview.handler(({ input, context, signal }) =>
        notices.preview(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      list: api.community.notices.list.handler(({ input, context, signal }) =>
        notices.list(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      board: api.community.notices.board.handler(({ input, context, signal }) =>
        notices.board(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      schedule: api.community.notices.schedule.handler(({ input, context, signal }) =>
        notices.schedule(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      reschedule: api.community.notices.reschedule.handler(({ input, context, signal }) =>
        notices.reschedule(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      cancel: api.community.notices.cancel.handler(({ input, context, signal }) =>
        notices.cancel(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      setQuietHours: api.community.notices.setQuietHours.handler(({ input, context, signal }) =>
        notices.setQuietHours(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
    },
    moderation: {
      block: api.community.moderation.block.handler(({ input, context, signal }) =>
        moderation.block(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      unblock: api.community.moderation.unblock.handler(({ input, context, signal }) =>
        moderation.unblock(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      blocked: api.community.moderation.blocked.handler(({ input, context, signal }) =>
        moderation.blocked(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      blockStatus: api.community.moderation.blockStatus.handler(({ input, context, signal }) =>
        moderation.blockStatus(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      report: api.community.moderation.report.handler(({ input, context, signal }) =>
        moderation.report(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
      reports: api.community.moderation.reports.handler(({ input, context, signal }) =>
        moderation.reports(context, input, signal ?? AbortSignal.timeout(5000)),
      ),
    },
  },
  journey: {
    profile: {
      me: api.journey.profile.me.handler(({ context, signal }) => asAccount(context, signal, myProfile)),
      card: api.journey.profile.card.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => personCard(db, input)),
      ),
      update: api.journey.profile.update.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => updateProfile(db, input)),
      ),
      links: api.journey.profile.links.handler(({ context, signal }) => asAccount(context, signal, listLinks)),
      setLink: api.journey.profile.setLink.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => setLink(db, input)),
      ),
      removeLink: api.journey.profile.removeLink.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => removeLink(db, input)),
      ),
    },
    record: {
      read: api.journey.record.read.handler(({ context, signal }) =>
        asAccount(context, signal, (db) => readJourneyRecord(db, context.identity.accountId)),
      ),
    },
  },
  rewards: {
    ledger: {
      balance: api.rewards.ledger.balance.handler(({ context, signal }) =>
        asAccount(context, signal, (db) => readRewardsBalance(db, context.identity.accountId)),
      ),
    },
  },
  agents: {
    memory: {
      list: api.agents.memory.list.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) =>
          listAgentMemory(db, context.identity.accountId, input),
        ),
      ),
    },
  },
  library: {
    resources: {
      list: api.library.resources.list.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) =>
          listLibraryResources(db, context.identity.accountId, input),
        ),
      ),
      get: api.library.resources.get.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) =>
          getLibraryResource(db, context.identity.accountId, input),
        ),
      ),
      engage: api.library.resources.engage.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) =>
          engageLibraryResource(db, context.identity.accountId, input),
        ),
      ),
      bookmarked: api.library.resources.bookmarked.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) =>
          listBookmarkedResources(db, context.identity.accountId, input),
        ),
      ),
      counts: api.library.resources.counts.handler(({ context, signal }) =>
        asAccount(context, signal, (db) => getLibraryCounts(db, context.identity.accountId)),
      ),
      add: api.library.resources.add.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => addResource(db, input)),
      ),
      update: api.library.resources.update.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => updateResource(db, input)),
      ),
      withdraw: api.library.resources.withdraw.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => withdrawResource(db, input)),
      ),
      verify: api.library.resources.verify.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => verifyResource(db, input)),
      ),
      reportBrokenLink: api.library.resources.reportBrokenLink.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => reportBrokenLink(db, input)),
      ),
      search: api.library.resources.search.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => searchResources(db, input)),
      ),
      map: api.library.resources.map.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => libraryMap(db, input)),
      ),
      related: api.library.resources.related.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => relatedResources(db, input)),
      ),
    },
    collections: {
      list: api.library.collections.list.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) =>
          listLibraryCollections(db, context.identity.accountId, input),
        ),
      ),
      get: api.library.collections.get.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) =>
          getLibraryCollection(db, context.identity.accountId, input),
        ),
      ),
      fork: api.library.collections.fork.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) =>
          forkLibraryCollection(db, context.identity.accountId, input),
        ),
      ),
      make: api.library.collections.make.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => makeCollection(db, input)),
      ),
      update: api.library.collections.update.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => updateCollection(db, input)),
      ),
      add: api.library.collections.add.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => addToCollection(db, input)),
      ),
      remove: api.library.collections.remove.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => removeFromCollection(db, input)),
      ),
      withdraw: api.library.collections.withdraw.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => withdrawCollection(db, input)),
      ),
      maps: api.library.collections.maps.handler(({ context, signal }) => asAccount(context, signal, listMaps)),
      openMap: api.library.collections.openMap.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => openMap(db, input)),
      ),
      saveMap: api.library.collections.saveMap.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => saveMap(db, input)),
      ),
      shareMap: api.library.collections.shareMap.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => shareMap(db, input)),
      ),
      stopSharingMap: api.library.collections.stopSharingMap.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => stopSharingMap(db, input)),
      ),
    },
  },
});
