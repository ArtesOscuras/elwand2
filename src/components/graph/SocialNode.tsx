import { Handle, Position, type NodeProps } from 'reactflow';
import type { LucideIcon } from 'lucide-react';

export interface SocialEntityNodeData {
  kindLabel: string;
  name: string;
  subtitle: string;
  database: string;
  status: 'online' | 'offline' | 'owned' | 'unknown';
  origin?: boolean;
  onSelect?: () => void;
  onEdit?: () => void;
  icon?: LucideIcon;
}

export function SocialEntityNode({
  data,
  selected,
}: NodeProps<SocialEntityNodeData>) {
  const Icon = data.icon;
  return (
    <div
      className={`flow-node social-entity ${
        selected ? 'is-selected' : ''
      } ${data.origin ? 'is-origin' : ''}`}
      onClick={(event) => {
        event.stopPropagation();
        data.onSelect?.();
      }}
      onDoubleClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        data.onEdit?.();
      }}
    >
      <Handle type="target" position={Position.Left} />
      <div className="flow-node__kind">
        {data.kindLabel}
        {data.origin ? (
          <span className="social-entity__origin">origin</span>
        ) : null}
        <span
          style={{ marginLeft: 'auto', opacity: 0.65, textTransform: 'none' }}
          title={data.database}
        >
          {data.database}
        </span>
      </div>
      <div className="social-entity__body">
        {Icon ? (
          <div className="social-entity__icon-box">
            <Icon size={30} strokeWidth={1.4} />
          </div>
        ) : null}
        <div className="social-entity__text">
          <div className="flow-node__name">{data.name}</div>
          <div className="flow-node__sub">{data.subtitle}</div>
        </div>
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

export interface SocialAttributeNodeData {
  kindLabel: string;
  value: string;
  tone: string;
}

export function SocialAttributeNode({
  data,
  selected,
}: NodeProps<SocialAttributeNodeData>) {
  return (
    <div
      className={`social-attr social-attr--${data.tone} ${
        selected ? 'is-selected' : ''
      }`}
      title={data.value}
    >
      <Handle type="target" position={Position.Left} />
      <Handle type="source" position={Position.Right} />
      <span className="social-attr__kind">{data.kindLabel}</span>
      <span className="social-attr__value">{data.value}</span>
    </div>
  );
}
