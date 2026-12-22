import { FileCode2, Folder } from 'lucide-react';
import { Handle, Position, type NodeProps } from 'reactflow';
import { nativeDoubleAllowed, registerClick } from '../../lib/doubleClick';

export interface EndpointNodeData {
  label: string;
  fullPath: string;
  url: string;
  hasChildren: boolean;
  entityId?: string;
  selectionId?: string;
  hostName?: string;
  port?: string;
  protocol?: string;
  tombstone?: boolean;
  hot?: boolean;
  file?: boolean;
  onOpenFile?: () => void;
  onSelect?: () => void;
}

export function EndpointNode({ data, selected }: NodeProps<EndpointNodeData>) {
  const Icon = data.hasChildren ? Folder : FileCode2;
  return (
    <div
      className={`endpoint-node ${selected ? 'is-selected' : ''} ${
        data.tombstone ? 'is-tombstone' : ''
      } ${data.hot ? 'is-hot' : ''} ${data.file ? 'is-file' : ''}`}
      title={`${data.fullPath}\n${data.url}`}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.stopPropagation();
        if (data.file) {
          const double = registerClick(
            `endpoint:${data.url}`,
            () => data.onOpenFile?.(),
            event.clientX,
            event.clientY,
          );
          if (double) data.onOpenFile?.();
        }
      }}
      onClick={(event) => {
        event.stopPropagation();
        data.onSelect?.();
      }}
      onDoubleClick={(event) => {
        if (!data.file) return;
        event.preventDefault();
        event.stopPropagation();
        if (nativeDoubleAllowed(`endpoint:${data.url}`)) data.onOpenFile?.();
      }}
    >
      <Handle
        type="target"
        position={Position.Left}
        isConnectable={false}
        className="endpoint-node__handle"
      />
      <Icon size={11} className="endpoint-node__icon" />
      <span className="endpoint-node__label">{data.label}</span>
      <Handle
        type="source"
        position={Position.Right}
        isConnectable={false}
        className="endpoint-node__handle"
      />
    </div>
  );
}
