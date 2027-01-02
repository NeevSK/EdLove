import { describe, expect, it } from 'vitest';
import {
  createModularPolicySet,
  decideCapability,
  loadModularPolicySet,
  type ModularRequest,
} from '../modules/engine';

const request: ModularRequest = {
  accountId: '01234567-89ab-8101-8000-010203040506',
  bond: {
    id: 'bond-1',
    capacity: 'teacher',
    citizenship: 'FIRST_CLASS',
    entityType: 'SCHOOL',
    entityId: 'school-1',
  },
  capability: 'Learning::submit',
  resource: { type: 'Assignment', id: 'a-1', attributes: { schoolId: 'school-1' } },
};

describe('domain-namespaced Cedar engine', () => {
  const set = loadModularPolicySet();

  it.each(['Learning', 'Ops', 'Wellbeing', 'Library'])(
    'preserves source policy ids and forbid precedence for synthetic %s capabilities',
    (namespace) => {
      // Added inside the namespace, beside whatever an admitted card already declares there.
      const schema = set.schema.replace(
        `namespace ${namespace} {`,
        `namespace ${namespace} {
        entity Record;
        action "inspect" appliesTo {
          principal: [Platform::Account], resource: [Record], context: { bond: Platform::Bond }
        };`,
      );
      const permit = `permit(principal, action == ${namespace}::Action::"inspect", resource);`;
      const forbid = `forbid(principal, action == ${namespace}::Action::"inspect", resource)
        when { context.bond.entityId == "blocked" };`;
      const source = `${namespace.toLowerCase()}/synthetic.cedar`;
      const policies = createModularPolicySet({
        schemas: [schema],
        policies: [{ source, text: `${permit}\n${forbid}` }],
      });
      const input = {
        ...request,
        capability: `${namespace}::inspect`,
        resource: { type: 'Record', id: 'test', attributes: {} },
      };
      expect(decideCapability(policies, input)).toEqual({
        permitted: true,
        policies: [`${source}#0`],
      });
      expect(
        decideCapability(policies, { ...input, bond: { ...input.bond, entityId: 'blocked' } }),
      ).toEqual({ permitted: false, policies: [`${source}#1`] });
      expect(Object.isFrozen(policies.policyMap)).toBe(true);
      expect(() =>
        decideCapability(policies, { ...input, capability: `${namespace}::undeclared` }),
      ).toThrow();
      expect(() =>
        decideCapability(policies, {
          ...input,
          resource: { ...input.resource, type: 'Undeclared' },
        }),
      ).toThrow();
      expect(() =>
        createModularPolicySet({
          schemas: [schema],
          policies: [
            { source, text: permit },
            { source, text: forbid },
          ],
        }),
      ).toThrow(/Duplicate Cedar policy id/);
    },
  );

  it('rejects malformed policy sources and templates instead of silently omitting them', () => {
    for (const text of ['not a policy', 'permit(principal == ?principal, action, resource);']) {
      expect(() =>
        createModularPolicySet({
          schemas: [set.schema],
          policies: [{ source: 'test.cedar', text }],
        }),
      ).toThrow();
    }
  });

  it('loads every domain namespace and the platform namespace', () => {
    expect([...set.namespaces].sort()).toEqual([
      'Agents',
      'Community',
      'Family',
      'Journey',
      'Learning',
      'Library',
      'Ops',
      'Platform',
      'Rewards',
      'Wellbeing',
    ]);
  });

  // Ops has a policy since ops.staff and Community since community.groups (2027-01-01); their
  // tests are below.
  it.each(['Wellbeing', 'Family', 'Library', 'Journey', 'Rewards', 'Agents'])(
    'denies %s capabilities while no policy permits them',
    (namespace) => {
      expect(decideCapability(set, { ...request, capability: `${namespace}::anything` })).toEqual({
        permitted: false,
        policies: [],
      });
    },
  );

  describe('ops.staff', () => {
    const ask = (verb: string, bond: Partial<ModularRequest['bond']>, schoolId = 'school-1') =>
      decideCapability(set, {
        ...request,
        capability: `Ops::staff.${verb}`,
        bond: { ...request.bond, capacity: 'principal', ...bond },
        resource: { type: 'School', id: schoolId, attributes: { schoolId } },
      });
    const verbs = ['writeNote', 'pinNote', 'checkNote', 'withdrawNote', 'notes'];

    it("lets a school's principal keep their logbook for that school only", () => {
      for (const verb of verbs) {
        expect(ask(verb, {}).policies, verb).toEqual(['ops/staff.cedar#0']);
        expect(ask(verb, {}, 'school-2').permitted, verb).toBe(false);
        expect(ask(verb, { capacity: 'teacher' }).permitted, verb).toBe(false);
        expect(ask(verb, { capacity: 'student' }).permitted, verb).toBe(false);
        expect(ask(verb, { citizenship: 'SECOND_CLASS' }).permitted, verb).toBe(false);
        expect(
          ask(verb, { entityType: 'PERSONAL', citizenship: 'SECOND_CLASS' }, '').permitted,
          verb,
        ).toBe(false);
      }
    });

    it('lets teachers and the principal keep their own presence and leave, in their school only', () => {
      for (const verb of [
        'checkIn',
        'checkOut',
        'myPresence',
        'requestLeave',
        'withdrawLeave',
        'myLeaves',
      ]) {
        expect(ask(verb, {}).policies, verb).toEqual(['ops/staff.cedar#1']);
        expect(ask(verb, { capacity: 'teacher' }).policies, verb).toEqual(['ops/staff.cedar#1']);
        expect(ask(verb, { capacity: 'teacher' }, 'school-2').permitted, verb).toBe(false);
        expect(ask(verb, { capacity: 'student' }).permitted, verb).toBe(false);
        expect(ask(verb, { capacity: 'guardian' }).permitted, verb).toBe(false);
        expect(ask(verb, { citizenship: 'SECOND_CLASS' }).permitted, verb).toBe(false);
      }
    });

    it("lets only the school's principal decide leave and read the school's day", () => {
      for (const verb of ['grantLeave', 'refuseLeave', 'schoolLeaves', 'today']) {
        expect(ask(verb, {}).policies, verb).toEqual(['ops/staff.cedar#2']);
        expect(ask(verb, {}, 'school-2').permitted, verb).toBe(false);
        expect(ask(verb, { capacity: 'teacher' }).permitted, verb).toBe(false);
        expect(ask(verb, { citizenship: 'SECOND_CLASS' }).permitted, verb).toBe(false);
      }
    });

    it('fails closed on an Ops action no card declares', () => {
      expect(() => ask('anything', {})).toThrow();
    });
  });

  describe('ops.attendance', () => {
    const ask = (verb: string, bond: Partial<ModularRequest['bond']>, schoolId = 'school-1') =>
      decideCapability(set, {
        ...request,
        capability: `Ops::attendance.${verb}`,
        bond: { ...request.bond, capacity: 'principal', ...bond },
        resource: { type: 'School', id: schoolId, attributes: { schoolId } },
      });

    it("lets teachers and the principal take and read the roll, in their school only", () => {
      for (const verb of ['myClasses', 'roll', 'markRoll', 'correctMark', 'history', 'report']) {
        expect(ask(verb, {}).policies, verb).toEqual(['ops/attendance.cedar#0']);
        expect(ask(verb, { capacity: 'teacher' }).policies, verb).toEqual([
          'ops/attendance.cedar#0',
        ]);
        expect(ask(verb, { capacity: 'teacher' }, 'school-2').permitted, verb).toBe(false);
        expect(ask(verb, { capacity: 'student' }).permitted, verb).toBe(false);
        expect(ask(verb, { capacity: 'guardian' }).permitted, verb).toBe(false);
        expect(ask(verb, { citizenship: 'SECOND_CLASS' }).permitted, verb).toBe(false);
      }
    });

    it("lets only the school's principal read the whole school's day", () => {
      expect(ask('schoolDay', {}).policies).toEqual(['ops/attendance.cedar#1']);
      expect(ask('schoolDay', {}, 'school-2').permitted).toBe(false);
      expect(ask('schoolDay', { capacity: 'teacher' }).permitted).toBe(false);
      expect(ask('schoolDay', { capacity: 'student' }).permitted).toBe(false);
    });

    it('lets a student read only their own marks, through their school bond', () => {
      expect(ask('mine', { capacity: 'student' }).policies).toEqual(['ops/attendance.cedar#2']);
      expect(ask('mine', { capacity: 'student' }, 'school-2').permitted).toBe(false);
      expect(ask('mine', { capacity: 'teacher' }).permitted).toBe(false);
      expect(ask('mine', { capacity: 'student', citizenship: 'SECOND_CLASS' }).permitted).toBe(
        false,
      );
      expect(ask('markRoll', { capacity: 'student' }).permitted).toBe(false);
    });
  });

  describe('ops.institutions structure', () => {
    const ask = (verb: string, bond: Partial<ModularRequest['bond']>, schoolId = 'school-1') =>
      decideCapability(set, {
        ...request,
        capability: `Ops::institutions.${verb}`,
        bond: { ...request.bond, capacity: 'principal', ...bond },
        resource: { type: 'School', id: schoolId, attributes: { schoolId } },
      });

    it('lets any member read how their school is arranged, and no one else', () => {
      for (const capacity of ['student', 'teacher', 'principal']) {
        expect(ask('structure', { capacity }).policies, capacity).toEqual(['ops/institutions.cedar#0']);
        expect(ask('structure', { capacity }, 'school-2').permitted, capacity).toBe(false);
      }
      expect(ask('structure', { capacity: 'guardian' }).permitted).toBe(false);
      expect(ask('structure', { citizenship: 'SECOND_CLASS' }).permitted).toBe(false);
    });

    it("lets any member read their school's profile, and only the principal list its classrooms", () => {
      for (const capacity of ['student', 'teacher', 'principal']) {
        expect(ask('school', { capacity }).policies, capacity).toEqual(['ops/institutions.cedar#0']);
        expect(ask('school', { capacity }, 'school-2').permitted, capacity).toBe(false);
      }
      expect(ask('school', { capacity: 'guardian' }).permitted).toBe(false);
      expect(ask('classrooms', {}).policies).toEqual(['ops/institutions.cedar#2']);
      expect(ask('classrooms', {}, 'school-2').permitted).toBe(false);
      expect(ask('classrooms', { capacity: 'teacher' }).permitted).toBe(false);
      expect(ask('classrooms', { citizenship: 'SECOND_CLASS' }).permitted).toBe(false);
    });

    it("lets only the school's principal arrange it", () => {
      for (const verb of ['addSection', 'closeSection', 'addGrade', 'drawCycle', 'redrawCycle', 'openClass', 'closeClass']) {
        expect(ask(verb, {}).policies, verb).toEqual(['ops/institutions.cedar#1']);
        expect(ask(verb, {}, 'school-2').permitted, verb).toBe(false);
        expect(ask(verb, { capacity: 'teacher' }).permitted, verb).toBe(false);
        expect(ask(verb, { capacity: 'student' }).permitted, verb).toBe(false);
        expect(ask(verb, { citizenship: 'SECOND_CLASS' }).permitted, verb).toBe(false);
      }
    });
  });

  describe('ops.enrolment', () => {
    const ask = (verb: string, bond: Partial<ModularRequest['bond']>, schoolId = 'school-1') =>
      decideCapability(set, {
        ...request,
        capability: `Ops::enrolment.${verb}`,
        bond: { ...request.bond, capacity: 'principal', ...bond },
        resource: { type: 'School', id: schoolId, attributes: { schoolId } },
      });

    it("lets only the school's principal place students and assign teachers", () => {
      for (const verb of ['classMembers', 'unplaced', 'place', 'move', 'endPlacement', 'assignTeacher', 'endAssignment']) {
        expect(ask(verb, {}).policies, verb).toEqual(['ops/enrolment.cedar#0']);
        expect(ask(verb, {}, 'school-2').permitted, verb).toBe(false);
        expect(ask(verb, { capacity: 'teacher' }).permitted, verb).toBe(false);
        expect(ask(verb, { capacity: 'student' }).permitted, verb).toBe(false);
        expect(ask(verb, { entityType: 'CLASSROOM' }).permitted, verb).toBe(false);
        expect(ask(verb, { citizenship: 'SECOND_CLASS' }).permitted, verb).toBe(false);
      }
    });
  });

  describe('community.groups', () => {
    const ask = (
      verb: string,
      bond: Partial<ModularRequest['bond']>,
      group: Partial<Record<'memberActor' | 'adminActor' | 'visibleToActor', boolean>> = {},
      schoolId = 'school-1',
    ) =>
      decideCapability(set, {
        ...request,
        capability: `Community::groups.${verb}`,
        bond: { ...request.bond, capacity: 'student', ...bond },
        resource: {
          type: 'Group',
          id: 'g-1',
          attributes: { schoolId, memberActor: false, adminActor: false, visibleToActor: true, ...group },
        },
      });

    it('lets anyone in the school see, start, join and leave a group they may see', () => {
      for (const verb of ['get', 'create', 'join', 'leave'])
        for (const capacity of ['student', 'teacher', 'principal']) {
          expect(ask(verb, { capacity }).policies, verb).toEqual(['community/groups.cedar#0']);
          expect(ask(verb, { capacity }, {}, 'school-2').permitted, verb).toBe(false);
          expect(ask(verb, { capacity }, { visibleToActor: false }).permitted, verb).toBe(false);
        }
      expect(ask('join', { capacity: 'guardian' }).permitted).toBe(false);
      expect(ask('join', { citizenship: 'SECOND_CLASS' }).permitted).toBe(false);
    });

    it('shows the members to members only, and lets only admins run the group', () => {
      expect(ask('members', {}).permitted).toBe(false);
      expect(ask('members', {}, { memberActor: true }).policies).toEqual(['community/groups.cedar#1']);
      for (const verb of ['update', 'decide', 'acceptAll', 'setRole', 'remove']) {
        expect(ask(verb, {}, { memberActor: true }).permitted, verb).toBe(false);
        expect(ask(verb, {}, { memberActor: true, adminActor: true }).policies, verb).toEqual([
          'community/groups.cedar#2',
        ]);
        expect(ask(verb, {}, { adminActor: true }, 'school-2').permitted, verb).toBe(false);
      }
    });
  });

  describe('community.posts', () => {
    const ask = (
      verb: string,
      type: 'Group' | 'Post',
      facts: Partial<Record<'memberActor' | 'adminActor' | 'authorActor' | 'visibleToActor', boolean>>,
      schoolId = 'school-1',
    ) =>
      decideCapability(set, {
        ...request,
        capability: `Community::posts.${verb}`,
        bond: { ...request.bond, capacity: 'student' },
        resource: {
          type,
          id: 'x-1',
          attributes:
            type === 'Group'
              ? { schoolId, memberActor: false, adminActor: false, visibleToActor: true, ...facts }
              : { schoolId, memberActor: false, adminActor: false, authorActor: false, ...facts },
        },
      });

    it("lets only a group's members read and write in it", () => {
      for (const verb of ['feed', 'write']) {
        expect(ask(verb, 'Group', { memberActor: true }).policies, verb).toEqual(['community/posts.cedar#0']);
        expect(ask(verb, 'Group', {}).permitted, verb).toBe(false);
        expect(ask(verb, 'Group', { memberActor: true }, 'school-2').permitted, verb).toBe(false);
      }
      for (const verb of ['comments', 'comment', 'react', 'unreact', 'vote']) {
        expect(ask(verb, 'Post', { memberActor: true }).policies, verb).toEqual(['community/posts.cedar#1']);
        expect(ask(verb, 'Post', { authorActor: true }).permitted, verb).toBe(false);
      }
    });

    it('lets the author edit, and the author or an admin take down', () => {
      expect(ask('edit', 'Post', { memberActor: true, authorActor: true }).policies).toEqual(['community/posts.cedar#2']);
      expect(ask('edit', 'Post', { memberActor: true, adminActor: true }).permitted).toBe(false);
      for (const verb of ['remove', 'removeComment']) {
        expect(ask(verb, 'Post', { memberActor: true, authorActor: true }).policies, verb).toEqual(['community/posts.cedar#3']);
        expect(ask(verb, 'Post', { memberActor: true, adminActor: true }).policies, verb).toEqual(['community/posts.cedar#3']);
        expect(ask(verb, 'Post', { memberActor: true }).permitted, verb).toBe(false);
        expect(ask(verb, 'Post', { authorActor: true }).permitted, verb).toBe(false);
      }
    });
  });

  describe('community.conversations', () => {
    const ask = (
      verb: string,
      type: 'Conversation' | 'Group' | 'Message',
      facts: Record<string, boolean>,
      schoolId = 'school-1',
    ) =>
      decideCapability(set, {
        ...request,
        capability: `Community::conversations.${verb}`,
        bond: { ...request.bond, capacity: 'teacher' },
        resource: {
          type,
          id: 'x-1',
          attributes:
            type === 'Conversation'
              ? { schoolId, participantActor: false, otherInSchool: false, ...facts }
              : type === 'Group'
                ? { schoolId, memberActor: false, adminActor: false, visibleToActor: true, ...facts }
                : { schoolId, readerActor: false, authorActor: false, adminActor: false, ...facts },
        },
      });

    it('lets two people at the same school write to each other, and no one else read it', () => {
      for (const verb of ['list', 'open', 'messages', 'send']) {
        const both = { participantActor: true, otherInSchool: true };
        expect(ask(verb, 'Conversation', both).policies, verb).toEqual(['community/conversations.cedar#0']);
        expect(ask(verb, 'Conversation', { participantActor: true }).permitted, verb).toBe(false);
        expect(ask(verb, 'Conversation', { otherInSchool: true }).permitted, verb).toBe(false);
        expect(ask(verb, 'Conversation', both, 'school-2').permitted, verb).toBe(false);
      }
    });

    it("keeps a group's chat to its members", () => {
      for (const verb of ['groupMessages', 'sendToGroup']) {
        expect(ask(verb, 'Group', { memberActor: true }).policies, verb).toEqual(['community/conversations.cedar#1']);
        expect(ask(verb, 'Group', {}).permitted, verb).toBe(false);
      }
    });

    it('lets the author take a message back, and an admin in a group', () => {
      expect(ask('unsend', 'Message', { readerActor: true, authorActor: true }).policies).toEqual([
        'community/conversations.cedar#2',
      ]);
      expect(ask('unsend', 'Message', { readerActor: true, adminActor: true }).permitted).toBe(false);
      for (const facts of [{ authorActor: true }, { adminActor: true }]) {
        expect(ask('unsendInGroup', 'Message', { readerActor: true, ...facts }).policies).toEqual([
          'community/conversations.cedar#3',
        ]);
      }
      expect(ask('unsendInGroup', 'Message', { readerActor: true }).permitted).toBe(false);
      expect(ask('unsendInGroup', 'Message', { authorActor: true }).permitted).toBe(false);
    });
  });

  describe('community.notices', () => {
    const ask = (verb: string, capacity: string, facts: Record<string, boolean> = {}, schoolId = 'school-1') =>
      decideCapability(set, {
        ...request,
        capability: `Community::notices.${verb}`,
        bond: { ...request.bond, capacity },
        resource: {
          type: 'Notice',
          id: 'n-1',
          attributes: { schoolId, schoolWide: false, teachesClass: false, authorActor: false, ...facts },
        },
      });
    const all = ['classes', 'settings', 'preview', 'list', 'board', 'schedule', 'reschedule', 'cancel', 'setQuietHours'];

    it('lets the principal do everything in their own school', () => {
      for (const verb of all) {
        expect(ask(verb, 'principal', { schoolWide: true }).policies, verb).toEqual(['community/notices.cedar#0']);
        expect(ask(verb, 'principal', {}, 'school-2').permitted, verb).toBe(false);
      }
    });

    it('lets a teacher write only to a class they teach, and change only their own notice', () => {
      for (const verb of ['classes', 'settings', 'list', 'board'])
        expect(ask(verb, 'teacher').policies, verb).toEqual(['community/notices.cedar#1']);
      for (const verb of ['preview', 'schedule']) {
        expect(ask(verb, 'teacher', { teachesClass: true }).policies, verb).toEqual(['community/notices.cedar#2']);
        expect(ask(verb, 'teacher', { teachesClass: true, schoolWide: true }).permitted, verb).toBe(false);
        expect(ask(verb, 'teacher').permitted, verb).toBe(false);
      }
      for (const verb of ['reschedule', 'cancel']) {
        expect(ask(verb, 'teacher', { teachesClass: true, authorActor: true }).policies, verb).toEqual(['community/notices.cedar#3']);
        expect(ask(verb, 'teacher', { teachesClass: true }).permitted, verb).toBe(false);
        expect(ask(verb, 'teacher', { authorActor: true }).permitted, verb).toBe(false);
      }
      expect(ask('setQuietHours', 'teacher', { teachesClass: true, authorActor: true }).permitted).toBe(false);
    });

    it('lets a student only read what was sent to them', () => {
      expect(ask('board', 'student').policies).toEqual(['community/notices.cedar#4']);
      for (const verb of all.filter((v) => v !== 'board'))
        expect(ask(verb, 'student', { teachesClass: true, authorActor: true }).permitted, verb).toBe(false);
    });
  });

  describe('community.posts missions and resonance', () => {
    const ask = (verb: string, capacity: string, schoolId = 'school-1') =>
      decideCapability(set, {
        ...request,
        capability: `Community::posts.${verb}`,
        bond: { ...request.bond, capacity },
        resource: { type: 'School', id: schoolId, attributes: { schoolId } },
      });

    it('lets everyone at the school read and endorse missions, and only the principal start one', () => {
      for (const verb of ['missions', 'endorse', 'unendorse', 'resonance']) {
        for (const capacity of ['student', 'teacher', 'principal'])
          expect(ask(verb, capacity).policies, verb).toEqual(['community/posts.cedar#4']);
        expect(ask(verb, 'student', 'school-2').permitted, verb).toBe(false);
      }
      expect(ask('startMission', 'principal').policies).toEqual(['community/posts.cedar#5']);
      expect(ask('startMission', 'teacher').permitted).toBe(false);
      expect(ask('startMission', 'student').permitted).toBe(false);
      expect(ask('startMission', 'principal', 'school-2').permitted).toBe(false);
    });
  });

  describe('community.moderation', () => {
    const ask = (verb: string, capacity: string, schoolId = 'school-1', citizenship = 'FIRST_CLASS') =>
      decideCapability(set, {
        ...request,
        capability: `Community::moderation.${verb}`,
        bond: { ...request.bond, capacity, citizenship },
        resource: { type: 'Safety', id: 'school-1', attributes: { schoolId } },
      });
    const all = ['block', 'unblock', 'blocked', 'blockStatus', 'report', 'reports'];

    it('lets anyone at the school keep themselves safe, only through their own bond there', () => {
      for (const verb of all) {
        for (const capacity of ['student', 'teacher', 'principal'])
          expect(ask(verb, capacity).policies, verb).toEqual(['community/moderation.cedar#0']);
        expect(ask(verb, 'student', 'school-2').permitted, verb).toBe(false);
        expect(ask(verb, 'guardian').permitted, verb).toBe(false);
        expect(ask(verb, 'student', 'school-1', 'SECOND_CLASS').permitted, verb).toBe(false);
      }
    });
  });

  describe('learning.assignments', () => {
    const classroom = (
      attributes: Partial<Record<'schoolId' | 'taughtByActor' | 'enrolledActor', string | boolean>>,
    ) => ({
      type: 'Classroom',
      id: 'c-1',
      attributes: {
        schoolId: 'school-1',
        taughtByActor: false,
        enrolledActor: false,
        ...attributes,
      },
    });
    const ask = (
      verb: string,
      bond: Partial<ModularRequest['bond']>,
      attributes: Parameters<typeof classroom>[0],
    ) =>
      decideCapability(set, {
        ...request,
        capability: `Learning::assignments.${verb}`,
        bond: { ...request.bond, ...bond },
        resource: classroom(attributes),
      });
    const teacherVerbs = [
      'create',
      'update',
      'close',
      'reopen',
      'withdraw',
      'list',
      'get',
      'submissions',
    ];

    it.each(teacherVerbs)(
      'lets the classroom teacher %s through a first-class school bond',
      (verb) => {
        expect(ask(verb, {}, { taughtByActor: true })).toEqual({
          permitted: true,
          policies: ['learning/assignments.cedar#0'],
        });
      },
    );

    it('lets a teacher work in a classroom outside a school through their personal bond', () => {
      const personal = {
        entityType: 'PERSONAL',
        entityId: 'person-1',
        citizenship: 'SECOND_CLASS',
      };
      expect(ask('create', personal, { schoolId: '', taughtByActor: true }).permitted).toBe(true);
      // A personal bond never reaches a school's classroom.
      expect(ask('create', personal, { taughtByActor: true }).permitted).toBe(false);
    });

    it.each([
      ['someone who does not teach it', {}, {}],
      [
        'a second-class bond to the school',
        { citizenship: 'SECOND_CLASS' },
        { taughtByActor: true },
      ],
      ['a bond to another school', { entityId: 'school-2' }, { taughtByActor: true }],
      [
        'a student bond, even on the roll',
        { capacity: 'student' },
        { taughtByActor: true, enrolledActor: true },
      ],
    ])("refuses teachers' work to %s", (_, bond, attributes) => {
      expect(ask('update', bond, attributes).permitted).toBe(false);
      expect(ask('submissions', bond, attributes).permitted).toBe(false);
    });

    it('lets a student on the roll hand in and read, and nothing more', () => {
      const student = { capacity: 'student' };
      for (const verb of ['submit', 'list', 'get'])
        expect(ask(verb, student, { enrolledActor: true }), verb).toMatchObject({
          permitted: true,
          policies: ['learning/assignments.cedar#1'],
        });
      for (const verb of ['create', 'close', 'withdraw', 'submissions'])
        expect(ask(verb, student, { enrolledActor: true }).permitted, verb).toBe(false);
      expect(ask('submit', student, {}).permitted).toBe(false);
      // A teacher who is not on the roll can't hand work in.
      expect(ask('submit', {}, { taughtByActor: true }).permitted).toBe(false);
    });

    it("lets a principal read their school's assignments, not submissions, and change nothing", () => {
      const principal = { capacity: 'principal' };
      expect(ask('list', principal, {}).policies).toEqual(['learning/assignments.cedar#2']);
      expect(ask('get', principal, {}).permitted).toBe(true);
      for (const verb of ['submissions', 'create', 'close', 'submit'])
        expect(ask(verb, principal, {}).permitted, verb).toBe(false);
      expect(ask('list', { ...principal, entityId: 'school-2' }, {}).permitted).toBe(false);
      expect(ask('list', principal, { schoolId: '' }).permitted).toBe(false);
    });

    it("lets a student read what is due and what they handed in across their bond's circle only", () => {
      const across = (verb: string, bond: Partial<ModularRequest['bond']>, schoolId: string) =>
        decideCapability(set, {
          ...request,
          capability: `Learning::assignments.${verb}`,
          bond: { ...request.bond, ...bond },
          resource: { type: 'Circle', id: 'school-1', attributes: { schoolId } },
        });
      const student = { capacity: 'student' };
      for (const verb of ['upcoming', 'handedIn']) {
        expect(across(verb, student, 'school-1').permitted, verb).toBe(true);
        expect(across(verb, student, 'school-2').permitted, verb).toBe(false);
        expect(across(verb, { capacity: 'teacher' }, 'school-1').permitted, verb).toBe(false);
        expect(across(verb, { capacity: 'principal' }, 'school-1').permitted, verb).toBe(false);
        expect(
          across(verb, { ...student, entityType: 'PERSONAL', citizenship: 'SECOND_CLASS' }, '')
            .permitted,
          verb,
        ).toBe(true);
        expect(
          across(verb, { ...student, citizenship: 'SECOND_CLASS' }, 'school-1').permitted,
          verb,
        ).toBe(false);
      }
    });

    it('fails closed on a Learning action no card declares', () => {
      expect(() => ask('anything', {}, { taughtByActor: true })).toThrow();
    });
  });

  describe('learning.grading', () => {
    const ask = (
      verb: string,
      bond: Partial<ModularRequest['bond']>,
      attributes: Partial<Record<'schoolId' | 'taughtByActor' | 'enrolledActor', string | boolean>>,
    ) =>
      decideCapability(set, {
        ...request,
        capability: `Learning::grading.${verb}`,
        bond: { ...request.bond, ...bond },
        resource: {
          type: 'Classroom',
          id: 'c-1',
          attributes: { schoolId: 'school-1', taughtByActor: false, enrolledActor: false, ...attributes },
        },
      });

    it.each(['give', 'publish', 'withdraw', 'gradebook'])(
      'lets the classroom teacher %s marks',
      (verb) => {
        expect(ask(verb, {}, { taughtByActor: true })).toEqual({
          permitted: true,
          policies: ['learning/grading.cedar#0'],
        });
      },
    );

    it('refuses marking to a teacher who does not teach the classroom, or a student', () => {
      for (const verb of ['give', 'publish', 'gradebook']) {
        expect(ask(verb, {}, {}).permitted, verb).toBe(false);
        expect(ask(verb, { capacity: 'student' }, { enrolledActor: true }).permitted, verb).toBe(
          false,
        );
        expect(ask(verb, { entityId: 'school-2' }, { taughtByActor: true }).permitted, verb).toBe(
          false,
        );
      }
    });

    it("lets a principal read the school's gradebook and withdraw, never give or publish", () => {
      const principal = { capacity: 'principal' };
      expect(ask('gradebook', principal, {}).policies).toEqual(['learning/grading.cedar#1']);
      expect(ask('withdraw', principal, {}).permitted).toBe(true);
      for (const verb of ['give', 'publish', 'mine'])
        expect(ask(verb, principal, {}).permitted, verb).toBe(false);
      expect(ask('gradebook', { ...principal, entityId: 'school-2' }, {}).permitted).toBe(false);
    });

    it('lets a student on the roll read only their own marks', () => {
      const student = { capacity: 'student' };
      expect(ask('mine', student, { enrolledActor: true }).policies).toEqual([
        'learning/grading.cedar#2',
      ]);
      expect(ask('mine', student, {}).permitted).toBe(false);
      expect(ask('mine', {}, { taughtByActor: true }).permitted).toBe(false);
      const personal = { capacity: 'student', entityType: 'PERSONAL', citizenship: 'SECOND_CLASS' };
      expect(ask('mine', personal, { schoolId: '', enrolledActor: true }).permitted).toBe(true);
    });
  });

  describe('learning.classrooms', () => {
    const ask = (
      verb: string,
      bond: Partial<ModularRequest['bond']>,
      attributes: Partial<Record<'schoolId' | 'taughtByActor' | 'enrolledActor', string | boolean>>,
    ) =>
      decideCapability(set, {
        ...request,
        capability: `Learning::classrooms.${verb}`,
        bond: { ...request.bond, ...bond },
        resource: {
          type: 'Classroom',
          id: 'c-1',
          attributes: { schoolId: 'school-1', taughtByActor: false, enrolledActor: false, ...attributes },
        },
      });
    const personal = { entityType: 'PERSONAL', citizenship: 'SECOND_CLASS' };
    const keeping = ['get', 'roll', 'update', 'close', 'place', 'updatePlace', 'endPlace'];

    it('lets a teacher open a classroom in their school, or their own, and nowhere else', () => {
      expect(ask('create', {}, {}).policies).toEqual(['learning/classrooms.cedar#0']);
      expect(ask('create', personal, { schoolId: '' }).permitted).toBe(true);
      expect(ask('create', {}, { schoolId: 'school-2' }).permitted).toBe(false);
      expect(ask('create', personal, {}).permitted).toBe(false);
      expect(ask('create', { capacity: 'student' }, {}).permitted).toBe(false);
    });

    it.each(keeping)('lets the classroom teacher %s', (verb) => {
      expect(ask(verb, {}, { taughtByActor: true }).policies).toEqual([
        'learning/classrooms.cedar#1',
      ]);
      expect(ask(verb, {}, {}).permitted).toBe(false);
      expect(ask(verb, { entityId: 'school-2' }, { taughtByActor: true }).permitted).toBe(false);
    });

    it("lets a principal run the school's classrooms but not keep their rolls", () => {
      const principal = { capacity: 'principal' };
      for (const verb of ['create', 'get', 'roll', 'update', 'close'])
        expect(ask(verb, principal, {}).policies, verb).toEqual(['learning/classrooms.cedar#2']);
      for (const verb of ['place', 'updatePlace', 'endPlace', 'claim'])
        expect(ask(verb, principal, {}).permitted, verb).toBe(false);
      expect(ask('get', { ...principal, entityId: 'school-2' }, {}).permitted).toBe(false);
      expect(ask('create', { ...principal, ...personal }, { schoolId: '' }).permitted).toBe(false);
    });

    it('lets a student read a classroom they are on, and claim a place with a code', () => {
      const student = { capacity: 'student' };
      expect(ask('get', student, { enrolledActor: true }).policies).toEqual([
        'learning/classrooms.cedar#3',
      ]);
      expect(ask('get', student, {}).permitted).toBe(false);
      expect(ask('roll', student, { enrolledActor: true }).permitted).toBe(false);
      expect(ask('claim', student, {}).policies).toEqual(['learning/classrooms.cedar#4']);
      expect(ask('claim', { ...student, ...personal }, { schoolId: '' }).permitted).toBe(true);
      expect(ask('claim', student, { schoolId: 'school-2' }).permitted).toBe(false);
      expect(ask('claim', {}, {}).permitted).toBe(false);
    });
  });

  describe('learning.lessons', () => {
    const ask = (
      verb: string,
      bond: Partial<ModularRequest['bond']>,
      attributes: Partial<Record<'schoolId' | 'taughtByActor' | 'enrolledActor', string | boolean>>,
    ) =>
      decideCapability(set, {
        ...request,
        capability: `Learning::lessons.${verb}`,
        bond: { ...request.bond, ...bond },
        resource: {
          type: 'Classroom',
          id: 'c-1',
          attributes: { schoolId: 'school-1', taughtByActor: false, enrolledActor: false, ...attributes },
        },
      });
    const writes = ['write', 'update', 'publish', 'withdraw', 'addMaterial', 'updateMaterial', 'removeMaterial'];
    const reads = ['list', 'get', 'materials'];

    it.each([...writes, ...reads])('lets the classroom teacher %s', (verb) => {
      expect(ask(verb, {}, { taughtByActor: true }).policies).toEqual(['learning/lessons.cedar#0']);
      expect(ask(verb, {}, {}).permitted).toBe(false);
      expect(ask(verb, { entityId: 'school-2' }, { taughtByActor: true }).permitted).toBe(false);
    });

    it('lets a student on the roll and the principal read, never write', () => {
      for (const verb of reads) {
        expect(ask(verb, { capacity: 'student' }, { enrolledActor: true }).policies).toEqual([
          'learning/lessons.cedar#1',
        ]);
        expect(ask(verb, { capacity: 'student' }, {}).permitted).toBe(false);
        expect(ask(verb, { capacity: 'principal' }, {}).policies).toEqual(['learning/lessons.cedar#2']);
      }
      for (const verb of writes) {
        expect(ask(verb, { capacity: 'student' }, { enrolledActor: true }).permitted, verb).toBe(false);
        expect(ask(verb, { capacity: 'principal' }, {}).permitted, verb).toBe(false);
      }
    });
  });

  describe('learning.notes', () => {
    const ask = (
      verb: string,
      bond: Partial<ModularRequest['bond']>,
      attributes: Partial<Record<'schoolId' | 'taughtByActor' | 'enrolledActor', string | boolean>>,
    ) =>
      decideCapability(set, {
        ...request,
        capability: `Learning::notes.${verb}`,
        bond: { ...request.bond, ...bond },
        resource: {
          type: 'Classroom',
          id: 'c-1',
          attributes: { schoolId: 'school-1', taughtByActor: false, enrolledActor: false, ...attributes },
        },
      });
    const writes = ['write', 'pin', 'withdraw', 'share', 'unshare'];

    it.each(writes)('lets only the classroom teacher %s', (verb) => {
      expect(ask(verb, {}, { taughtByActor: true }).policies).toEqual(['learning/notes.cedar#0']);
      expect(ask(verb, {}, {}).permitted).toBe(false);
      expect(ask(verb, { entityId: 'school-2' }, { taughtByActor: true }).permitted).toBe(false);
      expect(ask(verb, { capacity: 'student' }, { enrolledActor: true }).permitted).toBe(false);
      expect(ask(verb, { capacity: 'principal' }, {}).permitted).toBe(false);
    });

    it('lets the teacher and the principal write and correct records, and the student answer', () => {
      for (const verb of ['writeRecord', 'makeOfficial', 'correctRecord'])
        expect(ask(verb, {}, { taughtByActor: true }).policies, verb).toEqual(['learning/notes.cedar#3']);
      expect(ask('makeOfficial', {}, {}).permitted).toBe(false);
      expect(ask('writeRecord', { capacity: 'principal' }, {}).policies).toEqual(['learning/notes.cedar#4']);
      expect(ask('makeOfficial', { capacity: 'principal' }, {}).permitted).toBe(false);
      expect(ask('respond', { capacity: 'student' }, { enrolledActor: true }).policies).toEqual([
        'learning/notes.cedar#5',
      ]);
      expect(ask('respond', {}, { taughtByActor: true }).permitted).toBe(false);
      expect(ask('writeRecord', { capacity: 'student' }, { enrolledActor: true }).permitted).toBe(false);
      // Another teacher of the school reads shared notes, not records.
      expect(ask('records', {}, {}).permitted).toBe(false);
      expect(ask('records', { capacity: 'guardian' }, {}).permitted).toBe(false);
    });

    it('lets the roll and the school ask for the notes shared with them', () => {
      expect(ask('list', { capacity: 'student' }, { enrolledActor: true }).policies).toEqual([
        'learning/notes.cedar#1',
      ]);
      expect(ask('list', { capacity: 'student' }, {}).permitted).toBe(false);
      expect(ask('list', { capacity: 'principal' }, {}).policies).toEqual(['learning/notes.cedar#2']);
      // Another teacher of the school, for notes shared with the school's staff.
      expect(ask('list', {}, {}).policies).toEqual(['learning/notes.cedar#2']);
      expect(ask('list', { capacity: 'principal' }, { schoolId: 'school-2' }).permitted).toBe(false);
      expect(ask('list', { capacity: 'guardian' }, {}).permitted).toBe(false);
    });
  });

  describe('learning.relations', () => {
    const ask = (
      verb: string,
      bond: Partial<ModularRequest['bond']>,
      attributes: Partial<Record<'schoolId' | 'taughtByActor' | 'enrolledActor', string | boolean>>,
    ) =>
      decideCapability(set, {
        ...request,
        capability: `Learning::relations.${verb}`,
        bond: { ...request.bond, ...bond },
        resource: {
          type: 'Classroom',
          id: 'c-1',
          attributes: { schoolId: 'school-1', taughtByActor: false, enrolledActor: false, ...attributes },
        },
      });

    it.each(['noteMoment', 'reveal', 'withdraw', 'moments'])('lets the classroom teacher %s', (verb) => {
      expect(ask(verb, {}, { taughtByActor: true }).policies).toEqual(['learning/relations.cedar#0']);
      expect(ask(verb, {}, {}).permitted).toBe(false);
      expect(ask(verb, { entityId: 'school-2' }, { taughtByActor: true }).permitted).toBe(false);
    });

    it('lets a student on the roll list what was shown to them, and no principal anything', () => {
      expect(ask('moments', { capacity: 'student' }, { enrolledActor: true }).policies).toEqual([
        'learning/relations.cedar#1',
      ]);
      for (const verb of ['noteMoment', 'reveal', 'withdraw'])
        expect(ask(verb, { capacity: 'student' }, { enrolledActor: true }).permitted).toBe(false);
      for (const verb of ['noteMoment', 'reveal', 'withdraw', 'moments'])
        expect(ask(verb, { capacity: 'principal' }, {}).permitted, verb).toBe(false);
    });
  });

  it('rejects capabilities outside a loaded namespace', () => {
    expect(() => decideCapability(set, { ...request, capability: 'Payroll::run' })).toThrow();
    expect(() => decideCapability(set, { ...request, capability: 'submit' })).toThrow();
    expect(() => decideCapability(set, { ...request, capability: 'Learning::a::b' })).toThrow();
  });

  it('permits through the bond and its citizenship once a policy says so', () => {
    // What an admitted card adds: the action and resource in its namespace, and a policy.
    const learning = `namespace Learning {
      entity Assignment { schoolId: String };
      action "submit" appliesTo {
        principal: [Platform::Account], resource: [Assignment], context: { bond: Platform::Bond }
      };`;
    const withPolicy = createModularPolicySet({
      schemas: [set.schema.replace('namespace Learning {', learning)],
      policies: [
        `permit(principal, action == Learning::Action::"submit", resource)
         when { context.bond.capacity == "teacher" && context.bond.citizenship == "FIRST_CLASS" };`,
      ],
    });
    const permitted = decideCapability(withPolicy, request);
    expect(permitted.permitted).toBe(true);
    expect(permitted.policies).toHaveLength(1);
    expect(
      decideCapability(withPolicy, {
        ...request,
        bond: { ...request.bond, citizenship: 'SECOND_CLASS' },
      }).permitted,
    ).toBe(false);
    expect(
      decideCapability(withPolicy, { ...request, bond: { ...request.bond, capacity: 'student' } })
        .permitted,
    ).toBe(false);
  });

  it('refuses to start with an invalid schema', () => {
    expect(() =>
      createModularPolicySet({ schemas: ['namespace Broken {'], policies: [] }),
    ).toThrow();
  });
});
