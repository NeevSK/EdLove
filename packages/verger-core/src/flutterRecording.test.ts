import { describe, expect, it } from 'vitest';
import recording from '../../verger-flutter/test/fixtures/recording.json';
import { SAMPLE_LEVERS } from './__fixtures__/sampleHost';
import { isValidEvent } from './controller';
import { comparePolicies, VERGER_POLICY, VERGER_POLICY_P5, type VergerRecording } from './index';

/** `verger_sense_test.dart` asserts the Flutter app exports exactly this file. */
const flutter = JSON.parse(JSON.stringify(recording)) as VergerRecording;

describe('a session recorded by verger_flutter', () => {
  it('holds only events the runtime accepts', () => {
    expect(flutter.events.map((event) => [event.type, isValidEvent(event)])).toEqual([
      ['thermal', true],
      ['frame-window', true],
      ['power', true],
    ]);
  });

  it('replays through both policies, on its own and with a host’s levers', () => {
    const policies = { p4: VERGER_POLICY, p5: VERGER_POLICY_P5 };
    const alone = comparePolicies(flutter.options, flutter.events, policies);
    expect(alone.p4?.strainMs).toBeGreaterThan(0);
    expect(alone.p4?.qualityGivenUp).toBe(0);
    const governed = comparePolicies(
      { ...flutter.options, levers: SAMPLE_LEVERS },
      flutter.events,
      policies,
    );
    expect(governed.p4?.qualityGivenUp).toBeGreaterThan(0);
    expect(governed.p5?.qualityGivenUp).toBeGreaterThan(0);
  });
});
