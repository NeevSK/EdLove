import { describe, expect, it } from 'vitest';
import { type ObservationRow, relationsCapability, toObservation } from './relations';

const at = new Date('2027-01-01T08:00:00Z');
const writer = '123e4567-e89b-4123-8123-426614174060';
const row: ObservationRow = {
  id: '123e4567-e89b-4123-8123-426614174061',
  classroom_id: '123e4567-e89b-4123-8123-426614174062',
  classroom_student_id: '123e4567-e89b-4123-8123-426614174063',
  student_id: null,
  author_id: writer,
  content: 'Asked a sharp question',
  observation_type: 'positive',
  visibility: 'private',
  created_at: at,
  withdrawn_at: null,
};

describe('learning.relations moments', () => {
  it('names every verb as one Learning capability', () => {
    expect(relationsCapability('noteMoment')).toBe('Learning::relations.noteMoment');
  });

  it('keeps an unclaimed place as a place with no account yet', () => {
    expect(toObservation(row, writer)).toMatchObject({ personId: null, placeId: row.classroom_student_id, mine: true });
  });

  it("marks a moment as someone else's, and a withdrawn one with when", () => {
    const view = toObservation({ ...row, withdrawn_at: at }, '123e4567-e89b-4123-8123-426614174069');
    expect(view).toMatchObject({ mine: false, validTo: at.toISOString(), kind: 'positive' });
  });
});
