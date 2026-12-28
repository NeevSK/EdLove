import { useMemo, useState } from 'react';
import type {
  ArchApp,
  ArchDependency,
  ArchitectureInventory,
  ArchPackage,
  ArchRuntime,
} from '../core/index.js';

export interface ArchitectureDrilldownProps {
  inventory: ArchitectureInventory | null;
  onInspectInGraph?: (uri: string) => void;
}

const colStyle: React.CSSProperties = {
  background: 'var(--kw-surface)',
  border: '1px solid var(--kw-border)',
  borderRadius: 12,
  display: 'flex',
  flexDirection: 'column',
  minHeight: 0,
  overflow: 'hidden',
};

const colHeaderStyle: React.CSSProperties = {
  padding: '10px 12px',
  borderBottom: '1px solid var(--kw-border)',
  background: 'var(--kw-surface-muted)',
  fontSize: 12,
  fontWeight: 700,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
};

const colListStyle: React.CSSProperties = {
  flex: 1,
  overflow: 'auto',
  padding: 8,
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
};

function normalizeDeclaredId(id: string): string {
  if (id === '@repo/sanctuary-api') return 'sanctuary-api';
  if (id.startsWith('@repo/')) return `packages-${id.slice(6)}`;
  return id;
}

export function ArchitectureDrilldown({
  inventory,
  onInspectInGraph,
}: ArchitectureDrilldownProps) {
  const [selectedRuntimeId, setSelectedRuntimeId] = useState<string | null>(null);
  const [selectedAppId, setSelectedAppId] = useState<string | null>(null);
  const [selectedPackageId, setSelectedPackageId] = useState<string | null>(null);
  const [depSearch, setDepSearch] = useState('');

  const selectedRuntime: ArchRuntime | null = useMemo(
    () => inventory?.runtimes.find((r) => r.id === selectedRuntimeId) ?? null,
    [inventory, selectedRuntimeId],
  );

  const visibleApps: ArchApp[] = useMemo(() => {
    if (!inventory) return [];
    if (!selectedRuntimeId) return inventory.apps;
    return inventory.apps.filter((a) => a.targetRuntimes.includes(selectedRuntimeId));
  }, [inventory, selectedRuntimeId]);

  const selectedApp: ArchApp | null = useMemo(
    () => inventory?.apps.find((a) => a.id === selectedAppId) ?? null,
    [inventory, selectedAppId],
  );

  const visiblePackages: ArchPackage[] = useMemo(() => {
    if (!inventory) return [];
    let pkgs = inventory.packages;
    if (selectedApp) {
      const appDepSet = new Set(selectedApp.dependsOn);
      pkgs = pkgs.filter((p) => appDepSet.has(p.id));
    } else if (selectedRuntimeId) {
      pkgs = pkgs.filter((p) => p.targetRuntimes.includes(selectedRuntimeId));
    }
    return pkgs;
  }, [inventory, selectedApp, selectedRuntimeId]);

  const selectedPackage: ArchPackage | null = useMemo(
    () => inventory?.packages.find((p) => p.id === selectedPackageId) ?? null,
    [inventory, selectedPackageId],
  );

  const visibleDeps: ArchDependency[] = useMemo(() => {
    if (!inventory) return [];
    let deps = inventory.dependencies;
    if (selectedPackage) {
      const key = normalizeDeclaredId(selectedPackage.id);
      deps = deps.filter(
        (d) => d.declaredIn.includes(selectedPackage.id) || d.declaredIn.includes(key),
      );
    } else if (selectedApp) {
      const appKey = normalizeDeclaredId(selectedApp.id);
      deps = deps.filter(
        (d) => d.declaredIn.includes(selectedApp.id) || d.declaredIn.includes(appKey),
      );
    } else if (selectedRuntimeId) {
      deps = deps.filter((d) => d.runtimes.includes(selectedRuntimeId));
    }

    const q = depSearch.trim().toLowerCase();
    if (q) {
      deps = deps.filter(
        (d) =>
          d.id.toLowerCase().includes(q) ||
          (d.role?.toLowerCase().includes(q) ?? false) ||
          (d.stackLayer?.toLowerCase().includes(q) ?? false),
      );
    }
    return deps.slice(0, 150);
  }, [inventory, selectedPackage, selectedApp, selectedRuntimeId, depSearch]);

  if (!inventory) {
    return (
      <div style={{ padding: 24, color: 'var(--kw-ink-muted)', fontSize: 13 }}>
        Loading monorepo architecture & dependencies…
      </div>
    );
  }

  const activeForbidden =
    selectedPackage?.forbiddenNpmDeps ??
    selectedApp?.forbiddenNpmDeps ??
    selectedRuntime?.forbiddenRoles ??
    [];

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        padding: 14,
        gap: 12,
        overflow: 'hidden',
      }}
    >
      {/* Contextual Summary & Boundary Strip */}
      <div
        style={{
          background: 'var(--kw-surface)',
          border: '1px solid var(--kw-border)',
          borderRadius: 12,
          padding: '10px 14px',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          fontSize: 12,
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <strong>Drill-Down Path:</strong>
          <button
            type="button"
            className={!selectedRuntimeId && !selectedAppId && !selectedPackageId ? 'kw-btn kw-btn-active' : 'kw-btn'}
            onClick={() => {
              setSelectedRuntimeId(null);
              setSelectedAppId(null);
              setSelectedPackageId(null);
            }}
          >
            All ({inventory.apps.length} apps · {inventory.packages.length} pkgs · {inventory.dependencies.length} deps)
          </button>
          {selectedRuntime && (
            <span className="kw-btn kw-btn-active">Runtime: {selectedRuntime.id}</span>
          )}
          {selectedApp && (
            <span className="kw-btn kw-btn-active">App: {selectedApp.id}</span>
          )}
          {selectedPackage && (
            <span className="kw-btn kw-btn-active">Package: {selectedPackage.id}</span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {activeForbidden.length > 0 && (
            <span
              style={{
                fontSize: 11,
                fontWeight: 600,
                padding: '3px 9px',
                borderRadius: 999,
                background: '#fef2f2',
                color: '#991b1b',
                border: '1px solid #fecaca',
              }}
            >
              Forbidden: {activeForbidden.join(', ')}
            </span>
          )}
          {(selectedApp || selectedPackage) && onInspectInGraph && (
            <button
              type="button"
              className="kw-btn kw-btn-active"
              onClick={() =>
                onInspectInGraph(
                  `https://gurudevi.app/ontology/system/instance/${encodeURIComponent(
                    selectedPackage?.id ?? selectedApp?.id ?? '',
                  )}`,
                )
              }
            >
              Inspect in Swimlane Graph →
            </button>
          )}
        </div>
      </div>

      {/* 4-Column Progressive Drill-Down */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: 'grid',
          gridTemplateColumns: '190px 230px 240px minmax(340px, 1fr)',
          gap: 10,
        }}
      >
        {/* Col 1: Runtimes */}
        <div style={colStyle}>
          <div style={colHeaderStyle}>
            <span>1. Runtimes</span>
            <span>{inventory.runtimes.length}</span>
          </div>
          <div style={colListStyle}>
            {inventory.runtimes.map((rt) => {
              const active = selectedRuntimeId === rt.id;
              return (
                <button
                  key={rt.id}
                  type="button"
                  onClick={() => {
                    setSelectedRuntimeId(active ? null : rt.id);
                    setSelectedAppId(null);
                    setSelectedPackageId(null);
                  }}
                  style={{
                    textAlign: 'left',
                    padding: '9px 10px',
                    borderRadius: 8,
                    border: active ? '1.5px solid #6d28d9' : '1px solid var(--kw-border)',
                    background: active ? '#f5f3ff' : '#ffffff',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: 12 }}>{rt.id}</div>
                  {rt.description && (
                    <div style={{ fontSize: 11, color: 'var(--kw-ink-muted)', marginTop: 3 }}>
                      {rt.description.slice(0, 80)}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Col 2: Apps */}
        <div style={colStyle}>
          <div style={colHeaderStyle}>
            <span>2. Apps</span>
            <span>{visibleApps.length}</span>
          </div>
          <div style={colListStyle}>
            {visibleApps.map((app) => {
              const active = selectedAppId === app.id;
              return (
                <button
                  key={app.id}
                  type="button"
                  onClick={() => {
                    setSelectedAppId(active ? null : app.id);
                    setSelectedPackageId(null);
                  }}
                  style={{
                    textAlign: 'left',
                    padding: '9px 10px',
                    borderRadius: 8,
                    border: active ? '1.5px solid #0369a1' : '1px solid var(--kw-border)',
                    background: active ? '#f0f9ff' : '#ffffff',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                    <span style={{ fontWeight: 700, fontSize: 12 }}>{app.id}</span>
                    <span style={{ fontSize: 10, color: '#0369a1', fontWeight: 600 }}>
                      {app.dependsOn.length} pkgs
                    </span>
                  </div>
                  {app.framework && (
                    <div style={{ fontSize: 11, color: 'var(--kw-ink-muted)', marginTop: 3 }}>
                      {app.framework}
                    </div>
                  )}
                  <div style={{ fontSize: 10, color: '#57534e', marginTop: 3 }}>
                    {app.layer} {app.hostedOn.length > 0 ? `· ${app.hostedOn.join(', ')}` : ''}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Col 3: Workspace Packages */}
        <div style={colStyle}>
          <div style={colHeaderStyle}>
            <span>3. Workspace Packages</span>
            <span>{visiblePackages.length}</span>
          </div>
          <div style={colListStyle}>
            {visiblePackages.map((pkg) => {
              const active = selectedPackageId === pkg.id;
              return (
                <button
                  key={pkg.id}
                  type="button"
                  onClick={() => setSelectedPackageId(active ? null : pkg.id)}
                  style={{
                    textAlign: 'left',
                    padding: '8px 10px',
                    borderRadius: 8,
                    border: active ? '1.5px solid #047857' : '1px solid var(--kw-border)',
                    background: active ? '#ecfdf5' : '#ffffff',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                    <span style={{ fontWeight: 700, fontSize: 12 }}>{pkg.id}</span>
                    {pkg.lifecycleStatus && (
                      <span style={{ fontSize: 10, color: '#047857', fontWeight: 600 }}>
                        {pkg.lifecycleStatus}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 10, color: 'var(--kw-ink-muted)', marginTop: 2 }}>
                    {pkg.layer} · {pkg.dependsOn.length} internal deps
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Col 4: External Dependencies */}
        <div style={colStyle}>
          <div style={colHeaderStyle}>
            <span>4. External Dependencies</span>
            <span>{visibleDeps.length}</span>
          </div>
          <div style={{ padding: '8px 8px 0' }}>
            <input
              style={{
                width: '100%',
                padding: '6px 9px',
                borderRadius: 6,
                border: '1px solid var(--kw-border-strong)',
                fontSize: 12,
                boxSizing: 'border-box',
              }}
              placeholder="Filter dependencies by name, role, or stack layer…"
              value={depSearch}
              onChange={(e) => setDepSearch(e.target.value)}
            />
          </div>
          <div style={colListStyle}>
            {visibleDeps.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--kw-ink-muted)', padding: 12 }}>
                No external dependencies match this filter.
              </div>
            ) : (
              visibleDeps.map((dep) => (
                <div
                  key={dep.id}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 8,
                    border: '1px solid var(--kw-border)',
                    background: '#ffffff',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 3,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontWeight: 700, fontSize: 12 }}>{dep.id}</span>
                    <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                      {dep.resolvedVersion && (
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 600,
                            padding: '1px 6px',
                            borderRadius: 6,
                            background: '#fffbeb',
                            color: '#b45309',
                            border: '1px solid #fde68a',
                          }}
                        >
                          v{dep.resolvedVersion}
                        </span>
                      )}
                      {dep.role && (
                        <span
                          style={{
                            fontSize: 10,
                            padding: '1px 6px',
                            borderRadius: 999,
                            background: 'var(--kw-surface-muted)',
                            color: 'var(--kw-ink-muted)',
                          }}
                        >
                          {dep.role}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="kw-wrap-anywhere" style={{ fontSize: 10, color: 'var(--kw-ink-muted)' }}>
                    {dep.stackLayer ? `${dep.stackLayer} · ` : ''}
                    Declared in: {dep.declaredIn.slice(0, 5).join(', ')}
                    {dep.declaredIn.length > 5 ? ` (+${dep.declaredIn.length - 5} more)` : ''}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
