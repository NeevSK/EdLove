import type { Pool, PoolClient } from 'pg';

/**
 * Single database driver boundary for @repo/sanctuary-api.
 *
 * Domain modules (records, security, institutions, operations, consent, router)
 * depend on DbClient / DbPool here rather than importing `pg` directly.
 * Runtime pool creation stays isolated in `platform.ts`.
 */
export type DbPool = Pool;
export type DbClient = PoolClient;
