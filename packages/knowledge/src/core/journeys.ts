import type { OntologyScope } from './knowledge.schema.js';

export type KnowledgeCapacityId = 'steward' | 'researcher' | 'architect';

export type WorkbenchSurfaceTab =
  | 'architecture'
  | 'journeys'
  | 'explore'
  | 'whiteboard'
  | 'queries'
  | 'agent-log'
  | 'timeline-sharing';

export interface KnowledgeJourney {
  id: string;
  capacityId: KnowledgeCapacityId;
  title: string;
  question: string;
  outcome: string;
  scope: OntologyScope;
  anchorQuery: string;
  targetTab: 'explore' | 'whiteboard' | 'queries';
  savedQueryId?: string;
}

export interface KnowledgeCapacityProfile {
  id: KnowledgeCapacityId;
  label: string;
  roleSummary: string;
  allowedScopes: OntologyScope[];
  allowedTabs: WorkbenchSurfaceTab[];
  defaultJourneyId: string;
}

export const KNOWLEDGE_CAPACITIES: KnowledgeCapacityProfile[] = [
  {
    id: 'steward',
    label: 'Policy Steward',
    roleSummary: 'Verify WorldLaws, Bonds, and minor-safety invariants before approving rules.',
    allowedScopes: ['edlove-reality'],
    allowedTabs: ['journeys', 'explore', 'agent-log', 'timeline-sharing'],
    defaultJourneyId: 'minor-safeguarding',
  },
  {
    id: 'researcher',
    label: 'Systems Researcher',
    roleSummary: 'Trace causal feedback loops and sketch interventions on the spatial whiteboard.',
    allowedScopes: ['edlove-reality'],
    allowedTabs: ['journeys', 'explore', 'whiteboard', 'queries'],
    defaultJourneyId: 'nutrition-attendance-loop',
  },
  {
    id: 'architect',
    label: 'Domain Architect',
    roleSummary: 'Trace Reality-to-System bridges, run SPARQL queries, and audit AI agent calls.',
    allowedScopes: ['edlove-reality', 'gurudevi', 'deps', 'all'],
    allowedTabs: ['architecture', 'journeys', 'explore', 'whiteboard', 'queries', 'agent-log', 'timeline-sharing'],
    defaultJourneyId: 'system-role-mapping',
  },
];

export const KNOWLEDGE_JOURNEYS: KnowledgeJourney[] = [
  // Policy Steward
  {
    id: 'minor-safeguarding',
    capacityId: 'steward',
    title: 'Minor Safeguarding & Quiet Communication',
    question: 'Which laws, charters, and bonds protect minors from unsafe communication?',
    outcome: 'Trace norms → bonds → protected communication boundaries.',
    scope: 'edlove-reality',
    anchorQuery: 'norm-edlove-care-charter',
    targetTab: 'explore',
  },
  {
    id: 'bonds-and-citizenship',
    capacityId: 'steward',
    title: 'How Persons Earn Roles & Citizenship',
    question: 'Why does a Person have no role without an explicit lifecycle-tracked Bond?',
    outcome: 'Inspect BondArchetypes, RoleCapacities, and no-role-without-bond laws.',
    scope: 'edlove-reality',
    anchorQuery: 'bond-platform-guest',
    targetTab: 'explore',
  },
  {
    id: 'teacher-burden',
    capacityId: 'steward',
    title: 'Circular Overload & Teacher Burnout',
    question: 'How do excess administrative circulars deplete classroom presence?',
    outcome: 'Follow the causal chain from NormativeInstruments to educator burnout.',
    scope: 'edlove-reality',
    anchorQuery: 'causal-circular-overload-burnout',
    targetTab: 'explore',
  },

  // Systems Researcher
  {
    id: 'nutrition-attendance-loop',
    capacityId: 'researcher',
    title: 'Caloric Floor Stabilization (B2 Loop)',
    question: 'How do baseline meals & EdKind kits stabilize school attendance?',
    outcome: 'Explore the T0 nutrition loop and send it to the Whiteboard to map interventions.',
    scope: 'edlove-reality',
    anchorQuery: 'causal-nutrition-t0-to-attendance',
    targetTab: 'explore',
  },
  {
    id: 'matthew-literacy-threshold',
    capacityId: 'researcher',
    title: 'Grade 4 Literacy Threshold (T1)',
    question: 'What happens when learners cross or miss the Grade 4 fluency threshold?',
    outcome: 'Trace autonomous reading vs. compounding achievement bifurcation.',
    scope: 'edlove-reality',
    anchorQuery: 'causal-matthew-literacy-threshold-t1',
    targetTab: 'explore',
  },
  {
    id: 'shadow-tuition-burnout',
    capacityId: 'researcher',
    title: 'Burnout & Shadow Tuition Dependency',
    question: 'How does eroded public classroom presence drive shadow tuition flight?',
    outcome: 'Inspect causal links, exchanges, and resources.',
    scope: 'edlove-reality',
    anchorQuery: 'causal-burnout-tuition-dependency',
    targetTab: 'explore',
  },

  // Domain Architect
  {
    id: 'system-role-mapping',
    capacityId: 'architect',
    title: 'Reality-to-System Role Mapping',
    question: 'How does Gurudevi System map `role-student` across Personal Sanctuary & Classroom?',
    outcome: 'Inspect software system contexts and bond mappings.',
    scope: 'gurudevi',
    anchorQuery: 'map-role-student',
    targetTab: 'explore',
  },
  {
    id: 'reality-vs-engines',
    capacityId: 'architect',
    title: 'Knowledge Systems & Simulation Engines',
    question: 'Which analytical engines (System Dynamics, OR, Cedar) sit on top of Reality?',
    outcome: 'Inspect L3 KnowledgeSystems and their connected domain entities.',
    scope: 'edlove-reality',
    anchorQuery: 'ks-system-dynamics',
    targetTab: 'explore',
  },
  {
    id: 'dependency-terrain',
    capacityId: 'architect',
    title: 'Monorepo Dependency Terrain',
    question: 'What packages and versions power the workspace substrate?',
    outcome: 'Browse the isolated `deps` graph without polluting domain reality.',
    scope: 'deps',
    anchorQuery: 'react',
    targetTab: 'explore',
  },
];
