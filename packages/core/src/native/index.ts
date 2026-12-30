export {
  supabaseClient,
  supabaseClient as supabase,
} from '@repo/core/adapters/supabaseClient';
export { authAPI } from '@repo/core/auth';
export { bootstrapPlatform } from '@repo/core/native/bootstrap';
export { deviceTrustAPI } from '@repo/core/native/deviceTrust';
export type {
  AnonymousAuthSubject,
  AuthenticatedAuthSubject,
  GuestConversionRecord,
} from '@repo/core/native/guestConversionLedger';
export {
  assertAnonymousGuestSource,
  authorizeExistingAccountTransfer,
  beginGuestConversion,
  beginLocalGuestConversion,
  bindGuestConversionTarget,
  clearGuestConversionRecord,
  discardGuestConversion,
  readGuestConversionRecord,
} from '@repo/core/native/guestConversionLedger';
export { GuestDataSync } from '@repo/core/native/guestDataSync';
export {
  clearLocalGuestIdentity,
  getGuestClaimIdentity,
  getLocalGuestIdentity,
  updateLocalGuestIdentity,
} from '@repo/core/native/guestIdentity';
export type { GuestLeaseStatus } from '@repo/core/native/guestLease';
export {
  clearGuestLease,
  clearGuestLeaseData,
  dismissGuestLeaseReminder,
  GUEST_LEASE_DAYS,
  GUEST_LEASE_REMINDER_DAYS,
  getGuestLeaseStatus,
  getOrCreateGuestLease,
  registerGuestLeaseDataKey,
} from '@repo/core/native/guestLease';
export {
  getGuestScope,
  guestStorageKey,
  isGuestUserId,
  setGuestScope,
} from '@repo/core/native/guestScope';
export { discardLocalGuestSession } from '@repo/core/native/guestSessionCleanup';
export { GuestStorage, guestStorage } from '@repo/core/native/guestStorage';
export { activateLocalGuestSession } from '@repo/core/accounts/localGuestActivation.coordinator';
export {
  completeLocalGuestOnboarding,
  createLocalGuestInitialBond,
  discardLocalGuestOnboarding,
} from '@repo/core/native/localGuestOnboarding';
export type { LocalGuestSession } from '@repo/core/native/localGuestSession';
export { clearLocalGuestSession, getOrCreateLocalGuestSession, LocalGuestSessionError, restoreLocalGuestSession } from '@repo/core/native/localGuestSession';
export { isLocalGuestSessionId } from '@repo/core/types/localGuest';
export { Runtime } from '@repo/core/native/runtime';
export {
  nativeDeviceProvider,
  nativeHapticsProvider,
  nativeLinkingProvider,
  nativeLocationProvider,
  nativeNetworkProvider,
  nativeRuntimeEnvironment,
  nativeShareProvider,
  nativeStorageProvider,
  nativeUIProvider,
} from '@repo/core/native/runtimeAdapter';
export { StorageKeys, storage } from '@repo/core/native/storage';
export { supabaseAuthStorage } from '@repo/core/native/supabaseAuthStorage';
export type { UseFloorLayoutOptions } from '@repo/core/native/useFloorLayout';
export { useFloorLayout } from '@repo/core/native/useFloorLayout';
export type {
  UseWorkspaceLayoutSyncOptions,
  UseWorkspaceLayoutSyncResult,
  WorkspaceLayoutRemote,
} from '@repo/core/native/useWorkspaceLayoutSync';
export { useWorkspaceLayoutSync } from '@repo/core/native/useWorkspaceLayoutSync';
