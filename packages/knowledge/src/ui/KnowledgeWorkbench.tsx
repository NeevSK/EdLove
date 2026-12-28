import { startTransition, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Boxes,
  Compass,
  GitBranch,
  Layers,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  PenTool,
  Search,
  UserCheck,
  X,
} from 'lucide-react';
import {
  KNOWLEDGE_CAPACITIES,
  KNOWLEDGE_JOURNEYS,
  type AgentQueryLogEntry,
  type ArchitectureInventory,
  type KnowledgeCapacityId,
  type KnowledgeGraphPort,
  type KnowledgeJourney,
  type NeighborhoodGraph,
  type OntologyClassSummary,
  type OntologyDescriptor,
  type OntologyLevel,
  type OntologyNode,
  type OntologyScope,
  type QueryResult,
  type SavedQuery,
  type WorkbenchSurfaceTab,
} from '../core/index.js';
import './knowledge.css';
import { ArchitectureDrilldown } from './ArchitectureDrilldown.js';
import { LEVEL_META, OntologyGraphCanvas } from './OntologyGraphCanvas.js';
import { SpatialWhiteboard } from './SpatialWhiteboard.js';

export interface KnowledgeWorkbenchProps {
  port: KnowledgeGraphPort;
  title?: string;
  initialCapacity?: KnowledgeCapacityId;
  initialJourneyId?: string;
  onStateChange?: (state: { capacity: KnowledgeCapacityId; journeyId?: string }) => void;
}

function shortName(uri: string): string {
  const hashIdx = uri.lastIndexOf('#');
  const slashIdx = uri.lastIndexOf('/');
  const idx = Math.max(hashIdx, slashIdx);
  return idx >= 0 && idx < uri.length - 1 ? uri.slice(idx + 1) : uri;
}

const ALL_LEVELS: OntologyLevel[] = [
  'paradigm-laws',
  'core-entities',
  'flows-dynamics',
  'engines-norms',
  'system-other',
];

function runWithViewTransition(update: () => void) {
  const doc =
    typeof document !== 'undefined'
      ? (document as Document & { startViewTransition?: (cb: () => void) => void })
      : null;
  const reduced =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (doc?.startViewTransition && !reduced) {
    doc.startViewTransition(() => {
      startTransition(update);
    });
  } else {
    startTransition(update);
  }
}

export function KnowledgeWorkbench({
  port,
  title = 'EdLove Knowledge',
  initialCapacity = 'architect',
  initialJourneyId,
  onStateChange,
}: KnowledgeWorkbenchProps) {
  const [capacityId, setCapacityId] = useState<KnowledgeCapacityId>(initialCapacity);
  const activeCapacity = useMemo(
    () => KNOWLEDGE_CAPACITIES.find((c) => c.id === capacityId) ?? KNOWLEDGE_CAPACITIES[0]!,
    [capacityId],
  );

  const [tab, setTab] = useState<WorkbenchSurfaceTab>(
    initialJourneyId ? 'explore' : initialCapacity === 'architect' ? 'architecture' : 'journeys',
  );
  const [archInventory, setArchInventory] = useState<ArchitectureInventory | null>(null);
  const [activeJourney, setActiveJourney] = useState<KnowledgeJourney | null>(
    () => KNOWLEDGE_JOURNEYS.find((j) => j.id === initialJourneyId) ?? null,
  );
  const [scope, setScope] = useState<OntologyScope>(
    () =>
      KNOWLEDGE_JOURNEYS.find((j) => j.id === initialJourneyId)?.scope ??
      activeCapacity.allowedScopes[0] ??
      'edlove-reality',
  );
  const [includeBridges, setIncludeBridges] = useState(false);
  const [ontologies, setOntologies] = useState<OntologyDescriptor[]>([]);
  const [activeLevels, setActiveLevels] = useState<Set<OntologyLevel>>(() => new Set(ALL_LEVELS));

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [classes, setClasses] = useState<OntologyClassSummary[]>([]);
  const [selectedClassUri, setSelectedClassUri] = useState<string | undefined>(undefined);
  const [classFilter, setClassFilter] = useState('');
  const [search, setSearch] = useState('');

  const [overviewGraph, setOverviewGraph] = useState<NeighborhoodGraph | null>(null);
  const [focusedGraph, setFocusedGraph] = useState<NeighborhoodGraph | null>(null);
  const [selectedUri, setSelectedUri] = useState<string | undefined>(undefined);
  const [trail, setTrail] = useState<string[]>([]);
  const [inspectorOpen, setInspectorOpen] = useState(false);

  const [savedQueries, setSavedQueries] = useState<SavedQuery[]>([]);
  const [selectedQueryId, setSelectedQueryId] = useState<string>('');
  const [queryParams, setQueryParams] = useState<Record<string, string>>({});
  const [rawSparql, setRawSparql] = useState<string>('');
  const [queryResult, setQueryResult] = useState<QueryResult | null>(null);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [logs, setLogs] = useState<AgentQueryLogEntry[]>([]);

  const capacityJourneys = useMemo(
    () => KNOWLEDGE_JOURNEYS.filter((j) => j.capacityId === capacityId),
    [capacityId],
  );

  const visibleOntologies = useMemo(
    () => ontologies.filter((o) => activeCapacity.allowedScopes.includes(o.id)),
    [ontologies, activeCapacity],
  );

  const refreshLogs = useCallback(async () => {
    setLogs(await port.getAgentQueryLog(50));
  }, [port]);

  useEffect(() => {
    let active = true;
    Promise.all([
      port.listOntologies(),
      port.listSavedQueries(),
      port.getAgentQueryLog(50),
      port.getArchitectureInventory ? port.getArchitectureInventory() : Promise.resolve(null),
    ]).then(([onts, sq, lg, inv]) => {
      if (!active) return;
      setOntologies(onts);
      setSavedQueries(sq);
      setLogs(lg);
      if (inv) setArchInventory(inv);
      if (sq[0]) {
        setSelectedQueryId(sq[0].id);
        setRawSparql(sq[0].sparql);
      }
    });
    return () => {
      active = false;
    };
  }, [port]);

  const launchJourney = useCallback(
    async (journey: KnowledgeJourney) => {
      setActiveJourney(journey);
      setScope(journey.scope);
      onStateChange?.({ capacity: journey.capacityId, journeyId: journey.id });

      const matches = await port.listInstances({
        scope: journey.scope,
        search: journey.anchorQuery,
        limit: 10,
      });
      const anchor = matches[0];
      if (anchor) {
        const cluster = await port.getNeighborhood(anchor.uri, {
          scope: journey.scope,
          includeBridges,
          depth: 1,
        });
        setFocusedGraph(cluster);
        setSelectedUri(anchor.uri);
        setTrail([anchor.uri]);
        setInspectorOpen(false);
      }
      runWithViewTransition(() => setTab(journey.targetTab));
    },
    [port, includeBridges, onStateChange],
  );

  useEffect(() => {
    let active = true;
    setSelectedClassUri(undefined);
    Promise.all([
      port.listClasses(scope),
      port.getOverviewGraph({ scope, includeBridges }),
    ]).then(async ([cls, ov]) => {
      if (!active) return;
      setClasses(cls);
      setOverviewGraph(ov);

      // If a journey is already active for this scope, anchor on it
      if (activeJourney && activeJourney.scope === scope) {
        const matches = await port.listInstances({
          scope,
          search: activeJourney.anchorQuery,
          limit: 5,
        });
        const anchorUri = matches[0]?.uri;
        if (anchorUri) {
          const cluster = await port.getNeighborhood(anchorUri, {
            scope,
            includeBridges,
            depth: 1,
          });
          if (!active) return;
          setFocusedGraph(cluster);
          setSelectedUri(anchorUri);
          setTrail([anchorUri]);
          return;
        }
      }

      const degree = new Map<string, number>();
      for (const e of ov.edges) {
        degree.set(e.sourceUri, (degree.get(e.sourceUri) ?? 0) + 1);
        degree.set(e.targetUri, (degree.get(e.targetUri) ?? 0) + 1);
      }
      let bestUri = ov.nodes[0]?.uri;
      let bestDeg = -1;
      for (const n of ov.nodes) {
        const d = degree.get(n.uri) ?? 0;
        if (d > bestDeg && d <= 12) {
          bestDeg = d;
          bestUri = n.uri;
        }
      }
      if (bestUri) {
        const cluster = await port.getNeighborhood(bestUri, {
          scope,
          includeBridges,
          depth: 1,
        });
        if (!active) return;
        setFocusedGraph(cluster);
        setSelectedUri(bestUri);
        setTrail([bestUri]);
      }
    });
    return () => {
      active = false;
    };
  }, [port, scope, includeBridges, activeJourney]);

  const handleCapacityChange = (nextCapId: KnowledgeCapacityId) => {
    const nextCap = KNOWLEDGE_CAPACITIES.find((c) => c.id === nextCapId);
    if (!nextCap) return;
    setCapacityId(nextCapId);
    setActiveJourney(null);
    setScope(nextCap.allowedScopes[0] ?? 'edlove-reality');
    if (!nextCap.allowedTabs.includes(tab)) {
      setTab('journeys');
    } else {
      setTab('journeys');
    }
    onStateChange?.({ capacity: nextCapId });
  };

  const handleToggleLevel = useCallback((lvl: OntologyLevel) => {
    setActiveLevels((prev) => {
      const next = new Set(prev);
      if (next.has(lvl)) {
        next.delete(lvl);
      } else {
        next.add(lvl);
      }
      return next;
    });
  }, []);

  const handleSelectClass = useCallback(
    async (classUri?: string) => {
      setSelectedClassUri(classUri);
      if (!classUri) {
        setFocusedGraph(null);
        return;
      }
      const rows = await port.listInstances({ scope, classUri, search, limit: 30 });
      if (rows[0]) {
        const graph = await port.getNeighborhood(rows[0].uri, {
          scope,
          includeBridges,
          depth: 1,
        });
        setFocusedGraph({
          centerUri: rows[0].uri,
          nodes: rows.length > graph.nodes.length ? rows : graph.nodes,
          edges: graph.edges,
        });
        setSelectedUri(rows[0].uri);
      }
    },
    [port, scope, search, includeBridges],
  );

  const handleFocusNode = useCallback(
    async (uri: string) => {
      const graph = await port.getNeighborhood(uri, { scope, includeBridges, depth: 1 });
      setFocusedGraph(graph);
      setSelectedUri(uri);
      setTrail((prev) => (prev[prev.length - 1] === uri ? prev : [...prev, uri]));
      setInspectorOpen(true);
    },
    [port, scope, includeBridges],
  );

  const handleStepBack = useCallback(async () => {
    if (trail.length <= 1) return;
    const nextTrail = trail.slice(0, -1);
    const prevUri = nextTrail[nextTrail.length - 1];
    if (!prevUri) return;
    const graph = await port.getNeighborhood(prevUri, { scope, includeBridges, depth: 1 });
    setTrail(nextTrail);
    setFocusedGraph(graph);
    setSelectedUri(prevUri);
  }, [trail, port, scope, includeBridges]);

  const activeGraph = focusedGraph ?? overviewGraph;

  const selectedNode: OntologyNode | null = useMemo(
    () => activeGraph?.nodes.find((n) => n.uri === selectedUri) ?? null,
    [activeGraph, selectedUri],
  );

  const filteredClasses = useMemo(() => {
    const q = classFilter.trim().toLowerCase();
    if (!q) return classes;
    return classes.filter(
      (c) =>
        c.label.toLowerCase().includes(q) || (c.definition?.toLowerCase().includes(q) ?? false),
    );
  }, [classes, classFilter]);

  const activeSavedQuery = useMemo(
    () => savedQueries.find((q) => q.id === selectedQueryId),
    [savedQueries, selectedQueryId],
  );

  const handleRunSaved = async () => {
    if (!activeSavedQuery) return;
    setQueryError(null);
    try {
      const res = await port.runSavedQuery(
        activeSavedQuery.id,
        queryParams,
        { id: `workbench-${capacityId}`, kind: 'human' },
        scope,
      );
      setQueryResult(res);
      await refreshLogs();
    } catch (err) {
      setQueryError(err instanceof Error ? err.message : String(err));
      await refreshLogs();
    }
  };

  const handleRunRaw = async () => {
    setQueryError(null);
    try {
      const res = await port.runRawQuery(
        rawSparql,
        { id: `workbench-${capacityId}`, kind: 'human' },
        scope,
      );
      setQueryResult(res);
      await refreshLogs();
    } catch (err) {
      setQueryError(err instanceof Error ? err.message : String(err));
      await refreshLogs();
    }
  };

  return (
    <div
      className="kw-shell"
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Top Capacity & Navigation HUD */}
      <div
        style={{
          padding: '10px 16px',
          background: 'var(--kw-surface)',
          borderBottom: '1px solid var(--kw-border)',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          zIndex: 30,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 15, fontWeight: 800, letterSpacing: '-0.015em' }}>{title}</span>
          <span style={{ color: 'var(--kw-border-strong)' }}>|</span>

          {/* Capacity (Role) Switcher */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
            <UserCheck size={14} color="#57534e" />
            {KNOWLEDGE_CAPACITIES.map((cap) => (
              <button
                key={cap.id}
                type="button"
                title={cap.roleSummary}
                onClick={() => handleCapacityChange(cap.id)}
                className={capacityId === cap.id ? 'kw-btn kw-btn-active' : 'kw-btn'}
              >
                {cap.label}
              </button>
            ))}
          </div>

          {/* Ontology Scope Switcher (only if capacity allows >1 ontology) */}
          {activeCapacity.allowedScopes.length > 1 && (
            <>
              <span style={{ color: 'var(--kw-border-strong)' }}>|</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                <Layers size={14} color="#57534e" />
                {visibleOntologies.map((ont) => (
                  <button
                    key={ont.id}
                    type="button"
                    title={ont.description}
                    onClick={() => setScope(ont.id)}
                    className={scope === ont.id ? 'kw-btn kw-btn-active' : 'kw-btn'}
                  >
                    {ont.label}
                  </button>
                ))}
                {activeCapacity.allowedScopes.includes('all') && (
                  <button
                    type="button"
                    onClick={() => setScope('all')}
                    className={scope === 'all' ? 'kw-btn kw-btn-active' : 'kw-btn'}
                  >
                    All
                  </button>
                )}
                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    fontSize: 12,
                    color: 'var(--kw-ink-muted)',
                    cursor: 'pointer',
                    marginLeft: 4,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={includeBridges}
                    onChange={(e) => setIncludeBridges(e.target.checked)}
                  />
                  Bridges
                </label>
              </div>
            </>
          )}
        </div>

        {/* Capacity-filtered Surface Tabs */}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {activeCapacity.allowedTabs.includes('architecture') && (
            <button
              type="button"
              onClick={() => runWithViewTransition(() => setTab('architecture'))}
              className={tab === 'architecture' ? 'kw-btn kw-btn-active' : 'kw-btn'}
            >
              <Boxes size={14} /> Architecture & Deps
            </button>
          )}
          {activeCapacity.allowedTabs.includes('journeys') && (
            <button
              type="button"
              onClick={() => runWithViewTransition(() => setTab('journeys'))}
              className={tab === 'journeys' ? 'kw-btn kw-btn-active' : 'kw-btn'}
            >
              <Compass size={14} /> Journeys ({capacityJourneys.length})
            </button>
          )}
          {activeCapacity.allowedTabs.includes('explore') && (
            <button
              type="button"
              onClick={() => runWithViewTransition(() => setTab('explore'))}
              className={tab === 'explore' ? 'kw-btn kw-btn-active' : 'kw-btn'}
            >
              <Network size={14} /> Visual Trace
            </button>
          )}
          {activeCapacity.allowedTabs.includes('whiteboard') && (
            <button
              type="button"
              onClick={() => runWithViewTransition(() => setTab('whiteboard'))}
              className={tab === 'whiteboard' ? 'kw-btn kw-btn-active' : 'kw-btn'}
            >
              <PenTool size={14} /> Whiteboard
            </button>
          )}
          {activeCapacity.allowedTabs.includes('queries') && (
            <button
              type="button"
              onClick={() => runWithViewTransition(() => setTab('queries'))}
              className={tab === 'queries' ? 'kw-btn kw-btn-active' : 'kw-btn'}
            >
              <Search size={14} /> Queries ({savedQueries.length})
            </button>
          )}
          {activeCapacity.allowedTabs.includes('agent-log') && (
            <button
              type="button"
              onClick={() => {
                runWithViewTransition(() => setTab('agent-log'));
                void refreshLogs();
              }}
              className={tab === 'agent-log' ? 'kw-btn kw-btn-active' : 'kw-btn'}
            >
              <Activity size={14} /> Agent Audit ({logs.length})
            </button>
          )}
          {activeCapacity.allowedTabs.includes('timeline-sharing') && (
            <button
              type="button"
              onClick={() => runWithViewTransition(() => setTab('timeline-sharing'))}
              className={tab === 'timeline-sharing' ? 'kw-btn kw-btn-active' : 'kw-btn'}
            >
              <GitBranch size={14} /> History & Grants
            </button>
          )}
        </div>
      </div>

      {/* Active Story Context Banner (when following a Journey) */}
      {activeJourney && tab === 'explore' && (
        <div
          style={{
            padding: '7px 16px',
            background: '#fefce8',
            borderBottom: '1px solid #fde68a',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            fontSize: 12,
          }}
        >
          <div>
            <strong>{activeJourney.title}:</strong>{' '}
            <span style={{ color: '#713f12' }}>{activeJourney.question}</span>
          </div>
          <button
            type="button"
            onClick={() => setTab('journeys')}
            className="kw-btn"
            style={{ padding: '3px 9px', fontSize: 11 }}
          >
            Switch Journey
          </button>
        </div>
      )}

      {/* Main Surface */}
      <div style={{ flex: 1, position: 'relative', overflow: 'hidden', minHeight: 0 }}>
        {tab === 'architecture' && (
          <ArchitectureDrilldown
            inventory={archInventory}
            onInspectInGraph={(uri) => {
              setScope('gurudevi');
              void handleFocusNode(uri);
              runWithViewTransition(() => setTab('explore'));
            }}
          />
        )}

        {tab === 'journeys' && (
          <div style={{ padding: 28, maxWidth: 1120, margin: '0 auto', overflow: 'auto', height: '100%' }}>
            <div style={{ marginBottom: 20 }}>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--kw-ink-muted)' }}>
                Active Capacity · {activeCapacity.label}
              </div>
              <h2 style={{ margin: '4px 0 6px', fontSize: 22, fontWeight: 800 }}>
                What question are you trying to answer?
              </h2>
              <p style={{ margin: 0, fontSize: 14, color: 'var(--kw-ink-muted)' }}>
                {activeCapacity.roleSummary} Pick a guided trace below to open a focused, readable cluster.
              </p>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
                gap: 16,
              }}
            >
              {capacityJourneys.map((j) => (
                <div
                  key={j.id}
                  style={{
                    background: 'var(--kw-surface)',
                    border: activeJourney?.id === j.id ? '2px solid var(--kw-ink)' : '1px solid var(--kw-border-strong)',
                    borderRadius: 12,
                    padding: 18,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: 12,
                    boxShadow: '0 4px 14px rgba(28,25,23,0.05)',
                  }}
                >
                  <div>
                    <div style={{ fontSize: 11, fontWeight: 700, color: '#0369a1', marginBottom: 4 }}>
                      {j.scope.toUpperCase()}
                    </div>
                    <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 6 }}>{j.title}</div>
                    <div style={{ fontSize: 13, color: 'var(--kw-ink)', marginBottom: 8 }}>
                      {j.question}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--kw-ink-muted)' }}>{j.outcome}</div>
                  </div>
                  <div>
                    <button
                      type="button"
                      onClick={() => void launchJourney(j)}
                      className="kw-btn kw-btn-active"
                    >
                      Start Visual Trace →
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'explore' && (
          <div style={{ width: '100%', height: '100%', position: 'relative' }}>
            {sidebarOpen && (
              <div
                className="kw-drawer-left"
                style={{
                  position: 'absolute',
                  top: 96,
                  left: 16,
                  bottom: 20,
                  width: 276,
                  zIndex: 25,
                  padding: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                  overflow: 'auto',
                }}
              >
                <input
                  style={{
                    padding: '6px 9px',
                    borderRadius: 6,
                    border: '1px solid var(--kw-border-strong)',
                    fontSize: 12,
                  }}
                  placeholder="Filter classes…"
                  value={classFilter}
                  onChange={(e) => setClassFilter(e.target.value)}
                />
                <input
                  style={{
                    padding: '6px 9px',
                    borderRadius: 6,
                    border: '1px solid var(--kw-border-strong)',
                    fontSize: 12,
                  }}
                  placeholder="Search entities…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => void handleSelectClass(undefined)}
                  style={{
                    textAlign: 'left',
                    padding: '6px 8px',
                    borderRadius: 6,
                    border: 'none',
                    background: !selectedClassUri ? '#e0f2fe' : 'transparent',
                    fontWeight: !selectedClassUri ? 700 : 500,
                    fontSize: 12,
                    cursor: 'pointer',
                  }}
                >
                  Full {scope} overview
                </button>
                {filteredClasses.length === 0 ? (
                  <div style={{ fontSize: 12, color: 'var(--kw-ink-muted)', padding: '8px 4px' }}>
                    No classes match "{classFilter}".
                  </div>
                ) : (
                  filteredClasses.map((c) => (
                    <button
                      key={c.uri}
                      type="button"
                      title={c.label}
                      onClick={() => void handleSelectClass(c.uri)}
                      style={{
                        textAlign: 'left',
                        padding: '5px 8px',
                        borderRadius: 6,
                        border: 'none',
                        background: selectedClassUri === c.uri ? '#e0f2fe' : 'transparent',
                        fontWeight: selectedClassUri === c.uri ? 700 : 500,
                        fontSize: 12,
                        cursor: 'pointer',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      <span className="kw-truncate">{c.label}</span>
                      <span style={{ fontSize: 11, color: 'var(--kw-ink-muted)', flexShrink: 0 }}>
                        {c.instanceCount}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}

            <OntologyGraphCanvas
              graph={activeGraph}
              activeLevels={activeLevels}
              selectedUri={selectedUri}
              trail={trail}
              sidebarOpen={sidebarOpen}
              classCount={classes.length}
              onToggleSidebar={() => setSidebarOpen((v) => !v)}
              onToggleLevel={handleToggleLevel}
              onResetLevels={() => setActiveLevels(new Set(ALL_LEVELS))}
              onSelectNode={(uri) => {
                void handleFocusNode(uri);
              }}
              onFocusNode={(uri) => void handleFocusNode(uri)}
              onStepBack={() => void handleStepBack()}
              onShowMacroMap={() => {
                setFocusedGraph(null);
                setSelectedClassUri(undefined);
              }}
              isFocusedMode={Boolean(focusedGraph)}
            />

            {inspectorOpen && selectedNode && (
              <div
                className="kw-drawer-right"
                style={{
                  position: 'absolute',
                  top: 56,
                  right: 16,
                  bottom: 20,
                  width: 340,
                  zIndex: 25,
                  padding: 14,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                  overflow: 'auto',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      padding: '2px 8px',
                      borderRadius: 999,
                      whiteSpace: 'nowrap',
                      background: LEVEL_META[selectedNode.level ?? 'system-other'].bg,
                      color: LEVEL_META[selectedNode.level ?? 'system-other'].color,
                    }}
                  >
                    {LEVEL_META[selectedNode.level ?? 'system-other'].code} ·{' '}
                    {LEVEL_META[selectedNode.level ?? 'system-other'].label}
                  </span>
                  <button
                    type="button"
                    aria-label="Close inspector"
                    onClick={() => setInspectorOpen(false)}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      cursor: 'pointer',
                      padding: 4,
                      flexShrink: 0,
                    }}
                  >
                    <X size={16} />
                  </button>
                </div>
                <div className="kw-wrap-anywhere" style={{ fontSize: 16, fontWeight: 700 }}>
                  {selectedNode.label}
                </div>
                <div
                  className="kw-wrap-anywhere"
                  style={{ fontSize: 11, color: 'var(--kw-ink-muted)' }}
                >
                  {selectedNode.uri}
                </div>
                {selectedNode.definition && (
                  <div
                    className="kw-wrap-anywhere"
                    style={{
                      fontSize: 12,
                      background: 'var(--kw-surface-muted)',
                      padding: 9,
                      borderRadius: 8,
                      lineHeight: 1.45,
                    }}
                  >
                    {selectedNode.definition}
                  </div>
                )}
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    onClick={() => void handleFocusNode(selectedNode.uri)}
                    className="kw-btn kw-btn-active"
                  >
                    Expand 1-Hop
                  </button>
                </div>
                <div style={{ fontWeight: 700, fontSize: 12, marginTop: 4 }}>
                  Properties ({selectedNode.properties.length})
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 11 }}>
                  {selectedNode.properties.map((p, idx) => (
                    <div
                      key={`${p.predicateUri}-${idx}`}
                      className="kw-wrap-anywhere"
                      style={{ borderBottom: '1px solid var(--kw-border)', paddingBottom: 4 }}
                    >
                      <span style={{ color: 'var(--kw-ink-muted)', fontWeight: 600 }}>
                        {p.predicateLabel}:{' '}
                      </span>
                      <span>{p.isUri ? shortName(p.value) : p.value}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'whiteboard' && (
          <SpatialWhiteboard graph={activeGraph} scopeLabel={scope} />
        )}

        {tab === 'queries' && (
          <div
            style={{
              padding: 16,
              height: '100%',
              overflow: 'auto',
              display: 'grid',
              gridTemplateColumns: '320px 1fr',
              gap: 12,
            }}
          >
            <div
              style={{
                background: 'var(--kw-surface)',
                border: '1px solid var(--kw-border)',
                borderRadius: 10,
                padding: 12,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ fontWeight: 700, fontSize: 13 }}>Reusable Saved Queries ({scope})</div>
              {savedQueries.map((q) => (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => {
                    setSelectedQueryId(q.id);
                    setRawSparql(q.sparql);
                    setQueryParams({});
                  }}
                  style={{
                    textAlign: 'left',
                    padding: 10,
                    borderRadius: 8,
                    border:
                      selectedQueryId === q.id
                        ? '1px solid var(--kw-ink)'
                        : '1px solid var(--kw-border)',
                    background:
                      selectedQueryId === q.id ? 'var(--kw-surface-muted)' : 'var(--kw-surface)',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: 13 }}>{q.name}</div>
                  <div style={{ fontSize: 11, color: 'var(--kw-ink-muted)', marginTop: 2 }}>
                    {q.description}
                  </div>
                </button>
              ))}
            </div>
            <div
              style={{
                background: 'var(--kw-surface)',
                border: '1px solid var(--kw-border)',
                borderRadius: 10,
                padding: 14,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              {activeSavedQuery && (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>{activeSavedQuery.name}</div>
                    <button
                      type="button"
                      onClick={() => void handleRunSaved()}
                      className="kw-btn kw-btn-active"
                    >
                      Run Saved Query
                    </button>
                  </div>
                  {activeSavedQuery.params.map((p) => (
                    <div key={p.name} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <label style={{ fontSize: 12, fontWeight: 600 }}>
                        {p.label} ({p.name})
                      </label>
                      <input
                        style={{
                          padding: '7px 10px',
                          borderRadius: 6,
                          border: '1px solid var(--kw-border-strong)',
                          fontSize: 12,
                        }}
                        placeholder={p.defaultValue ?? p.description ?? ''}
                        value={queryParams[p.name] ?? p.defaultValue ?? ''}
                        onChange={(e) =>
                          setQueryParams((prev) => ({ ...prev, [p.name]: e.target.value }))
                        }
                      />
                    </div>
                  ))}
                </>
              )}
              <div style={{ fontWeight: 700, fontSize: 12 }}>SPARQL (Read-Only)</div>
              <textarea
                rows={7}
                value={rawSparql}
                onChange={(e) => setRawSparql(e.target.value)}
                style={{
                  padding: 8,
                  borderRadius: 6,
                  border: '1px solid var(--kw-border-strong)',
                  fontFamily: 'ui-monospace, monospace',
                  fontSize: 12,
                }}
              />
              <div>
                <button type="button" onClick={() => void handleRunRaw()} className="kw-btn">
                  Run Raw SPARQL
                </button>
              </div>
              {queryError && (
                <div
                  style={{
                    padding: 8,
                    borderRadius: 6,
                    background: '#fee2e2',
                    color: '#991b1b',
                    fontSize: 12,
                  }}
                >
                  {queryError}
                </div>
              )}
              {queryResult && (
                <div style={{ overflow: 'auto', maxHeight: 300 }}>
                  <div style={{ fontSize: 12, color: 'var(--kw-ink-muted)', marginBottom: 6 }}>
                    {queryResult.rows.length} rows in {queryResult.durationMs} ms
                  </div>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                    <thead>
                      <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--kw-border-strong)' }}>
                        {queryResult.columns.map((col) => (
                          <th key={col} style={{ padding: '6px 8px' }}>
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {queryResult.rows.map((row, idx) => (
                        <tr key={idx} style={{ borderBottom: '1px solid var(--kw-border)' }}>
                          {queryResult.columns.map((col) => (
                            <td key={col} className="kw-wrap-anywhere" style={{ padding: '6px 8px' }}>
                              {row[col] ?? ''}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'agent-log' && (
          <div style={{ padding: 16, height: '100%', overflow: 'auto' }}>
            <div
              style={{
                background: 'var(--kw-surface)',
                border: '1px solid var(--kw-border)',
                borderRadius: 10,
                padding: 14,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: 10,
                }}
              >
                <div style={{ fontWeight: 700, fontSize: 13 }}>
                  Agent & Human Query Audit Log (Append-Only)
                </div>
                <button type="button" onClick={() => void refreshLogs()} className="kw-btn">
                  Refresh
                </button>
              </div>
              {logs.length === 0 ? (
                <div style={{ fontSize: 13, color: 'var(--kw-ink-muted)', padding: '16px 0' }}>
                  No queries logged yet. Run a Saved Query or invoke <code>sovereign_knowledge</code>{' '}
                  from an agent.
                </div>
              ) : (
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                  <thead>
                    <tr
                      style={{
                        textAlign: 'left',
                        borderBottom: '1px solid var(--kw-border-strong)',
                        color: 'var(--kw-ink-muted)',
                      }}
                    >
                      <th style={{ padding: '6px 8px' }}>Time</th>
                      <th style={{ padding: '6px 8px' }}>Actor</th>
                      <th style={{ padding: '6px 8px' }}>Query / Template</th>
                      <th style={{ padding: '6px 8px' }}>Outcome</th>
                      <th style={{ padding: '6px 8px' }}>Duration</th>
                    </tr>
                  </thead>
                  <tbody>
                    {logs.map((entry) => (
                      <tr key={entry.id} style={{ borderBottom: '1px solid var(--kw-border)' }}>
                        <td style={{ padding: '6px 8px', color: 'var(--kw-ink-muted)', whiteSpace: 'nowrap' }}>
                          {new Date(entry.timestamp).toLocaleTimeString()}
                        </td>
                        <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>
                          {entry.actor.kind}: {entry.actor.id}
                        </td>
                        <td
                          className="kw-wrap-anywhere"
                          style={{ padding: '6px 8px', fontFamily: 'ui-monospace, monospace', fontSize: 11 }}
                        >
                          {entry.savedQueryId ?? entry.sparql.slice(0, 70)}
                        </td>
                        <td style={{ padding: '6px 8px' }}>
                          {entry.status === 'ok'
                            ? `${entry.rowCount} rows`
                            : `ERR: ${entry.errorMessage}`}
                        </td>
                        <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>
                          {entry.durationMs} ms
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}

        {tab === 'timeline-sharing' && (
          <div style={{ padding: 16 }}>
            <div
              style={{
                background: 'var(--kw-surface)',
                border: '1px solid var(--kw-border)',
                borderRadius: 10,
                padding: 16,
              }}
            >
              <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 8 }}>
                Slice 2: Bi-Temporal & Cedar Grants
              </div>
              <ul style={{ fontSize: 13, color: 'var(--kw-ink-muted)', margin: 0, paddingLeft: 18 }}>
                <li>
                  <strong>Bi-Temporal Time Travel:</strong> Valid-time (<code>validFrom</code>/
                  <code>validTo</code>) + Transaction-time (<code>recordedAt</code>/
                  <code>supersededAt</code>) with an As-Of date slider and diff view.
                </li>
                <li>
                  <strong>Cedar Sharing & Grants:</strong> Owner kind (<code>Person</code>,{' '}
                  <code>Institution</code>, <code>Shared</code>, <code>Public</code>) and active
                  grant inspection for both humans and agents.
                </li>
              </ul>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
