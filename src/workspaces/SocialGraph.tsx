import { useEffect, useMemo, useRef, useState } from 'react';
import { usePointerMask } from '../lib/pointerMask';
import ReactFlow, {
  Background,
  BackgroundVariant,
  BaseEdge,
  MiniMap,
  applyNodeChanges,
  getStraightPath,
  type Edge,
  type EdgeProps,
  type Node,
  type ReactFlowInstance,
} from 'reactflow';
import 'reactflow/dist/style.css';
import {
  Building2,
  ChevronDown,
  ChevronRight,
  Contact,
  Crosshair,
  FileText,
  House,
  Landmark,
  LayoutGrid,
  Phone,
  Share2,
  Users,
  Maximize2,
  RotateCcw,
  type LucideIcon,
} from 'lucide-react';
import type { Entity, EntityKind, SchemeId } from '../types';
import { KIND_ICON, KIND_LABEL, entityIcon } from '../lib/entityMeta';
import { propValue, visibleRootDomains } from '../lib/domainUtils';
import {
  SocialAttributeNode,
  SocialEntityNode,
} from '../components/graph/SocialNode';

const nodeTypes = {
  'social-entity': SocialEntityNode,
  'social-attr': SocialAttributeNode,
};

const edgeTypes = { 'social-link': SocialConnectionEdge };

const PANEL_MIN_WIDTH = 170;
const PANEL_MAX_WIDTH = 380;
const PANEL_DEFAULT_WIDTH = 216;
const SOCIAL_GRAPH_KEY = (sessionId: string) =>
  `nice-elwand-social-graph-v4:${sessionId}`;

function clampWidth(value: number): number {
  return Math.min(PANEL_MAX_WIDTH, Math.max(PANEL_MIN_WIDTH, Math.round(value)));
}

interface StoredSocialGraph {
  visible?: string[];
  width?: number;
  inventoryOpen?: boolean;
  socialOpen?: boolean;
  originId?: string | null;
  positions?: Record<string, { x: number; y: number }>;
  viewport?: { x: number; y: number; zoom: number };
}

function loadStored(storageKey: string): StoredSocialGraph {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as StoredSocialGraph;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function SocialConnectionEdge({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  style,
  data,
}: EdgeProps<{
  reasons?: string[];
  sourceSize?: { width: number; height: number };
  targetSize?: { width: number; height: number };
}>) {
  const sourceSize = data?.sourceSize ?? { width: 200, height: 80 };
  const targetSize = data?.targetSize ?? { width: 200, height: 80 };
  const sourceRect = {
    x: sourceX - sourceSize.width,
    y: sourceY - sourceSize.height / 2,
    width: sourceSize.width,
    height: sourceSize.height,
  };
  const targetRect = {
    x: targetX,
    y: targetY - targetSize.height / 2,
    width: targetSize.width,
    height: targetSize.height,
  };
  const sourceCenter = {
    x: sourceRect.x + sourceRect.width / 2,
    y: sourceRect.y + sourceRect.height / 2,
  };
  const targetCenter = {
    x: targetRect.x + targetRect.width / 2,
    y: targetRect.y + targetRect.height / 2,
  };
  const start = boundaryPoint(sourceRect, targetCenter);
  const end = boundaryPoint(targetRect, sourceCenter);
  const [path] = getStraightPath({
    sourceX: start.x,
    sourceY: start.y,
    targetX: end.x,
    targetY: end.y,
  });
  const reasons = data?.reasons?.filter(Boolean) ?? [];
  return (
    <g data-source={source} data-target={target}>
      <BaseEdge id={id} path={path} style={style} />
      <path
        d={path}
        fill="none"
        stroke="transparent"
        strokeWidth={16}
        style={{ pointerEvents: 'stroke' }}
      >
        {reasons.length ? <title>{reasons.join('\n')}</title> : null}
      </path>
    </g>
  );
}

function boundaryPoint(
  rect: { x: number; y: number; width: number; height: number },
  toward: { x: number; y: number },
): { x: number; y: number } {
  const centerX = rect.x + rect.width / 2;
  const centerY = rect.y + rect.height / 2;
  const dx = toward.x - centerX;
  const dy = toward.y - centerY;
  if (dx === 0 && dy === 0) return { x: centerX, y: centerY };
  const scaleX = dx !== 0 ? rect.width / 2 / Math.abs(dx) : Number.POSITIVE_INFINITY;
  const scaleY = dy !== 0 ? rect.height / 2 / Math.abs(dy) : Number.POSITIVE_INFINITY;
  const scale = Math.min(scaleX, scaleY);
  return { x: centerX + dx * scale, y: centerY + dy * scale };
}

const SOCIAL_KINDS = new Set<EntityKind>([
  'person',
  'user',
  'password',
  'hash',
  'machine',
  'domain',
  'credential',
  'cookie',
  'dictionary',
  'rule',
  'group',
  'social',
]);

const SOCIAL_CLASS_TAGS = [
  'social-profile',
  'phone',
  'bank-account',
  'company',
  'document',
  'property',
];

function socialClass(entity: Entity): string {
  return (
    SOCIAL_CLASS_TAGS.find((tag) => entity.tags.includes(tag)) ||
    propValue(entity, 'Class').toLowerCase().replace(/\s+/g, '-')
  );
}

const INVENTORY_FILTERS: {
  id: string;
  label: string;
  icon: LucideIcon;
  match: (entity: Entity) => boolean;
}[] = [
  {
    id: 'person',
    label: 'People',
    icon: Contact,
    match: (entity) => entity.kind === 'person',
  },
  {
    id: 'user',
    label: 'Users',
    icon: KIND_ICON.user,
    match: (entity) => entity.kind === 'user',
  },
  {
    id: 'machine',
    label: 'Machines',
    icon: KIND_ICON.machine,
    match: (entity) => entity.kind === 'machine',
  },
  {
    id: 'domain',
    label: 'Root domains',
    icon: KIND_ICON.domain,
    match: (entity) => entity.kind === 'domain',
  },
  {
    id: 'password',
    label: 'Passwords',
    icon: KIND_ICON.password,
    match: (entity) => entity.kind === 'password',
  },
  {
    id: 'hash',
    label: 'Hashes',
    icon: KIND_ICON.hash,
    match: (entity) => entity.kind === 'hash',
  },
  {
    id: 'credential',
    label: 'Credentials',
    icon: KIND_ICON.credential,
    match: (entity) => entity.kind === 'credential',
  },
  {
    id: 'cookie',
    label: 'Cookies',
    icon: KIND_ICON.cookie,
    match: (entity) => entity.kind === 'cookie',
  },
  {
    id: 'dictionary',
    label: 'Dictionaries',
    icon: KIND_ICON.dictionary,
    match: (entity) => entity.kind === 'dictionary',
  },
  {
    id: 'rule',
    label: 'Rules',
    icon: KIND_ICON.rule,
    match: (entity) => entity.kind === 'rule',
  },
  {
    id: 'group',
    label: 'Groups',
    icon: KIND_ICON.group,
    match: (entity) => entity.kind === 'group',
  },
];

const SOCIAL_FILTERS: {
  id: string;
  label: string;
  icon: LucideIcon;
  match: (entity: Entity) => boolean;
}[] = [
  {
    id: 'social-profile',
    label: 'Social profiles',
    icon: Share2,
    match: (entity) =>
      entity.kind === 'social' && socialClass(entity) === 'social-profile',
  },
  {
    id: 'phone',
    label: 'Phone numbers',
    icon: Phone,
    match: (entity) =>
      entity.kind === 'social' && socialClass(entity) === 'phone',
  },
  {
    id: 'bank-account',
    label: 'Bank accounts',
    icon: Landmark,
    match: (entity) =>
      entity.kind === 'social' && socialClass(entity) === 'bank-account',
  },
  {
    id: 'company',
    label: 'Companies',
    icon: Building2,
    match: (entity) =>
      entity.kind === 'social' && socialClass(entity) === 'company',
  },
  {
    id: 'document',
    label: 'Documents',
    icon: FileText,
    match: (entity) =>
      entity.kind === 'social' && socialClass(entity) === 'document',
  },
  {
    id: 'property',
    label: 'Properties',
    icon: House,
    match: (entity) =>
      entity.kind === 'social' && socialClass(entity) === 'property',
  },
];

const ALL_FILTERS = [...INVENTORY_FILTERS, ...SOCIAL_FILTERS];
const DEFAULT_VISIBLE = ALL_FILTERS.map((filter) => filter.id);

const ATTRIBUTES: { prop: string; tone: string; kindLabel: string }[] = [
  { prop: 'Company', tone: 'company', kindLabel: 'company' },
  { prop: 'Domain', tone: 'domain', kindLabel: 'domain' },
  { prop: 'Username', tone: 'username', kindLabel: 'username' },
  { prop: 'LinkedIn', tone: 'linkedin', kindLabel: 'linkedin' },
  { prop: 'Interests', tone: 'interest', kindLabel: 'interests' },
];

type Tier = 'identity' | 'affiliation' | 'context';

interface SocialLink {
  source: string;
  target: string;
  reason?: string;
  reasons?: string[];
  kind: 'connection' | 'attribute';
  family?: Tier;
}

function entityTier(entity: Entity | undefined): Tier {
  if (!entity) return 'identity';
  if (entity.kind === 'group') return 'affiliation';
  if (entity.kind === 'social') {
    return socialClass(entity) === 'company' ? 'affiliation' : 'identity';
  }
  if (
    entity.kind === 'machine' ||
    entity.kind === 'domain' ||
    entity.kind === 'credential' ||
    entity.kind === 'cookie' ||
    entity.kind === 'password' ||
    entity.kind === 'hash' ||
    entity.kind === 'dictionary' ||
    entity.kind === 'rule'
  ) {
    return 'context';
  }
  return 'identity';
}

export function SocialGraph({
  entities,
  sessionId,
  selectedId,
  depth,
  onDepthChange,
  onSelect,
  onEditEntity,
  focusRequest,
  originRequest,
  sessionOrigin,
  scheme,
  readOnly = false,
  embedded = false,
  persistStateKey,
}: {
  entities: Entity[];
  sessionId: string;
  selectedId: string | null;
  depth: number;
  onDepthChange: (depth: number) => void;
  onSelect: (id: string) => void;
  onEditEntity: (id: string) => void;
  focusRequest?: { entityId: string; nonce: number } | null;
  originRequest?: { entityId: string; nonce: number } | null;
  sessionOrigin?: string | null;
  scheme: SchemeId;
  readOnly?: boolean;
  embedded?: boolean;
  persistStateKey?: string;
}) {
  const storageKey = persistStateKey ?? SOCIAL_GRAPH_KEY(sessionId);
  const usesPersistence = !readOnly || Boolean(persistStateKey);
  const stored = useMemo<StoredSocialGraph>(
    () => (usesPersistence ? loadStored(storageKey) : {}),
    [storageKey, usesPersistence],
  );
  const autoShowAll = readOnly || embedded;
  const restoreStoredViewport = !autoShowAll && Boolean(stored.viewport);
  const [visibleClasses, setVisibleClasses] = useState<Set<string>>(
    () => new Set(stored.visible ?? DEFAULT_VISIBLE),
  );
  const [panelWidth, setPanelWidth] = useState(
    clampWidth(stored.width ?? PANEL_DEFAULT_WIDTH),
  );
  const [inventoryOpen, setInventoryOpen] = useState(
    stored.inventoryOpen ?? true,
  );
  const [socialOpen, setSocialOpen] = useState(stored.socialOpen ?? true);
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(
    () => new Set(),
  );
  const [originId, setOriginId] = useState<string | null>(
    stored.originId ?? null,
  );
  const [manualPositions, setManualPositions] = useState<
    Record<string, { x: number; y: number }>
  >(() => stored.positions ?? {});
  const previousOriginRef = useRef<string | null>(stored.originId ?? null);
  const appliedSessionOriginRef = useRef<string>('');
  const previousSessionRef = useRef(sessionId);
  const viewportRef = useRef<{ x: number; y: number; zoom: number } | null>(
    restoreStoredViewport ? stored.viewport ?? null : null,
  );
  const firstLayoutRef = useRef(true);
  const instanceRef = useRef<ReactFlowInstance | null>(null);
  const hasManualLayout = Object.keys(manualPositions).length > 0;
  const [instance, setInstance] = useState<ReactFlowInstance | null>(null);
  const [nodeSizes, setNodeSizes] = useState<
    Record<string, { width: number; height: number }>
  >({});
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const skipInitialReadOnlyFitRef = useRef(
    Boolean(autoShowAll && restoreStoredViewport),
  );

  useEffect(() => {
    if (previousSessionRef.current === sessionId) return;
    previousSessionRef.current = sessionId;
    if (readOnly) {
      if (!usesPersistence) {
        setVisibleClasses(new Set(DEFAULT_VISIBLE));
        setOriginId(null);
        setManualPositions({});
        previousOriginRef.current = null;
        viewportRef.current = null;
        firstLayoutRef.current = true;
        return;
      }
    }
    const next = loadStored(storageKey);
    setVisibleClasses(new Set(next.visible ?? DEFAULT_VISIBLE));
    setPanelWidth(clampWidth(next.width ?? PANEL_DEFAULT_WIDTH));
    setInventoryOpen(next.inventoryOpen ?? true);
    setSocialOpen(next.socialOpen ?? true);
    setOriginId(next.originId ?? null);
    setManualPositions(next.positions ?? {});
    previousOriginRef.current = next.originId ?? null;
    viewportRef.current = next.viewport ?? null;
    firstLayoutRef.current = true;
    const flow = instanceRef.current;
    if (flow) {
      if (next.viewport) flow.setViewport(next.viewport);
      else window.setTimeout(() => flow.fitView({ padding: 0.22 }), 0);
    }
  }, [readOnly, sessionId, usesPersistence, storageKey]);

  useEffect(() => {
    if (previousOriginRef.current === originId) return;
    previousOriginRef.current = originId;
    setManualPositions({});
  }, [originId]);

  useEffect(() => {
    if (!usesPersistence) return;
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(
          storageKey,
          JSON.stringify({
            visible: [...visibleClasses],
            width: panelWidth,
            inventoryOpen,
            socialOpen,
            originId,
            positions: manualPositions,
            viewport: viewportRef.current,
          }),
        );
      } catch {
        // ignore unavailable storage
      }
    }, 140);
    return () => window.clearTimeout(timer);
  }, [
    usesPersistence,
    storageKey,
    visibleClasses,
    panelWidth,
    inventoryOpen,
    socialOpen,
    originId,
    manualPositions,
  ]);

  const allSocialEntities = useMemo(() => {
    const visibleDomains = new Set(
      visibleRootDomains(entities).map((entity) => entity.id),
    );
    return entities
      .filter(
        (entity) =>
          SOCIAL_KINDS.has(entity.kind) &&
          (entity.kind !== 'domain' || visibleDomains.has(entity.id)),
      )
      .sort((left, right) => {
        if (left.kind === 'person') return -1;
        if (right.kind === 'person') return 1;
        return left.name.localeCompare(right.name);
      });
  }, [entities]);

  useEffect(() => {
    if (originId && allSocialEntities.some((entity) => entity.id === originId)) {
      return;
    }
    const first =
      allSocialEntities.find((entity) => entity.kind === 'person') ??
      allSocialEntities[0];
    setOriginId(first?.id ?? null);
  }, [allSocialEntities, originId]);

  useEffect(() => {
    if (!originRequest) return;
    setOriginId(originRequest.entityId);
  }, [originRequest]);

  // Apply an origin marked by the agent (session meta graph_origin) when it
  // changes or when the backend bundle first arrives, without overriding a
  // later manual selection for the same stored value.
  useEffect(() => {
    if (!sessionOrigin) return;
    const key = `${sessionId}:${sessionOrigin}`;
    if (appliedSessionOriginRef.current === key) return;
    if (!allSocialEntities.some((entity) => entity.id === sessionOrigin)) return;
    appliedSessionOriginRef.current = key;
    setOriginId(sessionOrigin);
  }, [sessionId, sessionOrigin, allSocialEntities]);

  const origin = useMemo(
    () => allSocialEntities.find((entity) => entity.id === originId),
    [allSocialEntities, originId],
  );

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const filter of ALL_FILTERS) {
      map.set(filter.id, allSocialEntities.filter(filter.match).length);
    }
    return map;
  }, [allSocialEntities]);

  const socialEntities = useMemo(() => {
    const visible = allSocialEntities.filter((entity) =>
      ALL_FILTERS.some(
        (filter) => visibleClasses.has(filter.id) && filter.match(entity),
      ),
    );
    if (
      origin &&
      !visible.some((entity) => entity.id === origin.id)
    ) {
      return [origin, ...visible];
    }
    return visible;
  }, [allSocialEntities, visibleClasses, origin]);

  const graphEntities = useMemo(() => {
    if (!origin) {
      return [];
    }
    const byId = new Map(socialEntities.map((entity) => [entity.id, entity]));
    const adjacency = new Map<string, string[]>();
    for (const entity of socialEntities) {
      for (const connection of entity.connections ?? []) {
        if (!byId.has(connection.id)) continue;
        adjacency.set(entity.id, [
          ...(adjacency.get(entity.id) ?? []),
          connection.id,
        ]);
        adjacency.set(connection.id, [
          ...(adjacency.get(connection.id) ?? []),
          entity.id,
        ]);
      }
    }

    const distances = new Map<string, number>();
    distances.set(origin.id, 0);
    const queue = [origin.id];
    while (queue.length) {
      const current = queue.shift()!;
      const nextDistance = (distances.get(current) ?? 0) + 1;
      for (const next of adjacency.get(current) ?? []) {
        if (distances.has(next)) continue;
        distances.set(next, nextDistance);
        queue.push(next);
      }
    }

    const limit = depth === 0 ? Number.POSITIVE_INFINITY : depth;
    const graph = socialEntities.filter((entity) => {
      if (entity.id === origin.id) return true;
      const distance = distances.get(entity.id);
      return distance !== undefined && distance <= limit;
    });
    return graph;
  }, [depth, origin, socialEntities]);

  const people = useMemo(
    () =>
      graphEntities
        .filter((entity) => entity.kind === 'person')
        .sort((left, right) => left.name.localeCompare(right.name)),
    [graphEntities],
  );

  const toggleClass = (id: string) => {
    setVisibleClasses((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleCategoryExpanded = (id: string) => {
    setExpandedCategories((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const resetFilters = () => {
    setVisibleClasses(new Set(DEFAULT_VISIBLE));
    setInventoryOpen(true);
    setSocialOpen(true);
    onDepthChange(0);
    setPanelWidth(PANEL_DEFAULT_WIDTH);
    window.setTimeout(
      () => instance?.fitView({ padding: 0.22, duration: 250 }),
      0,
    );
  };

  const resetLayout = () => {
    setManualPositions({});
    window.setTimeout(
      () => instance?.fitView({ padding: 0.22, duration: 300 }),
      0,
    );
  };

  useEffect(() => {
    if (!instance) return;
    if (firstLayoutRef.current) {
      firstLayoutRef.current = false;
      return;
    }
    if (hasManualLayout) return;
    const timer = window.setTimeout(() => {
      instance.fitView({ padding: 0.22, duration: 250 });
    }, 90);
    return () => window.clearTimeout(timer);
  }, [visibleClasses, originId, instance, hasManualLayout]);

  useEffect(() => {
    if (!focusRequest || !instance) return;
    const node = instance.getNode(`social:entity:${focusRequest.entityId}`);
    if (!node) return;
    const position = node.positionAbsolute ?? node.position;
    const width = node.width ?? 0;
    const height = node.height ?? 0;
    instance.setCenter(position.x + width / 2, position.y + height / 2, {
      zoom: instance.getZoom(),
      duration: 300,
    });
  }, [focusRequest, instance]);

  const graph = useMemo(() => {
    const seeds: {
      id: string;
      type: 'social-entity' | 'social-attr';
      data: Record<string, unknown>;
      entityId?: string;
    }[] = [];
    const attributeLinks: SocialLink[] = [];
    const connectionMap = new Map<
      string,
      SocialLink & { reasons: string[] }
    >();
    const byEntity = new Map<string, Entity>();
    for (const entity of graphEntities) {
      byEntity.set(entity.id, entity);
      const isSocialMisc = entity.kind === 'social' || entity.kind === 'group';
      const classLabel = isSocialMisc
        ? propValue(entity, 'Class') || KIND_LABEL[entity.kind]
        : KIND_LABEL[entity.kind];
      const database =
        entity.kind === 'person'
          ? propValue(entity, 'Person ID')
            ? `person_${propValue(entity, 'Person ID')}.dbs`
            : 'people.dbs'
          : entity.kind === 'cookie'
            ? 'cookies.dbs'
            : propValue(entity, 'Source') || 'inventory';
      seeds.push({
        id: `social:entity:${entity.id}`,
        type: 'social-entity',
        entityId: entity.id,
        data: {
          kindLabel: classLabel,
          name: entity.name,
          subtitle: entity.subtitle,
          database,
          status: entity.status,
          origin: entity.id === origin?.id,
          icon: entityIcon(entity),
          onSelect: readOnly ? undefined : () => onSelect(entity.id),
          onEdit: readOnly ? undefined : () => onEditEntity(entity.id),
        },
      });
    }

    const attributes = new Map<
      string,
      {
        id: string;
        tone: string;
        kindLabel: string;
        value: string;
        entityId?: string;
      }
    >();

    for (const person of people) {
      const personNode = `social:entity:${person.id}`;
      for (const attribute of ATTRIBUTES) {
        const value = propValue(person, attribute.prop);
        if (!value) continue;
        const key = `${attribute.tone}:${value.toLowerCase()}`;
        let node = attributes.get(key);
        if (!node) {
          const id = `social:attr:${attributes.size}`;
          let entityId: string | undefined;
          if (attribute.prop === 'Domain') {
            entityId = entities.find(
              (item) =>
                (item.kind === 'domain' || item.kind === 'subdomain') &&
                item.name.toLowerCase() === value.toLowerCase(),
            )?.id;
          } else if (attribute.prop === 'Username') {
            entityId = entities.find(
              (item) =>
                item.kind === 'user' &&
                (item.name.toLowerCase() === value.toLowerCase() ||
                  propValue(item, 'Username').toLowerCase() ===
                    value.toLowerCase()),
            )?.id;
          }
          node = {
            id,
            tone: attribute.tone,
            kindLabel: attribute.kindLabel,
            value,
            entityId,
          };
          attributes.set(key, node);
          seeds.push({
            id,
            type: 'social-attr',
            entityId,
            data: {
              kindLabel: attribute.kindLabel,
              value,
              tone: attribute.tone,
            },
          });
        }
        attributeLinks.push({
          source: personNode,
          target: node.id,
          kind: 'attribute',
          family: 'identity',
        });
      }
    }

    for (const entity of graphEntities) {
      for (const connection of entity.connections ?? []) {
        if (!byEntity.has(connection.id)) continue;
        const source = `social:entity:${entity.id}`;
        const target = `social:entity:${connection.id}`;
        const key = [source, target].sort().join('|');
        let pair = connectionMap.get(key);
        if (!pair) {
          pair = {
            source,
            target,
            kind: 'connection',
            reasons: [],
          };
          connectionMap.set(key, pair);
        }
        if (connection.reason && !pair.reasons.includes(connection.reason)) {
          pair.reasons.push(connection.reason);
        }
      }
    }

    const connectionLinks = [...connectionMap.values()].map((pair) => {
      const sourceEntity = byEntity.get(
        pair.source.replace('social:entity:', ''),
      );
      const targetEntity = byEntity.get(
        pair.target.replace('social:entity:', ''),
      );
      const sourceTier = entityTier(sourceEntity);
      const targetTier = entityTier(targetEntity);
      const family: Tier =
        sourceTier === 'affiliation' || targetTier === 'affiliation'
          ? 'affiliation'
          : sourceTier === 'context' || targetTier === 'context'
            ? 'context'
            : 'identity';
      return { ...pair, family };
    });

    return {
      seeds,
      links: [...attributeLinks, ...connectionLinks],
      connections: connectionLinks,
    };
  }, [entities, graphEntities, origin, people, readOnly]);

  const autoPositions = useMemo(() => {
    const originNode = origin ? `social:entity:${origin.id}` : null;
    const entityNodes = graph.seeds.filter(
      (seed) => seed.type === 'social-entity',
    );
    const entityIds = new Set(entityNodes.map((seed) => seed.id));
    const entityKind = new Map<string, Entity>();
    for (const entity of graphEntities) {
      entityKind.set(`social:entity:${entity.id}`, entity);
    }

    const adjacency = new Map<string, string[]>();
    const addEdge = (a: string, b: string) => {
      if (!entityIds.has(a) || !entityIds.has(b)) return;
      adjacency.set(a, [...(adjacency.get(a) ?? []), b]);
      adjacency.set(b, [...(adjacency.get(b) ?? []), a]);
    };
    for (const link of graph.connections) addEdge(link.source, link.target);

    const distance = new Map<string, number>();
    if (originNode) {
      distance.set(originNode, 0);
      const queue = [originNode];
      while (queue.length) {
        const current = queue.shift()!;
        for (const next of adjacency.get(current) ?? []) {
          if (distance.has(next)) continue;
          distance.set(next, (distance.get(current) ?? 0) + 1);
          queue.push(next);
        }
      }
    }

    const points = new Map<string, { x: number; y: number }>();
    const orderedEntities = entityNodes
      .filter((seed) => seed.id !== originNode)
      .sort((left, right) => {
        const leftDistance = distance.get(left.id) ?? 1;
        const rightDistance = distance.get(right.id) ?? 1;
        if (leftDistance !== rightDistance) return leftDistance - rightDistance;
        return (left.entityId ?? '').localeCompare(right.entityId ?? '');
      });
    orderedEntities.forEach((seed, index) => {
      const ring = Math.max(1, distance.get(seed.id) ?? 1);
      const radius = 220 + (ring - 1) * 130;
      const angle =
        (index / Math.max(1, orderedEntities.length)) * Math.PI * 2 - Math.PI / 2;
      points.set(seed.id, {
        x: Math.cos(angle) * radius,
        y: Math.sin(angle) * radius,
      });
    });
    if (originNode) points.set(originNode, { x: 0, y: 0 });

    const attributeLinks = graph.links.filter(
      (link) => link.kind === 'attribute',
    );
    const attributesBySource = new Map<string, string[]>();
    for (const link of attributeLinks) {
      attributesBySource.set(link.source, [
        ...(attributesBySource.get(link.source) ?? []),
        link.target,
      ]);
    }
    for (const [personNode, attributeNodes] of attributesBySource) {
      const base = points.get(personNode) ?? { x: 0, y: 0 };
      attributeNodes.forEach((attributeNode, index) => {
        const angle =
          (index / Math.max(1, attributeNodes.length)) * Math.PI * 2 -
          Math.PI / 2;
        points.set(attributeNode, {
          x: base.x + Math.cos(angle) * 175,
          y: base.y + Math.sin(angle) * 175,
        });
      });
    }

    const nodeIds = graph.seeds.map((seed) => seed.id);
    const springs = graph.links
      .map((link) => ({
        a: link.source,
        b: link.target,
        kind: link.kind,
      }))
      .filter((link) => points.has(link.a) && points.has(link.b));

    for (let step = 0; step < 280; step += 1) {
      const fx = new Map<string, number>();
      const fy = new Map<string, number>();
      for (const id of nodeIds) {
        fx.set(id, 0);
        fy.set(id, 0);
      }
      for (let a = 0; a < nodeIds.length; a += 1) {
        for (let b = a + 1; b < nodeIds.length; b += 1) {
          const left = points.get(nodeIds[a])!;
          const right = points.get(nodeIds[b])!;
          let dx = left.x - right.x;
          let dy = left.y - right.y;
          let length = Math.hypot(dx, dy);
          if (length < 0.01) {
            dx = (a - b) * 0.01 + 0.01;
            dy = 0.01;
            length = Math.hypot(dx, dy);
          }
          const bothEntities =
            nodeIds[a].startsWith('social:entity:') &&
            nodeIds[b].startsWith('social:entity:');
          const minimum = bothEntities ? 250 : 175;
          if (length >= minimum) continue;
          const push = ((minimum - length) / length) * 0.24;
          fx.set(nodeIds[a], (fx.get(nodeIds[a]) ?? 0) + dx * push);
          fy.set(nodeIds[a], (fy.get(nodeIds[a]) ?? 0) + dy * push);
          fx.set(nodeIds[b], (fx.get(nodeIds[b]) ?? 0) - dx * push);
          fy.set(nodeIds[b], (fy.get(nodeIds[b]) ?? 0) - dy * push);
        }
      }
      for (const spring of springs) {
        const left = points.get(spring.a)!;
        const right = points.get(spring.b)!;
        let dx = right.x - left.x;
        let dy = right.y - left.y;
        const length = Math.max(1, Math.hypot(dx, dy));
        const ideal = spring.kind === 'attribute' ? 190 : 230;
        const pull = ((length - ideal) / length) * 0.035;
        fx.set(spring.a, (fx.get(spring.a) ?? 0) + dx * pull);
        fy.set(spring.a, (fy.get(spring.a) ?? 0) + dy * pull);
        fx.set(spring.b, (fx.get(spring.b) ?? 0) - dx * pull);
        fy.set(spring.b, (fy.get(spring.b) ?? 0) - dy * pull);
      }
      for (const id of nodeIds) {
        const point = points.get(id)!;
        fx.set(id, (fx.get(id) ?? 0) - point.x * 0.0028);
        fy.set(id, (fy.get(id) ?? 0) - point.y * 0.0028);
      }
      const cooling = 1 - step / 300;
      for (const id of nodeIds) {
        if (id === originNode) continue;
        const point = points.get(id)!;
        point.x += (fx.get(id) ?? 0) * cooling;
        point.y += (fy.get(id) ?? 0) * cooling;
      }
    }

    const result = new Map<string, { x: number; y: number }>();
    for (const id of nodeIds) {
      const point = points.get(id) ?? { x: 0, y: 0 };
      result.set(id, { x: Math.round(point.x), y: Math.round(point.y) });
    }
    return result;
  }, [graph, graphEntities, origin]);

  useEffect(() => {
    if (!autoShowAll || !instance) return;
    if (skipInitialReadOnlyFitRef.current) {
      skipInitialReadOnlyFitRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      instance.fitView({ padding: 0.22, duration: 200 });
    }, 100);
    return () => window.clearTimeout(timer);
  }, [autoShowAll, instance, autoPositions]);

  const positions = useMemo(() => {
    const merged = new Map(autoPositions);
    for (const [id, point] of Object.entries(manualPositions)) {
      if (merged.has(id)) merged.set(id, point);
    }
    return merged;
  }, [autoPositions, manualPositions]);

  const graphColors =
    scheme === 'light'
      ? {
          edge: '#ada79a',
          edgeActive: '#1f201e',
          edgeAffiliation: '#7f7a6f',
          dots: '#cbc5b9',
          miniPerson: '#1f201e',
          miniOther: '#8e887d',
          mask: 'rgba(222,219,211,0.75)',
        }
      : {
          edge: '#4e5867',
          edgeActive: '#eef0f4',
          edgeAffiliation: '#7e8795',
          dots: '#3a404b',
          miniPerson: '#eef0f4',
          miniOther: '#5d6673',
          mask: 'rgba(23,25,30,0.72)',
        };

  const baseNodes = useMemo<Node[]>(
    () =>
      graph.seeds.map((seed) => ({
        id: seed.id,
        type: seed.type,
        position: positions.get(seed.id) ?? { x: 0, y: 0 },
        data: seed.data,
        selected: Boolean(seed.entityId && seed.entityId === selectedId),
      })),
    [graph.seeds, positions, selectedId],
  );
  const [nodes, setNodes] = useState<Node[]>(baseNodes);
  const draggingRef = useRef(false);

  useEffect(() => {
    if (draggingRef.current) return;
    setNodes(baseNodes);
  }, [baseNodes]);

  const connectionCount = graph.connections.length;

  const edges = useMemo<Edge[]>(() => {
    const sizeFor = (id: string) =>
      nodeSizes[id] ??
      (id.startsWith('social:attr:')
        ? { width: 160, height: 60 }
        : { width: 200, height: 80 });

    const originNode = origin ? `social:entity:${origin.id}` : null;
    const selectedNode = selectedId
      ? `social:entity:${selectedId}`
      : null;

    const adjacency = new Map<
      string,
      { neighbor: string; index: number }[]
    >();
    graph.links.forEach((link, index) => {
      adjacency.set(link.source, [
        ...(adjacency.get(link.source) ?? []),
        { neighbor: link.target, index },
      ]);
      adjacency.set(link.target, [
        ...(adjacency.get(link.target) ?? []),
        { neighbor: link.source, index },
      ]);
    });

    let visibleIndexes: Set<number> | null = null;
    let highlightAll = false;

    if (selectedNode && originNode) {
      if (selectedNode === originNode) {
        highlightAll = true;
      } else if (adjacency.has(selectedNode)) {
        const parent = new Map<
          string,
          { node: string; edge: number }
        >();
        const seen = new Set<string>([originNode]);
        const queue = [originNode];
        while (queue.length) {
          const current = queue.shift()!;
          for (const edge of adjacency.get(current) ?? []) {
            if (seen.has(edge.neighbor)) continue;
            seen.add(edge.neighbor);
            parent.set(edge.neighbor, { node: current, edge: edge.index });
            queue.push(edge.neighbor);
          }
        }
        if (parent.has(selectedNode)) {
          visibleIndexes = new Set<number>();
          let current = selectedNode;
          while (current !== originNode) {
            const step = parent.get(current);
            if (!step) break;
            visibleIndexes.add(step.edge);
            current = step.node;
          }
          for (const edge of adjacency.get(selectedNode) ?? []) {
            visibleIndexes.add(edge.index);
          }
          highlightAll = true;
        }
      }
    }

    const hasSelection = Boolean(selectedNode && adjacency.has(selectedNode));

    return graph.links.map((link, index) => {
      const highlighted = Boolean(
        highlightAll &&
          (visibleIndexes ? visibleIndexes.has(index) : true),
      );
      const sourceSize = sizeFor(link.source);
      const targetSize = sizeFor(link.target);
      return {
        id: `social:edge:${index}`,
          source: link.source,
          target: link.target,
          type: 'social-link',
          data: {
            ...(link.reasons?.length
              ? { reasons: link.reasons }
              : link.reason
                ? { reasons: [link.reason] }
                : {}),
            sourceSize,
            targetSize,
          },
          animated: highlighted,
          style: {
            stroke: highlighted
              ? graphColors.edgeActive
              : graphColors.edge,
            strokeWidth: 1,
            opacity: highlighted ? 0.95 : hasSelection ? 0.4 : 0.55,
        },
      };
    });
  }, [
    graph.links,
    graphColors.edge,
    graphColors.edgeActive,
    nodeSizes,
    origin,
    selectedId,
  ]);

  const renderFilterSection = (
    title: string,
    filters: typeof INVENTORY_FILTERS,
    open: boolean,
    onToggleOpen: () => void,
  ) => (
    <div className="social-map__section">
      <button
        type="button"
        className="graph-tree__head"
        aria-expanded={open}
        onClick={onToggleOpen}
      >
        {open ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
        <span>{title}</span>
      </button>
      {open
        ? filters.map((filter) => {
            const Icon = filter.icon;
            const checked = visibleClasses.has(filter.id);
            const objects = allSocialEntities.filter(filter.match);
            const expanded = expandedCategories.has(filter.id);
            return (
              <div className="social-cat" key={filter.id}>
                <div
                  className={`social-cat__head ${checked ? '' : 'is-off'}`}
                >
                  <button
                    type="button"
                    className="social-cat__expand"
                    aria-label={
                      expanded ? 'Collapse objects' : 'Show objects'
                    }
                    disabled={!objects.length}
                    onClick={() => toggleCategoryExpanded(filter.id)}
                  >
                    {objects.length ? (
                      expanded ? (
                        <ChevronDown size={10} />
                      ) : (
                        <ChevronRight size={10} />
                      )
                    ) : (
                      <span className="social-cat__expand-empty" />
                    )}
                  </button>
                  <input
                    type="checkbox"
                    className="graph-tree__check"
                    checked={checked}
                    onChange={() => toggleClass(filter.id)}
                  />
                  <Icon size={11} />
                  <span className="graph-tree__label">{filter.label}</span>
                  <span className="graph-tree__meta">
                    {counts.get(filter.id) ?? 0}
                  </span>
                </div>
                {expanded ? (
                  <div className="social-cat__objects">
                    {objects.map((entity) => {
                      const isOrigin = entity.id === origin?.id;
                      return (
                        <button
                          type="button"
                          key={entity.id}
                          className={`social-cat__object ${
                            isOrigin ? 'is-origin' : ''
                          }`}
                          onClick={() => setOriginId(entity.id)}
                          title={`Set ${entity.name} as origin`}
                        >
                          <span className="social-cat__object-name">
                            {entity.name}
                          </span>
                          <span className="social-cat__object-meta">
                            {isOrigin ? 'ORIGIN' : entity.subtitle}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })
        : null}
    </div>
  );

  const graphPointerRef = usePointerMask<HTMLDivElement>();

  return (
    <div
      ref={graphPointerRef}
      className={`graph social-graph${readOnly ? ' is-readonly' : ''}${
        embedded ? ' is-embedded' : ''
      }`}
    >
      <div className="graph__canvas">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onInit={(flow) => {
            instanceRef.current = flow;
            setInstance(flow);
            if (viewportRef.current) flow.setViewport(viewportRef.current);
          }}
          onNodeClick={(_, node) => {
            if (readOnly) return;
            const entityId = (node.data as { entityId?: string } | undefined)
              ?.entityId;
            if (entityId) onSelect(entityId);
          }}
          onNodesChange={(changes) => {
            setNodes((current) => applyNodeChanges(changes, current));
            let nextSizes: Record<
              string,
              { width: number; height: number }
            > | null = null;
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
              nextSizes = nextSizes ?? { ...nodeSizes };
              nextSizes[change.id] = { width, height };
            }
            if (nextSizes) setNodeSizes(nextSizes);
          }}
          onNodeDragStart={() => {
            if (!readOnly) draggingRef.current = true;
          }}
          onNodeDragStop={(_, node) => {
            if (readOnly) return;
            draggingRef.current = false;
            setManualPositions((previous) => ({
              ...previous,
              [node.id]: node.position,
            }));
          }}
          onMoveEnd={(_, nextViewport) => {
            viewportRef.current = nextViewport;
            if (!usesPersistence) return;
            try {
              window.localStorage.setItem(
                storageKey,
                JSON.stringify({
                  visible: [...visibleClasses],
                  width: panelWidth,
                  inventoryOpen,
                  socialOpen,
                  originId,
                  positions: manualPositions,
                  viewport: autoShowAll ? undefined : nextViewport,
                }),
              );
            } catch {
              // ignore unavailable storage
            }
          }}
          onNodeDoubleClick={(_, node) => {
            if (readOnly) return;
            const entityId = (node.data as { entityId?: string } | undefined)
              ?.entityId;
            if (entityId) onEditEntity(entityId);
          }}
          zoomOnDoubleClick={false}
          fitView={!restoreStoredViewport}
          fitViewOptions={{ padding: 0.22 }}
          minZoom={0.15}
          maxZoom={1.8}
          proOptions={{ hideAttribution: true }}
          nodesDraggable={!readOnly}
          nodesConnectable={false}
          elementsSelectable={!readOnly}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={26}
            size={1}
            color={graphColors.dots}
          />
          <MiniMap
            pannable
            zoomable
            nodeColor={(node) =>
              node.type === 'social-entity'
                ? graphColors.miniPerson
                : graphColors.miniOther
            }
            maskColor={graphColors.mask}
          />
        </ReactFlow>

        <div className="social-tools">
          <span className="social-tools__origin">
            <Crosshair size={12} />
            <span>
              ORIGIN <strong>{origin?.name ?? 'none'}</strong>
            </span>
          </span>
        </div>

        <div className="social-graph__legend">
          <span className="eyebrow">Social graph</span>
          <span>
            {people.length} {people.length === 1 ? 'person' : 'people'} ·{' '}
            {graphEntities.length}{' '}
            {graphEntities.length === 1 ? 'object' : 'objects'} ·{' '}
            {connectionCount} connections
          </span>
        </div>
        {!allSocialEntities.length ? (
          <div className="graph__empty">
            <Users size={26} strokeWidth={1.3} />
            <strong>No social objects yet</strong>
            <span>
              Add people, groups or social-misc objects to see them connected
              here.
            </span>
          </div>
        ) : !socialEntities.length ? (
          <div className="graph__empty">
            <Users size={26} strokeWidth={1.3} />
            <strong>No social objects selected</strong>
            <span>Enable object categories in the Surface map.</span>
          </div>
        ) : !graphEntities.length ? (
          <div className="graph__empty">
            <Users size={26} strokeWidth={1.3} />
            <strong>Select an origin</strong>
            <span>Choose a node as the origin in the Surface map.</span>
          </div>
        ) : null}
      </div>

      <div className="graph__overlay" style={{ width: panelWidth }}>
        <div
          className="graph__resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize social panel"
          onPointerDown={(event) => {
            event.preventDefault();
            dragRef.current = {
              startX: event.clientX,
              startWidth: panelWidth,
            };
            document.body.style.cursor = 'col-resize';
            const onMove = (moveEvent: PointerEvent) => {
              if (!dragRef.current) return;
              setPanelWidth(
                clampWidth(
                  dragRef.current.startWidth +
                    (moveEvent.clientX - dragRef.current.startX),
                ),
              );
            };
            const onUp = () => {
              dragRef.current = null;
              document.body.style.cursor = '';
              window.removeEventListener('pointermove', onMove);
              window.removeEventListener('pointerup', onUp);
            };
            window.addEventListener('pointermove', onMove);
            window.addEventListener('pointerup', onUp);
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
                title="Reset layout"
                aria-label="Reset social graph layout"
                onClick={resetLayout}
              >
                <LayoutGrid size={11} />
              </button>
              <button
                type="button"
                className="icon-btn"
                style={{ width: 22, height: 22 }}
                title="Reset filters"
                aria-label="Reset social graph filters"
                onClick={resetFilters}
              >
                <RotateCcw size={11} />
              </button>
              <button
                type="button"
                className="icon-btn"
                style={{ width: 22, height: 22 }}
                title="Fit view"
                aria-label="Fit social graph view"
                onClick={() =>
                  instance?.fitView({ padding: 0.22, duration: 300 })
                }
              >
                <Maximize2 size={12} />
              </button>
            </div>
          </div>
          <div className="graph-panel__body graph-panel__body--scroll">
            <div className="graph-tree social-map">
              {renderFilterSection(
                'Inventory',
                INVENTORY_FILTERS,
                inventoryOpen,
                () => setInventoryOpen((value) => !value),
              )}
              {renderFilterSection(
                'Social-misc',
                SOCIAL_FILTERS,
                socialOpen,
                () => setSocialOpen((value) => !value),
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
