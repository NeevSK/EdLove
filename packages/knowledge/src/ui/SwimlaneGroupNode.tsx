import type { Node, NodeProps } from '@xyflow/react';
import type { OntologyLevel } from '../core/index.js';
import { LEVEL_META } from './KnowledgeEntityNode.js';

export interface SwimlaneNodeData extends Record<string, unknown> {
  level: OntologyLevel;
  count: number;
  collapsed: boolean;
  width: number;
  height: number;
  onToggleCollapse: (level: OntologyLevel) => void;
}

export type SwimlaneFlowNode = Node<SwimlaneNodeData, 'swimlane'>;

export function SwimlaneGroupNode({ data }: NodeProps<SwimlaneFlowNode>) {
  const meta = LEVEL_META[data.level];

  return (
    <div
      style={{
        width: data.width,
        height: data.height,
        background: `${meta.bg}b8`,
        border: `1.5px dashed ${meta.color}55`,
        borderRadius: 16,
        padding: 12,
        boxSizing: 'border-box',
        pointerEvents: 'none',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '6px 10px',
          background: '#ffffff',
          border: `1px solid ${meta.color}44`,
          borderRadius: 10,
          pointerEvents: 'auto',
          cursor: 'pointer',
        }}
        onClick={(e) => {
          e.stopPropagation();
          data.onToggleCollapse(data.level);
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span
            style={{
              width: 9,
              height: 9,
              borderRadius: '50%',
              background: meta.color,
              flexShrink: 0,
            }}
          />
          <span style={{ fontSize: 12, fontWeight: 700, color: '#1c1917' }}>
            {meta.code} · {meta.label}
          </span>
          <span
            style={{
              fontSize: 11,
              fontWeight: 600,
              color: meta.color,
              background: meta.bg,
              padding: '1px 7px',
              borderRadius: 999,
            }}
          >
            {data.count}
          </span>
        </div>
        <span style={{ fontSize: 11, fontWeight: 600, color: '#57534e', whiteSpace: 'nowrap', flexShrink: 0 }}>
          {data.collapsed ? 'Expand ▾' : 'Collapse ▴'}
        </span>
      </div>
      {data.collapsed && (
        <div
          style={{
            marginTop: 14,
            fontSize: 12,
            color: '#57534e',
            textAlign: 'center',
            pointerEvents: 'auto',
            cursor: 'pointer',
          }}
          onClick={(e) => {
            e.stopPropagation();
            data.onToggleCollapse(data.level);
          }}
        >
          {data.count} encapsulated items — click to expand
        </div>
      )}
    </div>
  );
}
