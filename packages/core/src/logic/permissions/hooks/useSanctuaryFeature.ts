import { useAuthority } from '@repo/core/logic/permissions/hooks/useAuthority';
import { evaluateFeatureFor } from '@repo/core/logic/permissions/personAccess';
import type {
  FeatureRequirement,
  SanctuaryFeatureResult,
} from '@repo/core/logic/permissions/sanctuaryFeature';
import type { Capacity } from '@repo/core/logic/schemas/capacity.schema';
import type { UserContext } from '@repo/core/logic/schemas/user.schema';
import type { FeatureFlags } from '@repo/core/store/types/featureFlags';
import type { Action, Subject } from '@repo/core/types/authorization';
import type { CitizenshipTier } from '@repo/core/types/Identity';
import type { Bond } from '@repo/core/logic/schemas/identity.schema';
import { useCallback, useMemo } from 'react';

export type UseSanctuaryFeatureReturn = SanctuaryFeatureResult & {
  context: UserContext;
  activeBond: Bond | null;
  citizenship: CitizenshipTier;
  primaryCapacity: Capacity | null;
  effectiveCapacity: Capacity | null;
  flags: FeatureFlags;
  can: (action: Action, subject: Subject) => boolean;
  cannot: (action: Action, subject: Subject) => boolean;
  /** SanctuaryFeature's gates for any feature, for screens that check many at once. */
  evaluate: (
    action: string,
    subject: string,
    requirement?: FeatureRequirement,
  ) => SanctuaryFeatureResult;
};

const DEFAULT_FEATURE_RESULT: SanctuaryFeatureResult = {
  permitted: true,
};

/**
 * useSanctuaryFeature
 *
 * The single canonical hook for Sanctuary civic identity, Cedar authorization,
 * and 4-pillar UI presentation gating (Identity, Citizenship, Entitlement, Cedar).
 *
 * Can be called with no arguments to get user context & Cedar `can`/`cannot`,
 * or with (action, subject, requirement) to gate a specific UI feature.
 */
export function useSanctuaryFeature(
  action?: string,
  subject?: string,
  requirement?: FeatureRequirement,
  resourceId?: string,
): UseSanctuaryFeatureReturn {
  const { context, can, cannot, getDecision, cedarSnapshotLoaded, entitlement, flags } =
    useAuthority();
  const { activeEntitlements, grants, pricingTier, manifestLoaded, readiness } = entitlement;

  /** Evaluate one feature's requirements for this person now (SanctuaryFeature's gates). */
  const evaluate = useCallback(
    (a: string, sub: string, requirement?: FeatureRequirement): SanctuaryFeatureResult =>
      evaluateFeatureFor(
        {
          userId: context.userId,
          isLocalOnly: context.isLocalOnly === true,
          activeBondId: context.activeBond?.id ?? null,
          activeEntityId: context.activeEntityId,
          activeEntityType: context.activeEntityType,
          schoolId: context.schoolId,
          capacity: context.activeBond?.capacity ?? context.capacity ?? null,
          citizenship: context.citizenship as CitizenshipTier,
          cedarSnapshotLoaded,
          decisionOf: getDecision,
          entitlement: {
            pricingTier: pricingTier as 'FREE' | 'PRO' | 'INSTITUTIONAL',
            activeEntitlements,
            grants,
            expirationDate: null,
          },
          entitlementManifestLoaded: manifestLoaded,
          entitlementReadiness: readiness,
          flags,
        },
        a,
        sub,
        requirement,
      ),
    [
      context,
      cedarSnapshotLoaded,
      getDecision,
      flags,
      activeEntitlements,
      grants,
      pricingTier,
      manifestLoaded,
      readiness,
    ],
  );

  // Evaluate feature gate if action & subject are provided
  const featureResult = useMemo<SanctuaryFeatureResult>(
    () => (action && subject ? evaluate(action, subject, requirement) : DEFAULT_FEATURE_RESULT),
    [action, subject, requirement, evaluate],
  );

  return {
    ...featureResult,
    context,
    activeBond: (context.activeBond as Bond) ?? null,
    citizenship: (context.citizenship as CitizenshipTier) ?? 'THIRD_CLASS',
    primaryCapacity: (context.primaryCapacity as Capacity) ?? null,
    effectiveCapacity: (context.capacity as Capacity) ?? null,
    flags,
    can,
    cannot,
    evaluate,
  };
}

export const usePermissions = useSanctuaryFeature;
