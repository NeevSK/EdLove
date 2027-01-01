// The module frame of the walking skeleton. Every domain, platform and channel
// module is named here before it has code; the fitness tests beside this file keep
// the router, the domain index and the Cedar namespaces in step with it.
// Structure: docs/architecture/module-structure.md

export type ModuleStatus = 'skeleton' | 'admitted' | 'retired';

export const platformModules = [
  { name: 'identity', layer: 1, status: 'admitted' },
  { name: 'authority', layer: 2, status: 'admitted' },
  { name: 'operations', layer: 3, status: 'skeleton' },
  { name: 'budgets', layer: 4, status: 'skeleton' },
  { name: 'audit', layer: 5, status: 'skeleton' },
  { name: 'records', layer: 6, status: 'skeleton' },
  { name: 'consent', layer: 7, status: 'skeleton' },
  { name: 'calendar', layer: 8, status: 'skeleton' },
  { name: 'devices', layer: 9, status: 'admitted' },
  { name: 'notify', layer: 10, status: 'skeleton' },
  { name: 'files', layer: 11, status: 'skeleton' },
  { name: 'exports', layer: 12, status: 'skeleton' },
  { name: 'search', layer: null, status: 'skeleton' },
  { name: 'entitlements', layer: null, status: 'skeleton' },
  { name: 'integrations', layer: null, status: 'skeleton' },
] as const satisfies readonly {
  name: string;
  layer: number | null;
  status: ModuleStatus;
}[];

export type PlatformModule = (typeof platformModules)[number]['name'];

// Layers 0–7 of the playbook: what every domain module needs before admission.
const base = [
  'identity',
  'authority',
  'operations',
  'budgets',
  'audit',
  'records',
  'consent',
] as const satisfies readonly PlatformModule[];

const domains = {
  wellbeing: ['mood', 'journal', 'reflection', 'practice'],
  learning: [
    'classrooms',
    'relations',
    'lessons',
    'assignments',
    'assessments',
    'grading',
    'notes',
  ],
  ops: [
    'institutions',
    'enrolment',
    'timetables',
    'attendance',
    'staff',
    'welfare',
    'inventory',
    'events',
    'finance',
    'tutoring',
  ],
  family: ['verification', 'access'],
  community: ['groups', 'posts', 'conversations', 'notices', 'moderation'],
  library: ['resources', 'collections', 'editorial', 'media', 'commons'],
  journey: ['profile', 'record', 'achievements', 'portfolio', 'transitions'],
  rewards: ['ledger'],
  agents: ['assist', 'runs', 'delegation', 'memory'],
} as const;

export type Domain = keyof typeof domains;

export type DomainModule = {
  [D in Domain]: `${D}.${(typeof domains)[D][number]}`;
}[Domain];

export interface DomainManifest {
  name: DomainModule;
  domain: Domain;
  status: ModuleStatus;
  needs: readonly PlatformModule[];
  publishes: readonly string[];
  reads: readonly DomainModule[];
}

// Skeleton modules declare only the base layers. A module's card adds its other
// needs, events and reads when it is written.
export const domainModules: readonly DomainManifest[] = (
  Object.entries(domains) as [Domain, readonly string[]][]
).flatMap(([domain, subdomains]) =>
  subdomains.map((subdomain) => ({
    name: `${domain}.${subdomain}` as DomainModule,
    domain,
    status:
      (domain === 'ops' && (subdomain === 'institutions' || subdomain === 'events')) ||
      (domain === 'library' && (subdomain === 'resources' || subdomain === 'collections')) ||
      (domain === 'wellbeing' && subdomain === 'mood') ||
      (domain === 'learning' &&
        (subdomain === 'classrooms' ||
          subdomain === 'assignments' ||
          subdomain === 'grading' ||
          subdomain === 'lessons' ||
          subdomain === 'notes' ||
          subdomain === 'relations')) ||
      (domain === 'family' && subdomain === 'access') ||
      (domain === 'community' && subdomain === 'groups') ||
      (domain === 'journey' && subdomain === 'record') ||
      (domain === 'rewards' && subdomain === 'ledger') ||
      (domain === 'agents' && subdomain === 'memory')
        ? ('admitted' as const)
        : ('skeleton' as const),
    needs: base,
    publishes:
      domain === 'ops' && subdomain === 'institutions'
        ? [
            'ops.institution.provisioned',
            'ops.institution.updated',
            'ops.institution.inviteCodeCreated',
            'ops.institution.inviteCodeRevoked',
          ]
        : [],
    reads: [],
  })),
);

export const channels = [
  { name: 'app', status: 'admitted' },
  { name: 'workers', status: 'skeleton' },
  { name: 'bots', status: 'skeleton' },
  { name: 'mcp', status: 'skeleton' },
  { name: 'partners', status: 'skeleton' },
  { name: 'operators', status: 'skeleton' },
] as const satisfies readonly { name: string; status: ModuleStatus }[];

export type CatalogChannel = (typeof channels)[number]['name'];

// Evidence levels from AGENTS.md section 6, weakest first.
export const evidenceOrder = ['G0', 'G1', 'G2', 'G3', 'G4', 'G5', 'R1'] as const;
export type EvidenceLevel = (typeof evidenceOrder)[number];

export interface CapabilityManifest {
  name: `${PlatformModule | DomainModule}.${string}`;
  module: PlatformModule | DomainModule;
  kind: 'query' | 'command';
  /** Default `['app']`; an agent or bot channel is opened read-only first (channel admission D5, D7). */
  channels: readonly CatalogChannel[];
  assurance: 'session' | 'fresh-person';
  status: ModuleStatus;
  /** The least evidence an admitted capability must hold; the conformance report flags anything below. */
  requiredEvidence: EvidenceLevel;
}

// One entry per procedure in `appContract`; the fitness tests keep the two equal. Kind follows
// what the code does: refreshSnapshot upserts permission_snapshots and policy_version, so it is
// a command. Owner to confirm G2 as the bar for admitted foundation capabilities.
export const capabilities: readonly CapabilityManifest[] = [
  {
    name: 'identity.session',
    module: 'identity',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'identity.scopes',
    module: 'identity',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'identity.entry',
    module: 'identity',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'identity.createInitialBond',
    module: 'identity',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    // Signs a grant and stores nothing, so a query.
    name: 'identity.syncGrant',
    module: 'identity',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'identity.deletion.status',
    module: 'identity',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'identity.deletion.request',
    module: 'identity',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'identity.deletion.cancel',
    module: 'identity',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'devices.list',
    module: 'devices',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'devices.register',
    module: 'devices',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'devices.unlink',
    module: 'devices',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'devices.sessions',
    module: 'devices',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'devices.signOut',
    module: 'devices',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'devices.signOutOthers',
    module: 'devices',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'devices.events',
    module: 'devices',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'authority.refreshSnapshot',
    module: 'authority',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'ops.institutions.handleAvailable',
    module: 'ops.institutions',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'ops.institutions.provision',
    module: 'ops.institutions',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'ops.institutions.update',
    module: 'ops.institutions',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'ops.institutions.createInviteCode',
    module: 'ops.institutions',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'ops.institutions.listInviteCodes',
    module: 'ops.institutions',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'ops.institutions.revokeInviteCode',
    module: 'ops.institutions',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'library.resources.list',
    module: 'library.resources',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'library.resources.get',
    module: 'library.resources',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'library.resources.engage',
    module: 'library.resources',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'library.resources.bookmarked',
    module: 'library.resources',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'library.resources.counts',
    module: 'library.resources',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'library.collections.list',
    module: 'library.collections',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'library.collections.get',
    module: 'library.collections',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'library.collections.fork',
    module: 'library.collections',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'ops.events.list',
    module: 'ops.events',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'wellbeing.mood.list',
    module: 'wellbeing.mood',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'wellbeing.mood.log',
    module: 'wellbeing.mood',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.classrooms.list',
    module: 'learning.classrooms',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.classrooms.get',
    module: 'learning.classrooms',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.classrooms.roll',
    module: 'learning.classrooms',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.classrooms.create',
    module: 'learning.classrooms',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.classrooms.update',
    module: 'learning.classrooms',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.classrooms.close',
    module: 'learning.classrooms',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.classrooms.place',
    module: 'learning.classrooms',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.classrooms.updatePlace',
    module: 'learning.classrooms',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.classrooms.endPlace',
    module: 'learning.classrooms',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.classrooms.claim',
    module: 'learning.classrooms',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.assignments.create',
    module: 'learning.assignments',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.assignments.update',
    module: 'learning.assignments',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.assignments.close',
    module: 'learning.assignments',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.assignments.reopen',
    module: 'learning.assignments',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.assignments.withdraw',
    module: 'learning.assignments',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.assignments.submit',
    module: 'learning.assignments',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.assignments.list',
    module: 'learning.assignments',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.assignments.get',
    module: 'learning.assignments',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.assignments.submissions',
    module: 'learning.assignments',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.assignments.upcoming',
    module: 'learning.assignments',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.assignments.handedIn',
    module: 'learning.assignments',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.lessons.write',
    module: 'learning.lessons',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.lessons.update',
    module: 'learning.lessons',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.lessons.publish',
    module: 'learning.lessons',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.lessons.withdraw',
    module: 'learning.lessons',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.lessons.list',
    module: 'learning.lessons',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.lessons.get',
    module: 'learning.lessons',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.lessons.materials',
    module: 'learning.lessons',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.lessons.addMaterial',
    module: 'learning.lessons',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.lessons.updateMaterial',
    module: 'learning.lessons',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.lessons.removeMaterial',
    module: 'learning.lessons',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.notes.write',
    module: 'learning.notes',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.notes.pin',
    module: 'learning.notes',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.notes.withdraw',
    module: 'learning.notes',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.notes.share',
    module: 'learning.notes',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.notes.unshare',
    module: 'learning.notes',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.notes.list',
    module: 'learning.notes',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.notes.writeRecord',
    module: 'learning.notes',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.notes.makeOfficial',
    module: 'learning.notes',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.notes.correctRecord',
    module: 'learning.notes',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.notes.respond',
    module: 'learning.notes',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.notes.records',
    module: 'learning.notes',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.relations.noteMoment',
    module: 'learning.relations',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.relations.reveal',
    module: 'learning.relations',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.relations.withdraw',
    module: 'learning.relations',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.relations.moments',
    module: 'learning.relations',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.grading.give',
    module: 'learning.grading',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.grading.publish',
    module: 'learning.grading',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.grading.withdraw',
    module: 'learning.grading',
    kind: 'command',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.grading.gradebook',
    module: 'learning.grading',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'learning.grading.mine',
    module: 'learning.grading',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'family.access.list',
    module: 'family.access',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'community.groups.list',
    module: 'community.groups',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'journey.record.read',
    module: 'journey.record',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'rewards.ledger.balance',
    module: 'rewards.ledger',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
  {
    name: 'agents.memory.list',
    module: 'agents.memory',
    kind: 'query',
    channels: ['app'],
    assurance: 'session',
    status: 'admitted',
    requiredEvidence: 'G2',
  },
];

export const domainNames = Object.keys(domains) as Domain[];

/** Top-level router namespaces that may exist: admitted platform modules and domains with an admitted subdomain. */
export function admittedNamespaces(): string[] {
  const fromPlatform = platformModules.filter((m) => m.status === 'admitted').map((m) => m.name);
  const fromDomains = domainNames.filter((d) =>
    domainModules.some((m) => m.domain === d && m.status === 'admitted'),
  );
  return [...fromPlatform, ...fromDomains].sort();
}
