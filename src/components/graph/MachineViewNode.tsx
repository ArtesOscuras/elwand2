import { ChevronRight, Globe2 } from 'lucide-react';
import { Handle, Position, type NodeProps } from 'reactflow';
import { StatusDot } from '../ui/primitives';
import { nativeDoubleAllowed, registerClick } from '../../lib/doubleClick';
import type { EntityStatus } from '../../types';

export interface MachineHostView {
  id: string;
  name: string;
  rootName: string;
  rootId: string;
  handleId: string;
  endpointCount: number;
  endpointsExpanded: boolean;
  selected: boolean;
}

export interface MachineServiceView {
  key: string;
  portLabel: string;
  label: string;
  hosts: MachineHostView[];
}

export interface MachineViewData {
  ip: string;
  label: string;
  status: EntityStatus;
  displayId?: string;
  services: MachineServiceView[];
  expanded: boolean;
  expandedServices: string[];
  readOnly?: boolean;
  onToggle: () => void;
  onToggleService: (key: string) => void;
  onSelectHost: (id: string) => void;
  onToggleEndpoints: (id: string) => void;
  onSelect?: () => void;
}

function ServiceBox({
  service,
  expanded,
  onToggle,
  onSelectHost,
  onToggleEndpoints,
}: {
  service: MachineServiceView;
  expanded: boolean;
  onToggle: () => void;
  onSelectHost: (id: string) => void;
  onToggleEndpoints: (id: string) => void;
  onSelect?: () => void;
}) {
  return (
    <div
      className={`machine-service ${expanded ? 'is-open' : ''}`}
      data-service-key={service.key}
    >
      <div
        className="machine-service__head"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.stopPropagation();
          if (
            registerClick(
              `service:${service.key}`,
              onToggle,
              event.clientX,
              event.clientY,
            )
          ) {
            onToggle();
          }
        }}
        onDoubleClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (nativeDoubleAllowed(`service:${service.key}`)) onToggle();
        }}
      >
        <span className="machine-service__port">{service.portLabel}</span>
        <span className="machine-service__label">{service.label}</span>
        <span className="machine-service__count">{service.hosts.length}</span>
      </div>
      {expanded ? (
        <div className="machine-service__hosts">
          {service.hosts.map((host) => (
            <div
              role="button"
              tabIndex={0}
              key={host.handleId}
              className={`machine-host ${host.selected ? 'is-selected' : ''}`}
              data-host-id={host.id}
              title={host.rootName ? `${host.name} · ${host.rootName}` : host.name}
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                event.stopPropagation();
                const double = registerClick(
                  `host:${host.id}`,
                  () => onToggleEndpoints(host.id),
                  event.clientX,
                  event.clientY,
                );
                if (double) onToggleEndpoints(host.id);
              }}
              onClick={(event) => {
                event.stopPropagation();
                onSelectHost(host.id);
              }}
              onDoubleClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                if (nativeDoubleAllowed(`host:${host.id}`)) {
                  onToggleEndpoints(host.id);
                }
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                event.stopPropagation();
                onSelectHost(host.id);
              }}
            >
              <Handle
                id={host.handleId}
                type="target"
                position={Position.Left}
                isConnectable={false}
                className="machine-host__handle"
              />
              <Handle
                id={`${host.handleId}::out`}
                type="source"
                position={Position.Right}
                isConnectable={false}
                className="machine-host__handle"
              />
              <Globe2 size={10} />
              <span className="machine-host__name">{host.name}</span>
              {host.name === '[self]' ? (
                <span className="machine-host__root">{host.rootName}</span>
              ) : null}
              {host.endpointCount > 0 ? (
                <span
                  className={`machine-host__endpoints ${
                    host.endpointsExpanded ? 'is-open' : ''
                  }`}
                  title="Double-click to show endpoints and web paths"
                >
                  {host.endpointCount}
                  <ChevronRight size={10} />
                </span>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function MachineViewNode({ data, selected }: NodeProps<MachineViewData>) {
  const hostCount = data.services.reduce(
    (total, service) => total + service.hosts.length,
    0,
  );
  return (
    <div
      className={`machine-view ${selected ? 'is-selected' : ''} ${
        data.readOnly ? 'is-readonly' : ''
      }`}
      onPointerDown={(event) => {
        if (event.button !== 0 || data.readOnly) return;
        event.stopPropagation();
        if (
          registerClick(
            `machine:${data.ip}`,
            data.onToggle,
            event.clientX,
            event.clientY,
          )
        ) {
          data.onToggle();
        }
      }}
      onClick={(event) => {
        event.stopPropagation();
        data.onSelect?.();
      }}
      onDoubleClick={(event) => {
        if (data.readOnly) return;
        event.preventDefault();
        event.stopPropagation();
        if (nativeDoubleAllowed(`machine:${data.ip}`)) data.onToggle();
      }}
    >
      <Handle
        id="machine"
        type="target"
        position={Position.Left}
        isConnectable={false}
      />
      <div className="machine-view__head">
        <div className="machine-view__kind">
          <StatusDot status={data.status} />
          machine
          {data.displayId ? (
            <span
              style={{
                marginLeft: 'auto',
                opacity: 0.65,
                textTransform: 'none',
              }}
              title={data.displayId}
            >
              {data.displayId}
            </span>
          ) : null}
        </div>
        <div className="machine-view__ip">{data.ip}</div>
        <span className="machine-view__meta">
          {data.services.length} services · {hostCount} hosts
        </span>
      </div>
      {data.expanded ? (
        <div className="machine-view__services">
          {data.services.map((service) => (
            <ServiceBox
              key={service.key}
              service={service}
              expanded={data.expandedServices.includes(service.key)}
              onToggle={() => data.onToggleService(service.key)}
              onSelectHost={data.onSelectHost}
              onToggleEndpoints={data.onToggleEndpoints}
            />
          ))}
        </div>
      ) : data.readOnly ? null : (
        <div className="machine-view__collapsed">
          Double-click to show services
        </div>
      )}
    </div>
  );
}
