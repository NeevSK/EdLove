import { beforeEach, describe, expect, it, vi } from 'vitest';

const trackProductEvent = vi.fn();
vi.mock('@repo/core/monitoring', () => ({ trackProductEvent }));

const { vergerTelemetrySink } = await import('../../../lib/runtime/telemetrySink');

describe('web vergerTelemetrySink', () => {
  beforeEach(() => {
    trackProductEvent.mockClear();
  });

  it('forwards verger events through trackProductEvent and renames policy_id to policy_name', () => {
    vergerTelemetrySink('verger_started', {
      policy_id: 'gurudevi-default',
      arm: 'treatment',
      level: 0,
    });

    expect(trackProductEvent).toHaveBeenCalledTimes(1);
    expect(trackProductEvent).toHaveBeenCalledWith('verger_telemetry', {
      verger_event: 'verger_started',
      policy_name: 'gurudevi-default',
      arm: 'treatment',
      level: 0,
    });
  });

  it('omits policy_name when policy_id is absent', () => {
    vergerTelemetrySink('verger_summary', { frames: 60 });

    expect(trackProductEvent).toHaveBeenCalledWith('verger_telemetry', {
      verger_event: 'verger_summary',
      frames: 60,
    });
  });
});
