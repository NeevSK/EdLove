import { describe, expect, it } from 'vitest';
import { type NoteRow, notesCapability, toNote } from './notes';

const at = new Date('2027-01-01T08:00:00Z');
const writer = '123e4567-e89b-4123-8123-426614174050';
const note: NoteRow = {
  id: '123e4567-e89b-4123-8123-426614174051',
  classroom_id: '123e4567-e89b-4123-8123-426614174052',
  author_id: writer,
  content: 'Bring your atlas',
  note_type: 'announcement',
  is_pinned: false,
  corrects_note_id: null,
  created_at: at,
  withdrawn_at: null,
};
const share = {
  id: '123e4567-e89b-4123-8123-426614174053',
  note_id: note.id,
  audience: 'public',
  shared_at: at,
  withdrawn_at: null,
};

describe('learning.notes', () => {
  it('names every verb as one Learning capability', () => {
    expect(notesCapability('unshare')).toBe('Learning::notes.unshare');
  });

  it("shows a note's shares to its writer and to no one else", () => {
    expect(toNote(note, writer, [share])).toMatchObject({
      mine: true,
      kind: 'announcement',
      shares: [{ audience: 'public', state: 'held', validTo: null }],
    });
    expect(toNote(note, '123e4567-e89b-4123-8123-426614174059', [share])).toMatchObject({
      mine: false,
      authorId: writer,
      shares: [],
    });
  });

  it('reads a withdrawn note, and a withdrawn share, as ended', () => {
    const view = toNote({ ...note, withdrawn_at: at }, writer, [{ ...share, withdrawn_at: at }]);
    expect(view).toMatchObject({ state: 'ended', validTo: at.toISOString() });
    expect(view.shares[0]).toMatchObject({ state: 'ended', validTo: at.toISOString() });
  });
});
