import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestRouter, render } from '@/tests/support/render';
import { commands as exploreCommands } from '../../../spa/surface/explore';
import type { Commands } from '../../../spa/surface/sources';

const identity = {
  status: 'authenticated',
  session: {
    access_token: 'token',
    user: { id: 'subject', is_anonymous: false, user_metadata: {} },
  },
};

vi.mock('../auth/browserAuth', () => ({
  browserAuthRuntime: () => ({ bootstrapIdentity: async () => identity, client: {} }),
}));

import { OnboardingForm } from './OnboardingForm';

function renderWith(createInitialBond: Commands['createInitialBond']) {
  const router = createTestRouter('/onboarding', {
    commands: { ...exploreCommands, createInitialBond },
  });
  return render(<OnboardingForm />, { router });
}

async function chooseAndContinue(capacity: string) {
  await waitFor(() => expect(screen.getByLabelText('Preferred name')).toBeDefined());
  fireEvent.change(screen.getByLabelText('Preferred name'), { target: { value: 'Sam' } });
  fireEvent.click(screen.getByRole('button', { name: /next/i }));
  const radio = screen
    .getAllByRole('radio')
    .find((item) => (item as HTMLInputElement).value === capacity);
  if (!radio) throw new Error(`no ${capacity} choice`);
  fireEvent.click(radio);
  fireEvent.click(screen.getByRole('button', { name: /enter my sanctuary/i }));
}

// G3 component / Vitest + jsdom: the real form inside a router whose context supplies the commands.
describe('first bond through the surface seam', () => {
  beforeEach(() => {
    sessionStorage.clear();
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: () => ({ matches: true }),
    });
    window.scrollTo = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...window.location, replace: vi.fn() },
    });
  });

  it('asks the surface for the bond with the capacity and name, nothing older', async () => {
    const createInitialBond = vi.fn<Commands['createInitialBond']>(async () => undefined);
    renderWith(createInitialBond);
    await chooseAndContinue('teacher');
    await waitFor(() => expect(createInitialBond).toHaveBeenCalledTimes(1));
    expect(createInitialBond).toHaveBeenCalledWith({ capacity: 'teacher', displayName: 'Sam' });
  });

  it('does not send a capacity a person cannot start in by themselves', async () => {
    const createInitialBond = vi.fn<Commands['createInitialBond']>(async () => undefined);
    renderWith(createInitialBond);
    await chooseAndContinue('principal');
    await waitFor(() => expect(screen.getByText(/this capacity is not available/i)).toBeDefined());
    expect(createInitialBond).not.toHaveBeenCalled();
  });

  it('shows the session message when the API answers 401', async () => {
    const createInitialBond = vi.fn<Commands['createInitialBond']>(async () => {
      throw Object.assign(new Error('unauthorized'), { status: 401 });
    });
    renderWith(createInitialBond);
    await chooseAndContinue('student');
    await waitFor(() => expect(screen.getByText(/secure session has expired/i)).toBeDefined());
  });
});
