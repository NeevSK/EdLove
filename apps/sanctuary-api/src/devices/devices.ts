// devices, written top down and carried all the way through: the caller's own devices and
// signed-in sessions. Spec: ontology/api/platform/devices.tsp. Card:
// docs/architecture/domains/platform/devices.md. Every operation acts on the caller's own
// account, as the account, under RLS; Supabase's session table is reached only through the
// database functions of migration 20270101230000.
import {
  AuthEvents,
  DeviceList,
  type DevicesEventsInput,
  type DevicesRegisterInput,
  type DevicesSetPushAddressInput,
  type DevicesSignOutInput,
  type DevicesStopPushInput,
  type DevicesUnlinkInput,
  PushTarget,
  Sessions,
} from '@repo/core/api/v1/generated/devices';
import { ORPCError } from '@orpc/server';
import type { DbClient } from '../core/dbPort';
import type { AuthenticatedIdentity } from '../security/security';

const iso = (value: Date | null) => value?.toISOString() ?? null;

/** devices.list: the devices linked to the caller and not unlinked, most recently used first. */
export async function listDevices(db: DbClient): Promise<DeviceList> {
  const rows = await db.query<{
    device_id: string;
    platform: string | null;
    model_name: string | null;
    os_version: string | null;
    last_seen_at: Date | null;
    last_accessed_at: Date | null;
  }>(
    `select d.device_id::text, d.platform, d.model_name, d.os_version, d.last_seen_at,
            max(a.last_accessed_at) as last_accessed_at
       from public.device_accounts a
       join public.device_registry d on d.device_id = a.device_id
      where a.account_id = public.get_my_id() and a.unlinked_at is null
      group by d.device_id
      order by max(a.last_accessed_at) desc nulls last, d.device_id`,
  );
  return DeviceList.parse({
    items: rows.rows.map((r) => ({
      id: r.device_id,
      platform: r.platform,
      modelName: r.model_name,
      osVersion: r.os_version,
      lastSeenAt: iso(r.last_seen_at),
      lastUsedAt: iso(r.last_accessed_at),
    })),
  });
}

/**
 * devices.register: the live register_my_device records the installation; this links it to the
 * caller. A link the caller ended is opened again, since one row is kept per device and account.
 */
export async function registerDevice(db: DbClient, input: DevicesRegisterInput) {
  const device = await db.query<{ device_id: string }>(
    `select device_id::text from public.register_my_device(
       p_install_id => $1, p_model_name => $2, p_os_version => $3, p_platform => $4)`,
    [input.installId, input.modelName ?? null, input.osVersion ?? null, input.platform ?? null],
  );
  const deviceId = device.rows[0]?.device_id;
  if (!deviceId) throw new Error('register_my_device returned no device');
  await db.query(
    `insert into public.device_accounts (device_id, account_id, last_accessed_at)
     values ($1::uuid, public.get_my_id(), now())
     on conflict (device_id, account_id)
       do update set last_accessed_at = now(), unlinked_at = null`,
    [deviceId],
  );
  const listed = (await listDevices(db)).items.find((d) => d.id === deviceId);
  if (!listed) throw new Error('The linked device is not readable');
  return listed;
}

/** devices.unlink: the link ends and keeps its history. Unlinking again changes nothing. */
export async function unlinkDevice(db: DbClient, input: DevicesUnlinkInput): Promise<DeviceList> {
  await db.query(
    `update public.device_accounts set unlinked_at = now()
      where device_id = $1::uuid and account_id = public.get_my_id() and unlinked_at is null`,
    [input.deviceId],
  );
  // An unlinked device gets no more push messages for this account.
  await db.query(
    `delete from public.user_push_tokens where user_id = public.get_my_id() and device_id = $1`,
    [input.deviceId],
  );
  return listDevices(db);
}

/**
 * devices.setPushAddress: where push messages reach the caller on a device linked to them (the
 * send-push function reads it). One address per device and account; giving it again replaces it.
 */
export async function setPushAddress(db: DbClient, input: DevicesSetPushAddressInput): Promise<PushTarget> {
  const linked = await db.query(
    `select 1 from public.device_accounts
      where device_id = $1::uuid and account_id = public.get_my_id() and unlinked_at is null`,
    [input.deviceId],
  );
  if (!linked.rowCount) throw new ORPCError('NOT_FOUND', { message: 'Device not linked to you.' });
  const row = await db.query<{ device_id: string; platform: string; last_seen_at: Date }>(
    `insert into public.user_push_tokens (user_id, device_id, push_token, platform, last_seen_at)
     values (public.get_my_id(), $1, $2, $3, now())
     on conflict (user_id, device_id)
       do update set push_token = excluded.push_token, platform = excluded.platform, last_seen_at = now()
     returning device_id, platform, last_seen_at`,
    [input.deviceId, input.address, input.platform],
  );
  const r = row.rows[0];
  if (!r) throw new Error('The push address was not kept');
  return PushTarget.parse({ deviceId: r.device_id, platform: r.platform, updatedAt: r.last_seen_at.toISOString() });
}

/** devices.stopPush: the device's push address is forgotten; stopping again changes nothing. */
export async function stopPush(db: DbClient, input: DevicesStopPushInput): Promise<DeviceList> {
  await db.query(
    `delete from public.user_push_tokens where user_id = public.get_my_id() and device_id = $1`,
    [input.deviceId],
  );
  return listDevices(db);
}

/** devices.sessions: the caller's sessions that have not ended, the current one first. */
export async function listSessions(db: DbClient, identity: AuthenticatedIdentity): Promise<Sessions> {
  const rows = await db.query<{
    id: string;
    started_at: Date;
    last_active_at: Date;
    user_agent: string | null;
    ends_at: Date | null;
  }>('select id::text, started_at, last_active_at, user_agent, ends_at from public.list_my_sessions()');
  const items = rows.rows.map((r) => ({
    id: r.id,
    current: r.id === identity.sessionId,
    startedAt: r.started_at.toISOString(),
    lastActiveAt: r.last_active_at.toISOString(),
    userAgent: r.user_agent,
    endsAt: iso(r.ends_at),
  }));
  return Sessions.parse({ items: [...items.filter((s) => s.current), ...items.filter((s) => !s.current)] });
}

/**
 * devices.signOut: that session stops working at once. One already ended, or not the caller's,
 * changes nothing. Signing out the current session signs this call's session out too, so the
 * answer is read before it goes.
 */
export async function signOut(
  db: DbClient,
  identity: AuthenticatedIdentity,
  input: DevicesSignOutInput,
): Promise<Sessions> {
  const before = await listSessions(db, identity);
  await db.query('select public.sign_out_my_sessions($1::uuid, null)', [input.sessionId]);
  return Sessions.parse({ items: before.items.filter((s) => s.id !== input.sessionId) });
}

/** devices.signOutOthers: every session but this call's ends. */
export async function signOutOthers(db: DbClient, identity: AuthenticatedIdentity): Promise<Sessions> {
  await db.query('select public.sign_out_my_sessions(null, $1::uuid)', [identity.sessionId]);
  return listSessions(db, identity);
}

/** devices.events: the caller's sign-in events, newest first. */
export async function listAuthEvents(db: DbClient, input: DevicesEventsInput): Promise<AuthEvents> {
  const rows = await db.query<{
    id: string;
    action: string;
    created_at: Date;
    source: string | null;
    device_id: string | null;
  }>(
    `select id::text, action, created_at, metadata->>'event_source' as source, device_id::text
       from public.list_my_auth_events($1)`,
    [input.limit ?? 50],
  );
  return AuthEvents.parse({
    items: rows.rows.map((r) => ({
      id: r.id,
      action: r.action,
      at: r.created_at.toISOString(),
      source: r.source ?? 'client_report',
      deviceId: r.device_id,
    })),
  });
}
