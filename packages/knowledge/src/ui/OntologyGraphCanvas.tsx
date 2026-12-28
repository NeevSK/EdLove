import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  useNodesState,
  type Edge,
  type Node,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { NeighborhoodGraph, OntologyLevel, OntologyNode } from '../core/index.js';
import {
  KnowledgeEntityNode,
  LEVEL_META,
  type KnowledgeFlowNode,
} from './KnowledgeEntityNode.js';
import { SwimlaneGroupNode, type SwimlaneFlowNode } from './SwimlaneGroupNode.js';
import './knowledge.css';

export { LEVEL_META };

const LEVEL_ORDER: OntologyLevel[] = [
  'paradigm-laws',
  'core-entities',
  'flows-dynamics',
  'engines-norms',
  'system-other',
];

const nodeTypes = {
  knowledgeEntity: KnowledgeEntityNode,
  swimlane: SwimlaneGroupNode,
};

type CanvasNode = KnowledgeFlowNode | SwimlaneFlowNode;

export interface OntologyGraphCanvasProps {
  graph: NeighborhoodGraph | null;
  activeLevels: Set<OntologyLevel>;
  selectedUri?: string;
  trail: string[];
  sidebarOpen?: boolean;
  classCount?: number;
  onToggleSidebar?: () => void;
  onToggleLevel: (level: OntologyLevel) => void;
  onResetLevels: () => void;
  onSelectNode: (uri: string) => void;
  onFocusNode: (uri: string) => void;
  onStepBack: () => void;
  onShowMacroMap: () => void;
  isFocusedMode: boolean;
}

function shortName(uri: string): string {
  const hashIdx = uri.lastIndexOf('#');
  const slashIdx = uri.lastIndexOf('/');
  const idx = Math.max(hashIdx, slashIdx);
  return idx >= 0 && idx < uri.length - 1 ? uri.slice(idx + 1) : uri;
}

export function OntologyGraphCanvas({
  graph,
  activeLevels,
  selectedUri,
  trail,
  sidebarOpen,
  classCount,
  onToggleSidebar,
  onToggleLevel,
  onResetLevels,
  onSelectNode,
  onFocusNode,
  onStepBack,
  onShowMacroMap,
  isFocusedMode,
}: OntologyGraphCanvasProps) {
  const [direction, setDirection] = useState<'dag-lr' | 'dag-tb'>('dag-lr');
  const [layoutVersion, setLayoutVersion] = useState(0);
  const [collapsedLanes, setCollapsedLanes] = useState<Set<OntologyLevel>>(() => new Set());

  const handleToggleCollapseLane = useCallback((lvl: OntologyLevel) => {
    setCollapsedLanes((prev) => {
      const next = new Set(prev);
      if (next.has(lvl)) {
        next.delete(lvl);
      } else {
        next.add(lvl);
      }
      return next;
    });
  }, []);

  // In Macro Map mode, progressively collapse large lanes (>6 items) on entry
  useEffect(() => {
    if (!isFocusedMode && graph) {
      const counts = new Map<OntologyLevel, number>();
      for (const n of graph.nodes) {
        const lvl = n.level ?? 'system-other';
        counts.set(lvl, (counts.get(lvl) ?? 0) + 1);
      }
      const autoCollapsed = new Set<OntologyLevel>();
      for (const [lvl, count] of counts.entries()) {
        if (count > 6) autoCollapsed.add(lvl);
      }
      setCollapsedLanes(autoCollapsed);
    } else {
      setCollapsedLanes(new Set());
    }
  }, [isFocusedMode, graph]);

  const { computedNodes, flowEdges, levelCounts, visibleEntityCount } = useMemo(() => {
    const counts: Record<OntologyLevel, number> = {
      'paradigm-laws': 0,
      'core-entities': 0,
      'flows-dynamics': 0,
      'engines-norms': 0,
      'system-other': 0,
    };

    const allNodes: OntologyNode[] = graph?.nodes ?? [];
    for (const n of allNodes) {
      counts[n.level ?? 'system-other'] += 1;
    }

    const filteredNodes = allNodes
      .filter((n) => activeLevels.has(n.level ?? 'system-other'))
      .slice(0, isFocusedMode ? 16 : 45);

    const buckets = new Map<OntologyLevel, OntologyNode[]>();
    for (const lvl of LEVEL_ORDER) buckets.set(lvl, []);
    for (const n of filteredNodes) {
      buckets.get(n.level ?? 'system-other')?.push(n);
    }

    const lanes: SwimlaneFlowNode[] = [];
    const entityNodes: KnowledgeFlowNode[] = [];
    const vertical = direction === 'dag-tb';
    const CARD_W = 260;
    const CARD_H = 118;
    const LANE_PAD_X = 20;
    const LANE_TOP = 64;
    const ITEM_GAP_Y = 148;
    const ITEM_GAP_X = 290;

    let cursorX = 24;
    let cursorY = 24;
    let visibleCount = 0;

    for (const lvl of LEVEL_ORDER) {
      const group = buckets.get(lvl) ?? [];
      if (group.length === 0) continue;

      const isCollapsed = collapsedLanes.has(lvl);
      const laneW = isCollapsed
        ? 300
        : vertical
          ? Math.max(320, group.length * ITEM_GAP_X + LANE_PAD_X * 2)
          : CARD_W + LANE_PAD_X * 2;
      const laneH = isCollapsed
        ? 110
        : vertical
          ? LANE_TOP + CARD_H + 28
          : LANE_TOP + group.length * ITEM_GAP_Y + 16;

      const laneX = vertical ? 24 : cursorX;
      const laneY = vertical ? cursorY : 24;

      lanes.push({
        id: `lane-${lvl}`,
        type: 'swimlane',
        position: { x: laneX, y: laneY },
        draggable: false,
        selectable: false,
        zIndex: -1,
        data: {
          level: lvl,
          count: group.length,
          collapsed: isCollapsed,
          width: laneW,
          height: laneH,
          onToggleCollapse: handleToggleCollapseLane,
        },
      });

      if (!isCollapsed) {
        group.forEach((n, idx) => {
          visibleCount += 1;
          const x = vertical
            ? laneX + LANE_PAD_X + idx * ITEM_GAP_X
            : laneX + LANE_PAD_X;
          const y = vertical
            ? laneY + LANE_TOP
            : laneY + LANE_TOP + idx * ITEM_GAP_Y;

          entityNodes.push({
            id: n.uri,
            type: 'knowledgeEntity',
            position: { x, y },
            zIndex: 1,
            data: {
              label: n.label,
              typeLabel: n.typeUris[0] ? shortName(n.typeUris[0]) : undefined,
              definition: n.definition,
              level: n.level ?? 'system-other',
              isSelected: n.uri === selectedUri,
              isAnchor: n.uri === graph?.centerUri,
              verticalHandles: vertical,
            },
          });
        });
      }

      if (vertical) {
        cursorY += laneH + 28;
      } else {
        cursorX += laneW + 44;
      }
    }

    const nodeIdSet = new Set(entityNodes.map((n) => n.id));
    const edges: Edge[] = (graph?.edges ?? [])
      .filter((e) => nodeIdSet.has(e.sourceUri) && nodeIdSet.has(e.targetUri))
      .map((e, idx) => ({
        id: `${e.sourceUri}-${e.predicateUri}-${e.targetUri}-${idx}`,
        source: e.sourceUri,
        target: e.targetUri,
        label: e.predicateLabel,
        type: 'smoothstep',
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: '#78716c',
          width: 16,
          height: 16,
        },
        style: {
          stroke: '#a8a29e',
          strokeWidth: 1.6,
        },
        labelStyle: {
          fill: '#1c1917',
          fontSize: 11,
          fontWeight: 600,
        },
        labelBgStyle: {
          fill: '#faf8f4',
          fillOpacity: 0.96,
          stroke: '#d6cfc2',
          strokeWidth: 1,
        },
        labelBgPadding: [6, 3] as [number, number],
        labelBgBorderRadius: 999,
      }));

    return {
      computedNodes: [...lanes, ...entityNodes] as CanvasNode[],
      flowEdges: edges,
      levelCounts: counts,
      visibleEntityCount: visibleCount,
    };
  }, [graph, activeLevels, selectedUri, isFocusedMode, direction, collapsedLanes, handleToggleCollapseLane]);

  const [nodes, setNodes, onNodesChange] = useNodesState<CanvasNode>(computedNodes);

  useEffect(() => {
    setNodes(computedNodes);
  }, [computedNodes, layoutVersion, setNodes]);

  const layoutSignature = `${graph?.centerUri ?? 'none'}-${direction}-${computedNodes.length}-${isFocusedMode}-${layoutVersion}`;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%' }}>
      {/* Dedicated Level Legend & Graph Controls Sub-bar */}
      <div
        style={{
          padding: '8px 16px',
          background: 'var(--kw-bg)',
          borderBottom: '1px solid var(--kw-border)',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          zIndex: 15,
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
          {onToggleSidebar && (
            <button
              type="button"
              onClick={onToggleSidebar}
              className={sidebarOpen ? 'kw-btn kw-btn-active' : 'kw-btn'}
            >
              Browse ({classCount ?? 0})
            </button>
          )}
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              color: 'var(--kw-ink-muted)',
              letterSpacing: '0.04em',
              marginRight: 2,
            }}
          >
            SWIMLANES
          </span>
          {(Object.keys(LEVEL_META) as OntologyLevel[]).map((lvl) => {
            const meta = LEVEL_META[lvl];
            const active = activeLevels.has(lvl);
            return (
              <button
                key={lvl}
                type="button"
                onClick={() => onToggleLevel(lvl)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '4px 10px',
                  borderRadius: 999,
                  border: `1px solid ${active ? meta.color : 'var(--kw-border-strong)'}`,
                  background: active ? meta.bg : '#ffffff',
                  color: active ? 'var(--kw-ink)' : '#a8a29e',
                  fontSize: 11,
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                  opacity: active ? 1 : 0.65,
                }}
              >
                <span
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    background: meta.color,
                    flexShrink: 0,
                  }}
                />
                <span>
                  {meta.code}: {meta.label} ({levelCounts[lvl]})
                </span>
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
          <span style={{ color: 'var(--kw-ink-muted)', marginRight: 4 }}>
            <strong>{visibleEntityCount}</strong> nodes · <strong>{flowEdges.length}</strong> edges
          </span>
          <button
            type="button"
            onClick={() => setLayoutVersion((v) => v + 1)}
            className="kw-btn"
            title="Restore automatic Swimlane layout"
          >
            Reset Layout
          </button>
          {trail.length > 1 && (
            <button type="button" onClick={onStepBack} className="kw-btn">
              ← Back ({trail.length - 1})
            </button>
          )}
          {isFocusedMode ? (
            <button type="button" onClick={onShowMacroMap} className="kw-btn">
              Macro Map
            </button>
          ) : (
            selectedUri && (
              <button
                type="button"
                onClick={() => onFocusNode(selectedUri)}
                className="kw-btn kw-btn-active"
              >
                Focus 1-Hop
              </button>
            )
          )}
          <button
            type="button"
            onClick={() => setDirection((d) => (d === 'dag-lr' ? 'dag-tb' : 'dag-lr'))}
            className="kw-btn"
          >
            {direction === 'dag-lr' ? 'Lanes: Columns' : 'Lanes: Rows'}
          </button>
        </div>
      </div>

      {/* Native @xyflow/react Swimlane Surface */}
      <div style={{ flex: 1, position: 'relative', minHeight: 0, background: '#faf8f4' }}>
        {nodes.length === 0 ? (
          <div
            style={{
              height: '100%',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 10,
              color: 'var(--kw-ink-muted)',
              fontSize: 13,
            }}
          >
            <span>No nodes match the active swimlane filters.</span>
            <button type="button" onClick={onResetLevels} className="kw-btn kw-btn-active">
              Reset Swimlane Filters
            </button>
          </div>
        ) : (
          <ReactFlow<CanvasNode>
            key={layoutSignature}
            nodes={nodes}
            edges={flowEdges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            nodesDraggable
            elementsSelectable
            panOnDrag
            fitView
            fitViewOptions={{ padding: 0.18, minZoom: 0.55, maxZoom: 1.0 }}
            minZoom={0.3}
            maxZoom={1.6}
            onNodeClick={(_evt, node: Node) => {
              if (node.type === 'knowledgeEntity') {
                onSelectNode(node.id);
              }
            }}
            proOptions={{ hideAttribution: true }}
          >
            <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} color="#d6cfc2" />
            <Controls />
            <MiniMap
              pannable
              zoomable
              nodeColor={(n) => {
                if (n.type === 'swimlane') return 'transparent';
                const lvl = (n.data as { level?: OntologyLevel } | undefined)?.level ?? 'system-other';
                return LEVEL_META[lvl].color;
              }}
            />
          </ReactFlow>
        )}
      </div>
    </div>
  );
}
