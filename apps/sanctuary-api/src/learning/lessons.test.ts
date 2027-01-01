import { describe, expect, it } from 'vitest';
import { lessonState, lessonsCapability, materialComplete, toLesson, toMaterial } from './lessons';

const at = new Date('2027-01-01T08:00:00Z');
const lesson = {
  id: '123e4567-e89b-4123-8123-426614174040',
  classroom_id: '123e4567-e89b-4123-8123-426614174041',
  title: 'Fractions',
  content: null,
  order_index: 2,
  published_at: null,
  withdrawn_at: null,
  created_at: at,
};

describe('learning.lessons', () => {
  it('names every verb as one Learning capability', () => {
    expect(lessonsCapability('addMaterial')).toBe('Learning::lessons.addMaterial');
  });

  it('reads a lesson as draft, published or ended', () => {
    expect(lessonState(lesson)).toBe('draft');
    expect(lessonState({ ...lesson, published_at: at })).toBe('published');
    expect(lessonState({ ...lesson, published_at: at, withdrawn_at: at })).toBe('ended');
    expect(toLesson({ ...lesson, withdrawn_at: at })).toMatchObject({
      state: 'ended',
      validTo: at.toISOString(),
      position: 2,
    });
  });

  it('needs an address for a link or PDF, and words for a note', () => {
    expect(materialComplete('link', 'https://example.org', null)).toBe(true);
    expect(materialComplete('pdf', '  ', null)).toBe(false);
    expect(materialComplete('note', null, 'Chapter 3')).toBe(true);
    expect(materialComplete('note', 'https://example.org', null)).toBe(false);
  });

  it('shows a removed material with when it was removed', () => {
    const row = {
      id: '123e4567-e89b-4123-8123-426614174042',
      classroom_id: lesson.classroom_id,
      lesson_id: null,
      title: 'Reading list',
      type: 'note',
      url: null,
      content: 'Chapter 3',
      is_pinned: true,
      created_at: at,
      removed_at: at,
    };
    expect(toMaterial(row)).toMatchObject({ kind: 'note', pinned: true, validTo: at.toISOString() });
  });
});
