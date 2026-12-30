import { implement, ORPCError } from '@orpc/server';
import { appContract } from '@repo/core/api/v1/contract';
import type { DbClient as PoolClient } from './dbPort';
import {
  checkHandleAvailable,
  createInviteCode,
  listInviteCodes,
  provisionInstitution,
  revokeInviteCode,
  updateInstitution,
} from '../institutions/institutions';
import {
  engageLibraryResource,
  getLibraryCollection,
  getLibraryResource,
  listLibraryCollections,
  listLibraryResources,
} from '../library/library';
import type { Platform } from '../platform';
import {
  cancelAccountDeletion,
  readAccountDeletion,
  requestAccountDeletion,
} from '../security/accountDeletion';
import type { AuthenticatedIdentity } from '../security/security';
import type { APIContext } from './context';

const api = implement(appContract)
  .$context<APIContext>()
  .use(({ context, next }) => {
    if (!context.identity || !context.platform) throw new ORPCError('UNAUTHORIZED');
    return next({ context: { identity: context.identity, platform: context.platform } });
  });

/** Account-only work as the account itself; a database failure reads as unavailable, never as detail. */
export async function asAccount<T>(
  context: {
    identity: AuthenticatedIdentity;
    platform: Pick<Platform, 'withAccountData'>;
  },
  signal: AbortSignal | undefined,
  work: (db: PoolClient) => Promise<T>,
): Promise<T> {
  try {
    return await context.platform.withAccountData(
      context.identity,
      signal ?? AbortSignal.timeout(5000),
      work,
    );
  } catch (error) {
    if (error instanceof ORPCError) throw error;
    throw new ORPCError('SERVICE_UNAVAILABLE');
  }
}

export const router = api.router({
  identity: {
    session: api.identity.session.handler(({ context }) => ({
      accountId: context.identity.accountId,
      expiresAt: context.identity.expiresAt,
    })),
    scopes: api.identity.scopes.handler(async ({ context, signal }) => ({
      scopes: await context.platform.security.listScopes(
        context.identity,
        signal ?? AbortSignal.timeout(5000),
      ),
    })),
    entry: api.identity.entry.handler(({ context, signal }) =>
      context.platform.security.readEntry(context.identity, signal ?? AbortSignal.timeout(5000)),
    ),
    createInitialBond: api.identity.createInitialBond.handler(({ input, context, signal }) =>
      context.platform.security.createInitialBond(
        context.identity,
        input,
        signal ?? AbortSignal.timeout(5000),
      ),
    ),
    syncGrant: api.identity.syncGrant.handler(({ context }) => {
      const grants = context.platform.syncGrants;
      if (!grants)
        throw new ORPCError('SERVICE_UNAVAILABLE', { message: 'Sync is not configured.' });
      return grants.issue(context.identity);
    }),
    deletion: {
      status: api.identity.deletion.status.handler(({ context, signal }) =>
        asAccount(context, signal, readAccountDeletion),
      ),
      request: api.identity.deletion.request.handler(({ context, signal }) =>
        asAccount(context, signal, requestAccountDeletion),
      ),
      cancel: api.identity.deletion.cancel.handler(({ context, signal }) =>
        asAccount(context, signal, cancelAccountDeletion),
      ),
    },
  },
  authority: {
    refreshSnapshot: api.authority.refreshSnapshot.handler(({ input, context, signal }) =>
      context.platform.security.issueSnapshot(
        context.identity,
        input.bondId,
        signal ?? AbortSignal.timeout(5000),
      ),
    ),
  },
  ops: {
    institutions: {
      handleAvailable: api.ops.institutions.handleAvailable.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) => checkHandleAvailable(db, input)),
      ),
      provision: api.ops.institutions.provision.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) =>
          provisionInstitution(db, context.identity.accountId, input),
        ),
      ),
      update: api.ops.institutions.update.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) =>
          updateInstitution(db, context.identity.accountId, input),
        ),
      ),
      createInviteCode: api.ops.institutions.createInviteCode.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) =>
          createInviteCode(db, context.identity.accountId, input),
        ),
      ),
      listInviteCodes: api.ops.institutions.listInviteCodes.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) =>
          listInviteCodes(db, context.identity.accountId, input),
        ),
      ),
      revokeInviteCode: api.ops.institutions.revokeInviteCode.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) =>
          revokeInviteCode(db, context.identity.accountId, input),
        ),
      ),
    },
  },
  library: {
    resources: {
      list: api.library.resources.list.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) =>
          listLibraryResources(db, context.identity.accountId, input),
        ),
      ),
      get: api.library.resources.get.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) =>
          getLibraryResource(db, context.identity.accountId, input),
        ),
      ),
      engage: api.library.resources.engage.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) =>
          engageLibraryResource(db, context.identity.accountId, input),
        ),
      ),
    },
    collections: {
      list: api.library.collections.list.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) =>
          listLibraryCollections(db, context.identity.accountId, input),
        ),
      ),
      get: api.library.collections.get.handler(({ input, context, signal }) =>
        asAccount(context, signal, (db) =>
          getLibraryCollection(db, context.identity.accountId, input),
        ),
      ),
    },
  },
});
