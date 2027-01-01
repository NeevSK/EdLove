import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createTestRouter, render } from '@/tests/support/render';
import {
  commands as exploreCommands,
  sources as exploreSources,
} from '../../../../../spa/surface/explore';
import type { Commands, Sources } from '../../../../../spa/surface/sources';
import { CollectionShelfDesk } from './CollectionShelfDesk';

// The screen asks the surface for its data and never names the wire. Plugging a demo source in
// here, or the real API in account.tsx, or a future offline store, changes nothing in the screen.
function plug(sources: Partial<Sources>, commands: Partial<Commands> = {}) {
  const router = createTestRouter('/library/collections/demo', {
    sources: { ...exploreSources, ...sources },
    commands: { ...exploreCommands, ...commands },
  });
  render(<CollectionShelfDesk id="demo" displayName="Demo" />, { router });
}

describe('Library collection screen (G3 / jsdom; demo source plugged in)', () => {
  it('shows whatever source is plugged in', async () => {
    plug({
      libraryCollection: (id) => ({
        queryKey: ['demo', id],
        queryFn: async () => ({
          name: 'Demo shelf from a plugged source',
          description: 'Served by a stand-in, not the API',
          subjects: ['Science'],
          isOfficial: true,
          resources: [
            {
              id: 'r1',
              title: 'Photosynthesis video',
              description: null,
              type: 'Video',
              format: 'mp4',
              url: null,
              verified: true,
            },
          ],
        }),
      }),
    });
    expect(
      await screen.findByRole('heading', { name: 'Demo shelf from a plugged source' }),
    ).toBeTruthy();
    expect(screen.getByText('Photosynthesis video')).toBeTruthy();
  });

  it('sends a fork through the plugged command', async () => {
    const forkLibraryCollection = vi.fn(async () => ({ name: 'My copy' }));
    plug({}, { forkLibraryCollection });
    await userEvent
      .setup()
      .click(await screen.findByRole('button', { name: /fork to my classroom/i }));
    expect(forkLibraryCollection).toHaveBeenCalledWith('demo');
    expect(await screen.findByText(/forked as "My copy"/)).toBeTruthy();
  });
});
