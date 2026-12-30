import { TimeProfileSchema } from '@repo/core/logic/registry/timeProfile';
import { describe, expect, it } from 'vitest';
import { APP_CATALOG } from '../../../../lib/appCatalog';
import { WEB_WORKSPACE_FEATURES } from '../workspaceFeatureRegistry';

/** The Workspace entries of the AppCatalog: the one list the web's Workspace features come from. */
const WORKSPACE_ENTRIES = Object.values(APP_CATALOG).filter((entry) => entry.tabDomain === 'workspace');

describe('Work room features and the time lens', () => {
  it('gives every catalog feature with a time profile a valid one', () => {
    for (const entry of WORKSPACE_ENTRIES) {
      if (!entry.time) continue;
      expect(TimeProfileSchema.safeParse(entry.time).success, entry.id).toBe(true);
    }
  });

  it("agrees with each feature's review/plan flags on the web", () => {
    for (const feature of WEB_WORKSPACE_FEATURES) {
      const time = WORKSPACE_ENTRIES.find((entry) => entry.id === feature.id)?.time;
      const modes: readonly string[] = time?.modes ?? [];
      expect(feature.temporalCapabilities.hasReview, feature.id).toBe(modes.includes('review'));
      expect(feature.temporalCapabilities.hasPlan, feature.id).toBe(modes.includes('plan'));
    }
  });

  it('puts lesson plans and the timetable at home in the future, marks in the past', () => {
    const home = (id: string) => WORKSPACE_ENTRIES.find((entry) => entry.id === id)?.time?.home;
    expect(home('plan')).toBe('plan');
    expect(home('timetable')).toBe('plan');
    expect(home('gradebook')).toBe('review');
    expect(home('attendance')).toBe('current');
  });
});
