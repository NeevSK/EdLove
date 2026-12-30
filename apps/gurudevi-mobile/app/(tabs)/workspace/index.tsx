import { View } from 'react-native';
import { SchoolConnectionWelcome } from '@repo/admin';
import { usePermissions, usePerspectiveSwitch } from '@repo/core/logic';
import { roomCatalogOf } from '@repo/core/logic/floor';
import { isLocalGuestSessionId } from '@repo/core/types/localGuest';
import { useAuthorityStatus } from '@repo/core/logic/permissions/hooks/useAuthority';
import { Card, EmptyState, ErrorState, WaitingSign } from '@repo/ui/components/native';
import { RouteErrorBoundary } from '@repo/ui/components/ErrorBoundary';
import { GoTo, useNavigator } from '@repo/ui/components/native/navigation';
import type { AppHref } from '@repo/core/routing/routeHref';
import { useMemo } from 'react';
import { APP_CATALOG } from '@/boot/registerAppCatalog';
import { RoomFloor } from '@/components/floor/RoomFloor';
import { resolveWorkspaceRoute } from '@/lib/workspace/routeResolution';

export { RouteErrorBoundary as ErrorBoundary };

/** States sit on the world's own floor, never on a painted page. */
const STATE = {
  flex: 1,
  alignItems: 'center',
  justifyContent: 'center',
  paddingHorizontal: 24,
} as const;

export default function WorkspaceDispatcher() {
  const router = useNavigator();
  const { context } = usePermissions();
  const { activePerspective } = usePerspectiveSwitch();
  const {
    isLoading: loading,
    error: permissionError,
    snapshotLoaded: permissionSnapshotLoaded,
    loadDecisions,
  } = useAuthorityStatus();
  const capacity = context.activeBond?.capacity ?? context.primaryCapacity;
  // The Workspace tab's one main screen: the floor engine draws the room from its catalog.
  const catalog = useMemo(
    () => roomCatalogOf(APP_CATALOG, 'workspace', capacity, 'mobile'),
    [capacity],
  );
  const routeResolution = resolveWorkspaceRoute({
    userId: context.userId,
    capacity: context.activeBond?.capacity ?? context.primaryCapacity,
    contextClassroomId: context.classroomId,
    requestedClassroomId: '',
    permissionSnapshotLoaded,
    isPermissionLoading: loading,
    permissionError,
    isLocalGuest: isLocalGuestSessionId(context.userId),
    perspectiveKind: activePerspective.kind,
    perspectiveId: activePerspective.id,
  });

  const retryPermissionResolution = () => {
    if (context.userId) {
      void loadDecisions(context.userId, context.activeBond?.id);
    }
  };

  if (routeResolution.kind === 'loading') {
    return (
      <View style={STATE}>
        <WaitingSign size={48} />
      </View>
    );
  }

  if (routeResolution.kind === 'retryable-error') {
    return (
      <View style={STATE}>
        <ErrorState
          title="Workspace access needs attention"
          message={routeResolution.message}
          retry={{ label: 'Try again', onPress: retryPermissionResolution }}
        />
      </View>
    );
  }

  if (routeResolution.kind === 'permission-denied') {
    if (context.userId && routeResolution.message.includes('active workspace role')) {
      return (
        <SchoolConnectionWelcome
          message={routeResolution.message}
          onReturnPersonal={() => router.push('/(tabs)/self')}
          onProvisioned={retryPermissionResolution}
        />
      );
    }
    return (
      <View style={STATE}>
        <ErrorState title="Workspace access is unavailable" message={routeResolution.message} />
      </View>
    );
  }

  if (routeResolution.kind === 'empty') {
    return (
      <View style={STATE}>
        <EmptyState title="Workspace capability unavailable" message={routeResolution.message} />
      </View>
    );
  }

  if (routeResolution.target.kind === 'commercial') {
    return (
      <GoTo
        href={{
          pathname: '/workspace/commercial/[batchId]',
          params: { batchId: routeResolution.target.perspectiveId || 'active' },
        }}
      />
    );
  }

  if (catalog) {
    return (
      <RoomFloor
        catalog={catalog}
        userId={context.userId}
        perspectiveId={activePerspective.id}
        renderPiece={(p) => {
          const to = catalog.features.find((f) => f.id === p.id)?.routes?.mobile;
          return <Card title={p.label} onPress={to ? () => router.push(to as AppHref) : undefined} />;
        }}
      />
    );
  }

  return (
    <View style={STATE}>
      <ErrorState
        title="Workspace capability unavailable"
        message="This workspace capability is not active in the current API foundation. No changes were made to your account or data."
      />
    </View>
  );
}
