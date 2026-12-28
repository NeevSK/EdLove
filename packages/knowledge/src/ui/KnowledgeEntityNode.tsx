import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import type { OntologyLevel } from '../core/index.js';

export const LEVEL_META: Record<
  OntologyLevel,
  { code: string; label: string; color: string; bg: string }
> = {
  'paradigm-laws': {
    code: 'L0',
    label: 'Paradigm & Laws',
    color: '#6d28d9',
    bg: '#f5f3ff',
  },
  'core-entities': {
    code: 'L1',
    label: 'Persons, Bonds & Orgs',
    color: '#0369a1',
    bg: '#f0f9ff',
  },
  'flows-dynamics': {
    code: 'L2',
    label: 'Flows & Dynamics',
    color: '#047857',
    bg: '#ecfdf5',
  },
  'engines-norms': {
    code: 'L3',
    label: 'Knowledge & Norms',
    color: '#b45309',
    bg: '#fffbeb',
  },
  'system-other': {
    code: 'L4',
    label: 'System & Other',
    color: '#57534e',
    bg: '#f5f5f4',
  },
};

export interface KnowledgeEntityNodeData extends Record<string, unknown> {
  label: string;
  typeLabel?: string;
  definition?: string;
  level: OntologyLevel;
  isSelected: boolean;
  isAnchor: boolean;
  verticalHandles: boolean;
}

export type KnowledgeFlowNode = Node<KnowledgeEntityNodeData, 'knowledgeEntity'>;

export function humanizeLabel(raw: string): string {
  return raw
    .replace(/^(causal|exch|res|flow|law|time|ks|bond|role|norm|goal|org|map|ctx)-/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function KnowledgeEntityNode({ data }: NodeProps<KnowledgeFlowNode>) {
  const meta = LEVEL_META[data.level];
  const title = humanizeLabel(data.label);
  const summary = data.definition
    ? data.definition.length > 92
      ? `${data.definition.slice(0, 92)}…`
      : data.definition
    : undefined;

  return (
    <div
      style={{
        width: 260,
        background: '#ffffff',
        borderTop: data.isSelected ? `2px solid ${meta.color}` : '1px solid #d6cfc2',
        borderRight: data.isSelected ? `2px solid ${meta.color}` : '1px solid #d6cfc2',
        borderBottom: data.isSelected ? `2px solid ${meta.color}` : '1px solid #d6cfc2',
        borderLeft: `5px solid ${meta.color}`,
        borderRadius: 12,
        padding: '10px 12px',
        boxShadow: data.isSelected
          ? '0 8px 24px rgba(28, 25, 23, 0.16)'
          : '0 3px 10px rgba(28, 25, 23, 0.07)',
        color: '#1c1917',
        fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
        cursor: 'pointer',
      }}
    >
      <Handle
        type="target"
        position={data.verticalHandles ? Position.Top : Position.Left}
        style={{
          background: meta.color,
          border: '2px solid #ffffff',
          width: 9,
          height: 9,
        }}
      />

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
          marginBottom: 6,
        }}
      >
        <span
          style={{
            fontSize: 10,
            fontWeight: 700,
            padding: '2px 7px',
            borderRadius: 999,
            background: meta.bg,
            color: meta.color,
            whiteSpace: 'nowrap',
          }}
        >
          {meta.code} · {meta.label.replace(',', '').split(' ')[0]}
        </span>
        {data.typeLabel && (
          <span
            style={{
              fontSize: 10,
              color: '#57534e',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {data.typeLabel}
          </span>
        )}
      </div>

      <div
        title={data.label}
        style={{
          fontSize: 13,
          fontWeight: 700,
          lineHeight: 1.3,
          color: '#1c1917',
          overflowWrap: 'anywhere',
        }}
      >
        {title}
      </div>

      {summary && (
        <div
          style={{
            marginTop: 5,
            fontSize: 11,
            lineHeight: 1.4,
            color: '#57534e',
            overflowWrap: 'anywhere',
          }}
        >
          {summary}
        </div>
      )}

      <Handle
        type="source"
        position={data.verticalHandles ? Position.Bottom : Position.Right}
        style={{
          background: meta.color,
          border: '2px solid #ffffff',
          width: 9,
          height: 9,
        }}
      />
    </div>
  );
}
