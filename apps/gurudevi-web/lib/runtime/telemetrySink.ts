import { trackProductEvent } from '@repo/core/monitoring';
import type { VergerTelemetrySink } from '@repo/core/verger';

/**
 * Web parity with apps/gurudevi-mobile/src/runtime/telemetrySink.ts.
 * Sends Verger telemetry through the shared analytics port (`verger_telemetry`),
 * honoring the same opt-out and sanitizer, and staying a no-op when uninjected.
 */
export const vergerTelemetrySink: VergerTelemetrySink = (name, attributes) => {
  // The sanitizer drops every `*_id` key (identity protection); the policy's id is a catalog name.
  const { policy_id: policyName, ...rest } = attributes;
  trackProductEvent('verger_telemetry', {
    verger_event: name,
    ...rest,
    ...(policyName === undefined ? {} : { policy_name: policyName }),
  });
};
