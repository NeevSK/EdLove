import { describe, expect, it, vi } from 'vitest';
import type { DbClient } from '../core/dbPort';
import type { ActiveScope, AuthenticatedIdentity } from '../security/security';
import { decodeNumberCursor, encodeCursor } from '../core/cursor';
import { classroomCapability } from './classroom';
import {
  giveGrade,
  giveMark,
  gradingCapability,
  marksValue,
  publishMarks,
  toMark,
  withdrawMark,
} from './grading';

const classroomId = '123e4567-e89b-4123-8123-426614174020';
const assignmentId = '123e4567-e89b-4123-8123-426614174021';
const studentId = '01234567-89ab-8101-8000-010203040507';
const markId = '123e4567-e89b-4123-8123-426614174022';
const teacherId = '01234567-89ab-8101-8000-010203040506';
const bondId = '123e4567-e89b-4123-8123-426614174023';
const key = '123e4567-e89b-4123-8123-426614174024';
const at = new Date('2027-01-01T08:00:00Z');
const identity = { accountId: teacherId } as AuthenticatedIdentity;
const scope = { identity, bondId, capacity: 'teacher' } as ActiveScope;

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
  id: markId,
  student_id: studentId,
  classroom_id: classroomId,
  assignment_id: assignmentId,
  submission_id: null,
  marks: 17.5,
  max_points: 20,
  graded_by: teacherId,
  publication_state: 'draft' as const,
  feedback: 'Good working.',
  graded_at: at,
  deleted_at: null,
};

describe('learning.grading', () => {
  it('names every verb as one Learning capability, decided on the classroom', () => {
    expect(gradingCapability('give')).toBe('Learning::grading.give');
    expect(classroomCapability(gradingCapability('withdraw'), { markId })).toMatchObject({
      name: 'Learning::grading.withdraw',
      resourceType: 'Classroom',
    });
  });

  it('finds the classroom from a mark for the policy', async () => {
    const { client, query } = db({
      select: {
        rows: [
          { id: classroomId, school_id: '', taught: true, enrolled: false, is_archived: false },
        ],
      },
    });
    const facts = {};
    const resource = await classroomCapability('Learning::grading.withdraw', { markId }, facts)
      .resolveResource(client as never, scope, AbortSignal.timeout(1000));
    expect(resource).toEqual({
      id: classroomId,
      attributes: { schoolId: '', taughtByActor: true, enrolledActor: false },
    });
    expect(facts).toEqual({ archived: false, schoolId: '' });
    expect(query.mock.calls[0]?.[0]).toContain('join public.student_grades g');
    expect(query.mock.calls[0]?.[1]).toEqual([markId, teacherId]);
  });

  it('takes marks as a decimal of zero or more', () => {
    expect(marksValue('17.5')).toBe(17.5);
    expect(marksValue('0')).toBe(0);
    for (const bad of ['-1', '1e3', '', '2.12345']) expect(marksValue(bad), bad).toBeNull();
  });

  it('refuses negative marks before any work starts', async () => {
    const platform = { security: { resolveScope: vi.fn() }, executeAccountCommand: vi.fn() };
    await expect(
      giveGrade(
        { identity, platform } as never,
        { assignmentId, studentId, marksEarned: '-2', bondId, idempotencyKey: key },
        AbortSignal.timeout(1000),
      ),
    ).rejects.toMatchObject({ code: 'MARKS_INVALID' });
    expect(platform.security.resolveScope).not.toHaveBeenCalled();
  });

  it('shows a withdrawn mark as ended, with when', () => {
    const ended = toMark({ ...row, publication_state: 'published', deleted_at: at });
    expect(ended).toMatchObject({ state: 'ended', validTo: at.toISOString(), marksEarned: '17.5' });
    expect(toMark(row)).toMatchObject({ state: 'draft', validTo: null, maxScore: '20' });
  });

  it.each([
    ['ASSIGNMENT_WITHDRAWN', { state: 'ended' }, 5, true],
    ['MARKS_ABOVE_MAX', {}, 21, true],
    ['STUDENT_NOT_IN_CLASSROOM', {}, 5, false],
  ])('answers %s and writes nothing', async (code, assignment, marks, onRoll) => {
    const { client, query } = db({
      'select a.classroom_id': {
        rows: [{ classroom_id: classroomId, max_points: 20, state: 'open', at, ...assignment }],
      },
      'select 1 from public.classroom_students': { rows: onRoll ? [{}] : [] },
    });
    await expect(
      giveMark(client, teacherId, { assignmentId, studentId, marksEarned: String(marks) }, marks),
    ).rejects.toMatchObject({ code });
    expect(query.mock.calls.some(([sql]) => String(sql).includes('insert'))).toBe(false);
  });

  it('answers ALREADY_MARKED when a standing mark exists', async () => {
    const { client } = db({
      'select a.classroom_id': {
        rows: [{ classroom_id: classroomId, max_points: 20, state: 'open', at }],
      },
      'select 1 from public.classroom_students': { rows: [{}] },
      'insert into public.student_grades': { rows: [] },
    });
    await expect(
      giveMark(client, teacherId, { assignmentId, studentId, marksEarned: '5' }, 5),
    ).rejects.toMatchObject({ code: 'ALREADY_MARKED' });
  });

  it('publishes drafts only, and refuses withdrawn or foreign marks', async () => {
    const other = '123e4567-e89b-4123-8123-426614174025';
    const mixed = db({
      'select g.id::text, g.publication_state': {
        rows: [
          { id: markId, publication_state: 'draft', deleted_at: null },
          { id: other, publication_state: 'published', deleted_at: null },
        ],
      },
      'update public.student_grades': { rows: [] },
      'select g.id::text, g.student_id': {
        rows: [
          { ...row, publication_state: 'published' },
          { ...row, id: other, publication_state: 'published' },
        ],
      },
    });
    const done = await publishMarks(mixed.client, teacherId, classroomId, [markId, other, markId]);
    expect(done.items.map((m) => m.id)).toEqual([markId, other]);
    const update = mixed.query.mock.calls.find(([sql]) => String(sql).trim().startsWith('update'));
    expect(update?.[1]).toEqual([[markId], teacherId]);

    const foreign = db({ 'select g.id::text, g.publication_state': { rows: [] } });
    await expect(publishMarks(foreign.client, teacherId, classroomId, [markId])).rejects.toMatchObject(
      { code: 'NOT_FOUND' },
    );
    const gone = db({
      'select g.id::text, g.publication_state': {
        rows: [{ id: markId, publication_state: 'published', deleted_at: at }],
      },
    });
    await expect(publishMarks(gone.client, teacherId, classroomId, [markId])).rejects.toMatchObject({
      code: 'MARK_WITHDRAWN',
    });
  });

  it('withdraws once, keeps the row, and keeps drafts from a principal', async () => {
    const live = db({
      'select publication_state': { rows: [{ publication_state: 'published', deleted_at: null }] },
      'update public.student_grades': { rows: [{}] },
      'select g.id::text, g.student_id': { rows: [{ ...row, deleted_at: at }] },
    });
    await expect(withdrawMark(live.client, teacherId, 'principal', markId, 'Wrong student')).resolves
      .toMatchObject({ state: 'ended' });
    expect(live.query.mock.calls.find(([sql]) => String(sql).trim().startsWith('update'))?.[1]).toEqual([
      markId,
      teacherId,
      'Wrong student',
    ]);

    const again = db({
      'select publication_state': { rows: [{ publication_state: 'published', deleted_at: at }] },
      'select g.id::text, g.student_id': { rows: [{ ...row, deleted_at: at }] },
    });
    await withdrawMark(again.client, teacherId, 'teacher', markId, 'Again');
    expect(again.query.mock.calls.some(([sql]) => String(sql).trim().startsWith('update'))).toBe(false);

    const draft = db({
      'select publication_state': { rows: [{ publication_state: 'draft', deleted_at: null }] },
    });
    await expect(withdrawMark(draft.client, teacherId, 'principal', markId, 'No')).rejects
      .toMatchObject({ code: 'FORBIDDEN' });
  });

  it('pages the roll by position and refuses a time cursor', () => {
    const cursor = encodeCursor(3, markId);
    expect(decodeNumberCursor(cursor)).toEqual([3, markId]);
    expect(() => decodeNumberCursor(encodeCursor(at, markId))).toThrow(
      expect.objectContaining({ code: 'BAD_CURSOR' }),
    );
  });
});
