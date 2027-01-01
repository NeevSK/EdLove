import { oc } from '@orpc/contract';
import { os } from '@orpc/server';
import { appContract } from '@repo/core/api/v1/contract';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { implementedPaths, procedurePaths } from './contractPaths';

const leaf = oc.input(z.string()).output(z.string());
const nested = {
  identity: { session: leaf },
  learning: { assignments: { submit: leaf, list: leaf } },
};

describe('contract paths', () => {
  it('flattens the v1 contract to dotted capability names', () => {
    expect(procedurePaths(appContract)).toEqual([
      'agents.memory.list',
      'authority.refreshSnapshot',
      'community.groups.list',
      'devices.events',
      'devices.list',
      'devices.register',
      'devices.sessions',
      'devices.signOut',
      'devices.signOutOthers',
      'devices.unlink',
      'family.access.list',
      'identity.createInitialBond',
      'identity.deletion.cancel',
      'identity.deletion.request',
      'identity.deletion.status',
      'identity.entry',
      'identity.scopes',
      'identity.session',
      'identity.syncGrant',
      'journey.record.read',
      'learning.assignments.close',
      'learning.assignments.create',
      'learning.assignments.get',
      'learning.assignments.handedIn',
      'learning.assignments.list',
      'learning.assignments.reopen',
      'learning.assignments.submissions',
      'learning.assignments.submit',
      'learning.assignments.upcoming',
      'learning.assignments.update',
      'learning.assignments.withdraw',
      'learning.classrooms.claim',
      'learning.classrooms.close',
      'learning.classrooms.create',
      'learning.classrooms.endPlace',
      'learning.classrooms.get',
      'learning.classrooms.list',
      'learning.classrooms.place',
      'learning.classrooms.roll',
      'learning.classrooms.update',
      'learning.classrooms.updatePlace',
      'learning.grading.give',
      'learning.grading.gradebook',
      'learning.grading.mine',
      'learning.grading.publish',
      'learning.grading.withdraw',
      'learning.lessons.addMaterial',
      'learning.lessons.get',
      'learning.lessons.list',
      'learning.lessons.materials',
      'learning.lessons.publish',
      'learning.lessons.removeMaterial',
      'learning.lessons.update',
      'learning.lessons.updateMaterial',
      'learning.lessons.withdraw',
      'learning.lessons.write',
      'learning.notes.correctRecord',
      'learning.notes.list',
      'learning.notes.makeOfficial',
      'learning.notes.pin',
      'learning.notes.records',
      'learning.notes.respond',
      'learning.notes.share',
      'learning.notes.unshare',
      'learning.notes.withdraw',
      'learning.notes.write',
      'learning.notes.writeRecord',
      'learning.relations.moments',
      'learning.relations.noteMoment',
      'learning.relations.reveal',
      'learning.relations.withdraw',
      'library.collections.fork',
      'library.collections.get',
      'library.collections.list',
      'library.resources.bookmarked',
      'library.resources.counts',
      'library.resources.engage',
      'library.resources.get',
      'library.resources.list',
      'ops.attendance.correctMark',
      'ops.attendance.history',
      'ops.attendance.markRoll',
      'ops.attendance.mine',
      'ops.attendance.myClasses',
      'ops.attendance.report',
      'ops.attendance.roll',
      'ops.attendance.schoolDay',
      'ops.events.list',
      'ops.institutions.createInviteCode',
      'ops.institutions.handleAvailable',
      'ops.institutions.listInviteCodes',
      'ops.institutions.provision',
      'ops.institutions.revokeInviteCode',
      'ops.institutions.update',
      'ops.staff.checkIn',
      'ops.staff.checkNote',
      'ops.staff.checkOut',
      'ops.staff.grantLeave',
      'ops.staff.myLeaves',
      'ops.staff.myPresence',
      'ops.staff.notes',
      'ops.staff.pinNote',
      'ops.staff.refuseLeave',
      'ops.staff.requestLeave',
      'ops.staff.schoolLeaves',
      'ops.staff.today',
      'ops.staff.withdrawLeave',
      'ops.staff.withdrawNote',
      'ops.staff.writeNote',
      'rewards.ledger.balance',
      'wellbeing.mood.list',
      'wellbeing.mood.log',
    ]);
  });

  it('flattens two- and three-level namespaces alike', () => {
    expect(procedurePaths(nested)).toEqual([
      'identity.session',
      'learning.assignments.list',
      'learning.assignments.submit',
    ]);
  });

  it('counts only paths that resolve to a real handler, not the contract behind it', () => {
    const handler = os.handler(() => 'ok');
    const partial = {
      identity: { session: handler },
      learning: { assignments: { list: handler } },
    };
    expect(implementedPaths(partial, nested)).toEqual([
      'identity.session',
      'learning.assignments.list',
    ]);
  });
});
