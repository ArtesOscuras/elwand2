import { useEffect, useMemo, useRef, useState } from 'react';
import ReactFlow, {
  Background,
  BackgroundVariant,
  Handle,
  MiniMap,
  Position,
  type Edge,
  type Node,
  type NodeProps,
  type ReactFlowInstance,
  type Viewport,
} from 'reactflow';
import 'reactflow/dist/style.css';
import { usePointerMask } from '../lib/pointerMask';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Globe2,
  Maximize2,
  Monitor,
  RotateCcw,
} from 'lucide-react';
import type {
  Entity,
  EntityKind,
  GraphFocusTarget,
  SchemeId,
} from '../types';
import { KIND_LABEL, KIND_ORDER } from '../lib/entityMeta';
import { loadTrafficStatuses } from '../api/traffic';
import { matchesByteRange, parseByteRange } from '../lib/graphFilter';
import { StatusDot } from '../components/ui/primitives';
import {
  MachineViewNode,
  type MachineHostView,
  type MachineServiceView,
} from '../components/graph/MachineViewNode';
import {
  EndpointNode,
  type EndpointNodeData,
} from '../components/graph/EndpointNode';
import { FileViewer } from '../components/graph/FileViewer';
import {
  nativeDoubleAllowed,
  registerClick,
  runOrphanDouble,
} from '../lib/doubleClick';

const POSITIONS: Record<string, { x: number; y: number }> = {
  // Domains and subdomains
  d1: { x: 300, y: 0 },
  d6: { x: 760, y: 0 },
  d9: { x: 1220, y: 0 },
  d2: { x: 100, y: 130 },
  d3: { x: 300, y: 130 },
  d4: { x: 500, y: 130 },
  d5: { x: 700, y: 130 },
  d7: { x: 900, y: 130 },
  d8: { x: 1100, y: 130 },
  d10: { x: 1300, y: 130 },

  // Machines
  m1: { x: 100, y: 290 },
  m2: { x: 300, y: 290 },
  m3: { x: 500, y: 290 },
  m4: { x: 700, y: 290 },
  m5: { x: 900, y: 290 },
  m6: { x: 100, y: 430 },
  m7: { x: 300, y: 430 },
  m8: { x: 500, y: 430 },
  m9: { x: 700, y: 430 },
  m10: { x: 900, y: 430 },

  // Services
  s2: { x: 40, y: 590 },
  s10: { x: 180, y: 590 },
  s3: { x: 320, y: 590 },
  s5: { x: 460, y: 590 },
  s1: { x: 600, y: 590 },
  s4: { x: 740, y: 590 },
  s6: { x: 880, y: 590 },
  s7: { x: 40, y: 730 },
  s8: { x: 180, y: 730 },
  s9: { x: 320, y: 730 },
  s11: { x: 460, y: 730 },
  s12: { x: 600, y: 730 },
  s13: { x: 740, y: 730 },
  s14: { x: 880, y: 730 },

  // Identities
  per1: { x: 1080, y: 130 },
  per2: { x: 1220, y: 130 },
  u1: { x: 1080, y: 290 },
  u2: { x: 1220, y: 290 },
  u3: { x: 1360, y: 290 },
  u4: { x: 1080, y: 430 },
  u5: { x: 1220, y: 430 },

  // Access / credentials
  c1: { x: 1080, y: 590 },
  c2: { x: 1220, y: 590 },
  c3: { x: 1360, y: 590 },
  c4: { x: 1080, y: 730 },
  sh1: { x: 1520, y: 590 },
  sh2: { x: 1660, y: 590 },
  sh3: { x: 1520, y: 730 },

  // Cracking
  h1: { x: 1220, y: 730 },
  h2: { x: 1360, y: 730 },
  h3: { x: 1500, y: 730 },
  dict1: { x: 1080, y: 870 },
  dict2: { x: 1220, y: 870 },
  dict3: { x: 1360, y: 870 },
  rule1: { x: 1080, y: 1010 },
  rule2: { x: 1220, y: 1010 },
  rule3: { x: 1360, y: 1010 },
  hs1: { x: 1520, y: 870 },
  hs2: { x: 1660, y: 870 },

  // Artifacts
  poc1: { x: 1080, y: 1150 },
  poc2: { x: 1220, y: 1150 },
  r1: { x: 1380, y: 1150 },
  r2: { x: 1520, y: 1150 },
  r3: { x: 1660, y: 1150 },
  r4: { x: 1800, y: 1150 },
};

const DEFAULT_KINDS: EntityKind[] = [
  'machine',
  'domain',
  'subdomain',
  'service',
  'credential',
  'user',
  'hash',
];

const GRAPH_STATE_KEY = (sessionId: string) =>
  `nice-elwand-graph-v2:${sessionId}`;

const PANEL_MIN_WIDTH = 170;
const PANEL_MAX_WIDTH = 380;
const PANEL_DEFAULT_WIDTH = 196;

function clampPanelWidth(value: number): number {
  return Math.max(PANEL_MIN_WIDTH, Math.min(PANEL_MAX_WIDTH, Math.round(value)));
}

function sameIdSet(left: Set<string>, right: Set<string>): boolean {
  return left.size === right.size && [...right].every((id) => left.has(id));
}

type GraphFocus = { kind: 'domain' | 'machine'; id: string } | null;

interface FocusedRouteState {
  rootId: string | null;
  subdomainId: string | null;
  machineId: string | null;
  serviceKeys: string[];
}

interface StoredGraphState {
  visibleKinds?: EntityKind[];
  /** Legacy single selection, migrated to selectedRoots. */
  focus?: GraphFocus;
  selectedRoots?: string[];
  selectedSubdomains?: string[];
  selectedMachines?: string[];
  expandedRoots?: string[];
  expandedMachines?: string[];
  expandedServices?: string[];
  expandedHosts?: string[];
  domainsOpen?: boolean;
  machinesOpen?: boolean;
  viewport?: Viewport;
  panelWidth?: number;
  focusedRoute?: FocusedRouteState | null;
  selectedEndpoint?: { nodeId: string; entityId: string } | null;
}

function loadGraphState(storageKey: string): StoredGraphState {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as StoredGraphState;
    if (!parsed || typeof parsed !== 'object') return {};
    const kinds = Array.isArray(parsed.visibleKinds)
      ? parsed.visibleKinds.filter((kind): kind is EntityKind =>
          KIND_ORDER.includes(kind),
        )
      : undefined;
    return { ...parsed, visibleKinds: kinds };
  } catch {
    return {};
  }
}

function saveGraphState(storageKey: string, state: StoredGraphState): void {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(state));
  } catch {
    // ignore unavailable storage
  }
}

type EntityNodeData = {
  entity: Entity;
  kindLabel: string;
  displayId: string;
  subtitle: string;
  onDoubleClick?: () => void;
  onSelect?: () => void;
};

interface MachineHostRef {
  id: string;
  name: string;
  rootName: string;
  rootId: string;
  handleId: string;
  endpointCount: number;
  endpointsExpanded: boolean;
}

interface MachineServiceAcc {
  key: string;
  portLabel: string;
  label: string;
  portNumber: number;
  hosts: Map<string, MachineHostRef>;
}

interface MachineGroupAcc {
  ip: string;
  label: string;
  status: Entity['status'];
  roots: Set<string>;
  services: Map<string, MachineServiceAcc>;
  hostIds: Set<string>;
}

interface EndpointTreeNode {
  id: string;
  hostId: string;
  path: string;
  label: string;
  url: string;
  depth: number;
  entityId?: string;
  tombstone: boolean;
  hot: boolean;
  children: EndpointTreeNode[];
}

interface EndpointTree {
  hostId: string;
  hostName: string;
  port: string;
  protocol: string;
  rootNode: EndpointTreeNode;
}

interface PathTrieNode {
  path: string;
  depth: number;
  entity?: Entity;
  children: Map<string, PathTrieNode>;
}

function entityProp(entity: Entity, label: string): string {
  const value = entity.props.find((prop) => prop.label === label)?.value ?? '';
  return value === '—' ? '' : value;
}

function entityHot(entity?: Entity): boolean {
  if (!entity) return false;
  const value = entityProp(entity, 'Hot').trim().toLowerCase();
  return value === 'true' || value === '1' || value === 'yes' || value === 'on';
}

function realEntityId(entity: Entity): string {
  if (entity.kind === 'domain' || entity.kind === 'subdomain') {
    return entity.name;
  }
  if (entity.kind === 'machine') {
    const id = entityProp(entity, 'Machine ID');
    return id ? `#${id}` : entity.name;
  }
  if (entity.kind === 'service') {
    return entityProp(entity, 'Port') || entity.name;
  }
  if (entity.kind === 'directory') {
    return entityProp(entity, 'Path') || entity.name;
  }
  if (entity.kind === 'credential') {
    const id = entityProp(entity, 'Credential ID');
    return id ? `#${id}` : entity.name;
  }
  return entity.id;
}

function databaseFileForEntity(entity: Entity, entities: Entity[]): string {
  if (entity.kind === 'domain') {
    return `dom_${entity.name.toLowerCase()}.dbs`;
  }
  if (entity.kind === 'subdomain') {
    let parentId = entity.parentId;
    while (parentId) {
      const parent = entities.find((item) => item.id === parentId);
      if (!parent) break;
      if (parent.kind === 'domain') {
        return `dom_${parent.name.toLowerCase()}.dbs`;
      }
      parentId = parent.parentId;
    }
    return `dom_${entity.name.toLowerCase()}.dbs`;
  }
  if (entity.kind === 'machine') {
    const id = entityProp(entity, 'Machine ID');
    return id ? `machine_${id}.dbs` : 'machines.dbs';
  }
  return realEntityId(entity);
}

function looksLikeFile(path: string): boolean {
  const name = path.split('/').filter(Boolean).pop() ?? '';
  return /\.[a-z0-9]{1,12}$/i.test(name);
}

function estimateNodeSize(entity: Entity, entities: Entity[]) {
  const kindLabel =
    entity.kind === 'domain' ? 'root domain' : KIND_LABEL[entity.kind].toLowerCase();
  const displayId = databaseFileForEntity(entity, entities);
  const width = Math.max(
    entity.name.length * 6.4,
    entity.subtitle.length * 5.1,
    kindLabel.length * 5 + displayId.length * 4.4 + 34,
  );
  return {
    width: Math.max(150, Math.min(420, Math.round(width + 24))),
    height: 78,
  };
}

function EntityNode({ data, selected }: NodeProps<EntityNodeData>) {
  const { entity, kindLabel, displayId, subtitle } = data;

  return (
    <div
      className={`flow-node ${selected ? 'is-selected' : ''} ${
        entity.status === 'owned' ? 'is-owned' : ''
      }`}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.stopPropagation();
        if (
          registerClick(
            `root:${entity.id}`,
            () => data.onDoubleClick?.(),
            event.clientX,
            event.clientY,
          )
        ) {
          data.onDoubleClick?.();
        }
      }}
      onClick={(event) => {
        event.stopPropagation();
        data.onSelect?.();
      }}
      onDoubleClick={(event) => {
        if (!data.onDoubleClick) return;
        event.preventDefault();
        event.stopPropagation();
        if (nativeDoubleAllowed(`root:${entity.id}`)) data.onDoubleClick();
      }}
    >
      <Handle type="target" position={Position.Left} />
      <div className="flow-node__kind">
        <StatusDot status={entity.status} />
        {kindLabel}
        <span
          style={{ marginLeft: 'auto', opacity: 0.65, textTransform: 'none' }}
          title={displayId}
        >
          {displayId}
        </span>
      </div>
      <div className="flow-node__name">{entity.name}</div>
      <div className="flow-node__sub">{subtitle}</div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

const nodeTypes = {
  entity: EntityNode,
  'machine-view': MachineViewNode,
  endpoint: EndpointNode,
};

export function GraphWorkspace({
  entities,
  selectedId,
  onSelect,
  scheme,
  sessionId,
  onInteractionChange,
  focusRequest,
  onFocusConsumed,
  tombstones,
  showTombstones,
  hiddenStatusCodes,
  hiddenSizeRange,
  readOnly = false,
  embedded = false,
  autoFocusEnabled = true,
  persistStateKey,
}: {
  entities: Entity[];
  selectedId: string | null;
  onSelect: (id: string, entity?: Entity) => void;
  scheme: SchemeId;
  sessionId: string;
  onInteractionChange?: (active: boolean) => void;
  focusRequest?: GraphFocusTarget | null;
  onFocusConsumed?: () => void;
  tombstones?: Set<string>;
  showTombstones?: boolean;
  hiddenStatusCodes?: number[];
  hiddenSizeRange?: string;
  readOnly?: boolean;
  embedded?: boolean;
  autoFocusEnabled?: boolean;
  persistStateKey?: string;
}) {
  const storageKey = persistStateKey ?? GRAPH_STATE_KEY(sessionId);
  const usesPersistence = !readOnly || Boolean(persistStateKey);
  const [stored] = useState<StoredGraphState>(() =>
    usesPersistence ? loadGraphState(storageKey) : {},
  );
  const autoShowAll = readOnly || embedded;
  const interactive = !readOnly;
  const restoreStoredViewport = !autoShowAll && Boolean(stored.viewport);
  const [visibleKinds, setVisibleKinds] = useState<Set<EntityKind>>(
    () => new Set(stored.visibleKinds ?? DEFAULT_KINDS),
  );
  const [instance, setInstance] = useState<ReactFlowInstance | null>(null);
  const [domainsOpen, setDomainsOpen] = useState(stored.domainsOpen ?? false);
  const [machinesOpen, setMachinesOpen] = useState(stored.machinesOpen ?? false);
  const [panelWidth, setPanelWidth] = useState(
    clampPanelWidth(stored.panelWidth ?? PANEL_DEFAULT_WIDTH),
  );
  const [selectedRoots, setSelectedRoots] = useState<Set<string>>(
    () => new Set(stored.selectedRoots ?? []),
  );
  const [selectedSubdomains, setSelectedSubdomains] = useState<Set<string>>(
    () => new Set(stored.selectedSubdomains ?? []),
  );
  const [selectedMachines, setSelectedMachines] = useState<Set<string>>(
    () => new Set(stored.selectedMachines ?? []),
  );
  const [expandedRoots, setExpandedRoots] = useState<Set<string>>(
    () => new Set(stored.expandedRoots ?? []),
  );
  const [expandedMachines, setExpandedMachines] = useState<Set<string>>(
    () => new Set(stored.expandedMachines ?? []),
  );
  const [expandedServices, setExpandedServices] = useState<Set<string>>(
    () => new Set(stored.expandedServices ?? []),
  );
  const [expandedHosts, setExpandedHosts] = useState<Set<string>>(
    () => new Set(stored.expandedHosts ?? []),
  );
  const [selectedEndpoint, setSelectedEndpoint] = useState<{
    nodeId: string;
    entityId: string;
  } | null>(() => stored.selectedEndpoint ?? null);
  const [focusedRoute, setFocusedRoute] = useState<FocusedRouteState | null>(
    () => stored.focusedRoute ?? null,
  );
  const focusedRouteActive =
    autoShowAll && autoFocusEnabled ? focusedRoute : null;
  const skipInitialReadOnlyFitRef = useRef(Boolean(autoShowAll && restoreStoredViewport));
  const [fileViewer, setFileViewer] = useState<{
    host: string;
    path: string;
    url: string;
  } | null>(null);
  const resizeRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const [viewport, setViewport] = useState<Viewport | null>(() =>
    autoShowAll ? null : stored.viewport ?? null,
  );
  const [nodeSizes, setNodeSizes] = useState<
    Record<string, { width: number; height: number }>
  >({});
  const [trafficByPath, setTrafficByPath] = useState<
    Map<string, { status: number | null; respLen: number | null }>
  >(() => new Map());
  const hiddenStatusSet = useMemo(
    () => new Set(hiddenStatusCodes ?? [404]),
    [hiddenStatusCodes],
  );
  const hiddenByteRange = useMemo(
    () => parseByteRange(hiddenSizeRange),
    [hiddenSizeRange],
  );

  useEffect(() => {
    let cancelled = false;
    const loadStatuses = () => {
      void loadTrafficStatuses(sessionId)
        .then((items) => {
          if (cancelled) return;
          const next = new Map<
            string,
            { status: number | null; respLen: number | null }
          >();
          items.forEach((item) => {
            if (item.status == null && item.resp_len == null) return;
            const rawPath = String(item.path || '/')
              .split('?')[0]
              .split('#')[0]
              .trim();
            const withLeading = rawPath.startsWith('/')
              ? rawPath
              : `/${rawPath}`;
            const normalized =
              withLeading.replace(/\/+/g, '/').replace(/\/+$/, '') || '/';
            next.set(
              `${String(item.host || '').toLowerCase()}|${normalized}`,
              {
                status: item.status,
                respLen:
                  typeof item.resp_len === 'number' ? item.resp_len : null,
              },
            );
          });
          setTrafficByPath(next);
        })
        .catch(() => {
          // Status filtering is best-effort; keep the graph usable.
        });
    };
    loadStatuses();
    const timer = window.setInterval(loadStatuses, 15000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [sessionId]);

  useEffect(() => {
    if (!usesPersistence) return;
    saveGraphState(storageKey, {
      visibleKinds: [...visibleKinds],
      selectedRoots: [...selectedRoots],
      selectedSubdomains: [...selectedSubdomains],
      selectedMachines: [...selectedMachines],
      expandedRoots: [...expandedRoots],
      expandedMachines: [...expandedMachines],
      expandedServices: [...expandedServices],
      expandedHosts: [...expandedHosts],
      domainsOpen,
      machinesOpen,
      viewport: autoShowAll ? undefined : viewport ?? undefined,
      panelWidth,
      focusedRoute,
      selectedEndpoint,
    });
  }, [
    usesPersistence,
    autoShowAll,
    storageKey,
    visibleKinds,
    selectedRoots,
    selectedSubdomains,
    selectedMachines,
    expandedRoots,
    expandedMachines,
    expandedServices,
    expandedHosts,
    domainsOpen,
    machinesOpen,
    viewport,
    panelWidth,
    focusedRoute,
    selectedEndpoint,
  ]);

  useEffect(() => {
    if (!interactive || !selectedEndpoint) return;
    if (selectedEndpoint.entityId !== selectedId) {
      setSelectedEndpoint(null);
    }
  }, [interactive, selectedId, selectedEndpoint]);

  useEffect(() => {
    const move = (event: PointerEvent) => {
      if (!resizeRef.current) return;
      setPanelWidth(
        clampPanelWidth(
          resizeRef.current.startWidth + (event.clientX - resizeRef.current.startX),
        ),
      );
    };
    const up = () => {
      if (!resizeRef.current) return;
      resizeRef.current = null;
      document.body.style.cursor = '';
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, []);

  const hiddenRootIds = useMemo(() => {
    const subdomainNames = new Set(
      entities
        .filter((entity) => entity.kind === 'subdomain')
        .map((entity) => entity.name.toLowerCase()),
    );
    return new Set(
      entities
        .filter(
          (entity) =>
            entity.kind === 'domain' &&
            subdomainNames.has(entity.name.toLowerCase()),
        )
        .map((entity) => entity.id),
    );
  }, [entities]);

  useEffect(() => {
    const entityById = new Map(entities.map((entity) => [entity.id, entity]));
    const rootIdOf = (entity: Entity): string => {
      let current: Entity | undefined = entity;
      const seen = new Set<string>();
      while (current && !seen.has(current.id)) {
        seen.add(current.id);
        if (current.kind === 'domain') return current.id;
        current = current.parentId
          ? entityById.get(current.parentId)
          : undefined;
      }
      return '';
    };
    const validDomains = new Set(
      entities
        .filter(
          (entity) =>
            entity.kind === 'domain' && !hiddenRootIds.has(entity.id),
        )
        .map((entity) => entity.id),
    );
    const validSubdomains = new Set(
      entities
        .filter(
          (entity) =>
            entity.kind === 'subdomain' &&
            !hiddenRootIds.has(rootIdOf(entity)),
        )
        .map((entity) => entity.id),
    );
    const validMachines = new Set(
      entities.filter((entity) => entity.kind === 'machine').map((entity) => entity.id),
    );
    if (autoShowAll) {
      if (focusedRouteActive || (embedded && autoFocusEnabled)) {
        const nextRoots = new Set<string>();
        if (
          focusedRouteActive?.rootId &&
          validDomains.has(focusedRouteActive.rootId)
        ) {
          nextRoots.add(focusedRouteActive.rootId);
        }
        const nextSubdomains = new Set<string>();
        if (
          focusedRouteActive?.subdomainId &&
          validSubdomains.has(focusedRouteActive.subdomainId)
        ) {
          nextSubdomains.add(focusedRouteActive.subdomainId);
        }
        const nextMachines = new Set<string>();
        if (
          focusedRouteActive?.machineId &&
          validMachines.has(focusedRouteActive.machineId)
        ) {
          nextMachines.add(focusedRouteActive.machineId);
        }
        setSelectedRoots((previous) =>
          sameIdSet(previous, nextRoots) ? previous : nextRoots,
        );
        setSelectedSubdomains((previous) =>
          sameIdSet(previous, nextSubdomains) ? previous : nextSubdomains,
        );
        setSelectedMachines((previous) =>
          sameIdSet(previous, nextMachines) ? previous : nextMachines,
        );
        return;
      }
      setSelectedRoots((previous) =>
        sameIdSet(previous, validDomains) ? previous : new Set(validDomains),
      );
      setSelectedSubdomains((previous) =>
        sameIdSet(previous, validSubdomains) ? previous : new Set(validSubdomains),
      );
      setSelectedMachines((previous) =>
        sameIdSet(previous, validMachines) ? previous : new Set(validMachines),
      );
      return;
    }
    setSelectedRoots((previous) => {
      const next = new Set([...previous].filter((id) => validDomains.has(id)));
      return next.size === previous.size ? previous : next;
    });
    setSelectedSubdomains((previous) => {
      const next = new Set([...previous].filter((id) => validSubdomains.has(id)));
      return next.size === previous.size ? previous : next;
    });
    setSelectedMachines((previous) => {
      const next = new Set([...previous].filter((id) => validMachines.has(id)));
      return next.size === previous.size ? previous : next;
    });
    setExpandedRoots((previous) => {
      const next = new Set([...previous].filter((id) => validDomains.has(id)));
      return next.size === previous.size ? previous : next;
    });
  }, [entities, hiddenRootIds, autoShowAll, embedded, autoFocusEnabled, focusedRoute]);

  const rootDomains = useMemo(() => {
    const ids = new Set(entities.map((entity) => entity.id));
    return entities
      .filter(
        (entity) =>
          entity.kind === 'domain' &&
          !hiddenRootIds.has(entity.id) &&
          (!entity.parentId ||
            !ids.has(entity.parentId) ||
            !entities.some(
              (parent) =>
                parent.id === entity.parentId &&
                (parent.kind === 'domain' || parent.kind === 'subdomain'),
            )),
      )
      .sort((left, right) => left.name.localeCompare(right.name));
  }, [entities, hiddenRootIds]);

  const machines = useMemo(
    () =>
      entities
        .filter((entity) => entity.kind === 'machine')
        .sort((left, right) => left.name.localeCompare(right.name)),
    [entities],
  );

  const subdomainsForRoot = (rootId: string): Entity[] => {
    const ids = new Set([rootId]);
    const rows: Entity[] = [];
    let changed = true;
    while (changed) {
      changed = false;
      for (const entity of entities) {
        if (
          entity.kind === 'subdomain' &&
          entity.parentId &&
          !ids.has(entity.id) &&
          ids.has(entity.parentId)
        ) {
          ids.add(entity.id);
          rows.push(entity);
          changed = true;
        }
      }
    }
    return rows.sort((left, right) => left.name.localeCompare(right.name));
  };

  const hasSelection =
    selectedRoots.size > 0 ||
    selectedSubdomains.size > 0 ||
    selectedMachines.size > 0;

  const subdomainCount = (rootId: string) => subdomainsForRoot(rootId).length;

  const toggleRoot = (id: string) => {
    setSelectedEndpoint(null);
    const adding = !selectedRoots.has(id);
    setSelectedRoots((previous) => {
      const next = new Set(previous);
      if (adding) next.add(id);
      else next.delete(id);
      return next;
    });
    const subdomainIds = subdomainsForRoot(id).map((entity) => entity.id);
    setSelectedSubdomains((previous) => {
      const next = new Set(previous);
      for (const subdomainId of subdomainIds) {
        if (adding) next.add(subdomainId);
        else next.delete(subdomainId);
      }
      return next;
    });
    onSelect(id);
  };

  const toggleSubdomain = (id: string) => {
    setSelectedEndpoint(null);
    setSelectedSubdomains((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    onSelect(id);
  };

  const toggleRootExpanded = (id: string) => {
    setExpandedRoots((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleMachine = (id: string) => {
    setSelectedEndpoint(null);
    setSelectedMachines((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    onSelect(id);
  };

  const toggleMachineExpanded = (ip: string) => {
    setExpandedMachines((previous) => {
      const next = new Set(previous);
      if (next.has(ip)) next.delete(ip);
      else next.add(ip);
      return next;
    });
  };

  const toggleServiceExpanded = (key: string) => {
    setExpandedServices((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleHostEndpoints = (id: string) => {
    setExpandedHosts((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    onSelect(id);
  };

  const machineNodeId = (ip: string) => `machine-view:${ip}`;

  const rootOfEntity = (entity: Entity): Entity | undefined => {
    let current: Entity | undefined = entity;
    const seen = new Set<string>();
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      if (current.kind === 'domain') return current;
      current = current.parentId
        ? entities.find((item) => item.id === current?.parentId)
        : undefined;
    }
    return undefined;
  };

  const entityIp = (entity: Entity): string => {
    const direct = entityProp(entity, 'IP');
    if (direct) return direct;
    const root = rootOfEntity(entity);
    if (!root) return '';
    const relation = root.relations.find((item) => item.kind === 'machine');
    if (!relation) return '';
    const machine = entities.find((item) => item.id === relation.id);
    return machine ? entityProp(machine, 'IP') || machine.name : '';
  };

  const machineIpOfEntity = (entity: Entity): string => {
    let current: Entity | undefined = entity;
    const seen = new Set<string>();
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      if (current.kind === 'machine') {
        return entityProp(current, 'IP') || current.name;
      }
      current = current.parentId
        ? entities.find((item) => item.id === current?.parentId)
        : undefined;
    }
    return '';
  };

  const endpointsForHost = (host: Entity): Entity[] => {
    const root = rootOfEntity(host);
    const isSelf = host.name === '[self]';
    const hostName = (isSelf ? root?.name : host.name)?.toLowerCase() ?? '';
    const hostIp = entityIp(host);
    return entities.filter((item) => {
      if (item.kind !== 'directory' && item.kind !== 'endpoint') return false;
      const domain = entityProp(item, 'Domain').toLowerCase();
      if (domain && domain === hostName) return true;
      if (isSelf && domain === '[self]') return true;
      const target = entityProp(item, 'Target').toLowerCase();
      if (target && target === hostName) return true;
      if (isSelf && hostIp && machineIpOfEntity(item) === hostIp) return true;
      return false;
    });
  };

  const endpointUrl = (entity: Entity, hostLabel: string): string => {
    const path = entityProp(entity, 'Path') || entity.name || '/';
    const normalized = path.startsWith('/') ? path : `/${path}`;
    const target = entityProp(entity, 'Target') || hostLabel;
    const scheme = entityProp(entity, 'Scheme') || 'https';
    return `${scheme}://${target}${normalized}`;
  };

  const rootServices = (rootId: string) => {
    const services = entities.filter(
      (entity) => entity.kind === 'service' && entity.parentId === rootId,
    );
    const seen = new Set<string>();
    return services
      .map((entity) => {
        const portLabel = entityProp(entity, 'Port') || entity.name.split(' ')[0];
        const label = entityProp(entity, 'Service') || 'TCP';
        const portNumber = Number.parseInt(portLabel, 10) || 0;
        return { portLabel, label, portNumber };
      })
      .filter((service) => {
        if (seen.has(service.portLabel)) return false;
        seen.add(service.portLabel);
        return true;
      })
      .sort((left, right) => left.portNumber - right.portNumber);
  };
  const hostServices = (hostId: string) => {
    const services = entities.filter(
      (entity) => entity.kind === 'service' && entity.parentId === hostId,
    );
    const seen = new Set<string>();
    return services
      .map((entity) => {
        const portLabel = entityProp(entity, 'Port') || entity.name.split(' ')[0];
        const label = entityProp(entity, 'Service') || 'TCP';
        const portNumber = Number.parseInt(portLabel, 10) || 0;
        return { portLabel, label, portNumber };
      })
      .filter((service) => {
        if (seen.has(service.portLabel)) return false;
        seen.add(service.portLabel);
        return true;
      })
      .sort((left, right) => left.portNumber - right.portNumber);
  };

  const machineServices = (ip: string) => {
    const machine = entities.find(
      (entity) =>
        entity.kind === 'machine' &&
        (entityProp(entity, 'IP') === ip || entity.name === ip),
    );
    if (!machine) return [];
    return entities
      .filter(
        (entity) => entity.kind === 'service' && entity.parentId === machine.id,
      )
      .map((entity) => {
        const portLabel = entityProp(entity, 'Port') || entity.name.split(' ')[0];
        const label = entityProp(entity, 'Service') || 'TCP';
        return {
          portLabel,
          label,
          portNumber: Number.parseInt(portLabel, 10) || 0,
        };
      })
      .sort((left, right) => left.portNumber - right.portNumber);
  };

  const selectedMachineIps = new Set(
    entities
      .filter(
        (entity) =>
          entity.kind === 'machine' && selectedMachines.has(entity.id),
      )
      .map((entity) => entityProp(entity, 'IP') || entity.name),
  );

  const selectedHostIds = useMemo(() => {
    const visibleRootIds = new Set(rootDomains.map((root) => root.id));
    const ids = new Set<string>();
    for (const hostId of selectedSubdomains) {
      const host = entities.find((entity) => entity.id === hostId);
      if (!host) continue;
      const root = rootOfEntity(host);
      if (root && !visibleRootIds.has(root.id)) continue;
      ids.add(host.id);
    }
    for (const host of entities) {
      if (host.kind !== 'subdomain') continue;
      const root = rootOfEntity(host);
      if (root && !visibleRootIds.has(root.id)) continue;
      if (
        !focusedRouteActive?.subdomainId &&
        selectedMachineIps.has(entityIp(host))
      ) {
        ids.add(host.id);
      }
    }
    return ids;
  }, [
    entities,
    rootDomains,
    selectedSubdomains,
    selectedMachines,
    focusedRouteActive,
  ]);

  const hostEndpointMap = useMemo(() => {
    const map = new Map<string, Entity[]>();
    for (const host of entities) {
      if (host.kind !== 'subdomain' || !selectedHostIds.has(host.id)) continue;
      map.set(host.id, endpointsForHost(host));
    }
    return map;
  }, [entities, selectedHostIds]);

  const graphRoots = useMemo(() => {
    if (!hasSelection) return [];
    const map = new Map<string, Entity>();
    for (const root of rootDomains) {
      if (selectedRoots.has(root.id)) map.set(root.id, root);
    }
    for (const hostId of selectedSubdomains) {
      const host = entities.find((entity) => entity.id === hostId);
      const root = host ? rootOfEntity(host) : undefined;
      if (root) map.set(root.id, root);
    }
    return [...map.values()].sort((left, right) =>
      left.name.localeCompare(right.name),
    );
  }, [entities, hasSelection, rootDomains, selectedRoots, selectedSubdomains]);

  const machineGroups = useMemo(() => {
    const groups = new Map<string, MachineGroupAcc>();
    const focusedServiceKeys =
      focusedRouteActive && focusedRouteActive.serviceKeys.length > 0
        ? new Set(focusedRouteActive.serviceKeys)
        : null;
    const filterServices = (
      ip: string,
      services: { portLabel: string; label: string; portNumber: number }[],
    ) =>
      focusedServiceKeys
        ? services.filter((service) =>
            focusedServiceKeys.has(`${ip}::${service.portLabel}`),
          )
        : services;
    const ensure = (ip: string) => {
      let group = groups.get(ip);
      if (!group) {
        const machine = entities.find(
          (entity) =>
            entity.kind === 'machine' &&
            (entityProp(entity, 'IP') === ip || entity.name === ip),
        );
        group = {
          ip,
          label: ip === 'unassigned' ? 'Unassigned (no IP)' : ip,
          status: machine?.status ?? 'unknown',
          roots: new Set<string>(),
          services: new Map<string, MachineServiceAcc>(),
          hostIds: new Set<string>(),
        };
        groups.set(ip, group);
      }
      return group;
    };

    for (const machine of entities) {
      if (machine.kind !== 'machine' || !selectedMachines.has(machine.id)) continue;
      const ip = entityProp(machine, 'IP') || machine.name;
      const group = ensure(ip);
      for (const service of filterServices(ip, machineServices(ip))) {
        const key = `${ip}::${service.portLabel}`;
        if (!group.services.has(key)) {
          group.services.set(key, {
            key,
            portLabel: service.portLabel,
            label: service.label,
            portNumber: service.portNumber,
            hosts: new Map(),
          });
        }
      }
    }

    for (const host of entities) {
      if (host.kind !== 'subdomain' || !selectedHostIds.has(host.id)) continue;
      const root = rootOfEntity(host);
      const ip = entityIp(host) || 'unassigned';
      const group = ensure(ip);
      if (root) group.roots.add(root.id);
      group.hostIds.add(host.id);
      let services = filterServices(ip, hostServices(host.id));
      if (!services.length && root) {
        services = filterServices(ip, rootServices(root.id));
      }
      if (!services.length) {
        services = filterServices(ip, machineServices(ip));
      }
      if (!services.length) {
        services = [{ portLabel: '—', label: 'No service', portNumber: 0 }];
      }
      for (const service of services) {
        const key = `${ip}::${service.portLabel}`;
        let box = group.services.get(key);
        if (!box) {
          box = {
            key,
            portLabel: service.portLabel,
            label: service.label,
            portNumber: service.portNumber,
            hosts: new Map(),
          };
          group.services.set(key, box);
        }
        box.hosts.set(host.id, {
          id: host.id,
          name: host.name,
          rootName: root?.name ?? '',
          rootId: root?.id ?? '',
          handleId: `${key}::${host.id}`,
          endpointCount: (hostEndpointMap.get(host.id) ?? []).filter(
            (entity) =>
              showTombstones || !tombstones?.has(entity.id),
          ).length,
          endpointsExpanded: expandedHosts.has(host.id),
        });
      }
    }

    for (const group of groups.values()) {
      if (!group.services.size) {
        const fallback = filterServices(group.ip, machineServices(group.ip));
        if (!fallback.length) {
          group.services.set(`${group.ip}::—`, {
            key: `${group.ip}::—`,
            portLabel: '—',
            label: 'No service',
            portNumber: 0,
            hosts: new Map(),
          });
        } else {
          for (const service of fallback) {
            const key = `${group.ip}::${service.portLabel}`;
            group.services.set(key, {
              key,
              portLabel: service.portLabel,
              label: service.label,
              portNumber: service.portNumber,
              hosts: new Map(),
            });
          }
        }
      }
    }

    return [...groups.values()]
      .sort((left, right) => left.label.localeCompare(right.label))
      .map((group) => ({
        ...group,
        hostIds: group.hostIds,
        services: [...group.services.values()]
          .sort(
            (left, right) =>
              (left.portNumber || Number.MAX_SAFE_INTEGER) -
              (right.portNumber || Number.MAX_SAFE_INTEGER),
          )
          .map((service) => ({
            ...service,
            hosts: [...service.hosts.values()].sort((left, right) => {
              if (left.name === '[self]') return -1;
              if (right.name === '[self]') return 1;
              return left.name.localeCompare(right.name);
            }),
          })),
      }));
  }, [
    entities,
    selectedHostIds,
    selectedMachines,
    selectedRoots,
    hostEndpointMap,
    expandedHosts,
    tombstones,
    showTombstones,
    focusedRouteActive,
  ]);

  const endpointTrees = useMemo(() => {
    const normalizePath = (value: string) => {
      const trimmed = String(value || '/').trim();
      const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
      const compact = withLeading.replace(/\/+/g, '/');
      if (compact === '/') return '/';
      return compact.replace(/\/+$/, '') || '/';
    };

    const tombstoneSet = tombstones ?? new Set<string>();
    const tombstoneNodeIds = new Set<string>();
    const tombstonePaths = new Map<string, Set<string>>();
    for (const id of tombstoneSet) {
      if (id.startsWith('graph-path:')) {
        tombstoneNodeIds.add(id.slice('graph-path:'.length));
        continue;
      }
      const entity = entities.find((item) => item.id === id);
      if (
        !entity ||
        (entity.kind !== 'directory' && entity.kind !== 'endpoint')
      ) {
        continue;
      }
      const host = entityProp(entity, 'Domain').toLowerCase();
      const path = normalizePath(entityProp(entity, 'Path') || entity.name);
      if (!host || !path) continue;
      const paths = tombstonePaths.get(host) ?? new Set<string>();
      paths.add(path);
      tombstonePaths.set(host, paths);
    }
    const pruneTombstones = !showTombstones;

    const bands = new Map<
      string,
      {
        entities: Map<string, Entity>;
        label: string;
        port: string;
        protocol: string;
      }
    >();
    for (const group of machineGroups) {
      if (!expandedMachines.has(group.ip)) continue;
      for (const service of group.services) {
        if (!expandedServices.has(service.key)) continue;
        const serviceLabel = service.label.toLowerCase();
        const protocol =
          serviceLabel.includes('https') || service.portLabel === '443'
            ? 'https'
            : serviceLabel.includes('http')
              ? 'http'
              : 'https';
        for (const host of service.hosts) {
          if (!expandedHosts.has(host.id)) continue;
          const label =
            host.name === '[self]' ? host.rootName || host.name : host.name;
          let band = bands.get(host.id);
          if (!band) {
            band = {
              entities: new Map(),
              label,
              port: service.portLabel.split('/')[0],
              protocol,
            };
            bands.set(host.id, band);
          }
          for (const entity of hostEndpointMap.get(host.id) ?? []) {
            band.entities.set(entity.id, entity);
          }
        }
      }
    }

    const trees: EndpointTree[] = [];
    for (const [hostId, band] of bands) {
      const baseUrl = `https://${band.label}`;
      const trie: PathTrieNode = { path: '/', depth: 0, children: new Map() };

      const tombstoneForHost = tombstonePaths.get(band.label.toLowerCase());
      for (const entity of band.entities.values()) {
        const path = normalizePath(
          entityProp(entity, 'Path') || entity.name || '/',
        );
        const segments = path.split('/').filter(Boolean);
        if (!segments.length) {
          if (!trie.entity || entity.kind === 'directory') trie.entity = entity;
          continue;
        }
        let current: PathTrieNode = trie;
        let accumulated = '';
        for (const segment of segments) {
          accumulated += `/${segment}`;
          let child = current.children.get(segment);
          if (!child) {
            child = {
              path: accumulated,
              depth: current.depth + 1,
              children: new Map(),
            };
            current.children.set(segment, child);
          }
          current = child;
        }
        if (!current.entity || entity.kind === 'directory') {
          current.entity = entity;
        }
      }

      const buildNode = (
        node: PathTrieNode,
        inheritedTombstone = false,
      ): EndpointTreeNode | null => {
        const nodeId = `endpoint-tree:${hostId}:${node.path}`;
        const tombstone =
          inheritedTombstone ||
          tombstoneNodeIds.has(nodeId) ||
          Boolean(tombstoneForHost?.has(node.path));
        const traffic = trafficByPath.get(
          `${band.label.toLowerCase()}|${node.path}`,
        );
        const hiddenByStatus =
          traffic?.status != null && hiddenStatusSet.has(traffic.status);
        const hiddenBySize = matchesByteRange(
          traffic?.respLen,
          hiddenByteRange,
        );
        if (pruneTombstones && tombstone) return null;
        const hiddenEntity =
          Boolean(node.entity) && (hiddenByStatus || hiddenBySize);
        const entity = hiddenEntity ? undefined : node.entity;
        const children = [...node.children.values()]
          .map((child) => buildNode(child, tombstone))
          .filter((child): child is EndpointTreeNode => Boolean(child))
          .sort((left, right) => left.path.localeCompare(right.path));
        if (!entity && children.length === 0) return null;
        const segment = node.path.split('/').filter(Boolean).pop() || '';
        return {
          id: `endpoint-tree:${hostId}:${node.path}`,
          hostId,
          path: node.path,
          label: node.path === '/' ? '/' : `/${segment}`,
          url: entity ? endpointUrl(entity, band.label) : `${baseUrl}${node.path}`,
          depth: node.depth,
          entityId: entity?.id,
          tombstone: entity ? tombstone : false,
          hot: entityHot(entity),
          children,
        };
      };

      if (!trie.entity && !trie.children.size) continue;
      const rootNode = buildNode(trie);
      if (!rootNode) continue;
      trees.push({
        hostId,
        hostName: band.label,
        port: band.port,
        protocol: band.protocol,
        rootNode,
      });
    }
    return trees.sort((left, right) =>
      left.hostName.localeCompare(right.hostName),
    );
  }, [
    machineGroups,
    expandedMachines,
    expandedServices,
    expandedHosts,
    hostEndpointMap,
    entities,
    tombstones,
    showTombstones,
    trafficByPath,
    hiddenStatusSet,
    hiddenByteRange,
  ]);

  const positions = useMemo(() => {
    const map = new Map<string, { x: number; y: number }>();
    const rootX = 470;
    let rootY = 340;
    const rootSizes = graphRoots.map((root) => {
      const size =
        nodeSizes[root.id] ?? estimateNodeSize(root, entities);
      return { id: root.id, size };
    });
    for (const { id, size } of rootSizes) {
      map.set(id, { x: rootX, y: rootY });
      rootY += size.height + 70;
    }

    const maxRootWidth = Math.max(
      180,
      ...rootSizes.map(({ size }) => size.width),
    );
    const machineX = rootSizes.length ? rootX + maxRootWidth + 110 : 470;
    let machineY = 340;
    const machineWidths: number[] = [];
    for (const group of machineGroups) {
      const id = machineNodeId(group.ip);
      const size = nodeSizes[id] ?? { width: 340, height: 90 };
      machineWidths.push(size.width);
      map.set(id, { x: machineX, y: machineY });
      machineY += size.height + 60;
    }

    const maxMachineWidth = Math.max(340, ...machineWidths);
    const endpointX = machineGroups.length ? machineX + maxMachineWidth + 110 : machineX;
    const endpointHeight = 28;
    const rowGap = 12;
    const estimateEndpoint = (label: string) => ({
      width: Math.max(60, Math.min(240, label.length * 6.6 + 38)),
      height: endpointHeight,
    });

    let bandY = 340;
    for (const tree of endpointTrees) {
      const widthByDepth: number[] = [];
      const measure = (node: EndpointTreeNode) => {
        const size = nodeSizes[node.id] ?? estimateEndpoint(node.label);
        widthByDepth[node.depth] = Math.max(
          widthByDepth[node.depth] ?? 0,
          size.width,
        );
        for (const child of node.children) measure(child);
      };
      measure(tree.rootNode);

      const xByDepth: number[] = [];
      let columnX = endpointX;
      for (let depth = 0; depth < widthByDepth.length; depth += 1) {
        xByDepth[depth] = columnX;
        columnX += (widthByDepth[depth] ?? 100) + 64;
      }

      let cursor = bandY;
      const place = (node: EndpointTreeNode): number => {
        let centerY: number;
        if (!node.children.length) {
          centerY = cursor + endpointHeight / 2;
          cursor += endpointHeight + rowGap;
        } else {
          const centers = node.children.map(place);
          centerY = (centers[0] + centers[centers.length - 1]) / 2;
        }
        map.set(node.id, {
          x: xByDepth[node.depth] ?? endpointX,
          y: centerY - endpointHeight / 2,
        });
        return centerY;
      };
      place(tree.rootNode);
      bandY = cursor + 90;
    }
    return map;
  }, [
    graphRoots,
    machineGroups,
    endpointTrees,
    nodeSizes,
    entities,
  ]);

  const graphColors = scheme === 'light'
    ? {
        edge: '#ada79a',
        edgeActive: '#1f201e',
        dots: '#cbc5b9',
        miniOwned: '#1f201e',
        miniOther: '#8e887d',
        miniHot: '#ad342c',
        mask: 'rgba(222,219,211,0.75)',
      }
    : {
        edge: '#4e5867',
        edgeActive: '#eef0f4',
        dots: '#3a404b',
        miniOwned: '#eef0f4',
        miniOther: '#5d6673',
        miniHot: '#ff8d85',
        mask: 'rgba(23,25,30,0.72)',
      };

  const selectEndpointNode = (
    nodeId: string,
    data?: Partial<EndpointNodeData>,
  ) => {
    if (data?.entityId) {
      setSelectedEndpoint({ nodeId, entityId: data.entityId });
      onSelect(data.entityId);
      return;
    }
    if (data?.fullPath && data.url) {
      const virtualId = `graph-path:${nodeId}`;
      const virtual: Entity = {
        id: virtualId,
        kind: 'directory',
        name: data.fullPath,
        subtitle: data.url,
        status: 'unknown',
        risk: 'low',
        tags: ['web', 'graph'],
        firstSeen: '—',
        lastSeen: '—',
        parentId: data.selectionId,
        props: [
          { label: 'Domain', value: data.hostName ?? '', mono: true },
          { label: 'Port', value: data.port ?? '', mono: true },
          { label: 'Protocol', value: data.protocol ?? '' },
          { label: 'Source', value: 'graph path' },
        ],
        relations: [],
      };
      setSelectedEndpoint({ nodeId, entityId: virtualId });
      onSelect(virtualId, virtual);
      return;
    }
    const selectionId = data?.selectionId;
    if (selectionId) {
      setSelectedEndpoint({ nodeId, entityId: selectionId });
      onSelect(selectionId);
    }
  };

  const nodes = useMemo<Node[]>(() => {
    const rootNodes: Node[] = graphRoots.map((entity) => {
      const subdomains = subdomainCount(entity.id);
      const services = entities.filter(
        (item) => item.kind === 'service' && item.parentId === entity.id,
      ).length;
      return {
        id: entity.id,
        type: 'entity',
        position: positions.get(entity.id) ?? { x: 0, y: 0 },
        data: {
          entity,
          kindLabel: 'root domain',
          displayId: databaseFileForEntity(entity, entities),
          subtitle: `root domain · ${subdomains} subdomain${
            subdomains === 1 ? '' : 's'
          } · ${services} service${services === 1 ? '' : 's'}`,
          onDoubleClick: interactive
            ? () => {
                const adding = !selectedRoots.has(entity.id);
                toggleRoot(entity.id);
                setDomainsOpen(true);
                setExpandedRoots((previous) => {
                  const next = new Set(previous);
                  if (adding) next.add(entity.id);
                  else next.delete(entity.id);
                  return next;
                });
              }
            : undefined,
          onSelect: interactive ? () => onSelect(entity.id) : undefined,
        },
        selected: entity.id === selectedId,
      };
    });

    const machineNodes: Node[] = machineGroups.map((group) => {
      const id = machineNodeId(group.ip);
      const machineEntity = entities.find(
        (entity) =>
          entity.kind === 'machine' &&
          (entityProp(entity, 'IP') === group.ip || entity.name === group.ip),
      );
      return {
        id,
        type: 'machine-view',
        position: positions.get(id) ?? { x: 0, y: 0 },
        data: {
          ip: group.ip,
          label: group.label,
          status: group.status,
          displayId: machineEntity
            ? databaseFileForEntity(machineEntity, entities)
            : 'machines.dbs',
          expanded: expandedMachines.has(group.ip),
          expandedServices: [...expandedServices],
          services: group.services.map((service) => ({
            key: service.key,
            portLabel: service.portLabel,
            label: service.label,
            hosts: service.hosts.map((host) => ({
              ...host,
              selected: host.id === selectedId,
            })),
          })),
          readOnly: !interactive,
          onToggle: interactive
            ? () => toggleMachineExpanded(group.ip)
            : () => {},
          onToggleService: interactive
            ? (key: string) => toggleServiceExpanded(key)
            : () => {},
          onSelect: interactive
            ? () => {
                if (machineEntity) {
                  onSelect(machineEntity.id);
                  return;
                }
                const firstHost = group.hostIds.values().next().value;
                if (firstHost) onSelect(firstHost);
              }
            : undefined,
          onSelectHost: interactive
            ? (hostId: string) => {
                setSelectedEndpoint(null);
                onSelect(hostId);
              }
            : () => {},
          onToggleEndpoints: interactive
            ? (hostId: string) => toggleHostEndpoints(hostId)
            : () => {},
        },
        selected: Boolean(
          selectedId &&
            (group.hostIds.has(selectedId) ||
              machineEntity?.id === selectedId),
        ),
      };
    });

    const flatten = (
      node: EndpointTreeNode,
      inherited?: string,
    ): { node: EndpointTreeNode; selectionId: string }[] => {
      const own = node.entityId ?? inherited;
      return [
        { node, selectionId: own ?? node.hostId },
        ...node.children.flatMap((child) => flatten(child, own)),
      ];
    };
    const endpointNodes: Node[] = endpointTrees.flatMap((tree) =>
      flatten(tree.rootNode).map(({ node, selectionId }) => ({
        id: node.id,
        type: 'endpoint',
        position: positions.get(node.id) ?? { x: 0, y: 0 },
        data: {
          label: node.label,
          fullPath: node.path,
          url: node.url,
          hasChildren: node.children.length > 0,
          entityId: node.entityId,
          selectionId,
          hostName: tree.hostName,
          port: tree.port,
          protocol: tree.protocol,
          tombstone: node.tombstone,
          hot: node.hot,
          file: node.children.length === 0 && looksLikeFile(node.path),
          onOpenFile:
            interactive && node.children.length === 0 && looksLikeFile(node.path)
              ? () =>
                  setFileViewer({
                    host: tree.hostName,
                    path: node.path,
                    url: node.url,
                  })
              : undefined,
          onSelect: !interactive
            ? undefined
            : () =>
                selectEndpointNode(node.id, {
                  entityId: node.entityId,
                  selectionId,
                  fullPath: node.path,
                  url: node.url,
                  hostName: tree.hostName,
                  port: tree.port,
                  protocol: tree.protocol,
                }),
        } satisfies EndpointNodeData,
        selected: selectedEndpoint
          ? selectedEndpoint.nodeId === node.id
          : Boolean(node.entityId && node.entityId === selectedId),
      })),
    );

    return [...rootNodes, ...machineNodes, ...endpointNodes];
  }, [
    graphRoots,
    machineGroups,
    endpointTrees,
    positions,
    selectedId,
    selectedEndpoint,
    entities,
    selectedRoots,
    expandedMachines,
    expandedServices,
    readOnly,
  ]);

  useEffect(() => {
    if (!autoShowAll || !instance) return;
    if (skipInitialReadOnlyFitRef.current) {
      skipInitialReadOnlyFitRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      instance.fitView({ padding: 0.16, duration: 200 });
    }, 90);
    return () => window.clearTimeout(timer);
  }, [
    autoShowAll,
    instance,
    entities.length,
    graphRoots.length,
    machineGroups.length,
    autoFocusEnabled,
  ]);

  useEffect(() => {
    if (!autoShowAll || autoFocusEnabled) return;
    setFocusedRoute(null);
    setExpandedRoots(new Set());
    setExpandedMachines(new Set());
    setExpandedServices(new Set());
    setExpandedHosts(new Set());
    setSelectedEndpoint(null);
  }, [autoFocusEnabled, autoShowAll]);

  const edges = useMemo<Edge[]>(() => {
    const rootIds = new Set(graphRoots.map((root) => root.id));
    const result: Edge[] = [];
    const edgeStyle = (highlight: boolean, dimmed = false) => ({
      stroke: highlight ? graphColors.edgeActive : graphColors.edge,
      strokeWidth: 1,
      opacity: highlight ? 0.95 : dimmed ? 0.22 : 0.55,
    });
    const hostLocations = new Map<
      string,
      { machineId: string; handleId: string; rootId: string; ip: string }
    >();
    const hostVertices = new Map<string, string[]>();
    const hostVerticesByIp = new Map<string, string[]>();

    for (const group of machineGroups) {
      for (const service of group.services) {
        for (const host of service.hosts) {
          const hostKey = `host:${group.ip}:${host.handleId}`;
          hostLocations.set(host.id, {
            machineId: machineNodeId(group.ip),
            handleId: host.handleId,
            rootId: host.rootId,
            ip: group.ip,
          });
          const vertices = hostVertices.get(host.id) ?? [];
          vertices.push(hostKey);
          hostVertices.set(host.id, vertices);
          const byIp = hostVerticesByIp.get(group.ip) ?? [];
          byIp.push(hostKey);
          hostVerticesByIp.set(group.ip, byIp);
        }
      }
    }

    for (const group of machineGroups) {
      const target = machineNodeId(group.ip);
      const linkedRoots = new Set<string>();

      if (expandedMachines.has(group.ip)) {
        for (const service of group.services) {
          if (!expandedServices.has(service.key)) continue;
          for (const host of service.hosts) {
            if (!host.rootId || !rootIds.has(host.rootId)) continue;
            linkedRoots.add(host.rootId);
            result.push({
              id: `${host.rootId}~${group.ip}~${service.key}~${host.id}`,
              source: host.rootId,
              target,
              targetHandle: host.handleId,
              type: 'smoothstep',
              data: {
                sourceKey: `root:${host.rootId}`,
                targetKey: `host:${group.ip}:${host.handleId}`,
              },
            });
          }
        }
      }

      for (const rootId of group.roots) {
        if (!rootIds.has(rootId) || linkedRoots.has(rootId)) continue;
        result.push({
          id: `${rootId}~${target}`,
          source: rootId,
          target,
          targetHandle: 'machine',
          type: 'smoothstep',
          data: {
            sourceKey: `root:${rootId}`,
            targetKey: `machine:${group.ip}`,
          },
        });
      }
    }

    const flattenTree = (node: EndpointTreeNode): EndpointTreeNode[] => [
      node,
      ...node.children.flatMap(flattenTree),
    ];

    for (const tree of endpointTrees) {
      const location = hostLocations.get(tree.hostId);
      if (location) {
        result.push({
          id: `endpoint-host:${tree.hostId}~${tree.rootNode.id}`,
          source: location.machineId,
          sourceHandle: `${location.handleId}::out`,
          target: tree.rootNode.id,
          type: 'smoothstep',
          data: {
            sourceKey: `host:${location.ip}:${location.handleId}`,
            targetKey: `endpoint:${tree.rootNode.id}`,
          },
        });
      }

      for (const node of flattenTree(tree.rootNode)) {
        for (const child of node.children) {
          result.push({
            id: `endpoint-tree:${node.id}~${child.id}`,
            source: node.id,
            target: child.id,
            type: 'smoothstep',
            data: {
              sourceKey: `endpoint:${node.id}`,
              targetKey: `endpoint:${child.id}`,
            },
          });
        }
      }
    }

    const selectedKeys = new Set<string>();
    let exactEndpointSelected = false;
    if (selectedEndpoint) {
      for (const tree of endpointTrees) {
        if (
          flattenTree(tree.rootNode).some(
            (node) => node.id === selectedEndpoint.nodeId,
          )
        ) {
          selectedKeys.add(`endpoint:${selectedEndpoint.nodeId}`);
          exactEndpointSelected = true;
          break;
        }
      }
    }

    if (!exactEndpointSelected) {
      const selectedEntity = selectedId
        ? entities.find((entity) => entity.id === selectedId)
        : undefined;
      if (selectedEntity) {
        if (selectedEntity.kind === 'domain') {
          selectedKeys.add(`root:${selectedEntity.id}`);
        } else if (selectedEntity.kind === 'subdomain') {
          for (const key of hostVertices.get(selectedEntity.id) ?? []) {
            selectedKeys.add(key);
          }
        } else if (selectedEntity.kind === 'machine') {
          const ip = entityProp(selectedEntity, 'IP') || selectedEntity.name;
          selectedKeys.add(`machine:${ip}`);
          for (const key of hostVerticesByIp.get(ip) ?? []) {
            selectedKeys.add(key);
          }
        } else if (
          selectedEntity.kind === 'directory' ||
          selectedEntity.kind === 'endpoint'
        ) {
          for (const tree of endpointTrees) {
            for (const node of flattenTree(tree.rootNode)) {
              if (node.entityId === selectedEntity.id) {
                selectedKeys.add(`endpoint:${node.id}`);
              }
            }
          }
        }
      }
    }

    const incoming = new Map<string, string[]>();
    const outgoing = new Map<string, string[]>();
    const keys = new Map<string, { source: string; target: string }>();
    for (const edge of result) {
      const data = edge.data as
        | { sourceKey?: string; targetKey?: string }
        | undefined;
      if (!data?.sourceKey || !data.targetKey) continue;
      keys.set(edge.id, {
        source: data.sourceKey,
        target: data.targetKey,
      });
      const targets = outgoing.get(data.sourceKey) ?? [];
      targets.push(edge.id);
      outgoing.set(data.sourceKey, targets);
      const sources = incoming.get(data.targetKey) ?? [];
      sources.push(edge.id);
      incoming.set(data.targetKey, sources);
    }

    const highlighted = new Set<string>();
    const visitUp = [...selectedKeys];
    const seenUp = new Set(selectedKeys);
    while (visitUp.length) {
      const key = visitUp.pop()!;
      for (const edgeId of incoming.get(key) ?? []) {
        highlighted.add(edgeId);
        const source = keys.get(edgeId)?.source;
        if (source && !seenUp.has(source)) {
          seenUp.add(source);
          visitUp.push(source);
        }
      }
    }

    const visitDown = [...selectedKeys];
    const seenDown = new Set(selectedKeys);
    while (visitDown.length) {
      const key = visitDown.pop()!;
      for (const edgeId of outgoing.get(key) ?? []) {
        highlighted.add(edgeId);
        const target = keys.get(edgeId)?.target;
        if (target && !seenDown.has(target)) {
          seenDown.add(target);
          visitDown.push(target);
        }
      }
    }

    const hasSelection = selectedKeys.size > 0;
    return result.map((edge) => {
      const highlight = highlighted.has(edge.id);
      return {
        ...edge,
        animated: highlight,
        style: edgeStyle(highlight, hasSelection && !highlight),
      };
    });
  }, [
    graphRoots,
    machineGroups,
    endpointTrees,
    selectedId,
    selectedEndpoint,
    entities,
    expandedMachines,
    expandedServices,
    graphColors.edge,
    graphColors.edgeActive,
  ]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      if (!target?.closest('.react-flow__pane')) return;
      runOrphanDouble(event.clientX, event.clientY);
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, []);

  useEffect(() => {
    if (!focusRequest || !instance) return;
    const { kind, value } = focusRequest;
    const focusZoom = Math.min(
      1.8,
      Math.max(instance.getViewport().zoom, 1),
    );
    setSelectedEndpoint(null);
    if (autoShowAll) {
      setExpandedRoots(new Set());
      setExpandedMachines(new Set());
      setExpandedServices(new Set());
      setExpandedHosts(new Set());
    }

    const normalizePath = (input: string) => {
      const trimmed = String(input || '/').trim();
      const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
      const compact = withLeading.replace(/\/+/g, '/');
      if (compact === '/') return '/';
      return compact.replace(/\/+$/, '') || '/';
    };
    const findHost = (name: string): Entity | undefined => {
      const lower = name.toLowerCase();
      const exact = entities.find(
        (entity) =>
          entity.kind === 'subdomain' && entity.name.toLowerCase() === lower,
      );
      if (exact) return exact;
      return entities.find(
        (entity) =>
          entity.kind === 'subdomain' &&
          entity.name === '[self]' &&
          rootOfEntity(entity)?.name.toLowerCase() === lower,
      );
    };
    const resolveServiceParent = (svc: Entity) => {
      const parent = svc.parentId
        ? entities.find((entity) => entity.id === svc.parentId)
        : undefined;
      if (parent?.kind === 'subdomain') return { host: parent };
      if (parent?.kind === 'domain') {
        return { host: findHost(parent.name) };
      }
      if (parent?.kind === 'machine') return { machine: parent };
      return {};
    };

    let host: Entity | undefined;
    let machine: Entity | undefined;
    let service: Entity | undefined;
    let endpointService: Entity | undefined;
    let rootEntity: Entity | undefined;
    let endpointNodeId = '';

    if (kind === 'entity') {
      if (value.startsWith('graph-path:')) {
        endpointNodeId = value.slice('graph-path:'.length);
        const rest = endpointNodeId.startsWith('endpoint-tree:')
          ? endpointNodeId.slice('endpoint-tree:'.length)
          : '';
        const separator = rest.indexOf(':');
        const hostId = separator >= 0 ? rest.slice(0, separator) : '';
        host = entities.find(
          (entity) => entity.kind === 'subdomain' && entity.id === hostId,
        );
        if (host) {
          setExpandedHosts((previous) => new Set(previous).add(host!.id));
        }
      } else {
        const entity = entities.find((item) => item.id === value);
        if (entity?.kind === 'domain') {
          rootEntity = entity;
        } else if (entity?.kind === 'subdomain') {
          host = entity;
        } else if (entity?.kind === 'machine') {
          machine = entity;
        } else if (entity?.kind === 'service') {
          service = entity;
          const resolved = resolveServiceParent(entity);
          host = resolved.host;
          machine = resolved.machine;
        } else if (
          entity?.kind === 'directory' ||
          entity?.kind === 'endpoint'
        ) {
          const domain =
            entityProp(entity, 'Domain') || entityProp(entity, 'Target');
          if (domain) host = findHost(domain);
          if (entity.parentId) {
            const parent = entities.find(
              (item) => item.id === entity?.parentId,
            );
            if (parent?.kind === 'service') endpointService = parent;
            if (!host) {
              if (parent?.kind === 'subdomain') host = parent;
              else if (parent?.kind === 'domain') host = findHost(parent.name);
              else if (parent?.kind === 'service') {
                const resolved = resolveServiceParent(parent);
                host = resolved.host;
                machine = resolved.machine;
              } else if (parent?.kind === 'machine') machine = parent;
            }
          }
          if (!host && !machine && domain) {
            machine = entities.find(
              (item) =>
                item.kind === 'machine' &&
                (entityProp(item, 'IP') === domain || item.name === domain),
            );
          }
          if (host) {
            endpointNodeId = `endpoint-tree:${host.id}:${normalizePath(
              entityProp(entity, 'Path') || entity.name,
            )}`;
            setExpandedHosts((previous) => new Set(previous).add(host!.id));
          }
        }
      }
    } else if (kind === 'host') {
      host = findHost(value);
    } else if (kind === 'machine') {
      machine = entities.find(
        (entity) =>
          entity.kind === 'machine' &&
          (entityProp(entity, 'IP') === value || entity.name === value),
      );
    } else if (kind === 'service') {
      service = entities.find(
        (entity) => entity.id === value && entity.kind === 'service',
      );
      if (service) {
        const resolved = resolveServiceParent(service);
        host = resolved.host;
        machine = resolved.machine;
      }
    }

    if (rootEntity) {
      if (autoShowAll) {
        setFocusedRoute({
          rootId: rootEntity.id,
          subdomainId: null,
          machineId: null,
          serviceKeys: [],
        });
        setSelectedRoots(new Set([rootEntity.id]));
        setSelectedSubdomains(new Set());
        setSelectedMachines(new Set());
      } else {
        setSelectedRoots((previous) => new Set(previous).add(rootEntity!.id));
      }
      setExpandedRoots((previous) => new Set(previous).add(rootEntity!.id));
      onSelect(rootEntity.id);
      const selector = `.react-flow__node[data-id="${CSS.escape(
        rootEntity.id,
      )}"]`;
      const timers: number[] = [];
      const center = () => {
        const canvas = document.querySelector<HTMLElement>('.graph__canvas');
        const element = document.querySelector<HTMLElement>(selector);
        if (!canvas || !element) return;
        const rect = element.getBoundingClientRect();
        if (!rect.width && !rect.height) return;
        const canvasRect = canvas.getBoundingClientRect();
        const viewport = instance.getViewport();
        const x =
          (rect.left + rect.width / 2 - canvasRect.left - viewport.x) /
          viewport.zoom;
        const y =
          (rect.top + rect.height / 2 - canvasRect.top - viewport.y) /
          viewport.zoom;
        instance.setCenter(x, y, {
          zoom: focusZoom,
          duration: 350,
        });
        setViewport({
          x: canvasRect.width / 2 - x * focusZoom,
          y: canvasRect.height / 2 - y * focusZoom,
          zoom: focusZoom,
        });
      };
      for (const delay of [60, 180, 400, 800]) {
        timers.push(window.setTimeout(center, delay));
      }
      timers.push(
        window.setTimeout(() => onFocusConsumed?.(), 950),
      );
      return () => {
        for (const timer of timers) window.clearTimeout(timer);
      };
    }

    if (!host && !machine) {
      onFocusConsumed?.();
      return;
    }

    const root = host ? rootOfEntity(host) : undefined;
    if (!machine && host) {
      const hostIp = entityProp(host, 'IP') || entityIp(host);
      if (hostIp) {
        machine = entities.find(
          (item) =>
            item.kind === 'machine' &&
            (entityProp(item, 'IP') === hostIp || item.name === hostIp),
        );
      }
      if (!machine && root) {
        const relation = root.relations.find(
          (item) => item.kind === 'machine',
        );
        if (relation) {
          machine = entities.find((item) => item.id === relation.id);
        }
      }
    }
    const ip = machine
      ? entityProp(machine, 'IP') || machine.name
      : host
        ? entityProp(host, 'IP') || entityIp(host)
        : '';
    const groupIp = ip || (host ? 'unassigned' : '');
    const serviceKeys = new Set<string>();
    if (autoShowAll && (endpointService || service) && groupIp) {
      const targetService = endpointService || service;
      if (targetService) {
        const portLabel =
          entityProp(targetService, 'Port') ||
          targetService.name.split(' ')[0];
        if (portLabel) serviceKeys.add(`${groupIp}::${portLabel}`);
      }
    } else {
      if (root) {
        for (const item of rootServices(root.id)) {
          serviceKeys.add(`${groupIp}::${item.portLabel}`);
        }
      }
      if (host) {
        for (const item of hostServices(host.id)) {
          serviceKeys.add(`${groupIp}::${item.portLabel}`);
        }
      }
      if (machine && groupIp) {
        for (const item of machineServices(groupIp)) {
          serviceKeys.add(`${groupIp}::${item.portLabel}`);
        }
      }
      if (service && groupIp) {
        const portLabel =
          entityProp(service, 'Port') || service.name.split(' ')[0];
        serviceKeys.add(`${groupIp}::${portLabel}`);
      }
      if (endpointService && groupIp) {
        const portLabel =
          entityProp(endpointService, 'Port') ||
          endpointService.name.split(' ')[0];
        if (portLabel) serviceKeys.add(`${groupIp}::${portLabel}`);
      }
    }

    if (autoShowAll) {
      setFocusedRoute({
        rootId: root?.id ?? null,
        subdomainId: host?.id ?? null,
        machineId: machine?.id ?? null,
        serviceKeys: [...serviceKeys],
      });
      setSelectedRoots(new Set(root ? [root.id] : []));
      setSelectedSubdomains(new Set(host ? [host.id] : []));
      setSelectedMachines(new Set(machine ? [machine.id] : []));
      if (root) setExpandedRoots(new Set([root.id]));
    } else {
      if (root) {
        setSelectedRoots((previous) => new Set(previous).add(root.id));
        setExpandedRoots((previous) => new Set(previous).add(root.id));
      }
      if (host) {
        setSelectedSubdomains((previous) => new Set(previous).add(host.id));
      }
      if (machine) {
        setSelectedMachines((previous) => new Set(previous).add(machine.id));
      }
    }
    if (groupIp) {
      setExpandedMachines((previous) => new Set(previous).add(groupIp));
    }
    if (serviceKeys.size) {
      setExpandedServices(
        (previous) => new Set([...previous, ...serviceKeys]),
      );
    }

    if (endpointNodeId) {
      setSelectedEndpoint({ nodeId: endpointNodeId, entityId: value });
      if (!value.startsWith('graph-path:')) onSelect(value);
    } else if (service) {
      onSelect(service.id);
    } else if (host) {
      onSelect(host.id);
    } else if (machine) {
      onSelect(machine.id);
    }

    let selector = '';
    if (endpointNodeId) {
      selector = `.react-flow__node[data-id="${CSS.escape(endpointNodeId)}"]`;
    } else if (service && ip) {
      const portLabel =
        entityProp(service, 'Port') || service.name.split(' ')[0];
      selector = `[data-service-key="${CSS.escape(`${ip}::${portLabel}`)}"]`;
    } else if (host) {
      selector = `[data-host-id="${CSS.escape(host.id)}"]`;
    } else if (machine) {
      selector = `.react-flow__node[data-id="${CSS.escape(
        machineNodeId(ip),
      )}"]`;
    }

    const timers: number[] = [];
    const center = () => {
      if (!selector) return false;
      const canvas = document.querySelector<HTMLElement>('.graph__canvas');
      const element = document.querySelector<HTMLElement>(selector);
      if (!canvas || !element) return false;
      const rect = element.getBoundingClientRect();
      if (!rect.width && !rect.height) return false;
      const canvasRect = canvas.getBoundingClientRect();
      const viewport = instance.getViewport();
      const x =
        (rect.left + rect.width / 2 - canvasRect.left - viewport.x) /
        viewport.zoom;
      const y =
        (rect.top + rect.height / 2 - canvasRect.top - viewport.y) /
        viewport.zoom;
      instance.setCenter(x, y, {
        zoom: focusZoom,
        duration: 350,
      });
      setViewport({
        x: canvasRect.width / 2 - x * focusZoom,
        y: canvasRect.height / 2 - y * focusZoom,
        zoom: focusZoom,
      });
      return true;
    };

    for (const delay of [60, 180, 400, 800, 1200]) {
      timers.push(window.setTimeout(() => center(), delay));
    }
    timers.push(
      window.setTimeout(() => onFocusConsumed?.(), 1300),
    );

    return () => {
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, [focusRequest, instance]);

  const graphPointerRef = usePointerMask<HTMLDivElement>();

  return (
    <div
      ref={graphPointerRef}
      className={`graph${readOnly ? ' is-readonly' : ''}${embedded ? ' is-embedded' : ''}`}
    >
      <div className="graph__canvas">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onInit={(flow) => {
            setInstance(flow);
            if (restoreStoredViewport && stored.viewport) {
              window.setTimeout(
                () => flow.setViewport(stored.viewport!, { duration: 0 }),
                0,
              );
            }
          }}
          onMoveStart={() => onInteractionChange?.(true)}
          onMoveEnd={(_, next) => {
            setViewport(next);
            onInteractionChange?.(false);
          }}
          onNodeClick={(_, node) => {
            if (!interactive) return;
            if (node.type === 'endpoint') {
              selectEndpointNode(node.id, node.data as EndpointNodeData);
              return;
            }
            setSelectedEndpoint(null);
            if (node.type === 'machine-view') {
              const ip = (node.data as { ip?: string } | undefined)?.ip ?? '';
              const machine = entities.find(
                (entity) =>
                  entity.kind === 'machine' &&
                  (entityProp(entity, 'IP') === ip || entity.name === ip),
              );
              if (machine) onSelect(machine.id);
              return;
            }
            onSelect(node.id);
          }}
          zoomOnDoubleClick={false}
          onNodesChange={(changes) => {
            let next: Record<string, { width: number; height: number }> | null = null;
            for (const change of changes) {
              if (change.type !== 'dimensions' || !change.dimensions) continue;
              const width = change.dimensions.width;
              const height = change.dimensions.height;
              if (!width || !height) continue;
              const current = nodeSizes[change.id];
              if (
                current &&
                current.width === width &&
                current.height === height
              ) {
                continue;
              }
              next = next ?? { ...nodeSizes };
              next[change.id] = { width, height };
            }
            if (next) setNodeSizes(next);
          }}
          fitView={!restoreStoredViewport}
          fitViewOptions={{ padding: 0.16 }}
          minZoom={0.2}
          maxZoom={1.8}
          proOptions={{ hideAttribution: true }}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={interactive}
        >
          <Background variant={BackgroundVariant.Dots} gap={26} size={1} color={graphColors.dots} />
          <MiniMap
            pannable
            zoomable
            nodeColor={(node) => {
              if ((node.data as EndpointNodeData | undefined)?.hot) {
                return graphColors.miniHot;
              }
              const entity = (node.data as EntityNodeData | undefined)?.entity;
              return entity?.status === 'owned' ? graphColors.miniOwned : graphColors.miniOther;
            }}
            maskColor={graphColors.mask}
          />
        </ReactFlow>
        {!hasSelection ? (
          <div className="graph__empty">
            <Globe2 size={26} strokeWidth={1.3} />
            <strong>{autoShowAll ? 'No network objects yet' : 'No root domain or machine selected'}</strong>
            <span>
              {autoShowAll
                ? 'Network activity discovered by the model will appear here.'
                : 'Open Domains or Machines in the left panel and tick what you want to display.'}
            </span>
          </div>
        ) : null}
      </div>

      <div className="graph__overlay" style={{ width: panelWidth }}>
        <div
          className="graph__resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize graph panel"
          onPointerDown={(event) => {
            event.preventDefault();
            resizeRef.current = { startX: event.clientX, startWidth: panelWidth };
            document.body.style.cursor = 'col-resize';
          }}
        />
        <div className="graph-panel">
          <div className="graph-panel__head">
            <span>Surface map</span>
            <div style={{ display: 'flex', gap: 2 }}>
              <button
                type="button"
                className="icon-btn"
                style={{ width: 22, height: 22 }}
                title="Reset filters"
                aria-label="Reset graph filters"
                onClick={() => {
                  setVisibleKinds(new Set(DEFAULT_KINDS));
                  setSelectedRoots(new Set());
                  setSelectedSubdomains(new Set());
                  setSelectedMachines(new Set());
                  setExpandedRoots(new Set());
                  setViewport(null);
                  instance?.fitView({ padding: 0.16, duration: 200 });
                }}
              >
                <RotateCcw size={11} />
              </button>
              <button
                type="button"
                className="icon-btn"
                style={{ width: 22, height: 22 }}
                title="Fit view"
                aria-label="Fit graph view"
                onClick={() => instance?.fitView({ padding: 0.16, duration: 300 })}
              >
                <Maximize2 size={12} />
              </button>
            </div>
          </div>
          <div className="graph-panel__body graph-panel__body--scroll">
            <div className="graph-tree">
              <button
                type="button"
                className="graph-tree__head"
                aria-expanded={domainsOpen}
                onClick={() => setDomainsOpen((value) => !value)}
              >
                {domainsOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                <span>Domains</span>
                <span className="graph-tree__count">{rootDomains.length}</span>
              </button>
              {domainsOpen ? (
                rootDomains.length ? (
                  rootDomains.map((domain) => {
                    const active = selectedRoots.has(domain.id);
                    const subdomains = subdomainsForRoot(domain.id);
                    const expanded = expandedRoots.has(domain.id);
                    return (
                      <div key={domain.id} className="graph-tree__group">
                        <div
                          className={`graph-tree__row graph-tree__row--root ${
                            active ? 'is-active' : ''
                          }`}
                        >
                          {subdomains.length ? (
                            <button
                              type="button"
                              className="graph-tree__chevron"
                              aria-expanded={expanded}
                              aria-label={`${expanded ? 'Collapse' : 'Expand'} ${domain.name}`}
                              onClick={() => toggleRootExpanded(domain.id)}
                            >
                              {expanded ? (
                                <ChevronDown size={10} />
                              ) : (
                                <ChevronRight size={10} />
                              )}
                            </button>
                          ) : (
                            <span className="graph-tree__chevron" />
                          )}
                          <label className="graph-tree__checkline">
                            <input
                              type="checkbox"
                              className="graph-tree__check"
                              checked={active}
                              onChange={() => toggleRoot(domain.id)}
                            />
                            <Globe2 size={11} />
                            <span className="graph-tree__label">{domain.name}</span>
                            <span className="graph-tree__meta">
                              {subdomains.length} sub
                            </span>
                          </label>
                        </div>
                        {expanded
                          ? subdomains.map((subdomain) => {
                              const subActive = selectedSubdomains.has(subdomain.id);
                              return (
                                <label
                                  key={subdomain.id}
                                  className={`graph-tree__row graph-tree__row--sub ${
                                    subActive ? 'is-active' : ''
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    className="graph-tree__check"
                                    checked={subActive}
                                    onChange={() => toggleSubdomain(subdomain.id)}
                                  />
                                  <Globe2 size={10} />
                                  <span className="graph-tree__label">
                                    {subdomain.name}
                                  </span>
                                  <span className="graph-tree__meta">
                                    {subdomain.name === '[self]' ? 'self' : 'subdomain'}
                                  </span>
                                </label>
                              );
                            })
                          : null}
                      </div>
                    );
                  })
                ) : (
                  <div className="graph-tree__empty">No root domains.</div>
                )
              ) : null}

              <button
                type="button"
                className="graph-tree__head"
                aria-expanded={machinesOpen}
                onClick={() => setMachinesOpen((value) => !value)}
              >
                {machinesOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                <span>Machines</span>
                <span className="graph-tree__count">{machines.length}</span>
              </button>
              {machinesOpen ? (
                machines.length ? (
                  machines.map((machine) => {
                    const active = selectedMachines.has(machine.id);
                    return (
                      <label
                        key={machine.id}
                        className={`graph-tree__row ${active ? 'is-active' : ''}`}
                      >
                        <input
                          type="checkbox"
                          className="graph-tree__check"
                          checked={active}
                          onChange={() => toggleMachine(machine.id)}
                        />
                        <Monitor size={11} />
                        <span className="graph-tree__label">{machine.name}</span>
                        <span className="graph-tree__meta">{machine.subtitle}</span>
                      </label>
                    );
                  })
                ) : (
                  <div className="graph-tree__empty">No machines.</div>
                )
              ) : null}
            </div>
          </div>
        </div>

      </div>

      {fileViewer ? (
        <FileViewer
          sessionId={sessionId}
          host={fileViewer.host}
          path={fileViewer.path}
          url={fileViewer.url}
          onClose={() => setFileViewer(null)}
        />
      ) : null}

    </div>
  );
}
