import { describe, expect, it } from 'vitest';
import { notice, type RecordRow, toRecord } from './records';

const at = new Date('2027-01-01T08:00:00Z');
const writer = '123e4567-e89b-4123-8123-426614174070';
const student = '123e4567-e89b-4123-8123-426614174071';
const row: RecordRow = {
  id: '123e4567-e89b-4123-8123-426614174072',
  classroom_id: '123e4567-e89b-4123-8123-426614174073',
  about_person_id: student,
  recorded_by: writer,
  content: 'Missed three lab sessions',
  reason: 'Attendance follow-up',
  made_from_note_id: '123e4567-e89b-4123-8123-426614174074',
  corrects_record_id: null,
  corrected_by: null,
  created_at: at,
};

describe('learning.notes records', () => {
  it('tells only its writer which private note a record came from', () => {
    expect(toRecord(row, writer, []).madeFromId).toBe(row.made_from_note_id);
    expect(toRecord(row, student, []).madeFromId).toBeNull();
  });

  it('reads a record with a newer correction as corrected', () => {
    const later = '123e4567-e89b-4123-8123-426614174075';
    expect(toRecord({ ...row, corrected_by: later }, student, [])).toMatchObject({
      state: 'corrected',
      correctedBy: later,
    });
  });

  it('carries identifiers in the notice, never the words', () => {
    const effect = notice('record.written', { id: row.id, classroomId: row.classroom_id }, student, row.id);
    expect(effect).toMatchObject({ privacyClass: 'restricted', key: `record.written:${row.id}` });
    expect(JSON.stringify(effect.payload)).not.toContain(row.content);
  });
});
