// identity.preferences and notify.settings, written top down and carried all the way through:
// the caller's own preferences, the arrangement they saved for each floor, and how notifications
// reach them. Specs: ontology/api/platform/preferences.tsp and notify.tsp. Card:
// docs/architecture/domains/platform/identity.md and notify.md. Every operation acts on the caller's own
// rows, as the account, under RLS. Before 6 Nov self.updatePreferences and the workspace layout
// calls went to routes no server served, and the layout table let a person read their row but
// never write it (migration 20270102120000 adds the writes).
import { ORPCError } from '@orpc/server';
import {
  FloorLayout,
  FloorLayoutResult,
  type LayoutTarget,
  Preferences,
  type PreferencesLayoutInput,
  type PreferencesResetLayoutInput,
  type PreferencesSaveLayoutInput,
  type PreferencesUpdateInput,
} from '@repo/core/api/v1/generated/identity.preferences';
import { NotificationSettings, type NotifyUpdateSettingsInput } from '@repo/core/api/v1/generated/notify';
import type { DbClient } from '../core/dbPort';

type Db = Pick<DbClient, 'query'>;

/** The caller's row exists from sign-up (handle_new_user_preferences); this makes sure of it. */
async function ensureRow(db: Db) {
  await db.query(
    `insert into public.user_preferences (user_id) values (public.get_my_id()) on conflict (user_id) do nothing`,
  );
}

interface PreferencesRow {
  favorite_features: string[];
  hidden_features: string[];
  morning: string | null;
  afternoon: string | null;
  evening: string | null;
  enable_contextual_prompts: boolean;
  enable_usage_tracking: boolean;
  tab_order: string[] | null;
  tab_order_mobile: string[] | null;
  tab_order_web: string[] | null;
  community_mode_order: string[] | null;
  last_community_mode: string | null;
  last_community_filter: string | null;
}

const DEFAULT_TABS = ['profile', 'community', 'self', 'workspace', 'library'];
const DEFAULT_MODES = ['feed', 'circles', 'messages', 'announcements'];

async function readPreferences(db: Db): Promise<Preferences> {
  await ensureRow(db);
  const row = (
    await db.query<PreferencesRow>(
      `select favorite_features, hidden_features,
              to_char(morning_check_time, 'HH24:MI') as morning,
              to_char(afternoon_check_time, 'HH24:MI') as afternoon,
              to_char(evening_wind_down_time, 'HH24:MI') as evening,
              enable_contextual_prompts, enable_usage_tracking, tab_order, tab_order_mobile,
              tab_order_web, community_mode_order, last_community_mode, last_community_filter
         from public.user_preferences where user_id = public.get_my_id()`,
    )
  ).rows[0];
  if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
  return Preferences.parse({
    favoriteFeatures: row.favorite_features,
    hiddenFeatures: row.hidden_features,
    morningCheckAt: row.morning,
    afternoonCheckAt: row.afternoon,
    eveningWindDownAt: row.evening,
    contextualPrompts: row.enable_contextual_prompts,
    usageTracking: row.enable_usage_tracking,
    tabOrder: row.tab_order ?? DEFAULT_TABS,
    tabOrderMobile: row.tab_order_mobile,
    tabOrderWeb: row.tab_order_web,
    communityModeOrder: row.community_mode_order ?? DEFAULT_MODES,
    lastCommunityMode: row.last_community_mode,
    lastCommunityFilter: row.last_community_filter,
  });
}

/** identity.preferences.get */
export const getPreferences = (db: DbClient) => readPreferences(db);

/** Each field the caller may change, and the column it is kept in. */
const COLUMNS: { [K in keyof PreferencesUpdateInput]-?: string } = {
  favoriteFeatures: 'favorite_features',
  hiddenFeatures: 'hidden_features',
  morningCheckAt: 'morning_check_time',
  afternoonCheckAt: 'afternoon_check_time',
  eveningWindDownAt: 'evening_wind_down_time',
  contextualPrompts: 'enable_contextual_prompts',
  usageTracking: 'enable_usage_tracking',
  tabOrder: 'tab_order',
  tabOrderMobile: 'tab_order_mobile',
  tabOrderWeb: 'tab_order_web',
  communityModeOrder: 'community_mode_order',
  lastCommunityMode: 'last_community_mode',
  lastCommunityFilter: 'last_community_filter',
};

/** identity.preferences.update: only the fields given change. */
export async function updatePreferences(db: DbClient, input: PreferencesUpdateInput): Promise<Preferences> {
  await ensureRow(db);
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const [field, column] of Object.entries(COLUMNS) as [keyof PreferencesUpdateInput, string][]) {
    const value = input[field];
    if (value === undefined) continue;
    values.push(value);
    sets.push(`${column} = $${values.length}`);
  }
  if (sets.length)
    await db.query(
      `update public.user_preferences set ${sets.join(', ')}, updated_at = now()
        where user_id = public.get_my_id()`,
      values,
    );
  return readPreferences(db);
}

// How notification settings are kept (the live column's default shows the shape).
interface StoredChoice {
  push?: boolean;
  email?: boolean;
}
interface StoredSettings {
  channels?: { push?: boolean; email?: boolean; in_app?: boolean };
  categories?: { academic?: StoredChoice; security?: StoredChoice; community?: StoredChoice; direct_messages?: StoredChoice };
  quiet_hours?: { enabled?: boolean; start?: string; end?: string };
}

const choice = (stored: StoredChoice | undefined, email: boolean) => ({
  push: stored?.push ?? true,
  email: stored?.email ?? email,
});

function toSettings(stored: StoredSettings | null): NotificationSettings {
  const s = stored ?? {};
  return NotificationSettings.parse({
    push: s.channels?.push ?? true,
    email: s.channels?.email ?? false,
    inApp: s.channels?.in_app ?? true,
    academic: choice(s.categories?.academic, true),
    security: choice(s.categories?.security, true),
    community: choice(s.categories?.community, false),
    directMessages: choice(s.categories?.direct_messages, false),
    quietHours: {
      enabled: s.quiet_hours?.enabled ?? false,
      start: s.quiet_hours?.start ?? '22:00',
      end: s.quiet_hours?.end ?? '07:00',
    },
  });
}

function toStored(settings: NotificationSettings): StoredSettings {
  return {
    channels: { push: settings.push, email: settings.email, in_app: settings.inApp },
    categories: {
      academic: settings.academic,
      security: settings.security,
      community: settings.community,
      direct_messages: settings.directMessages,
    },
    quiet_hours: settings.quietHours,
  };
}

async function readSettings(db: Db): Promise<NotificationSettings> {
  await ensureRow(db);
  const row = (
    await db.query<{ notification_settings: StoredSettings | null }>(
      `select notification_settings from public.user_preferences where user_id = public.get_my_id()`,
    )
  ).rows[0];
  if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
  return toSettings(row.notification_settings);
}

/** notify.settings */
export const notificationSettings = (db: DbClient) => readSettings(db);

/** notify.updateSettings: what the caller leaves out stays as it was. */
export async function updateNotificationSettings(
  db: DbClient,
  input: NotifyUpdateSettingsInput,
): Promise<NotificationSettings> {
  const current = await readSettings(db);
  const next = NotificationSettings.parse({
    ...current,
    ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)),
  });
  await db.query(
    `update public.user_preferences set notification_settings = $1::jsonb, updated_at = now()
      where user_id = public.get_my_id()`,
    [JSON.stringify(toStored(next))],
  );
  return next;
}

interface LayoutRow {
  workspace_id: string;
  layout_target: LayoutTarget;
  order_json: string[];
  hidden_json: string[];
  pinned_json: string[];
  zone_by_surface_jsonb: Record<string, unknown>;
  revision: string;
  updated_at: Date;
}

const LAYOUT_COLUMNS = `workspace_id, layout_target, order_json, hidden_json, pinned_json,
  zone_by_surface_jsonb, revision::text, updated_at`;

function toLayout(row: LayoutRow): FloorLayout {
  return FloorLayout.parse({
    floorId: row.workspace_id,
    target: row.layout_target,
    order: row.order_json,
    hidden: row.hidden_json,
    pinned: row.pinned_json,
    // Older rows kept numbers for some zones; the floor reads zone names.
    zones: Object.fromEntries(Object.entries(row.zone_by_surface_jsonb).map(([k, v]) => [k, String(v)])),
    revision: Number(row.revision),
    updatedAt: row.updated_at.toISOString(),
  });
}

/** identity.preferences.layout */
export async function readLayout(db: DbClient, input: PreferencesLayoutInput): Promise<FloorLayoutResult> {
  const row = (
    await db.query<LayoutRow>(
      `select ${LAYOUT_COLUMNS} from public.user_workspace_layouts
        where user_id = public.get_my_id() and workspace_id = $1 and layout_target = $2`,
      [input.floorId, input.target ?? 'shared'],
    )
  ).rows[0];
  return FloorLayoutResult.parse({ layout: row ? toLayout(row) : null });
}

/**
 * identity.preferences.saveLayout: the save names the revision it replaces (0 for none); the
 * live trigger bumps it. A save over a revision that is no longer there is STALE_LAYOUT.
 */
export async function saveLayout(db: DbClient, input: PreferencesSaveLayoutInput): Promise<FloorLayout> {
  const values = [
    input.floorId,
    input.target ?? 'shared',
    JSON.stringify(input.order),
    JSON.stringify(input.hidden ?? []),
    JSON.stringify(input.pinned ?? []),
    JSON.stringify(input.zones ?? {}),
  ];
  const row =
    input.revision === 0
      ? (
          await db.query<LayoutRow>(
            `insert into public.user_workspace_layouts (user_id, workspace_id, layout_target, order_json,
               hidden_json, pinned_json, zone_by_surface_jsonb, is_default, layout_version)
             values (public.get_my_id(), $1, $2, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb, false, 2)
             on conflict (user_id, workspace_id, layout_target) do nothing
             returning ${LAYOUT_COLUMNS}`,
            values,
          )
        ).rows[0]
      : (
          await db.query<LayoutRow>(
            `update public.user_workspace_layouts
                set order_json = $3::jsonb, hidden_json = $4::jsonb, pinned_json = $5::jsonb,
                    zone_by_surface_jsonb = $6::jsonb, is_default = false, layout_version = 2
              where user_id = public.get_my_id() and workspace_id = $1 and layout_target = $2
                and revision = $7
              returning ${LAYOUT_COLUMNS}`,
            [...values, input.revision],
          )
        ).rows[0];
  if (!row) throw new ORPCError('STALE_LAYOUT', { message: 'The floor was saved elsewhere since.' });
  return toLayout(row);
}

/** identity.preferences.resetLayout: the saved arrangement is forgotten. */
export async function resetLayout(db: DbClient, input: PreferencesResetLayoutInput): Promise<FloorLayoutResult> {
  await db.query(
    `delete from public.user_workspace_layouts
      where user_id = public.get_my_id() and workspace_id = $1 and layout_target = $2`,
    [input.floorId, input.target ?? 'shared'],
  );
  return FloorLayoutResult.parse({ layout: null });
}
