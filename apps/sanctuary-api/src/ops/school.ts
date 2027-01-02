// What every school-bond operation of the ops domain shares: the bond's school as the policy sees
// it, and a command run through that bond with receipts, audit and the RLS role switch. The
// logbook (staff.ts), presence and leave (presence.ts), the roll (attendance.ts), the structure
// (institutions/structure.ts) and who is in which class (enrolment.ts) act through it, each bound
// to its subdomain with opsArea.
import { ORPCError } from '@orpc/server';
import type { DbClient } from '../core/dbPort';
import type { OperationJSON } from '../operations/store';
import type { Platform } from '../platform';
import type { ActiveScope, AuthenticatedIdentity, Capability } from '../security/security';

export type Context = {
  identity: AuthenticatedIdentity;
  platform: Pick<Platform, 'security' | 'executeAccountCommand' | 'withAccountData'>;
};

/** An ops subdomain whose operations act on the bond's school. */
export type OpsArea = 'staff' | 'attendance' | 'institutions' | 'enrolment' | 'inventory' | 'events';

const capabilityName = (area: OpsArea, verb: string) => `Ops::${area}.${verb}` as const;

/**
 * The bond's school as a Cedar resource. `read` runs in the same service read, for facts RLS
 * hides from the caller (a teacher's bond, the school's time zone).
 */
function schoolCapability(
  area: OpsArea,
  verb: string,
  read?: (
    db: Parameters<Capability['resolveResource']>[0],
    schoolId: string,
    scope: ActiveScope,
  ) => Promise<void>,
): Capability {
  return {
    name: capabilityName(area, verb),
    resourceType: 'School',
    resolveResource: async (db, scope) => {
      if (scope.entityType !== 'SCHOOL') return null;
      await read?.(db, scope.entityId, scope);
      return { id: scope.entityId, attributes: { schoolId: scope.entityId } };
    },
  };
}

/**
 * The school's own date (its time zone) as YYYY-MM-DD, read in the service read of the decision:
 * RLS does not show every caller the school's row.
 */
export async function readSchoolDate(
  db: Parameters<Capability['resolveResource']>[0],
  schoolId: string,
): Promise<string | undefined> {
  const row = (
    await db.query<{ day: string }>(
      `select to_char((now() at time zone s.timezone)::date, 'YYYY-MM-DD') as day
         from public.schools s where s.id::text = $1`,
      [schoolId],
    )
  ).rows[0];
  return row?.day;
}

export async function resolve(context: Context, bondId: string, signal: AbortSignal) {
  try {
    return await context.platform.security.resolveScope(context.identity, bondId, signal);
  } catch (error) {
    if (error instanceof ORPCError) throw error;
    throw new ORPCError('SERVICE_UNAVAILABLE');
  }
}

async function schoolCommand<T>(
  area: OpsArea,
  context: Context,
  signal: AbortSignal,
  verb: string,
  input: { bondId: string; idempotencyKey: string },
  payload: Record<string, unknown>,
  parse: (value: unknown) => T,
  mutate: (client: DbClient, scope: ActiveScope) => Promise<T>,
  domainCapability: Capability = schoolCapability(area, verb),
): Promise<T> {
  const scope = await resolve(context, input.bondId, signal);
  const done = await context.platform.executeAccountCommand({
    scope,
    capability: capabilityName(area, verb),
    key: input.idempotencyKey,
    payload: payload as OperationJSON,
    domainCapability,
    // One receipt space per bond: the same key through another bond is another request.
    deriveScope: (active) => `bond:${active.bondId}`,
    signal,
    mutate: (client) => mutate(client, scope) as Promise<never>,
  });
  return parse(done.result);
}

/** A read through the bond: the policy decides on the school, then RLS as the account. */
async function schoolQuery<T>(
  area: OpsArea,
  context: Context,
  signal: AbortSignal,
  verb: string,
  bondId: string,
  read: (db: DbClient, scope: ActiveScope) => Promise<T>,
  domainCapability: Capability = schoolCapability(area, verb),
): Promise<T> {
  const scope = await resolve(context, bondId, signal);
  await context.platform.security.authorizeCapability(scope, domainCapability, signal);
  try {
    return await context.platform.withAccountData(context.identity, signal, (db) => read(db, scope));
  } catch (error) {
    if (error instanceof ORPCError) throw error;
    throw new ORPCError('SERVICE_UNAVAILABLE');
  }
}

type Rest<F> = F extends (area: OpsArea, ...rest: infer R) => infer T ? (...rest: R) => T : never;

/** The school capability, command and query of one ops subdomain. */
export function opsArea(area: OpsArea): {
  schoolCapability: Rest<typeof schoolCapability>;
  schoolCommand: <T>(...rest: Parameters<Rest<typeof schoolCommand<T>>>) => Promise<T>;
  schoolQuery: <T>(...rest: Parameters<Rest<typeof schoolQuery<T>>>) => Promise<T>;
} {
  return {
    schoolCapability: (...rest) => schoolCapability(area, ...rest),
    schoolCommand: (...rest) => schoolCommand(area, ...rest),
    schoolQuery: (...rest) => schoolQuery(area, ...rest),
  };
}
