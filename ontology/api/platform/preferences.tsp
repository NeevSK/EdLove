// identity.preferences, written top down from its card
// (docs/architecture/domains/platform/identity.md): the caller's own settings for how the
// app arranges itself for them (their day's check times, tab orders, favourite and hidden
// features) and the saved arrangement of each floor they set out themselves. Every operation
// acts on the caller's own account only, so none needs a bond. How notifications reach them is
// notify.settings.
import "../lib/gurudevi.tsp";

using Gurudevi;

/** The caller's own preferences and saved floor arrangements. */
namespace Identity.Preferences;

/** The revision given is not the saved one: someone (another device) saved in between. */
alias StaleLayout = Problem<"STALE_LAYOUT">;

/** A tab, as the app names its places. */
enum Tab {
  self,
  workspace,
  community,
  library,
  profile,
  notifications,
  settings,
}

/** The caller's preferences; the defaults until they change them. */
model Preferences {
  /** Features the caller keeps near, by their catalog id. */
  favoriteFeatures: string[];

  /** Features the caller has put away, by their catalog id. */
  hiddenFeatures: string[];

  /** The times of the caller's day the app checks in with them (HH:MM, their own clock). */
  morningCheckAt: string | null;
  afternoonCheckAt: string | null;
  eveningWindDownAt: string | null;

  /** Whether the app may offer prompts that fit the moment. */
  contextualPrompts: boolean;

  /** Whether the caller lets the app count how they use it. */
  usageTracking: boolean;

  /** The order of the tabs; a phone or web order wins over the shared one where set. */
  tabOrder: Tab[];
  tabOrderMobile: Tab[] | null;
  tabOrderWeb: Tab[] | null;

  /** The order of Community's modes, and where the caller last left it. */
  communityModeOrder: string[];
  lastCommunityMode: string | null;
  lastCommunityFilter: string | null;
}

alias Time = string;

/** The caller's preferences. */
@capability("identity.preferences.get")
@outside("A person's own settings for how the app arranges itself, not a fact about the world.")
@query
@rate("read")
op get(): Preferences;

/** The caller changes their preferences; what they leave out stays as it was. */
@capability("identity.preferences.update")
@outside("A person's own settings for how the app arranges itself, not a fact about the world.")
@command
@rate("write")
op update(
  @maxItems(50) favoriteFeatures?: string[],
  @maxItems(200) hiddenFeatures?: string[],
  @pattern("^([01][0-9]|2[0-3]):[0-5][0-9]$") morningCheckAt?: Time | null,
  @pattern("^([01][0-9]|2[0-3]):[0-5][0-9]$") afternoonCheckAt?: Time | null,
  @pattern("^([01][0-9]|2[0-3]):[0-5][0-9]$") eveningWindDownAt?: Time | null,
  contextualPrompts?: boolean,
  usageTracking?: boolean,
  @maxItems(7) tabOrder?: Tab[],
  @maxItems(7) tabOrderMobile?: Tab[] | null,
  @maxItems(7) tabOrderWeb?: Tab[] | null,
  @maxItems(10) communityModeOrder?: string[],
  @maxLength(40) lastCommunityMode?: string | null,
  @maxLength(40) lastCommunityFilter?: string | null,
): Preferences;

/** Which screens a saved arrangement is for. */
enum LayoutTarget {
  shared,
  web,
  mobile,
}

/** How the caller set out one floor: the order of its features, what is hidden or pinned. */
model FloorLayout {
  /** The floor, as the app names it (for example a workspace's id). */
  floorId: string;

  target: LayoutTarget;

  /** Feature ids in the caller's order. */
  order: string[];
  hidden: string[];
  pinned: string[];

  /** Which zone of the floor each feature sits in, by feature id. */
  zones: Record<string>;

  /** The saved arrangement's revision; a save names the one it replaces. */
  revision: int64;

  updatedAt: offsetDateTime;
}

/** A floor's saved arrangement, or null while the caller keeps the default. */
model FloorLayoutResult {
  layout: FloorLayout | null;
}

/** The arrangement the caller saved for a floor, for these screens, or none. */
@capability("identity.preferences.layout")
@outside("A person's own arrangement of a floor, not a fact about the world.")
@query
@rate("read")
op layout(@minLength(1) @maxLength(120) floorId: string, target?: LayoutTarget): FloorLayoutResult;

/**
 * The caller saves how they set out a floor. `revision` is the one they changed (0 for the
 * first save); if another device saved in between, STALE_LAYOUT, and nothing changes.
 */
@capability("identity.preferences.saveLayout")
@outside("A person's own arrangement of a floor, not a fact about the world.")
@command
@rate("write")
op saveLayout(
  @minLength(1) @maxLength(120) floorId: string,
  target?: LayoutTarget,
  @maxItems(300) order: string[],
  @maxItems(300) hidden?: string[],
  @maxItems(300) pinned?: string[],
  zones?: Record<string>,
  revision: int64,
): FloorLayout | StaleLayout;

/** The caller goes back to the floor's default arrangement; the saved one is forgotten. */
@capability("identity.preferences.resetLayout")
@outside("A person's own arrangement of a floor, not a fact about the world.")
@command
@rate("write")
op resetLayout(@minLength(1) @maxLength(120) floorId: string, target?: LayoutTarget): FloorLayoutResult;
