import { type Capacity, CapacitySchema } from '@repo/core/logic/schemas/capacity.schema';
import { catalogRoleOf } from '@repo/core/logic/workspace/roomName';

/**
 * The Workspace floor each capacity opens to (owner decision, 13 Nov 2026): every capacity has its
 * own floor, and people are offered only what is on it. What each feature is (its words, icon,
 * routes, group, time lens) lives in its AppCatalog entry, the one feature list per room
 * (owner decision, 14 Nov 2026). This table only says which AppCatalog Workspace entries sit on
 * which capacity's floor, in floor order. The type does not compile without a floor for every
 * capacity, and a test checks each floor names only real Workspace entries.
 *
 * Which features sit on which floor is product content and changes freely.
 */
type Floor = readonly string[];

// Seeded on 13 Nov 2026 from what each capacity saw on the web, by each tool's own roles.
const teacher: Floor = [
  'attendance',
  'qr_scanner',
  'timetable',
  'notices',
  'submissions',
  'climate',
  'gradebook',
  'plan',
  'workforce',
  'events',
  'editorial',
];
const student: Floor = [
  'attendance',
  'qr_scanner',
  'timetable',
  'notices',
  'submissions',
  'gradebook',
  'claim',
  'editorial',
];
// The principal's command centre and its parts on the one Workspace overview.
const principalCommand: Floor = [
  'principal',
  'principal-pulse',
  'principal-brief',
  'principal-curriculum',
  'principal-leaves',
];
const principal: Floor = [
  'attendance',
  'qr_scanner',
  'notices',
  'climate',
  'tuition',
  'plan',
  'kiosk',
  'badges',
  'workforce',
  'school',
  'events',
  'guardian-workspace',
  ...principalCommand,
];
const guardian: Floor = [
  'attendance',
  'qr_scanner',
  'notices',
  'tuition',
  'gradebook',
  'claim',
  'guardian-workspace',
];
// Founder command: the founder's parts of the one Workspace overview.
const founderCommand: Floor = ['founder_command', 'founder-pulse', 'founder-schools', 'founder-broadcast'];
const builders: Floor = ['agent_lab', 'icon_lab'];

/** The floor each capacity opens to. Every capacity has its own, even where two start out alike. */
export const WORKSPACE_FLOORS: { readonly [C in Capacity]: Floor } = {
  founder: [...principal, ...founderCommand, ...builders],
  coFounder: [...principal, ...founderCommand],
  director: [...principal, ...founderCommand],
  principal,
  assistantPrincipal: principal,
  admin: principal,
  teacher,
  sectionHead: teacher,
  gradeHead: teacher,
  librarian: teacher,
  nurse: teacher,
  developer: [...teacher, ...builders],
  systemEngineer: teacher,
  student,
  member: student,
  guardian,
  parent: guardian,
};

/** The floor of each role, for capacities that are roles of a kind but not account capacities. */
const ROLE_FLOORS: Readonly<Record<string, Floor>> = { teacher, student, principal, guardian };

/**
 * The capacity a name refers to. Accounts use `CapacitySchema` names (`assistantPrincipal`);
 * development previews and Explore personas write them in capitals (`TEACHER`). No two capacities
 * differ only by case, so the match ignores it.
 */
export function capacityNamed(name: string): Capacity | undefined {
  const lower = name.toLowerCase();
  return CapacitySchema.options.find((capacity) => capacity.toLowerCase() === lower);
}

/**
 * The AppCatalog Workspace entry ids on a capacity's floor, in floor order. A tuition capacity
 * outside the schema (tutor, marker) opens its role's floor; a name nobody knows opens none.
 */
export function workspaceFloor(capacity: string): readonly string[] {
  const known = capacityNamed(capacity);
  if (known) return WORKSPACE_FLOORS[known];
  const role = catalogRoleOf(capacity);
  return role === 'student' && !/^(student|member)$/i.test(capacity) ? [] : (ROLE_FLOORS[role] ?? []);
}

/** Whether a Workspace entry is on a capacity's floor, and so may be offered or opened. */
export function isOnWorkspaceFloor(capacity: string, featureId: string): boolean {
  return workspaceFloor(capacity).includes(featureId);
}
