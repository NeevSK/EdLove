import { useState } from 'react';
import { createBindingId, createShapeId, type Editor, Tldraw, toRichText } from 'tldraw';
import 'tldraw/tldraw.css';
import type { NeighborhoodGraph, OntologyLevel, OntologyNode } from '../core/index.js';

const LEVEL_COLUMNS: Array<{
  level: OntologyLevel;
  title: string;
  color: 'violet' | 'blue' | 'green' | 'orange' | 'grey';
}> = [
  { level: 'paradigm-laws', title: 'L0 · Paradigm & Laws', color: 'violet' },
  { level: 'core-entities', title: 'L1 · Persons, Bonds & Orgs', color: 'blue' },
  { level: 'flows-dynamics', title: 'L2 · Flows & Dynamics', color: 'green' },
  { level: 'engines-norms', title: 'L3 · Knowledge & Norms', color: 'orange' },
  { level: 'system-other', title: 'L4 · System & Other', color: 'grey' },
];

function humanizeLabel(raw: string): string {
  return raw
    .replace(/^(causal|exch|res|flow|law|time|ks|bond|role)-/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export interface SpatialWhiteboardProps {
  graph: NeighborhoodGraph | null;
  scopeLabel: string;
}

export function SpatialWhiteboard({ graph, scopeLabel }: SpatialWhiteboardProps) {
  const [editor, setEditor] = useState<Editor | null>(null);

  const handleImportGraph = () => {
    if (!editor || !graph || graph.nodes.length === 0) return;

    // Clear existing shapes so repeated drops stay clean and readable
    const existingIds = Array.from(editor.getCurrentPageShapeIds());
    if (existingIds.length > 0) {
      editor.deleteShapes(existingIds);
    }

    const nodes = graph.nodes.slice(0, 24);
    const byLevel = new Map<OntologyLevel, OntologyNode[]>();
    for (const col of LEVEL_COLUMNS) {
      byLevel.set(col.level, []);
    }
    for (const n of nodes) {
      const lvl = n.level ?? 'system-other';
      byLevel.get(lvl)?.push(n);
    }

    const CARD_W = 280;
    const CARD_H = 104;
    const COL_PITCH = 480;
    const ROW_PITCH = 190;

    const idMap = new Map<string, ReturnType<typeof createShapeId>>();
    const posMap = new Map<string, { x: number; y: number }>();
    const shapes: Parameters<Editor['createShapes']>[0] = [];
    const bindings: Parameters<Editor['createBindings']>[0] = [];

    let activeColIdx = 0;
    for (const col of LEVEL_COLUMNS) {
      const colNodes = byLevel.get(col.level) ?? [];
      if (colNodes.length === 0) continue;

      const x = activeColIdx * COL_PITCH + 80;

      // Column header label
      shapes.push({
        id: createShapeId(),
        type: 'geo',
        x,
        y: 20,
        props: {
          geo: 'rectangle',
          w: CARD_W,
          h: 48,
          color: col.color,
          fill: 'solid',
          richText: toRichText(col.title),
        },
      });

      colNodes.forEach((node, rowIdx) => {
        const y = 140 + rowIdx * ROW_PITCH;
        const shapeId = createShapeId();
        idMap.set(node.uri, shapeId);
        posMap.set(node.uri, { x, y });

        const title = humanizeLabel(node.label);
        const typeLabel = node.typeUris[0]?.split(/[#/]/).pop() ?? '';
        const text = typeLabel ? `${title}\n[${typeLabel}]` : title;

        shapes.push({
          id: shapeId,
          type: 'geo',
          x,
          y,
          props: {
            geo: 'rectangle',
            w: CARD_W,
            h: CARD_H,
            color: col.color,
            fill: 'semi',
            richText: toRichText(text),
          },
        });
      });

      activeColIdx += 1;
    }

    for (const edge of graph.edges) {
      const fromId = idMap.get(edge.sourceUri);
      const toId = idMap.get(edge.targetUri);
      const fromPos = posMap.get(edge.sourceUri);
      const toPos = posMap.get(edge.targetUri);
      if (!fromId || !toId || !fromPos || !toPos || fromId === toId) continue;

      const arrowId = createShapeId();
      shapes.push({
        id: arrowId,
        type: 'arrow',
        x: 0,
        y: 0,
        props: {
          start: { x: fromPos.x + CARD_W, y: fromPos.y + CARD_H / 2 },
          end: { x: toPos.x, y: toPos.y + CARD_H / 2 },
          richText: toRichText(edge.predicateLabel),
        },
      });

      bindings.push(
        {
          id: createBindingId(),
          type: 'arrow',
          fromId: arrowId,
          toId: fromId,
          props: {
            terminal: 'start',
            normalizedAnchor: { x: 0.5, y: 0.5 },
            isExact: false,
            isPrecise: false,
          },
        },
        {
          id: createBindingId(),
          type: 'arrow',
          fromId: arrowId,
          toId: toId,
          props: {
            terminal: 'end',
            normalizedAnchor: { x: 0.5, y: 0.5 },
            isExact: false,
            isPrecise: false,
          },
        },
      );
    }

    editor.createShapes(shapes);
    if (bindings.length > 0) {
      editor.createBindings(bindings);
    }
    editor.zoomToFit();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%' }}>
      <div
        style={{
          padding: '8px 16px',
          background: 'var(--kw-bg)',
          borderBottom: '1px solid var(--kw-border)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          fontSize: 12,
        }}
      >
        <span style={{ color: 'var(--kw-ink-muted)' }}>
          Spatial Whiteboard (<strong>{scopeLabel}</strong>) — organized by L0–L4 columns with
          bound connectors.
        </span>
        <button
          type="button"
          onClick={handleImportGraph}
          disabled={!editor || !graph || graph.nodes.length === 0}
          className="kw-btn kw-btn-active"
        >
          Layout Active Graph ({Math.min(graph?.nodes.length ?? 0, 24)} nodes)
        </button>
      </div>
      <div style={{ flex: 1, position: 'relative', minHeight: 0 }}>
        <Tldraw
          persistenceKey={`gurudevi-knowledge-wb-${scopeLabel}`}
          onMount={(mountedEditor) => setEditor(mountedEditor)}
        />
      </div>
    </div>
  );
}
