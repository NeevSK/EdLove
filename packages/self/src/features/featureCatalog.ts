import { TIMELESS, type TimeProfile, timeProfile } from '@repo/core/logic/registry/timeProfile';
import type { FeatureJourneySpec, FeatureJTBDGraph } from '@repo/core/types';
import { SELF_VIEW_ROLES, type SelfViewRole } from '@repo/self/screens/self/roleResolution';
import type React from 'react';

// Lightweight component type — actual components are lazy-loaded by SelfFeatureRenderer
export type SelfFeatureComponentProps = {
  userId?: string;
  onClose?: () => void;
  compact?: boolean;
};
export type SelfFeatureComponent = React.ComponentType<SelfFeatureComponentProps>;

export type FeatureCategory = 'identity' | 'wellbeing' | 'growth' | 'practice' | 'professional';

export interface SelfFeatureDefinition {
  id: string;
  label: string;
  emoji: string;
  // Resolved lazily by SelfFeatureRenderer to avoid circular deps and heavy bundle
  componentId: string;
  category: FeatureCategory;
  domain: string;
  requiredCapabilities: string[];
  minCitizenship?: number;
  /**
   * The roles this feature is for: a yes or no per role, never a score. Where it sits on the floor
   * is the person's layout, not the catalog's (docs/architecture/places-roles-and-features.md).
   */
  roles: readonly SelfViewRole[];
  defaultZone: 'today' | 'private' | 'shared';
  defaultOrder: number;
  /** How the feature behaves when the room looks at the past, today or the future. */
  time: TimeProfile;
  energyVibe: [string, string];
  timing?: { preferredPhase: 'morning' | 'afternoon' | 'night' };
  isPinnable: boolean;
  isHidable: boolean;
  practiceDocument?: Readonly<{ schemaId: string }>;
  journey?: FeatureJourneySpec;
  jtbdFlow?: FeatureJTBDGraph;
  flowId?: string;
}

/**
 * Canonical catalog — single source of truth for Self features.
 * Extends SELF_REGISTRY with component bindings, role affinity, and canvas metadata.
 * Add a feature here → it appears in resolver, canvas, and web/mobile automatically.
 */
export const FEATURE_CATALOG: Record<string, SelfFeatureDefinition> = {
  journey_timeline: {
    id: 'journey_timeline',
    label: 'Journey',
    emoji: '🧭',
    componentId: 'JourneyTimeline',
    category: 'identity',
    domain: 'journey',
    requiredCapabilities: ['read:SelfJourney'],
    minCitizenship: 3,
    roles: SELF_VIEW_ROLES,
    defaultZone: 'today',
    defaultOrder: 10,
    time: timeProfile('review', ['review', 'current', 'plan'], 'append'),
    energyVibe: ['#ECFDF5', '#D1FAE5'],
    isPinnable: true,
    isHidable: false,
  },
  breath_guide: {
    id: 'breath_guide',
    label: 'Breath Guide',
    emoji: '🫁',
    componentId: 'BreathGuide',
    category: 'wellbeing',
    domain: 'pulse',
    requiredCapabilities: ['read:InnerPulse'],
    minCitizenship: 3,
    roles: SELF_VIEW_ROLES,
    defaultZone: 'today',
    defaultOrder: 19,
    time: timeProfile('current', ['current']),
    energyVibe: ['#E0F2FE', '#BAE6FD'],
    timing: { preferredPhase: 'morning' },
    isPinnable: true,
    isHidable: true,
    flowId: 'flow:self:mindful_breath',
  },
  daily_pulse: {
    id: 'daily_pulse',
    label: 'Daily Pulse',
    emoji: '⚡',
    componentId: 'PulseDashboard',
    category: 'wellbeing',
    domain: 'pulse',
    requiredCapabilities: ['read:InnerPulse'],
    minCitizenship: 3,
    roles: SELF_VIEW_ROLES,
    defaultZone: 'today',
    defaultOrder: 20,
    time: timeProfile('current', ['review', 'current'], 'sealed'),
    energyVibe: ['#F5F3FF', '#EDE9FE'],
    timing: { preferredPhase: 'morning' },
    isPinnable: true,
    isHidable: true,
  },
  mood_lotus: {
    id: 'mood_lotus',
    label: 'Mood Lotus',
    emoji: '🪷',
    componentId: 'MoodLotus',
    category: 'wellbeing',
    domain: 'pulse',
    requiredCapabilities: ['read:InnerPulse'],
    minCitizenship: 3,
    roles: SELF_VIEW_ROLES,
    defaultZone: 'today',
    defaultOrder: 21,
    time: timeProfile('current', ['review', 'current'], 'sealed'),
    energyVibe: ['#F5F3FF', '#EDE9FE'],
    isPinnable: true,
    isHidable: true,
  },
  wisdom_seeds: {
    id: 'wisdom_seeds',
    label: 'Wisdom Seeds',
    emoji: '🌱',
    componentId: 'WisdomSeeds',
    category: 'wellbeing',
    domain: 'pulse',
    requiredCapabilities: ['read:InnerPulse'],
    minCitizenship: 3,
    roles: SELF_VIEW_ROLES,
    defaultZone: 'today',
    defaultOrder: 22,
    time: TIMELESS,
    energyVibe: ['#F5F3FF', '#EDE9FE'],
    isPinnable: true,
    isHidable: true,
  },
  study_rhythm: {
    id: 'study_rhythm',
    label: 'Study Rhythm',
    emoji: '⏳',
    componentId: 'DailyRhythm',
    category: 'growth',
    domain: 'growth',
    requiredCapabilities: ['read:StudentDashboard'],
    minCitizenship: 3,
    roles: SELF_VIEW_ROLES,
    defaultZone: 'today',
    defaultOrder: 30,
    time: timeProfile('plan', ['review', 'current', 'plan'], 'append'),
    energyVibe: ['#EFF6FF', '#DBEAFE'],
    isPinnable: true,
    isHidable: true,
  },
  personal_goals: {
    id: 'personal_goals',
    label: 'Personal Goals',
    emoji: '🎯',
    componentId: 'StudentGoals',
    category: 'growth',
    domain: 'growth',
    requiredCapabilities: ['read:StudentDashboard'],
    minCitizenship: 3,
    roles: SELF_VIEW_ROLES,
    defaultZone: 'today',
    defaultOrder: 31,
    time: timeProfile('plan', ['review', 'current', 'plan'], 'append'),
    energyVibe: ['#EFF6FF', '#DBEAFE'],
    isPinnable: true,
    isHidable: true,
  },
  academic_grades: {
    id: 'academic_grades',
    label: 'My Grades',
    emoji: '📜',
    componentId: 'MyGradesView',
    category: 'growth',
    domain: 'growth',
    requiredCapabilities: ['read:StudentDashboard'],
    minCitizenship: 3,
    roles: SELF_VIEW_ROLES,
    defaultZone: 'shared',
    defaultOrder: 32,
    time: timeProfile('review', ['review', 'current'], 'sealed'),
    energyVibe: ['#EFF6FF', '#DBEAFE'],
    isPinnable: true,
    isHidable: true,
  },
  sleep_tracker: {
    id: 'sleep_tracker',
    label: 'Sleep Tracker',
    emoji: '💤',
    componentId: 'SleepTracker',
    category: 'wellbeing',
    domain: 'care',
    requiredCapabilities: ['read:SelfCare'],
    minCitizenship: 3,
    roles: SELF_VIEW_ROLES,
    defaultZone: 'today',
    defaultOrder: 40,
    time: timeProfile('review', ['review', 'current'], 'append'),
    energyVibe: ['#FEF2F2', '#FEE2E2'],
    timing: { preferredPhase: 'night' },
    isPinnable: true,
    isHidable: true,
  },
  joy_jar: {
    id: 'joy_jar',
    label: 'Joy Jar',
    emoji: '🏺',
    componentId: 'JoyJar',
    category: 'wellbeing',
    domain: 'care',
    requiredCapabilities: ['read:SelfCare'],
    minCitizenship: 3,
    roles: SELF_VIEW_ROLES,
    defaultZone: 'today',
    defaultOrder: 41,
    time: timeProfile('current', ['review', 'current'], 'append'),
    energyVibe: ['#FEF2F2', '#FEE2E2'],
    isPinnable: true,
    isHidable: true,
  },
  gratitude_glimmers: {
    id: 'gratitude_glimmers',
    label: 'Gratitude',
    emoji: '✨',
    componentId: 'GratitudeGlimmers',
    category: 'wellbeing',
    domain: 'care',
    requiredCapabilities: ['read:SelfCare'],
    minCitizenship: 3,
    roles: SELF_VIEW_ROLES,
    defaultZone: 'today',
    defaultOrder: 42,
    time: timeProfile('current', ['review', 'current'], 'append'),
    energyVibe: ['#FEF2F2', '#FEE2E2'],
    isPinnable: true,
    isHidable: true,
  },
  energy_forecast: {
    id: 'energy_forecast',
    label: 'Energy Forecast',
    emoji: '📊',
    componentId: 'EnergyForecast',
    category: 'wellbeing',
    domain: 'care',
    requiredCapabilities: ['read:SelfCare'],
    minCitizenship: 3,
    roles: SELF_VIEW_ROLES,
    defaultZone: 'today',
    defaultOrder: 43,
    time: timeProfile('plan', ['current', 'plan']),
    energyVibe: ['#FEF2F2', '#FEE2E2'],
    timing: { preferredPhase: 'morning' },
    isPinnable: true,
    isHidable: true,
  },
  wind_down_ritual: {
    id: 'wind_down_ritual',
    label: 'Wind Down Ritual',
    emoji: '🌙',
    componentId: 'WindDownRitual',
    category: 'practice',
    domain: 'care',
    requiredCapabilities: ['read:SelfCare'],
    minCitizenship: 3,
    roles: SELF_VIEW_ROLES,
    defaultZone: 'today',
    defaultOrder: 44,
    time: timeProfile('current', ['current']),
    energyVibe: ['#FEF2F2', '#FEE2E2'],
    timing: { preferredPhase: 'night' },
    isPinnable: true,
    isHidable: true,
  },
  fire_journal: {
    id: 'fire_journal',
    practiceDocument: { schemaId: 'fire-journal-practice-v1' },
    label: 'Fire Journal',
    emoji: '🔥',
    componentId: 'FireJournal',
    category: 'practice',
    domain: 'reflection',
    requiredCapabilities: ['read:SelfReflection'],
    minCitizenship: 3,
    roles: SELF_VIEW_ROLES,
    defaultZone: 'private',
    defaultOrder: 50,
    time: timeProfile('current', ['current']),
    energyVibe: ['#FFFBEB', '#FEF3C7'],
    timing: { preferredPhase: 'night' },
    isPinnable: true,
    isHidable: true,
  },
  voice_journal: {
    id: 'voice_journal',
    label: 'Voice Journal',
    emoji: '🎙️',
    componentId: 'VoiceJournaling',
    category: 'practice',
    domain: 'reflection',
    requiredCapabilities: ['read:SelfReflection'],
    minCitizenship: 3,
    roles: SELF_VIEW_ROLES,
    defaultZone: 'private',
    defaultOrder: 51,
    time: timeProfile('current', ['review', 'current'], 'append'),
    energyVibe: ['#FFFBEB', '#FEF3C7'],
    isPinnable: true,
    isHidable: true,
  },
  tomorrow_prep: {
    id: 'tomorrow_prep',
    label: 'Tomorrow Prep',
    emoji: '🌅',
    componentId: 'TomorrowPrep',
    category: 'practice',
    domain: 'reflection',
    requiredCapabilities: ['read:SelfReflection'],
    minCitizenship: 3,
    roles: SELF_VIEW_ROLES,
    defaultZone: 'private',
    defaultOrder: 52,
    time: timeProfile('plan', ['current', 'plan']),
    energyVibe: ['#FFFBEB', '#FEF3C7'],
    timing: { preferredPhase: 'night' },
    isPinnable: true,
    isHidable: true,
  },
  daily_rhythm: {
    id: 'daily_rhythm',
    label: 'Daily Rhythm',
    emoji: '⏳',
    componentId: 'DailyRhythm',
    category: 'professional',
    domain: 'working',
    requiredCapabilities: ['read:TeacherDashboard'],
    minCitizenship: 2,
    roles: SELF_VIEW_ROLES,
    defaultZone: 'today',
    defaultOrder: 60,
    time: timeProfile('current', ['review', 'current', 'plan'], 'editable'),
    energyVibe: ['#F0FDF4', '#DCFCE7'],
    isPinnable: true,
    isHidable: true,
  },
  reminders: {
    id: 'reminders',
    label: 'Reminders & Care Alerts',
    emoji: '⏰',
    componentId: 'RemindersPanel',
    category: 'practice',
    domain: 'working',
    requiredCapabilities: ['read:TeacherDashboard'],
    minCitizenship: 2,
    roles: SELF_VIEW_ROLES,
    defaultZone: 'private',
    defaultOrder: 61,
    time: timeProfile('plan', ['current', 'plan']),
    energyVibe: ['#F0FDF4', '#DCFCE7'],
    isPinnable: true,
    isHidable: true,
  },
  decisions: {
    id: 'decisions',
    label: 'Decisions',
    emoji: '⚖️',
    componentId: 'DecisionJournalSection',
    category: 'professional',
    domain: 'working',
    requiredCapabilities: ['read:TeacherDashboard'],
    minCitizenship: 2,
    roles: SELF_VIEW_ROLES,
    defaultZone: 'private',
    defaultOrder: 62,
    time: timeProfile('review', ['review', 'current'], 'append'),
    energyVibe: ['#F0FDF4', '#DCFCE7'],
    isPinnable: true,
    isHidable: true,
  },
  professional_history: {
    id: 'professional_history',
    label: 'Teaching History',
    emoji: '📖',
    componentId: 'TeachingHistoryTimeline',
    category: 'professional',
    domain: 'working',
    requiredCapabilities: ['read:TeacherDashboard'],
    minCitizenship: 2,
    roles: SELF_VIEW_ROLES,
    defaultZone: 'shared',
    defaultOrder: 63,
    time: timeProfile('review', ['review'], 'append'),
    energyVibe: ['#F0FDF4', '#DCFCE7'],
    isPinnable: true,
    isHidable: true,
  },
  resonance_patterns: {
    id: 'resonance_patterns',
    label: 'Resonance',
    emoji: '〰️',
    componentId: 'ResonancePatternCard',
    category: 'professional',
    domain: 'leadership',
    requiredCapabilities: ['read:PrincipalDashboard'],
    minCitizenship: 1,
    roles: SELF_VIEW_ROLES,
    defaultZone: 'today',
    defaultOrder: 70,
    time: timeProfile('review', ['review'], 'sealed'),
    energyVibe: ['#FFF7ED', '#FFEDD5'],
    isPinnable: true,
    isHidable: true,
  },
  monthly_reflection: {
    id: 'monthly_reflection',
    label: 'Monthly Reflection',
    emoji: '🌙',
    componentId: 'WarmMirrorCard',
    category: 'professional',
    domain: 'leadership',
    requiredCapabilities: ['read:PrincipalDashboard'],
    minCitizenship: 1,
    roles: SELF_VIEW_ROLES,
    defaultZone: 'private',
    defaultOrder: 71,
    time: timeProfile('review', ['review', 'current'], 'append'),
    energyVibe: ['#FFF7ED', '#FFEDD5'],
    timing: { preferredPhase: 'night' },
    isPinnable: true,
    isHidable: true,
  },
  governance_history: {
    id: 'governance_history',
    label: 'Governance',
    emoji: '🏛️',
    componentId: 'ProgressTree',
    category: 'professional',
    domain: 'leadership',
    requiredCapabilities: ['read:PrincipalDashboard'],
    minCitizenship: 1,
    roles: SELF_VIEW_ROLES,
    defaultZone: 'shared',
    defaultOrder: 72,
    time: timeProfile('review', ['review'], 'sealed'),
    energyVibe: ['#FFF7ED', '#FFEDD5'],
    isPinnable: true,
    isHidable: true,
  },
};

export const FEATURE_IDS = Object.keys(FEATURE_CATALOG);

export function getFeatureDefinition(id: string): SelfFeatureDefinition | undefined {
  return FEATURE_CATALOG[id];
}

export class FeatureCatalog {
  private readonly map: Readonly<Record<string, SelfFeatureDefinition>>;
  constructor(entries: Record<string, SelfFeatureDefinition> = FEATURE_CATALOG) {
    this.map = Object.freeze({ ...entries });
    Object.freeze(this);
  }
  get(id: string): SelfFeatureDefinition | undefined {
    return this.map[id];
  }
  all(): SelfFeatureDefinition[] {
    return Object.values(this.map);
  }
  byCategory(category: FeatureCategory): SelfFeatureDefinition[] {
    return this.all().filter((f) => f.category === category);
  }
  byZone(zone: SelfFeatureDefinition['defaultZone']): SelfFeatureDefinition[] {
    return this.all().filter((f) => f.defaultZone === zone);
  }
}

export const featureCatalog = new FeatureCatalog();
