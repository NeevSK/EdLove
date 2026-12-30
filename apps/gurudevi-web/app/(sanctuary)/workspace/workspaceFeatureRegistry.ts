import {
  type CapabilityDeclaration,
  declaredCapability,
  resolvePracticeAvailability,
} from '@repo/core/logic/registry/capabilityManifest';
import { workspaceFloor } from '@repo/core/logic/floor';
import type { DomainEntry } from '@repo/core/types/domainEntry';
import { APP_CATALOG } from '../../../lib/appCatalog';

/**
 * How the browser opens each Workspace feature. What exists is the AppCatalog, the one feature
 * list per room: each Workspace entry carries its words, icon, web route, capability and time
 * lens. Which capacity's floor it is on is `WORKSPACE_FLOORS` in `@repo/core/logic/floor`.
 * An entry the web cannot open (no web route, or not offered on the web) is not offered here.
 */
export interface WorkspaceFeatureItem {
  readonly id: string;
  readonly label: string;
  readonly symbol: string;
  readonly description: string;
  /** The floor group the entry sits in (academics, operations, institutional, communications, today). */
  readonly category: string;
  readonly href: string;
  readonly capabilityId?: string;
  readonly temporalCapabilities: Readonly<{ hasReview: boolean; hasPlan: boolean }>;
}

function item(entry: DomainEntry): WorkspaceFeatureItem | undefined {
  const href = entry.routes?.web;
  if (entry.tabDomain !== 'workspace' || !entry.webSupport || !href) return undefined;
  const modes = entry.time?.modes ?? [];
  return {
    id: entry.id,
    label: entry.label,
    symbol: entry.icon ?? '',
    description: entry.description ?? '',
    category: entry.floor?.group ?? '',
    href,
    ...(entry.capabilityId ? { capabilityId: entry.capabilityId } : {}),
    temporalCapabilities: { hasReview: modes.includes('review'), hasPlan: modes.includes('plan') },
  };
}

const BY_ID: ReadonlyMap<string, WorkspaceFeatureItem> = new Map(
  Object.values(APP_CATALOG).flatMap((entry) => {
    const feature = item(entry);
    return feature ? [[feature.id, feature] as const] : [];
  }),
);

/** Every Workspace feature the web can open, for finding one by id or route. Not a menu. */
export const WEB_WORKSPACE_FEATURES: readonly WorkspaceFeatureItem[] = [...BY_ID.values()];

/** The features on a capacity's floor that the web can open, in floor order: the only menu. */
export function workspaceFeaturesFor(
  capacity: string | null | undefined,
): readonly WorkspaceFeatureItem[] {
  return capacity ? workspaceFloor(capacity).flatMap((id) => BY_ID.get(id) ?? []) : [];
}

/** The Workspace feature a route belongs to, if any. */
export function workspaceFeatureAt(pathname: string): WorkspaceFeatureItem | undefined {
  return WEB_WORKSPACE_FEATURES.find((feature) => feature.href === pathname);
}

/**
 * Whether a destination may be offered to a capacity. A link into a Workspace feature is offered
 * only when that feature is on the capacity's floor; any other destination is not Workspace's call.
 */
export function isOfferedTo(capacity: string | null | undefined, href: string): boolean {
  const feature = workspaceFeatureAt(href.split('?')[0] ?? href);
  return !feature || workspaceFeaturesFor(capacity).some((offered) => offered.id === feature.id);
}

export function getCoreCapabilityForFeature(featureId: string): CapabilityDeclaration | undefined {
  const feature = WEB_WORKSPACE_FEATURES.find((f) => f.id === featureId);
  return feature?.capabilityId ? declaredCapability(feature.capabilityId) : undefined;
}

export function isPracticeAvailableForCapacity(
  featureId: string,
  capacity?: string | null,
): boolean {
  const feature = WEB_WORKSPACE_FEATURES.find((f) => f.id === featureId);
  if (!feature?.capabilityId) return true;
  return resolvePracticeAvailability({
    featureId: feature.capabilityId,
    platform: 'browser',
    capacity: capacity ?? undefined,
    hasSelectedScope: true,
  }).available;
}

/** Which wording the Workspace overview speaks in. Copy only; what is offered is the floor. */
export type WorkspaceVoice = 'teacher' | 'student' | 'principal' | 'guardian';

export function workspaceVoice(capacity: string | null | undefined): WorkspaceVoice {
  const lower = capacity?.toLowerCase();
  if (lower === 'student' || lower === 'member') return 'student';
  if (lower === 'principal' || lower === 'assistantprincipal' || lower === 'admin')
    return 'principal';
  if (lower === 'guardian' || lower === 'parent') return 'guardian';
  return 'teacher';
}

export interface WorkspaceOverviewPosture {
  eyebrow: string;
  title: string;
  description: string;
  actionText: string;
  badgeText: string;
}

export function getWorkspaceOverviewPosture(
  voice: WorkspaceVoice,
  intent: 'current' | 'review' | 'plan',
  dateLabel: string,
): WorkspaceOverviewPosture {
  const isReview = intent === 'review';
  const isPlan = intent === 'plan';

  switch (voice) {
    case 'student':
      if (isReview) {
        return {
          eyebrow: 'Overview · Learner Archive',
          title: `Attendance & Study History for ${dateLabel}`,
          description: `Inspect your verified presence and submissions recorded on ${dateLabel}. Past marks remain sealed.`,
          actionText: 'View Past Presence',
          badgeText: 'Archival Record',
        };
      }
      if (isPlan) {
        return {
          eyebrow: 'Overview · Upcoming Horizon',
          title: `Class Timetable for ${dateLabel}`,
          description: `Preview upcoming class periods and assignment deadlines scheduled for ${dateLabel}.`,
          actionText: 'Preview Timetable',
          badgeText: 'Future Horizon',
        };
      }
      return {
        eyebrow: 'Overview · Today’s Learning Space',
        title: 'Today’s Classes & Daily Presence',
        description: 'Confirm your classroom presence and view today’s active learning schedule.',
        actionText: 'Open Daily Check-in',
        badgeText: 'Live Practice',
      };

    case 'guardian':
      if (isReview) {
        return {
          eyebrow: 'Overview · Family Archive',
          title: `Ward Attendance on ${dateLabel}`,
          description: `Review your child’s arrival logs and classroom participation for ${dateLabel}.`,
          actionText: 'Inspect Ward Log',
          badgeText: 'Archival Record',
        };
      }
      if (isPlan) {
        return {
          eyebrow: 'Overview · Family Horizon',
          title: `School Calendar for ${dateLabel}`,
          description: `Preview upcoming school events, circular releases, and term calendar for ${dateLabel}.`,
          actionText: 'View Calendar',
          badgeText: 'Future Horizon',
        };
      }
      return {
        eyebrow: 'Overview · Family Circle',
        title: 'Daily Family Space & Presence',
        description:
          'Check in on your child’s learning circle, dialogue with educators, and family notices.',
        actionText: 'Open Family Space',
        badgeText: 'Live Practice',
      };

    case 'principal':
      if (isReview) {
        return {
          eyebrow: 'Overview · Institutional Audit',
          title: `Campus Compliance & Logs for ${dateLabel}`,
          description: `Audited institutional roll call, doorway kiosk traffic, and hallway drift for ${dateLabel}.`,
          actionText: 'Audit Compliance',
          badgeText: 'Archival Record',
        };
      }
      if (isPlan) {
        return {
          eyebrow: 'Overview · Institutional Planning',
          title: `Academic Calendar & Events for ${dateLabel}`,
          description: `Schedule campus activities, assembly logistics, and institutional calendar for ${dateLabel}.`,
          actionText: 'Plan Academic Event',
          badgeText: 'Future Horizon',
        };
      }
      return {
        eyebrow: 'Overview · Campus Leadership',
        title: 'Real-Time Campus Presence & Kiosks',
        description: 'Monitor live school attendance, doorway kiosks, and campus attendance flow.',
        actionText: 'Open Doorway Kiosk',
        badgeText: 'Live Practice',
      };

    case 'teacher':
    default:
      if (isReview) {
        return {
          eyebrow: 'Overview · Classroom Archive',
          title: `Attendance & Roster Audit for ${dateLabel}`,
          description: `Inspect submitted roll calls, absentee notes, and student marks for ${dateLabel}.`,
          actionText: 'Audit Attendance Log',
          badgeText: 'Archival Record',
        };
      }
      if (isPlan) {
        return {
          eyebrow: 'Overview · Instructional Horizon',
          title: `Lesson Planning & Pacing for ${dateLabel}`,
          description: `Prepare pedagogical notes, curriculum schedule, and instructional flow for ${dateLabel}.`,
          actionText: 'Draft Lesson Plan',
          badgeText: 'Future Horizon',
        };
      }
      return {
        eyebrow: 'Overview · Classroom Practice',
        title: 'Daily Attendance Roll Call',
        description: 'Take a classroom roll call and keep each student’s mark for today.',
        actionText: 'Take Attendance',
        badgeText: 'Live Practice',
      };
  }
}
