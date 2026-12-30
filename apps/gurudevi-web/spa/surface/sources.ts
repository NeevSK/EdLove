import type { AccountDeletion, InitialBondCapacity } from '@repo/core/api/v1/contract';
import type { MoodEntry, MoodValue } from '@repo/core/types/Wellbeing';
import type { NotificationItem } from '../../app/(sanctuary)/notifications/notificationFeed';
import type { CommunityAnnouncement } from '../../lib/community/announcements-contract';
import type { CommunityGroupsResult } from '../../lib/community/groups';
import type {
  LibraryCollectionView,
  LibraryResourceView,
  LibraryUse,
} from '../../lib/library/contracts';

/** The capacities a person can start in by themselves; others come from an institution. */
export { INITIAL_BOND_CAPACITIES } from '@repo/core/api/v1/contract';
/** Screens name the deletion request through the surface, never through the wire contract. */
export type { AccountDeletion, InitialBondCapacity };

/** A query a screen can run, whatever answers it: local sample data on Explore, the v1 API on sanctuary. */
export interface Source<T> {
  readonly queryKey: readonly unknown[];
  readonly queryFn: () => Promise<T>;
}

/** Every data source a screen reads. Each surface supplies one implementation of this set. */
export interface Sources {
  readonly announcements: () => Source<readonly CommunityAnnouncement[]>;
  readonly notifications: () => Source<readonly NotificationItem[]>;
  readonly communityGroups: () => Source<CommunityGroupsResult>;
  /** The account's deletion request; null when there is none, as on Explore, which has no account. */
  readonly accountDeletion: () => Source<AccountDeletion | null>;
  /** One Library resource; rejects where there is no Library API, and the screen shows samples. */
  readonly libraryResource: (id: string) => Source<LibraryResourceView>;
  /** One Library collection with its resources; rejects where there is no Library API. */
  readonly libraryCollection: (id: string) => Source<LibraryCollectionView>;
  /** The person's recent mood check-ins, newest first; rejects where there is no account. */
  readonly moodHistory: () => Source<readonly MoodEntry[]>;
}

/** Every change a screen can ask for. Each surface supplies one implementation of this set. */
export interface Commands {
  /** The signed-in person's first bond; it also marks onboarding done. Rejects where there is no account. */
  readonly createInitialBond: (input: {
    readonly capacity: InitialBondCapacity;
    readonly displayName: string;
  }) => Promise<void>;
  readonly requestAccountDeletion: () => Promise<AccountDeletion>;
  readonly cancelAccountDeletion: () => Promise<AccountDeletion>;
  /** Copies a collection into the person's own; resolves with the copy's name. */
  readonly forkLibraryCollection: (id: string) => Promise<{ readonly name: string }>;
  /** Records that the person viewed, used, endorsed or bookmarked a resource. */
  readonly recordLibraryUse: (resourceId: string, use: LibraryUse) => Promise<void>;
  /** Saves one mood check-in; resolves with it as saved. */
  readonly logMood: (input: { readonly mood: MoodValue; readonly note?: string }) => Promise<MoodEntry>;
}

/**
 * Where accounts are: this app, or another origin. Explore has no accounts, so signing in,
 * recovering an account and finishing an email link happen on sanctuary.
 */
export type AccountHome =
  { readonly kind: 'here' } | { readonly kind: 'elsewhere'; readonly origin: string };

/**
 * The addresses of `spa/routes/_account` (sign-in, recovery, onboarding, email links). A surface
 * without accounts forwards them to its account home; a test keeps this list equal to the routes.
 */
export const ACCOUNT_PATHS = [
  '/account-recovery',
  '/auth/callback',
  '/auth/complete',
  '/onboarding',
  '/recovery',
  '/reset-password',
  '/sign-in',
] as const;
