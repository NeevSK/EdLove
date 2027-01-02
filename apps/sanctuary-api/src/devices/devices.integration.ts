// devices end to end: the v1 client over a real socket, the generated contract, the handlers, the
// live device tables with their live policies, the live sign-in audit migration and migration
// 20270101230000, on the isolated foundation database. Supabase Auth's session table is the
// fixture's, with the columns the hosted one has for these reads.
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createV1Client } from '@repo/core/api/v1/client';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readServerConfig } from '../config';
import { capabilityTag } from '../conformance/evidence';
import { startNodeServer } from '../node-server';
import { createPlatform, type Platform } from '../platform';

const me = '01234567-89ab-8101-8000-d1d2d3d4d501';
const other = '01234567-89ab-8101-8000-d1d2d3d4d502';
const mySubject = randomUUID();
const otherSubject = randomUUID();
// My phone (this call's session), my tablet, my laptop; and the other person's phone.
const phone = randomUUID();
const tablet = randomUUID();
const laptop = randomUUID();
const theirPhone = randomUUID();
const myDevice = randomUUID();
const mySecondDevice = randomUUID();
const theirDevice = randomUUID();
const issuer = 'https://devices-fixture.example/auth/v1';
const migrations = new URL('../../../gurudevi-mobile/supabase/migrations/', import.meta.url);
const pool = new Pool({ connectionString: process.env.API_TEST_DATABASE_URL, max: 2 });
let platform: Platform;
let runtime: Awaited<ReturnType<typeof startNodeServer>>;
let origin: string;
type Session = 'phone' | 'tablet' | 'laptop' | 'theirPhone';
let tokens: Record<Session, string>;
let provisioned = false;

beforeAll(async () => {
  const url = process.env.API_TEST_DATABASE_URL;
  if (
    process.env.API_DATABASE_TEST_ACK !== 'isolated-foundation' ||
    !url ||
    !new URL(url).pathname.slice(1).startsWith('pjc_api_foundation_')
  )
    throw new Error('Acknowledged isolated foundation database is required');
  // Hosted auth.sessions has these columns too; the foundation fixture made only the ones the
  // session check reads.
  await pool.query(`
    alter table auth.sessions add column if not exists created_at timestamptz not null default now(),
      add column if not exists updated_at timestamptz not null default now(),
      add column if not exists refreshed_at timestamp, add column if not exists user_agent text;
    create schema if not exists private;
    create table public.device_registry (device_id uuid primary key default gen_random_uuid(),
      model_name text, os_version text, is_trusted boolean default true,
      last_seen_at timestamptz default now(), created_at timestamptz default now(),
      install_id text not null unique, platform text, created_by uuid);
    create table public.device_accounts (id uuid primary key default gen_random_uuid(),
      device_id uuid references public.device_registry(device_id), account_id uuid,
      last_accessed_at timestamptz default now(), unique (device_id, account_id));
    alter table public.device_registry enable row level security;
    alter table public.device_accounts enable row level security;
    grant select, insert, update, delete on public.device_registry, public.device_accounts
      to authenticated;
    create table public.user_push_tokens (id uuid primary key default gen_random_uuid(),
      user_id uuid not null references public.users(id) on delete cascade, push_token text not null,
      device_id text not null, platform text not null, last_seen_at timestamptz default now(),
      created_at timestamptz not null default now(), constraint user_push_tokens_user_device_key unique (user_id, device_id));
    alter table public.user_push_tokens enable row level security;
    grant select, insert, update, delete on public.user_push_tokens to authenticated;
    create table public.security_audit_logs (id uuid primary key default gen_random_uuid(),
      account_id uuid, device_id uuid, action text not null, metadata jsonb default '{}'::jsonb,
      created_at timestamptz not null default now());
  `);
  provisioned = true;
  // The live policies, as the 14 Dec schema dump has them.
  await pool.query(`
    create policy "Users can see their registered devices" on public.device_registry for select
      using ((created_by = get_my_id()) or (exists (select 1 from device_accounts da
        where ((da.device_id = device_registry.device_id) and (da.account_id = get_my_id())))));
    create policy "Users can update their own devices" on public.device_registry for update
      using ((created_by = get_my_id())) with check ((created_by = get_my_id()));
    create policy "Users can delete their own device links" on public.device_accounts for delete
      using ((account_id = get_my_id()));
    create policy "Users can insert their own device links" on public.device_accounts for insert
      with check ((account_id = get_my_id()));
    create policy "Users can update their own device links" on public.device_accounts for update
      using ((account_id = get_my_id())) with check ((account_id = get_my_id()));
    create policy "Users can view their own device links" on public.device_accounts for select
      using ((account_id = get_my_id()));
    create policy "Users can manage their own push tokens" on public.user_push_tokens for all
      to authenticated using ((get_my_id() = user_id)) with check ((get_my_id() = user_id));
  `);
  // The live register_my_device, as the dump has it (no migration in the repo makes it).
  const dump = await readFile(
    new URL('../../../gurudevi-mobile/supabase/backups/remote_schema_backup.sql', import.meta.url),
    'utf8',
  );
  const register = dump.match(
    /CREATE OR REPLACE FUNCTION public\.register_my_device\([\s\S]*?\$function\$\n;/,
  )?.[0];
  if (!register) throw new Error('register_my_device is missing from the schema dump');
  await pool.query(register);
  // The live sign-in audit: provenance guard, list_my_auth_events, append_auth_session_audit.
  await pool.query(
    await readFile(new URL('20261025016000_server_auth_audit_provenance.sql', migrations), 'utf8'),
  );
  await pool.query(
    await readFile(new URL('20270101230000_devices_and_sessions.sql', migrations), 'utf8'),
  );

  await pool.query('insert into public.users(id) values ($1),($2)', [me, other]);
  await pool.query('insert into auth.users(id) values ($1),($2)', [mySubject, otherSubject]);
  await pool.query(
    `insert into auth.sessions(id,user_id,created_at,user_agent) values
       ($1,$5,now() - interval '3 days','Phone'),($2,$5,now() - interval '2 days','Tablet'),
       ($3,$5,now() - interval '1 day','Laptop'),($4,$6,now(),'Their phone')`,
    [phone, tablet, laptop, theirPhone, mySubject, otherSubject],
  );
  await pool.query(
    "insert into public.auth_identities(user_id,provider,provider_user_id) values ($1,'supabase',$2),($3,'supabase',$4)",
    [me, mySubject, other, otherSubject],
  );
  await pool.query(
    `insert into public.device_registry(device_id,install_id,platform,model_name,os_version,created_by)
     values ($1,'install-1','android','Galaxy A24','14',$4),($2,'install-2','ios','iPad','18',$4),
            ($3,'install-3','android','Galaxy A52','13',$5)`,
    [myDevice, mySecondDevice, theirDevice, me, other],
  );
  await pool.query(
    `insert into public.device_accounts(device_id,account_id,last_accessed_at)
     values ($1,$4,now()),($2,$4,now() - interval '1 day'),($3,$5,now())`,
    [myDevice, mySecondDevice, theirDevice, me, other],
  );

  const keys = await generateKeyPair('ES256');
  const jwk = await exportJWK(keys.publicKey);
  const sign = (accountId: string, subjectId: string, sessionId: string) =>
    new SignJWT({ canonical_account_id: accountId, session_id: sessionId, role: 'authenticated' })
      .setProtectedHeader({ alg: 'ES256', kid: 'devices-fixture' })
      .setSubject(subjectId)
      .setIssuer(issuer)
      .setAudience('authenticated')
      .setExpirationTime('5m')
      .sign(keys.privateKey);
  tokens = {
    phone: await sign(me, mySubject, phone),
    tablet: await sign(me, mySubject, tablet),
    laptop: await sign(me, mySubject, laptop),
    theirPhone: await sign(other, otherSubject, theirPhone),
  };
  const created = createPlatform(
    readServerConfig({
      API_AUTHENTICATION: 'required',
      DATABASE_URL: url,
      AUTH_ISSUER: issuer,
      AUTH_JWKS_URL: `${issuer}/.well-known/jwks.json`,
      AUTH_AUDIENCE: 'authenticated',
      API_ACCOUNT_REQUESTS_PER_MINUTE: '120',
      DB_CONNECT_TIMEOUT_MS: '15000',
      SNAPSHOT_SIGNING_PRIVATE_KEY: generateKeyPairSync('ed25519')
        .privateKey.export({ format: 'pem', type: 'pkcs8' })
        .toString(),
    }),
    {
      jwksFetch: async () =>
        Response.json({ keys: [{ ...jwk, kid: 'devices-fixture', alg: 'ES256' }] }),
    },
  );
  if (!created) throw new Error('Expected required-auth platform');
  platform = created;
  runtime = await startNodeServer(
    { ...readServerConfig({ NODE_ENV: 'test' }), PORT: 0 },
    undefined,
    platform,
  );
  const address = runtime.server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP listener');
  origin = `http://127.0.0.1:${address.port}`;
}, 30_000);

afterAll(async () => {
  try {
    await runtime?.shutdown();
    await platform?.close();
    if (provisioned) {
      await pool.query(
        'drop table public.user_push_tokens, public.security_audit_logs, public.device_accounts, public.device_registry cascade',
      );
      await pool.query('drop function if exists public.list_my_sessions(), public.sign_out_my_sessions(uuid, uuid)');
      await pool.query('delete from public.api_request_budgets where account_id = any($1::uuid[])', [
        [me, other],
      ]);
      await pool.query('delete from public.auth_identities where user_id = any($1::uuid[])', [
        [me, other],
      ]);
      await pool.query('delete from auth.sessions where user_id = any($1::uuid[])', [
        [mySubject, otherSubject],
      ]);
      await pool.query('delete from auth.users where id = any($1::uuid[])', [
        [mySubject, otherSubject],
      ]);
    }
  } finally {
    await pool.end();
  }
});

const client = (from: Session) =>
  createV1Client({ origin, headers: { Authorization: `Bearer ${tokens[from]}` } });

describe(`devices.list and devices.unlink on PostgreSQL ${capabilityTag('devices.list')} ${capabilityTag('devices.unlink')}`, () => {
  it('lists only my linked devices, and unlinking ends the link but keeps it', async () => {
    const mine = await client('phone').devices.list({});
    expect(mine.items.map((d) => d.id)).toEqual([myDevice, mySecondDevice]);
    expect(mine.items[0]).toMatchObject({ platform: 'android', modelName: 'Galaxy A24' });

    const after = await client('phone').devices.unlink({ deviceId: mySecondDevice });
    expect(after.items.map((d) => d.id)).toEqual([myDevice]);
    const kept = await pool.query(
      'select unlinked_at from public.device_accounts where device_id = $1',
      [mySecondDevice],
    );
    expect(kept.rows).toHaveLength(1);
    expect(kept.rows[0].unlinked_at).toBeInstanceOf(Date);

    // Someone else's device is not mine to unlink: nothing changes.
    await client('phone').devices.unlink({ deviceId: theirDevice });
    const theirs = await client('theirPhone').devices.list({});
    expect(theirs.items.map((d) => d.id)).toEqual([theirDevice]);
  });
});

describe(`devices.register on PostgreSQL ${capabilityTag('devices.register')}`, () => {
  it('links the device the app runs on, and links an unlinked one again', async () => {
    const laptopDevice = await client('laptop').devices.register({
      installId: 'install-4',
      platform: 'web',
      modelName: '  Chromebook  ',
    });
    expect(laptopDevice).toMatchObject({ platform: 'web', modelName: 'Chromebook' });
    const again = await client('laptop').devices.register({ installId: 'install-4' });
    expect(again.id).toBe(laptopDevice.id);
    expect(again.modelName).toBe('Chromebook');
    expect((await client('phone').devices.list({})).items.map((d) => d.id)).toEqual([
      laptopDevice.id,
      myDevice,
    ]);

    // The iPad was unlinked above; signing in on it again links it again.
    await client('tablet').devices.register({ installId: 'install-2' });
    expect((await client('phone').devices.list({})).items.map((d) => d.id)).toContain(
      mySecondDevice,
    );

    // Another person signing in on my iPad links it to them, not their account to my row.
    await client('theirPhone').devices.register({ installId: 'install-2' });
    const owner = await pool.query(
      'select created_by::text from public.device_registry where device_id = $1',
      [mySecondDevice],
    );
    expect(owner.rows[0].created_by).toBe(me);
    expect((await client('theirPhone').devices.list({})).items.map((d) => d.id)).toEqual([
      mySecondDevice,
      theirDevice,
    ]);
  });
});

describe(`devices.sessions and devices.signOut on PostgreSQL ${capabilityTag('devices.sessions')} ${capabilityTag('devices.signOut')} ${capabilityTag('devices.events')}`, () => {
  it('lists my open sessions with this one first, and never another person’s', async () => {
    const sessions = await client('phone').devices.sessions({});
    expect(sessions.items.map((s) => [s.id, s.current])).toEqual([
      [phone, true],
      [laptop, false],
      [tablet, false],
    ]);
    expect(sessions.items[1]?.userAgent).toBe('Laptop');
  });

  it('signs out the tablet at once, records it as the server saw it, and keeps this session', async () => {
    const before = await client('tablet').identity.session();
    expect(before).toBeTruthy();

    const left = await client('phone').devices.signOut({ sessionId: tablet });
    expect(left.items.map((s) => s.id)).toEqual([phone, laptop]);

    await expect(client('tablet').identity.session()).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    await expect(client('phone').identity.session()).resolves.toBeTruthy();

    const events = await client('phone').devices.events({});
    expect(events.items[0]).toMatchObject({
      action: 'AUTH_SESSION_REVOCATION_CONFIRMED',
      source: 'server_observed',
    });
  });

  it('cannot sign out another person’s session', async () => {
    await client('phone').devices.signOut({ sessionId: theirPhone });
    await expect(client('theirPhone').identity.session()).resolves.toBeTruthy();
    const theirEvents = await client('theirPhone').devices.events({});
    expect(theirEvents.items).toEqual([]);
  });

  it('a client cannot write a sign-out into its own events as if the server saw it', async () => {
    const db = await pool.connect();
    try {
      await db.query('begin');
      await db.query(`select set_config('request.jwt.claims',$1,true)`, [
        JSON.stringify({ sub: mySubject, role: 'authenticated' }),
      ]);
      await db.query('set local role authenticated');
      await expect(
        db.query(
          `insert into public.security_audit_logs(account_id,action,event_source)
           values ($1,'AUTH_SESSION_REVOCATION_CONFIRMED','server_observed')`,
          [me],
        ),
      ).rejects.toThrow();
    } finally {
      await db.query('rollback');
      db.release();
    }
  });
});

describe(`devices.signOutOthers on PostgreSQL ${capabilityTag('devices.signOutOthers')}`, () => {
  it('ends every session but this one', async () => {
    const left = await client('phone').devices.signOutOthers({});
    expect(left.items.map((s) => s.id)).toEqual([phone]);
    await expect(client('laptop').identity.session()).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    await expect(client('phone').identity.session()).resolves.toBeTruthy();
    await expect(client('theirPhone').identity.session()).resolves.toBeTruthy();
  });
});

describe(`devices.setPushAddress and devices.stopPush on PostgreSQL ${capabilityTag('devices.setPushAddress')} ${capabilityTag('devices.stopPush')}`, () => {
  it('keeps one push address per linked device, forgets it on stop or unlink, never for another’s device', async () => {
    const set = await client('phone').devices.setPushAddress({ deviceId: myDevice, address: 'ExponentPushToken[a]', platform: 'android' });
    expect(set).toMatchObject({ deviceId: myDevice, platform: 'android' });
    await client('phone').devices.setPushAddress({ deviceId: myDevice, address: 'ExponentPushToken[b]', platform: 'android' });
    const rows = await pool.query('select push_token from public.user_push_tokens where user_id = $1', [me]);
    expect(rows.rows.map((r) => r.push_token)).toEqual(['ExponentPushToken[b]']);

    await expect(
      client('phone').devices.setPushAddress({ deviceId: theirDevice, address: 'x', platform: 'android' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    await client('phone').devices.stopPush({ deviceId: myDevice });
    await client('phone').devices.stopPush({ deviceId: myDevice });
    expect((await pool.query('select 1 from public.user_push_tokens where user_id = $1', [me])).rowCount).toBe(0);

    await client('phone').devices.setPushAddress({ deviceId: mySecondDevice, address: 'ExponentPushToken[c]', platform: 'ios' });
    await client('phone').devices.unlink({ deviceId: mySecondDevice });
    expect((await pool.query('select 1 from public.user_push_tokens where user_id = $1', [me])).rowCount).toBe(0);
    await expect(
      client('phone').devices.setPushAddress({ deviceId: mySecondDevice, address: 'y', platform: 'ios' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
