import { capacityNamed } from '@repo/core/logic/places/workspaceCatalog';
import type { Capacity } from '@repo/core/logic/schemas/capacity.schema';
import {
  resolveSelfFeatureManifest,
  type SelfFeatureManifestItem,
} from '@repo/self/features/featureManifest';
import { NATIVE_SELF_DELIVERY } from '@repo/self/components/SelfFeatureRenderer';
import { DEFAULT_SELF_PREFERENCES } from '@repo/self/features/userPreferences';
import type { SelfViewRole } from '@repo/self/screens/self/roleResolution';
import {
  BarChart3,
  Brain,
  Compass,
  FileText,
  Heart,
  HeartPulse,
  Layers,
  Moon,
  Sparkles,
  Sun,
  Wind,
} from '@repo/ui/icons';
import type { MobileDomainRegistry, MobileFeatureItem } from './types';

/** Native navigation adapts the canonical Self manifest to Expo routes. */
function resolveFeatureIcon(feature: SelfFeatureManifestItem) {
  const id = feature.id.toLowerCase();
  if (id.includes('mood') || id.includes('heart')) return Heart;
  if (id.includes('breath') || id.includes('wind')) return Wind;
  if (id.includes('rhythm') || id.includes('flow') || id.includes('journey')) return Compass;
  if (id.includes('voice') || id.includes('journal') || id.includes('fire')) return FileText;
  if (id.includes('decision') || id.includes('architect')) return Layers;
  if (id.includes('wisdom') || id.includes('seed')) return Sparkles;
  if (id.includes('joy') || id.includes('sun') || id.includes('win')) return Sun;
  if (id.includes('sleep') || id.includes('night') || id.includes('prep')) return Moon;
  if (id.includes('reframe') || id.includes('mind') || id.includes('cognitive')) return Brain;
  if (id.includes('pulse') || id.includes('forecast') || id.includes('energy')) return HeartPulse;
  if (id.includes('stat') || id.includes('analytics')) return BarChart3;

  switch (feature.category) {
    case 'wellbeing':
      return Heart;
    case 'practice':
      return Compass;
    case 'growth':
      return Sparkles;
    case 'professional':
      return Layers;
    case 'identity':
      return Compass;
  }
}

const SELF_VIEW_ROLE_BY_CAPACITY: Readonly<Record<Capacity, SelfViewRole>> = {
  founder: 'founder',
  coFounder: 'founder',
  director: 'founder',
  developer: 'founder',
  systemEngineer: 'founder',
  admin: 'admin',
  principal: 'principal',
  assistantPrincipal: 'principal',
  gradeHead: 'principal',
  sectionHead: 'principal',
  teacher: 'teacher',
  librarian: 'teacher',
  nurse: 'teacher',
  guardian: 'guardian',
  parent: 'guardian',
  student: 'student',
  member: 'student',
};

function normalizeRole(capacity?: string | null): SelfViewRole {
  if (!capacity) return 'teacher';
  const known = capacityNamed(capacity);
  return known ? SELF_VIEW_ROLE_BY_CAPACITY[known] : 'teacher';
}

const copyForRole: Readonly<
  Record<SelfViewRole, Pick<MobileDomainRegistry, 'title' | 'subtitle' | 'roleBadge'>>
> = {
  admin: {
    title: 'Personal Sanctuary',
    subtitle: 'Mindfulness, growth and daily reflections',
    roleBadge: 'Admin',
  },
  founder: {
    title: "Founder's Vision Lab",
    subtitle: 'Architectural discernment and creative sanctuary',
    roleBadge: 'Founder',
  },
  principal: {
    title: "Principal's Inner Sanctuary",
    subtitle: 'Executive discernment, composure and tenets',
    roleBadge: 'Leadership',
  },
  teacher: {
    title: "Teacher's Sadhana",
    subtitle: 'Working rhythm, energy balance and decompression',
    roleBadge: 'Teacher',
  },
  guardian: {
    title: 'Guardian Sanctuary',
    subtitle: 'Family presence, grounding and mindful pause',
    roleBadge: 'Guardian',
  },
  student: {
    title: 'Mastery & Inner Pulse',
    subtitle: 'Study flow, emotional calm and self-growth',
    roleBadge: 'Student',
  },
};

/**
 * The Overview is the Self floor, not a registry item. Every returned item is
 * a real native-delivered feature with the canonical feature id as its task id.
 * Supports holistic multi-capacity resolution for users with multiple roles.
 */
export function getSelfRegistry(
  capacities?: string | null | readonly string[],
): MobileDomainRegistry {
  const capacityList = Array.isArray(capacities) ? capacities : capacities ? [capacities] : [];
  const roles: SelfViewRole[] =
    capacityList.length > 0 ? Array.from(new Set(capacityList.map(normalizeRole))) : ['teacher'];

  const primaryRole = roles[0] ?? 'teacher';
  const manifest = resolveSelfFeatureManifest(
    null,
    DEFAULT_SELF_PREFERENCES.features,
    'native',
    NATIVE_SELF_DELIVERY,
  );
  const runnableFeatures = manifest.all.filter((feature) => feature.delivery === 'runnable');

  // The catalog says which roles a feature is for; it does not order them
  // (docs/architecture/places-roles-and-features.md, rules 5 and 8).
  const sorted = runnableFeatures
    .filter((feature) => feature.roles.some((role) => roles.includes(role)))
    .sort((left, right) => left.defaultOrder - right.defaultOrder);

  const items: MobileFeatureItem[] = sorted.map((feature) => ({
    id: feature.id,
    title: feature.label,
    description: `${feature.category} · ${feature.domain}`,
    route: '/self',
    params: { feature: feature.id },
    icon: resolveFeatureIcon(feature),
    badge: feature.emoji,
    category: feature.category,
  }));

  const copy = copyForRole[primaryRole] ?? copyForRole.teacher;
  const isMultiRole = roles.length > 1;

  return {
    domain: 'self',
    title: isMultiRole ? 'Personal Inner Sanctuary' : copy.title,
    subtitle: isMultiRole ? 'Integrated practices for your mind, rhythm, and life' : copy.subtitle,
    roleBadge: isMultiRole ? 'Integrated' : copy.roleBadge,
    items,
  };
}
