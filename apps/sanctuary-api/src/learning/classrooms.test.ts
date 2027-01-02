import { describe, expect, it } from 'vitest';
import type { ActiveScope } from '../security/security';
import {
  claimError,
  claimingCapability,
  classroomChanges,
  classroomsCapability,
  creatingCapability,
  teacherOf,
  toPlace,
  toView,
} from './classrooms';

const at = new Date('2027-01-01T08:00:00Z');
const me = '01234567-89ab-8101-8000-010203040506';
const school = '123e4567-e89b-4123-8123-426614174030';
const scope = (over: Partial<ActiveScope> = {}) =>
  ({
    identity: { accountId: me },
    bondId: '123e4567-e89b-4123-8123-426614174031',
    entityId: school,
    entityType: 'SCHOOL',
    capacity: 'teacher',
    citizenship: 'FIRST_CLASS',
    ...over,
  }) as ActiveScope;
const db = (rows: unknown[]) => ({ query: async () => ({ rows, rowCount: rows.length }) }) as never;

const place = {
  id: '123e4567-e89b-4123-8123-426614174032',
  classroom_id: '123e4567-e89b-4123-8123-426614174033',
  student_id: null,
  full_name: 'Asha',
  roll_number: 3,
  status: 'active',
  enrolled_at: at,
  ended_at: null,
  claimed_at: null,
  invite_code: 'ab12cd34',
  notes: 'Front row',
};

describe('learning.classrooms', () => {
  it('names every verb as one Learning capability', () => {
    expect(classroomsCapability('endPlace')).toBe('Learning::classrooms.endPlace');
  });

  it("shows a place's code and note to the teacher only, and an ended place as ended", () => {
    expect(toPlace(place, true)).toMatchObject({ inviteCode: 'ab12cd34', notes: 'Front row', validTo: null });
    expect(toPlace(place, false)).toMatchObject({ inviteCode: null, notes: null });
    const ended = toPlace({ ...place, status: 'left', ended_at: at.toISOString() }, true);
    expect(toPlace({ ...place, status: 'suspended' }, true)).toMatchObject({ state: 'suspended', validTo: null });
    expect(ended).toMatchObject({ state: 'ended', validTo: at.toISOString() });
  });

  it('shows a closed classroom as ended, with when', () => {
    const row = {
      id: place.classroom_id,
      school_id: school,
      teacher_id: me,
      name: 'Art',
      subject: null,
      description: null,
      kind: null,
      academic_year: '2027',
      is_archived: true,
      created_at: at,
      closed_at: at,
      on_roll: 2,
      claimed: 1,
      grading_mode: 'both',
      show_ranks: true,
    };
    expect(toView(row)).toMatchObject({ state: 'ended', validTo: at.toISOString(), onRoll: 2 });
    expect(toView({ ...row, is_archived: false })).toMatchObject({ state: 'active', validTo: null });
  });

  it('changes only the fields named, and clears one set to null', () => {
    expect(classroomChanges({ name: 'Art', description: null })).toEqual([
      ['name', 'Art'],
      ['description', null],
    ]);
    expect(classroomChanges({ gradingMode: 'marks' })).toEqual([]);
  });

  it('opens a classroom in the bond school, taught by a teaching caller', async () => {
    const facts: { teacherOk?: boolean } = {};
    const made = await creatingCapability(place.classroom_id, undefined, facts).resolveResource(
      db([]),
      scope(),
      AbortSignal.timeout(1000),
    );
    expect(made).toEqual({
      id: place.classroom_id,
      attributes: { schoolId: school, taughtByActor: true, enrolledActor: false },
    });
    expect(facts.teacherOk).toBe(true);
    expect(teacherOf(scope())).toBe(me);
    expect(teacherOf(scope({ capacity: 'principal' }))).toBeNull();
  });

  it('refuses a named teacher outside a school, or with no teacher bond in it', async () => {
    const other = '01234567-89ab-8101-8000-010203040507';
    const personal = { teacherOk: undefined as boolean | undefined };
    await creatingCapability(place.classroom_id, other, personal).resolveResource(
      db([{}]),
      scope({ entityType: 'PERSONAL', citizenship: 'SECOND_CLASS' }),
      AbortSignal.timeout(1000),
    );
    expect(personal.teacherOk).toBe(false);
    const none = { teacherOk: undefined as boolean | undefined };
    await creatingCapability(place.classroom_id, other, none).resolveResource(
      db([]),
      scope({ capacity: 'principal' }),
      AbortSignal.timeout(1000),
    );
    expect(none.teacherOk).toBe(false);
  });

  it("decides an unknown code on no classroom in the bond's school", async () => {
    const facts = {};
    const found = await claimingCapability('zzzz', facts).resolveResource(db([]), scope({ capacity: 'student' }), AbortSignal.timeout(1000));
    expect(found).toEqual({
      id: '00000000-0000-0000-0000-000000000000',
      attributes: { schoolId: school, taughtByActor: false, enrolledActor: false },
    });
    expect(facts).toEqual({ archived: undefined, schoolId: undefined });
  });

  it("maps the claim function's refusals to the contract's errors", () => {
    expect(claimError({ code: 'P0002' })?.code).toBe('CODE_INVALID');
    expect(claimError({ code: '23505' })?.code).toBe('ALREADY_ON_ROLL');
    expect(claimError({ code: '42501' })).toBeUndefined();
    expect(claimError(null)).toBeUndefined();
  });
});
