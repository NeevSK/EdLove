import { ORPCError } from '@orpc/server';
import { loadModularPolicySet, decideCapability } from '@repo/policies';
import { describe, expect, it, vi } from 'vitest';
import type { DbClient } from '../core/dbPort';
import type { ActiveScope, AuthenticatedIdentity } from '../security/security';
import {
  CREATE_ASSIGNMENT,
  capabilityName,
  changeAssignment,
  createAssignment,
  handIn,
  insertAssignment,
  moveAssignment,
  onClassroom,
  updateAssignment,
  wholePoints,
} from './assignments';
import { decodeCursor, encodeCursor } from '../core/cursor';
import { decimal } from './classroom';

const classroomId = '123e4567-e89b-4123-8123-426614174010';
const lessonId = '123e4567-e89b-4123-8123-426614174011';
const bondId = '123e4567-e89b-4123-8123-426614174012';
const key = '123e4567-e89b-4123-8123-426614174013';
const identity = {
  accountId: '01234567-89ab-8101-8000-010203040506',
  subject: 's',
  sessionId: 'x',
  expiresAt: 9e9,
} as AuthenticatedIdentity;
const scope = {
  identity,
  bondId,
  entityId: 'school-1',
  entityType: 'SCHOOL',
  capacity: 'teacher',
  citizenship: 'FIRST_CLASS',
} as ActiveScope;
const fields = { classroomId, title: 'Fractions', maxScore: '20', lessonId: null, dueAt: null };

/** A database that answers each statement by the first words that match it. */
function db(answers: Record<string, { rows: unknown[]; rowCount?: number }>) {
  const query = vi.fn(async (sql: string, _params?: unknown[]) => {
    const hit = Object.entries(answers).find(([start]) => sql.trim().startsWith(start));
    if (!hit) throw new Error(`unexpected statement: ${sql}`);
    return { rowCount: hit[1].rows.length, ...hit[1] };
  });
  return { client: { query } as unknown as DbClient, query };
}

const row = {
  id: '123e4567-e89b-4123-8123-426614174014',
  classroom_id: classroomId,
  lesson_id: null,
  title: 'Fractions',
  due_date: null,
  max_points: 20,
  state: 'open',
  created_at: new Date('2026-12-31T08:00:00Z'),
};

describe('learning.assignments.create', () => {
  it('takes a whole maximum score from 1 to 10000, as storage holds whole points', () => {
    expect(wholePoints('20')).toBe(20);
    expect(wholePoints('20.00')).toBe(20);
    expect(wholePoints('10000')).toBe(10000);
    for (const bad of ['0', '-5', '20.5', '10001', '1e3', ''])
      expect(wholePoints(bad), bad).toBeNull();
  });

  it('refuses a fractional maximum before any work starts', async () => {
    const platform = { security: { resolveScope: vi.fn() }, executeAccountCommand: vi.fn() };
    await expect(
      createAssignment(
        { identity, platform } as never,
        { ...fields, maxScore: '7.5', bondId, idempotencyKey: key },
        AbortSignal.timeout(1000),
      ),
    ).rejects.toMatchObject({ code: 'MAX_SCORE_INVALID' });
    expect(platform.security.resolveScope).not.toHaveBeenCalled();
  });

  it('runs as one idempotent command through the named bond and the Cedar capability', async () => {
    const executeAccountCommand = vi.fn(async () => ({
      operationId: 'op',
      replayed: false,
      result: {
        id: row.id,
        classroomId,
        lessonId: null,
        title: 'Fractions',
        dueAt: null,
        maxScore: '20',
        state: 'open',
        validFrom: '2026-12-31T08:00:00.000Z',
      },
    }));
    const resolveScope = vi.fn(async () => scope);
    const made = await createAssignment(
      { identity, platform: { security: { resolveScope }, executeAccountCommand } } as never,
      { ...fields, bondId, idempotencyKey: key },
      AbortSignal.timeout(1000),
    );
    expect(made.state).toBe('open');
    expect(resolveScope).toHaveBeenCalledWith(identity, bondId, expect.any(AbortSignal));
    const [command] = executeAccountCommand.mock.calls[0] as unknown as [
      Record<string, unknown> & {
        deriveScope: (s: ActiveScope) => string;
        domainCapability: { name: string; resourceType: string };
      },
    ];
    expect(command).toMatchObject({ scope, capability: CREATE_ASSIGNMENT, key });
    expect(command.domainCapability).toMatchObject({
      name: CREATE_ASSIGNMENT,
      resourceType: 'Classroom',
    });
    // The bond and the key stay out of the payload: they choose the receipt, not the work.
    expect(command.payload).toEqual(fields);
    expect(command.deriveScope(scope)).toBe(`bond:${bondId}`);
  });

  it('gives the policy the classroom school and whether the actor teaches it', async () => {
    const { client, query } = db({
      select: {
        rows: [
          { id: classroomId, school_id: 'school-1', taught: true, enrolled: false, is_archived: false },
        ],
      },
    });
    const facts: { archived?: boolean } = {};
    const resource = await onClassroom('create', { classroomId }, facts).resolveResource(
      client as never,
      scope,
      AbortSignal.timeout(1000),
    );
    expect(resource).toEqual({
      id: classroomId,
      attributes: { schoolId: 'school-1', taughtByActor: true, enrolledActor: false },
    });
    expect(facts.archived).toBe(false);
    expect(query.mock.calls[0]?.[0]).toContain('for share');
    expect(
      decideCapability(loadModularPolicySet(), {
        accountId: identity.accountId,
        bond: { ...scope, id: bondId },
        capability: CREATE_ASSIGNMENT,
        resource: { type: 'Classroom', ...resource! },
      }).permitted,
    ).toBe(true);
    const missing = db({ select: { rows: [] } });
    await expect(
      onClassroom('create', { classroomId }).resolveResource(
        missing.client as never,
        scope,
        AbortSignal.timeout(1000),
      ),
    ).resolves.toBeNull();
  });

  it('writes the assignment and reports it open', async () => {
    const { client, query } = db({
      'select is_archived': { rows: [{ is_archived: false }] },
      'insert into public.assignments': { rows: [row] },
    });
    await expect(insertAssignment(client, fields, 20)).resolves.toEqual({
      id: row.id,
      classroomId,
      lessonId: null,
      title: 'Fractions',
      dueAt: null,
      maxScore: '20',
      state: 'open',
      validFrom: '2026-12-31T08:00:00.000Z',
    });
    expect(query.mock.calls.at(-1)?.[1]).toEqual([classroomId, null, 'Fractions', null, 20]);
  });

  it.each([
    [
      'CLASSROOM_CLOSED',
      { 'select is_archived': { rows: [{ is_archived: true }] } },
      { dueAt: null, lessonId: null },
    ],
    ['FORBIDDEN', { 'select is_archived': { rows: [] } }, { dueAt: null, lessonId: null }],
    [
      'DUE_IN_PAST',
      {
        'select is_archived': { rows: [{ is_archived: false }] },
        'select $1::timestamptz': { rows: [{ past: true }] },
      },
      { dueAt: '2020-01-01T00:00:00+05:30', lessonId: null },
    ],
    [
      'NOT_FOUND',
      {
        'select is_archived': { rows: [{ is_archived: false }] },
        'select 1 from public.lessons': { rows: [] },
      },
      { dueAt: null, lessonId },
    ],
  ])('answers %s and writes nothing', async (code, answers, extra) => {
    const { client, query } = db(answers);
    const failure = insertAssignment(client, { ...fields, ...extra }, 20);
    await expect(failure).rejects.toBeInstanceOf(ORPCError);
    await expect(failure).rejects.toMatchObject({ code });
    expect(query.mock.calls.some(([sql]) => String(sql).includes('insert'))).toBe(false);
  });
});

const assignmentId = row.id;
const stamp = new Date('2026-12-31T09:00:00Z');

describe('learning.assignments, the rest of the area', () => {
  it('names every verb as one Learning capability', () => {
    expect(capabilityName('submit')).toBe('Learning::assignments.submit');
    expect(onClassroom('get', { assignmentId }).name).toBe('Learning::assignments.get');
  });

  it('writes a mark as a decimal string of at most four places', () => {
    expect(decimal(17)).toBe('17');
    expect(decimal(17.5)).toBe('17.5');
    expect(decimal(1 / 3)).toBe('0.3333');
  });

  it('round-trips a cursor and refuses one it did not make', () => {
    const cursor = encodeCursor(stamp, assignmentId);
    expect(decodeCursor(cursor)).toEqual([stamp.toISOString(), assignmentId]);
    expect(decodeCursor(undefined)).toBeNull();
    for (const bad of ['nope', Buffer.from('[1,2]').toString('base64url')])
      expect(() => decodeCursor(bad)).toThrow(expect.objectContaining({ code: 'BAD_CURSOR' }));
  });

  it('keeps a left-out field out of the change, and lets null clear one', async () => {
    const { client, query } = db({
      'select a.id': { rows: [{ ...row, is_archived: false }] },
      'update public.assignments': { rows: [{ ...row, title: 'Halves' }] },
    });
    await changeAssignment(client, { assignmentId, title: 'Halves', lessonId: null }, undefined);
    const [sql, params] = query.mock.calls.at(-1) as [string, unknown[]];
    expect(sql).toContain('title = $2');
    expect(sql).toContain('lesson_id = $3::uuid');
    expect(sql).not.toContain('due_date =');
    expect(params).toEqual([assignmentId, 'Halves', null]);
  });

  it('fingerprints the update without the fields that were left out', async () => {
    const executeAccountCommand = vi.fn(async () => ({
      operationId: 'op',
      replayed: false,
      result: {
        id: row.id,
        classroomId,
        lessonId: null,
        title: 'Halves',
        dueAt: null,
        maxScore: '20',
        state: 'open',
        validFrom: '2026-12-31T08:00:00.000Z',
      },
    }));
    await updateAssignment(
      {
        identity,
        platform: { security: { resolveScope: vi.fn(async () => scope) }, executeAccountCommand },
      } as never,
      { assignmentId, title: 'Halves', bondId, idempotencyKey: key },
      AbortSignal.timeout(1000),
    );
    const [command] = executeAccountCommand.mock.calls[0] as unknown as [{ payload: unknown }];
    expect(command.payload).toEqual({ assignmentId, title: 'Halves' });
  });

  it('refuses a maximum below marks already given', async () => {
    const { client } = db({
      'select a.id': { rows: [{ ...row, is_archived: false }] },
      'select greatest': { rows: [{ most: 18 }] },
    });
    await expect(changeAssignment(client, { assignmentId, maxScore: '15' }, 15)).rejects.toMatchObject({
      code: 'MAX_BELOW_GIVEN_MARKS',
    });
  });

  it('moves along the ontology lifecycle and nowhere else', async () => {
    const closed = db({
      'select a.id': { rows: [{ ...row, is_archived: false }] },
      'update public.assignments': { rows: [{ ...row, state: 'closed' }] },
    });
    await expect(moveAssignment(closed.client, assignmentId, 'close')).resolves.toMatchObject({
      state: 'closed',
    });
    expect(closed.query.mock.calls.at(-1)?.[1]).toEqual([assignmentId, 'closed']);

    const already = db({ 'select a.id': { rows: [{ ...row, is_archived: false }] } });
    await expect(moveAssignment(already.client, assignmentId, 'reopen')).resolves.toMatchObject({
      state: 'open',
    });
    expect(already.query).toHaveBeenCalledTimes(1);

    const ended = db({ 'select a.id': { rows: [{ ...row, state: 'ended', is_archived: false }] } });
    await expect(moveAssignment(ended.client, assignmentId, 'reopen')).rejects.toMatchObject({
      code: 'ASSIGNMENT_WITHDRAWN',
    });

    const archived = db({ 'select a.id': { rows: [{ ...row, state: 'closed', is_archived: true }] } });
    await expect(moveAssignment(archived.client, assignmentId, 'reopen')).rejects.toMatchObject({
      code: 'CLASSROOM_CLOSED',
    });

    const gone = db({ 'select a.id': { rows: [] } });
    await expect(moveAssignment(gone.client, assignmentId, 'close')).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('takes work once, judged at the time it was handed in', async () => {
    const answer = { assignmentId, answer: 'Two quarters make a half.' };
    await expect(handIn(db({}).client, identity.accountId, answer, true)).rejects.toMatchObject({
      code: 'SUBMISSIONS_CLOSED',
    });
    const shut = db({ 'select h.at': { rows: [{ open_at_hand_in: false, at: stamp }] } });
    await expect(handIn(shut.client, identity.accountId, answer, false)).rejects.toMatchObject({
      code: 'SUBMISSIONS_CLOSED',
    });
    const twice = db({
      'select h.at': { rows: [{ open_at_hand_in: true, at: stamp }] },
      'insert into public.submissions': { rows: [] },
    });
    await expect(handIn(twice.client, identity.accountId, answer, false)).rejects.toMatchObject({
      code: 'ALREADY_SUBMITTED',
    });
    const taken = db({
      'select h.at': { rows: [{ open_at_hand_in: true, at: stamp }] },
      'insert into public.submissions': {
        rows: [
          {
            id: key,
            assignment_id: assignmentId,
            student_id: identity.accountId,
            content: answer.answer,
            handed_in_at: stamp,
            late: true,
          },
        ],
      },
    });
    await expect(handIn(taken.client, identity.accountId, answer, false)).resolves.toMatchObject({
      handedInAt: stamp.toISOString(),
      late: true,
      personId: identity.accountId,
    });
  });
});
