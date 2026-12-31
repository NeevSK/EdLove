import { ORPCError } from '@orpc/server';
import { loadModularPolicySet, decideCapability } from '@repo/policies';
import { describe, expect, it, vi } from 'vitest';
import type { DbClient } from '../core/dbPort';
import type { ActiveScope, AuthenticatedIdentity } from '../security/security';
import {
  CREATE_ASSIGNMENT,
  classroomResource,
  createAssignment,
  insertAssignment,
  wholePoints,
} from './assignments';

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
      select: { rows: [{ id: classroomId, school_id: 'school-1', taught: true }] },
    });
    const resource = await classroomResource(classroomId).resolveResource(
      client as never,
      scope,
      AbortSignal.timeout(1000),
    );
    expect(resource).toEqual({
      id: classroomId,
      attributes: { schoolId: 'school-1', taughtByActor: true },
    });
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
      classroomResource(classroomId).resolveResource(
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
