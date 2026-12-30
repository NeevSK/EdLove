import type { MoodEntry } from '@repo/core/types/Wellbeing';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createTestRouter, render } from '@/tests/support/render';
import {
  commands as exploreCommands,
  sources as exploreSources,
} from '../../../../spa/surface/explore';
import type { Commands } from '../../../../spa/surface/sources';
import { MoodLotusModal } from './MoodLotusModal';

const saved: MoodEntry = {
  id: '00000000-0000-4000-8000-000000000001',
  mood_score: 4,
  mood: 'calm',
  note: null,
  created_at: '2026-12-30T08:00:00.000Z',
};

// G3 component / Vitest + jsdom: the real modal; a stand-in source and command take the API's place.
describe('Mood Lotus for an account, through the surface seam', () => {
  it('reads history from the surface and saves a check-in through it', async () => {
    const moodHistory = vi.fn(async () => [] as readonly MoodEntry[]);
    const logMood = vi.fn<Commands['logMood']>(async () => saved);
    const router = createTestRouter('/', {
      sources: {
        ...exploreSources,
        moodHistory: () => ({ queryKey: ['mood'], queryFn: moodHistory }),
      },
      commands: { ...exploreCommands, logMood },
    });
    render(<MoodLotusModal onClose={vi.fn()} />, { router });

    await waitFor(() => expect(moodHistory).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: /calm/i, pressed: false }));
    fireEvent.click(screen.getByRole('button', { name: /save calm/i }));

    await waitFor(() => expect(logMood).toHaveBeenCalledWith({ mood: 'calm', note: '' }));
    await waitFor(() => expect(screen.getByText(/last check-in/i)).toBeDefined());
  });

  it('shows the error when the API cannot be reached', async () => {
    const router = createTestRouter('/', {
      sources: {
        ...exploreSources,
        moodHistory: () => ({
          queryKey: ['mood'],
          queryFn: () => Promise.reject(new Error('We could not reach the sanctuary service.')),
        }),
      },
      commands: exploreCommands,
    });
    render(<MoodLotusModal onClose={vi.fn()} />, { router });
    await waitFor(() =>
      expect(screen.getByText(/could not reach the sanctuary service/i)).toBeDefined(),
    );
  });
});
