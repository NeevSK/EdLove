import { assertSecureApiUrl } from '@repo/core/api/transportSecurity';
import { createAuthenticatedV1Client } from '@repo/core/api/v1/client';
import type { LibraryResourceSummary, MoodLogItem } from '@repo/core/api/v1/contract';
import type { MoodEntry } from '@repo/core/types/Wellbeing';
import { MOOD_CHOICES } from '../../lib/sanctuary/selfWellbeing';
import type { CommunityGroupsResult } from '@repo/core/types/communityView';
import { ORPCError } from '@orpc/client';
import type { AuthorizedEntryResult } from '@repo/core/web-authorized-entry';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { AuthProvider, useAuth } from '../../app/(sanctuary)/auth/AuthProvider';
import { notificationFeed } from '../../app/(sanctuary)/notifications/notificationFeed';
import { EXPLORE_COMMUNITY_GROUPS } from '../../app/(sanctuary)/community/exploreGroups';
import { getExploreSampleAnnouncements } from '../../lib/community/announcements-contract';
import type { LibraryResourceView } from '../../lib/library/contracts';
import { resolveSanctuaryDevSession } from '../../lib/sanctuary/devSession';
import { createBrowserSupabaseClient } from '../../lib/supabase/browser';
import { readAccountEntry } from '../../lib/sanctuary/accountEntry';
import { type Access, AccessScope } from './access';
import type { AccountHome, Commands, Sources } from './sources';

/** A signed-in person: Supabase proves who they are, Sanctuary says what they may do. */
export function Surface({ children }: { readonly children: ReactNode }) {
  return (
    <AuthProvider>
      <AccountAccess>{children}</AccountAccess>
    </AuthProvider>
  );
}

function AccountAccess({ children }: { readonly children: ReactNode }) {
  const { state } = useAuth();
  const preview = developmentPreview();
  const subject = state.session?.user.id;
  const token = state.session?.access_token;
  const entry = useQuery({
    queryKey: ['session', 'entry', subject],
    queryFn: () => readAccountEntry(token ?? '', subject ?? ''),
    enabled: !preview && state.status === 'authenticated' && Boolean(token && subject),
    staleTime: 60_000,
  });

  let access: Access;
  if (preview) access = preview;
  else if (state.status === 'loading') access = { kind: 'loading' };
  else if (state.status === 'signed-out') access = { kind: 'signed-out' };
  else if (state.status === 'unavailable')
    access = {
      kind: 'unavailable',
      message: 'We could not verify your secure session. Please try again.',
    };
  else if (entry.isPending) access = { kind: 'loading' };
  else if (entry.isError)
    access = {
      kind: 'unavailable',
      message: 'We could not reach the sanctuary service. Please try again.',
    };
  else access = fromEntry(entry.data);

  return <AccessScope access={access}>{children}</AccessScope>;
}

function apiOrigin(): string {
  const origin = process.env.NEXT_PUBLIC_API_URL?.trim().replace(/\/+$/, '');
  if (!origin) throw new Error('Sanctuary services are not configured in this build.');
  assertSecureApiUrl(origin);
  return origin;
}

function fromEntry(entry: AuthorizedEntryResult): Access {
  if (entry.kind !== 'ready')
    return entry.kind === 'onboarding-required' ? { kind: entry.kind } : entry;
  return {
    kind: 'ready',
    session: {
      surface: 'sanctuary',
      accountId: entry.accountId,
      displayName: entry.displayName,
      capacity: entry.activeCapacity,
      primaryCapacity: entry.primaryCapacity,
      roleLabel: entry.primaryScopeRole,
      authSubjectId: entry.authSubjectId,
      activeScope: entry.activeScope,
    },
  };
}

/** Local development only: `?dev=true&role=PRINCIPAL&name=…` previews a capacity without an account. */
function developmentPreview(): Access | null {
  if (!import.meta.env.DEV) return null;
  const params = new URLSearchParams(window.location.search);
  const preview = resolveSanctuaryDevSession({
    host: window.location.host,
    searchParams: Object.fromEntries(params),
    cookieStore: {
      get: (name) => (cookie(name) === undefined ? undefined : { value: cookie(name) ?? '' }),
    },
  });
  if (!preview.isDevSession) return null;
  return {
    kind: 'ready',
    session: {
      surface: 'sanctuary',
      accountId: preview.accountId,
      authSubjectId: preview.accountId,
      displayName: preview.displayName,
      capacity: preview.capacity,
      primaryCapacity: preview.capacity,
      roleLabel: preview.capacity,
    },
  };
}

function cookie(name: string): string | undefined {
  const match = document.cookie.split('; ').find((part) => part.startsWith(`${name}=`));
  return match === undefined ? undefined : decodeURIComponent(match.slice(name.length + 1));
}

/**
 * The account's sources. Announcements and notifications have no v1 procedure yet, so the account
 * sees the same samples the server pages show; each becomes `v1.….queryOptions()` when it lands.
 */
export const sources: Sources = {
  announcements: () => ({
    queryKey: ['account', 'announcements'],
    queryFn: async () => getExploreSampleAnnouncements(),
  }),
  notifications: () => ({
    queryKey: ['account', 'notifications'],
    queryFn: async () => notificationFeed('sanctuary'),
  }),
  communityGroups: () => ({
    queryKey: ['account', 'community-groups'],
    queryFn: async () => {
      const token = await accessToken();
      if (token) return communityGroupsFromV1();
      // A development preview has no account behind it, so it browses the sample circles.
      if (import.meta.env.DEV)
        return { kind: 'ready', groups: [...EXPLORE_COMMUNITY_GROUPS], hasMore: false };
      return { kind: 'unavailable' };
    },
  }),
  accountDeletion: () => ({
    queryKey: ['v1', 'identity', 'deletion'],
    queryFn: () => v1().identity.deletion.status(),
  }),
  libraryResource: (id) => ({
    queryKey: ['v1', 'library', 'resource', id],
    queryFn: async () => libraryResourceView(await v1().library.resources.get({ id })),
  }),
  libraryCollection: (id) => ({
    queryKey: ['v1', 'library', 'collection', id],
    queryFn: async () => {
      const collection = await v1().library.collections.get({ id });
      return {
        name: collection.name,
        description: collection.description,
        subjects: collection.subjects,
        isOfficial: collection.isOfficial,
        resources: collection.resources.map(libraryResourceView),
      };
    },
  }),
  moodHistory: () => ({
    queryKey: ['v1', 'wellbeing', 'mood'],
    queryFn: async () => (await v1().wellbeing.mood.list({ limit: MOOD_HISTORY_LIMIT })).items.map(moodEntry),
  }),
};

const MOOD_HISTORY_LIMIT = 30;

/** The wire's check-in as the Mood Lotus shows it; a mood this app does not know shows as none. */
function moodEntry(item: MoodLogItem): MoodEntry {
  return {
    id: item.id,
    mood_score: item.moodScore,
    mood: MOOD_CHOICES.find((choice) => choice.value === item.mood)?.value ?? null,
    note: item.note,
    created_at: item.createdAt,
  };
}

const COMMUNITY_GROUPS_PAGE = 30;

/** The circles the person's bonds reach; one more than a page is asked for to know if there are more. */
async function communityGroupsFromV1(): Promise<CommunityGroupsResult> {
  try {
    const { items } = await v1().community.groups.list({ limit: COMMUNITY_GROUPS_PAGE + 1 });
    return {
      kind: 'ready',
      groups: items.slice(0, COMMUNITY_GROUPS_PAGE).map((group) => ({
        id: group.id,
        name: group.name,
        description: group.description,
        memberCount: null,
      })),
      hasMore: items.length > COMMUNITY_GROUPS_PAGE,
    };
  } catch (error) {
    if (error instanceof ORPCError && error.code === 'FORBIDDEN') return { kind: 'denied' };
    return { kind: 'unavailable' };
  }
}

/** The wire's resource, cut to what the Library screens show; the screens never see the wire. */
function libraryResourceView(resource: LibraryResourceSummary): LibraryResourceView {
  return {
    id: resource.id,
    title: resource.title,
    description: resource.description,
    type: resource.type,
    format: resource.format,
    url: resource.url,
    verified: resource.verified,
  };
}

export const commands: Commands = {
  createInitialBond: async ({ capacity, displayName }) => {
    await v1().identity.createInitialBond({ capacity, displayName });
  },
  requestAccountDeletion: () => v1().identity.deletion.request(),
  cancelAccountDeletion: () => v1().identity.deletion.cancel(),
  forkLibraryCollection: async (id) => {
    const copy = await v1().library.collections.fork({ id });
    return { name: copy.name };
  },
  recordLibraryUse: async (resourceId, use) => {
    await v1().library.resources.engage({ resourceId, engagementType: use });
  },
  logMood: async ({ mood, note }) => {
    const choice = MOOD_CHOICES.find((candidate) => candidate.value === mood);
    if (!choice) throw new Error('Choose how you are feeling before saving this check-in.');
    const saved = await v1().wellbeing.mood.log({
      moodScore: choice.score,
      mood: choice.value,
      note: note?.trim() || undefined,
      idempotencyKey: crypto.randomUUID(),
    });
    return moodEntry(saved);
  },
};

let client: ReturnType<typeof createAuthenticatedV1Client> | undefined;

/** The account's v1 client, made on first use so a build without an API origin still starts. */
function v1() {
  client ??= createAuthenticatedV1Client({
    origin: apiOrigin(),
    getAccessToken: async () => (await accessToken()) ?? null,
  });
  return client;
}

async function accessToken(): Promise<string | undefined> {
  const { data } = (await createBrowserSupabaseClient()?.auth.getSession()) ?? {
    data: { session: null },
  };
  return data.session?.access_token;
}

export const accountHome: AccountHome = { kind: 'here' };
