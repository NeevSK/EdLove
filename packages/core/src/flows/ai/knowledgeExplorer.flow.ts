import type { FeatureJTBDGraph } from '@repo/core/types/domainEntry';

/**
 * Knowledge & Ontology Explorer Flow Contract
 *
 * Grounded in:
 * - user-journey-orchestration: Multi-vector ingress (?capacity, ?journey), admission, branched pathways.
 * - places-roles-and-features: People only see what their capacity offers (Policy Steward vs Domain Architect vs Systems Researcher).
 */
export const knowledgeExplorerFlow: FeatureJTBDGraph = {
  featureId: 'ai.knowledge_explorer',
  jobTitle: 'Ontology & Knowledge Explorer',
  jobStory:
    'When governing policies, designing system bridges, or researching causal loops, I want to start from my role and a real question—tracing connected entities step-by-step and auditing what agents queried—so I can understand and act without drowning in raw schemas.',
  targetPersonas: ['founder', 'principal', 'developer'],
  lifecycleStage: 'daily_circadian',
  triggers: [
    {
      type: 'dashboard_action',
      buttonId: 'open_knowledge_workbench',
      surfaceId: 'ArchitectureLab',
    },
    {
      type: 'deep_link',
      urlPattern: '/knowledge',
    },
  ],
  nodes: [
    {
      stepId: 'capacity_entry',
      title: 'Capacity & Intent Selection',
      purpose: 'on_ramp',
      mobileRoute: '/knowledge',
      webRoute: '/knowledge',
      primaryAction: 'Choose Capacity & Question',
      fallbacks: [],
    },
    {
      stepId: 'visual_trace',
      title: 'Guided 1-Hop Visual Trace',
      purpose: 'preview_confirm',
      mobileRoute: '/knowledge',
      webRoute: '/knowledge',
      primaryAction: 'Explore Connected Cluster',
      fallbacks: [
        {
          condition: 'prerequisite_missing',
          fallbackScreenId: 'knowledge_macro_map',
          fallbackRoute: '/knowledge',
          guidancePrompt: 'No direct neighbors found. Reset level filters or switch to Macro Map.',
          recoveryAction: 'retry',
        },
      ],
    },
    {
      stepId: 'synthesize_and_audit',
      title: 'Whiteboard Synthesis & Agent Audit',
      purpose: 'terminal_success',
      mobileRoute: '/knowledge',
      webRoute: '/knowledge',
      primaryAction: 'Inspect Agent Log or Sketch on Whiteboard',
      fallbacks: [],
    },
  ],
  completion: {
    nextCircadianRoute: '/knowledge',
    sensoryProfile: {
      tutiiMode: 'guiding',
      haptic: 'selection',
      scaffoldDismissalKey: 'knowledge_explorer_intro',
    },
  },
};
