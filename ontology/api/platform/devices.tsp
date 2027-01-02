// devices, written top down from its card (docs/architecture/domains/platform/devices.md): the
// caller's own devices and signed-in sessions, and what happened to them. Every operation acts
// on the caller's own account only, so none needs a bond.
import "../lib/gurudevi.tsp";

using Gurudevi;

/** The caller's own devices and sessions. */
namespace Devices;

/** A device the caller has signed in on. */
model DeviceView {
  id: Id;
  platform: string | null;
  modelName: string | null;
  osVersion: string | null;

  /** When the device was last seen by anyone, or null. */
  lastSeenAt: offsetDateTime | null;

  /** When the caller last used it, or null. */
  lastUsedAt: offsetDateTime | null;
}

/** The caller's devices, most recently used first. */
model DeviceList {
  items: DeviceView[];
}

/** A session the caller is signed in with. */
model SessionView {
  id: Id;

  /** The session this call was made with. */
  current: boolean;

  startedAt: offsetDateTime;
  lastActiveAt: offsetDateTime;

  /** What the browser or app said it was, or null. */
  userAgent: string | null;

  /** When it ends on its own, or null. */
  endsAt: offsetDateTime | null;
}

/** The caller's sessions that have not ended, the current one first. */
model Sessions {
  items: SessionView[];
}

/** Something that happened to the caller's sign-in, as the server or a device reported it. */
model AuthEvent {
  id: Id;
  action: string;
  at: offsetDateTime;

  /** `server_observed` or `client_report`. */
  source: string;

  deviceId: Id | null;
}

/** The caller's sign-in events, newest first. */
model AuthEvents {
  items: AuthEvent[];
}

/** The caller's devices. */
@capability("devices.list")
@query
@rate("read")
op list(): DeviceList;

/**
 * The app links the device it runs on to the caller when they sign in on it, and says what it is.
 * Linking it again only marks it used now; linking a device the caller unlinked links it again.
 * No screen offers it.
 */
@capability("devices.register")
@step("device.link")
@command
@rate("write")
op register(
  /** The installation's own id, kept on the device. */
  @minLength(1) @maxLength(200) installId: string,

  @maxLength(40) platform?: string,
  @maxLength(120) modelName?: string,
  @maxLength(40) osVersion?: string,
): DeviceView;

/** The caller stops a device being linked to their account. Unlinking it again changes nothing. */
@capability("devices.unlink")
@step("device.unlink")
@command
@rate("write")
op unlink(deviceId: Id): DeviceList;

/** The caller's sessions that have not ended. */
@capability("devices.sessions")
@query
@rate("read")
op sessions(): Sessions;

/**
 * The caller signs one of their sessions out; it stops working at once. Signing out one that
 * has already ended changes nothing. Recorded in the caller's sign-in events.
 */
@capability("devices.signOut")
@outside("The sign-in session is the identity provider's (auth.sessions), not a thing in the model.")
@command
@rate("write")
op signOut(sessionId: Id): Sessions;

/** The caller signs out every session but the one this call was made with. */
@capability("devices.signOutOthers")
@outside("The sign-in session is the identity provider's (auth.sessions), not a thing in the model.")
@command
@rate("write")
op signOutOthers(): Sessions;

/** The caller's sign-in events. */
@capability("devices.events")
@query
@rate("read")
op events(@minValue(1) @maxValue(100) limit?: int32): AuthEvents;

/** Where push messages reach the caller on one of their devices. */
model PushTarget {
  deviceId: Id;

  /** `web` for a browser subscription, `ios` or `android` for the app. */
  platform: string;

  /** When the device last gave its address. */
  updatedAt: offsetDateTime;
}

/**
 * The app gives the address push messages reach it at, for a device linked to the caller (else
 * NOT_FOUND). Giving it again replaces the address. No screen offers it.
 */
@capability("devices.setPushAddress")
@outside("A push address belongs to the delivery service (Expo or the browser), not to the model.")
@command
@rate("write")
op setPushAddress(
  deviceId: Id,

  /** The Expo push token, or the browser's subscription as JSON. */
  @minLength(1) @maxLength(4000) address: string,

  platform: "web" | "ios" | "android",
): PushTarget;

/**
 * The caller stops push messages to one device; the address is forgotten. Unlinking the device
 * does the same. Stopping them again changes nothing.
 */
@capability("devices.stopPush")
@outside("A push address belongs to the delivery service (Expo or the browser), not to the model.")
@command
@rate("write")
op stopPush(deviceId: Id): DeviceList;
