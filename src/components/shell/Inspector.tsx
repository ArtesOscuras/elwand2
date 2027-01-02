import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Crosshair,
  Download,
  File as FileIcon,
  FileText,
  History,
  Pencil,
  Radar,
  Flame,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Entity,
  EntityConnection,
  GraphFocusTarget,
  Report,
  WorkspaceFile,
  WorkspaceId,
} from '../../types';
import {
  entityChildren,
  entityParent,
  KIND_ICON,
  KIND_LABEL,
  entityIcon,
} from '../../lib/entityMeta';
import { FILE_KIND_ICON, FILE_KIND_LABEL } from '../../lib/fileMeta';
import { propValue } from '../../lib/domainUtils';
import { canEditEntity } from '../inventory/EntityEditDialog';
import type { SessionMeta, SessionStats } from '../../data/types';
import { USER_TOOLS } from '../../console/tools';
import { loadTrafficHistory, type TrafficExchange } from '../../api/traffic';
import { Button, SectionLabel, StatusDot, Tag } from '../ui/primitives';
import { httpStatusTone } from '../../lib/httpStatus';

function downloadFile(file: WorkspaceFile) {
  if (file.rawUrl) {
    const anchor = document.createElement('a');
    anchor.href = file.rawUrl;
    anchor.download = file.name;
    anchor.click();
    return;
  }
  const blob = new Blob([file.content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = file.name;
  anchor.click();
  URL.revokeObjectURL(url);
}

function isIpv4(value: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(value.trim());
}

function isIpv6(value: string): boolean {
  const text = value.trim();
  return text.includes(':') && !isIpv4(text);
}

function hostIpFor(entity: Entity, entities: Entity[]): string {
  const host =
    propValue(entity, 'Domain') ||
    propValue(entity, 'Target') ||
    propValue(entity, 'FQDN');
  if (!host) return '';
  if (isIpv4(host) || isIpv6(host)) return host.trim();
  const hostLower = host.toLowerCase();
  const candidates: string[] = [];
  const add = (value: string) => {
    const text = String(value || '').trim();
    if (text && text !== '—' && !candidates.includes(text)) candidates.push(text);
  };
  const addEntity = (item: Entity) => {
    add(propValue(item, 'IP'));
    add(propValue(item, 'IPv6'));
    add(propValue(item, 'IPV6'));
  };
  for (const item of entities) {
    if (item.kind === 'subdomain' && item.name.toLowerCase() === hostLower) {
      addEntity(item);
    }
    if (item.kind === 'domain' && item.name.toLowerCase() === hostLower) {
      addEntity(item);
      for (const relation of item.relations) {
        if (relation.kind !== 'machine') continue;
        const machine = entities.find((candidate) => candidate.id === relation.id);
        if (machine) addEntity(machine);
      }
    }
    if (
      item.kind === 'machine' &&
      propValue(item, 'Domain').toLowerCase() === hostLower
    ) {
      addEntity(item);
    }
  }
  const ipv4 = candidates.find(isIpv4);
  if (ipv4) return ipv4;
  const ipv6 = candidates.find(isIpv6);
  return ipv6 || candidates[0] || '';
}

function serviceEntityFor(entity: Entity, entities: Entity[]): Entity | undefined {
  if (entity.parentId) {
    const direct = entities.find(
      (item) => item.id === entity.parentId && item.kind === 'service',
    );
    if (direct) return direct;
  }
  const host =
    propValue(entity, 'Domain') || propValue(entity, 'Target');
  const port = propValue(entity, 'Port').split('/')[0];
  if (!host || !port) return undefined;
  const parents = new Set<string>();
  for (const item of entities) {
    const name = item.kind === 'machine' ? propValue(item, 'IP') || item.name : item.name;
    if (
      (item.kind === 'domain' ||
        item.kind === 'subdomain' ||
        item.kind === 'machine') &&
      name.toLowerCase() === host.toLowerCase()
    ) {
      parents.add(item.id);
    }
  }
  return entities.find(
    (item) =>
      item.kind === 'service' &&
      item.parentId &&
      parents.has(item.parentId) &&
      propValue(item, 'Port').split('/')[0] === port,
  );
}

function entityUrlFor(entity: Entity): string {
  const port = propValue(entity, 'Port').split('/')[0];
  const protocol = (() => {
    const explicit =
      propValue(entity, 'Protocol') || propValue(entity, 'Scheme');
    const text = explicit.toLowerCase();
    if (text === 'https' || text === 'http') return text;
    if (port === '443' || port === '8443') return 'https';
    if (port === '80' || port === '8080') return 'http';
    return 'https';
  })();
  const withPort = (host: string) =>
    port &&
    !((protocol === 'https' && port === '443') ||
      (protocol === 'http' && port === '80'))
      ? `${host}:${port}`
      : host;

  if (entity.kind === 'directory' || entity.kind === 'endpoint') {
    const host = propValue(entity, 'Domain') || propValue(entity, 'Target');
    if (!host) return '';
    const path = entity.name.startsWith('/') ? entity.name : `/${entity.name}`;
    return `${protocol}://${withPort(host)}${path}`;
  }
  if (entity.kind === 'domain' || entity.kind === 'subdomain') {
    return `${protocol}://${entity.name}/`;
  }
  if (entity.kind === 'machine') {
    return `https://${propValue(entity, 'IP') || entity.name}/`;
  }
  if (entity.kind === 'service') {
    const relation = entity.relations.find(
      (item) =>
        item.kind === 'domain' ||
        item.kind === 'subdomain' ||
        item.kind === 'machine',
    );
    if (relation?.label) {
      return `${protocol}://${withPort(relation.label)}/`;
    }
  }
  return '';
}

function historyTime(ts: number): string {
  try {
    return new Date(ts * 1000).toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '—';
  }
}

function historyBytes(value: number): string {
  if (!value) return '—';
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

export function Inspector({
  workspace,
  sessionId,
  entity,
  report,
  file,
  session,
  entities,
  onClose,
  onSelectEntity,
  onOpenGraph,
  onFocusGraph,
  onSetOrigin,
  onEditEntity,
  onOpenConnection,
  social,
  onTombstoneEntity,
  onRecoverEntity,
  onRemoveEntity,
  onOpenRequest,
  onSetHot,
  onOpenHotDialog,
  tombstoned,
  onResize,
  agentRunning,
  stats,
  providerLabel,
  modelLabel,
}: {
  workspace: WorkspaceId;
  sessionId: string;
  entity?: Entity;
  report?: Report;
  file?: WorkspaceFile;
  session?: SessionMeta;
  entities: Entity[];
  onClose: () => void;
  onSelectEntity: (id: string, entity?: Entity) => void;
  onOpenGraph: (id: string) => void;
  onFocusGraph?: (target: Omit<GraphFocusTarget, 'nonce'>) => void;
  onSetOrigin?: (entity: Entity) => void;
  onEditEntity?: (entity: Entity) => void;
  onOpenConnection?: (source: Entity, connection: EntityConnection) => void;
  social?: boolean;
  onTombstoneEntity?: (entity: Entity) => void;
  onRecoverEntity?: (entity: Entity) => void;
  onRemoveEntity?: (entity: Entity) => void;
  onOpenRequest?: (
    exchangeId: string,
    tab?: 'history' | 'repeater',
  ) => void;
  onSetHot?: (
    entity: Entity,
    hot: boolean,
    reason?: string,
  ) => Promise<void> | void;
  onOpenHotDialog?: (entity: Entity) => void;
  tombstoned?: boolean;
  onResize: (width: number) => void;
  agentRunning: boolean;
  stats: SessionStats;
  providerLabel: string;
  modelLabel: string;
}) {
  const [copied, setCopied] = useState(false);
  const [hotBusy, setHotBusy] = useState(false);
  const [endpointQuery, setEndpointQuery] = useState('');
  const [endpointOpen, setEndpointOpen] = useState(false);
  const [endpointIndex, setEndpointIndex] = useState(0);
  const [history, setHistory] = useState<TrafficExchange[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const dragRef = useRef<{ startX: number; startW: number } | null>(null);
  const endpointSearchRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const move = (event: PointerEvent) => {
      if (!dragRef.current) return;
      const next = dragRef.current.startW + (dragRef.current.startX - event.clientX);
      onResize(Math.max(260, Math.min(560, next)));
    };
    const up = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      document.body.style.cursor = '';
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [onResize]);

  useEffect(() => {
    if (!endpointOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!endpointSearchRef.current?.contains(event.target as Node)) {
        setEndpointOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [endpointOpen]);

  const endpointSuggestions = useMemo(() => {
    const normalizePath = (value: string) => {
      const trimmed = String(value || '/').trim();
      const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
      const compact = withLeading.replace(/\/+/g, '/');
      if (compact === '/') return '/';
      return compact.replace(/\/+$/, '') || '/';
    };
    const findHost = (domain: string) => {
      const lower = domain.toLowerCase();
      const exact = entities.find(
        (item) =>
          item.kind === 'subdomain' && item.name.toLowerCase() === lower,
      );
      if (exact) return exact;
      const root = entities.find(
        (item) => item.kind === 'domain' && item.name.toLowerCase() === lower,
      );
      if (!root) return undefined;
      return entities.find(
        (item) =>
          item.kind === 'subdomain' &&
          item.name === '[self]' &&
          item.parentId === root.id,
      );
    };

    const map = new Map<
      string,
      { entity: Entity; domain: string; path: string; virtual: boolean }
    >();
    const add = (
      source: Entity,
      domain: string,
      path: string,
      host: Entity,
      virtual: boolean,
    ) => {
      const key = `${domain.toLowerCase()}|${path.toLowerCase()}`;
      const existing = map.get(key);
      if (existing) {
        if (!existing.virtual) {
          if (existing.entity.kind === 'directory' || source.kind !== 'directory') {
            return;
          }
        } else if (!virtual) {
          // Real entries always replace virtual prefixes.
        } else {
          return;
        }
      }
      let item = source;
      if (virtual) {
        const nodeId = `endpoint-tree:${host.id}:${path}`;
        const protocol =
          (propValue(source, 'Protocol') ||
            propValue(source, 'Scheme') ||
            'https').toLowerCase();
        const port = propValue(source, 'Port').split('/')[0];
        item = {
          id: `graph-path:${nodeId}`,
          kind: 'directory',
          name: path,
          subtitle: `${protocol}://${domain}${path}`,
          status: 'unknown',
          risk: 'low',
          tags: ['web', 'graph'],
          firstSeen: '—',
          lastSeen: '—',
          parentId: host.id,
          props: [
            { label: 'Domain', value: domain, mono: true },
            { label: 'Port', value: port, mono: true },
            { label: 'Protocol', value: protocol },
            { label: 'Source', value: 'graph path' },
          ],
          relations: [],
        };
      }
      map.set(key, { entity: item, domain, path, virtual });
    };

    for (const item of entities) {
      if (item.kind !== 'directory' && item.kind !== 'endpoint') continue;
      const domain = propValue(item, 'Domain') || propValue(item, 'Target');
      if (!domain) continue;
      const path = normalizePath(propValue(item, 'Path') || item.name);
      const host = findHost(domain);
      if (host) {
        add(item, domain, '/', host, path !== '/');
      }
      if (!host) {
        add(item, domain, path, item, false);
        continue;
      }
      const segments = path.split('/').filter(Boolean);
      let accumulated = '';
      for (const segment of segments) {
        accumulated += `/${segment}`;
        add(item, domain, accumulated, host, accumulated !== path);
      }
    }
    return [...map.values()];
  }, [entities]);

  const endpointMatches = useMemo(() => {
    const query = endpointQuery.trim().toLowerCase();
    if (!query) return [];
    const bare = query.replace(/^\/+/, '');
    const normalizedQuery = `/${bare}`;
    const score = (path: string) => {
      const lower = path.toLowerCase();
      const base = lower.split('/').filter(Boolean).pop() || '';
      if (lower === query || lower === normalizedQuery) return 0;
      if (base === bare) return 1;
      if (lower.startsWith(normalizedQuery)) return 2;
      if (lower.includes(bare)) return 3;
      return Number.POSITIVE_INFINITY;
    };
    return endpointSuggestions
      .map((item) => ({ ...item, rank: score(item.path) }))
      .filter((item) => Number.isFinite(item.rank))
      .sort(
        (left, right) =>
          left.rank - right.rank ||
          left.path.length - right.path.length ||
          left.path.localeCompare(right.path) ||
          left.domain.localeCompare(right.domain),
      )
      .slice(0, 20);
  }, [endpointSuggestions, endpointQuery]);

  const selectEndpointSearch = (item: {
    entity: Entity;
    virtual: boolean;
  }) => {
    onSelectEntity(
      item.entity.id,
      item.virtual ? item.entity : undefined,
    );
    setEndpointQuery('');
    setEndpointOpen(false);
    setEndpointIndex(0);
  };

  const historyTarget = useMemo(() => {
    if (
      !entity ||
      (entity.kind !== 'directory' && entity.kind !== 'endpoint')
    ) {
      return null;
    }
    const host = propValue(entity, 'Domain') || propValue(entity, 'Target');
    const path = propValue(entity, 'Path') || entity.name;
    if (!host || !path) return null;
    return {
      host,
      path: path.startsWith('/') ? path : `/${path}`,
    };
  }, [entity]);

  useEffect(() => {
    if (!sessionId || !historyTarget) {
      setHistory([]);
      setHistoryError(null);
      setHistoryLoading(false);
      return;
    }
    let cancelled = false;
    const load = async (initial: boolean) => {
      if (initial) setHistoryLoading(true);
      try {
        const items = await loadTrafficHistory(
          sessionId,
          historyTarget.host,
          historyTarget.path,
          20,
        );
        if (!cancelled) {
          setHistory(items);
          setHistoryError(null);
        }
      } catch (error) {
        if (!cancelled) {
          setHistoryError(
            error instanceof Error ? error.message : String(error),
          );
        }
      } finally {
        if (!cancelled && initial) setHistoryLoading(false);
      }
    };
    void load(true);
    const timer = window.setInterval(() => {
      void load(false);
    }, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [sessionId, historyTarget?.host, historyTarget?.path]);

  const copyId = () => {
    const id = entity?.id ?? report?.id ?? file?.path ?? session?.id;
    if (!id) return;
    void navigator.clipboard?.writeText(id);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  };

  const copyEntityUrl = () => {
    const url = entity ? entityUrlFor(entity) : '';
    if (!url) return;
    void navigator.clipboard?.writeText(url);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  };

  const Icon = entity ? entityIcon(entity) : FileText;
  const entityHot = entity
    ? ['true', '1', 'yes', 'on'].includes(
        propValue(entity, 'Hot').trim().toLowerCase(),
      )
    : false;
  const parent = entity ? entityParent(entities, entity) : undefined;
  const serviceEntity = entity ? serviceEntityFor(entity, entities) : undefined;
  const children = entity ? entityChildren(entities, entity.id) : [];
  const relationItems = entity
    ? entity.relations.filter(
        (relation) =>
          relation.id !== parent?.id &&
          !children.some((child) => child.id === relation.id),
      )
    : [];
  const entityProps = entity
    ? entity.kind === 'directory' || entity.kind === 'endpoint'
      ? (() => {
          const list = entity.props
            .filter((prop) => prop.label !== 'Path' && prop.label !== 'URL')
            .map((prop) => {
              if (prop.label === 'Scheme') {
                return { ...prop, label: 'Protocol' };
              }
              if (prop.label === 'Source') {
                const value =
                  prop.value === 'manage_endpoint'
                    ? 'agent'
                    : prop.value === 'graph path'
                      ? 'graph'
                      : prop.value;
                return { ...prop, value };
              }
              return prop;
            });
          const ip = hostIpFor(entity, entities);
          const domainIndex = list.findIndex((prop) => prop.label === 'Domain');
          if (!ip || domainIndex < 0) return list;
          return [
            ...list.slice(0, domainIndex + 1),
            { label: 'IP', value: ip, mono: true },
            ...list.slice(domainIndex + 1),
          ];
        })()
      : entity.props
    : [];
  const FileKindIcon = file ? FILE_KIND_ICON[file.kind] : FileIcon;

  return (
    <aside className="inspector" aria-label="Inspector">
      <div
        className="inspector__resizer"
        aria-hidden="true"
        onPointerDown={(event) => {
          const rect = event.currentTarget.parentElement?.getBoundingClientRect();
          dragRef.current = { startX: event.clientX, startW: rect?.width ?? 260 };
          document.body.style.cursor = 'col-resize';
          event.preventDefault();
        }}
      />
      <div className="inspector__head">
        <span className="eyebrow">Inspector</span>
        <div className="inspector-search" ref={endpointSearchRef}>
          <Search size={11} />
          <input
            className="inspector-search__input"
            value={endpointQuery}
            placeholder="Find endpoint…"
            aria-label="Search endpoints"
            spellCheck={false}
            onChange={(event) => {
              setEndpointQuery(event.target.value);
              setEndpointOpen(Boolean(event.target.value.trim()));
              setEndpointIndex(0);
            }}
            onFocus={() => {
              if (endpointQuery.trim()) setEndpointOpen(true);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setEndpointOpen(false);
                return;
              }
              if (!endpointOpen) return;
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setEndpointIndex((value) =>
                  Math.min(value + 1, Math.max(0, endpointMatches.length - 1)),
                );
                return;
              }
              if (event.key === 'ArrowUp') {
                event.preventDefault();
                setEndpointIndex((value) => Math.max(0, value - 1));
                return;
              }
              if (event.key === 'Enter' && endpointMatches[endpointIndex]) {
                event.preventDefault();
                selectEndpointSearch(endpointMatches[endpointIndex]);
              }
            }}
          />
          {endpointOpen && endpointQuery.trim() ? (
            <div className="inspector-search__menu" role="listbox">
              {endpointMatches.length ? (
                endpointMatches.map((item, index) => (
                  <button
                    type="button"
                    key={item.entity.id}
                    role="option"
                    aria-selected={index === endpointIndex}
                    className={`inspector-search__item ${
                      index === endpointIndex ? 'is-active' : ''
                    }`}
                    onMouseEnter={() => setEndpointIndex(index)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => selectEndpointSearch(item)}
                  >
                    <span className="inspector-search__path">
                      {item.entity.name}
                    </span>
                    {item.domain ? (
                      <span className="inspector-search__domain">
                        {item.domain}
                      </span>
                    ) : null}
                  </button>
                ))
              ) : (
                <div className="inspector-search__empty">
                  No endpoints found
                </div>
              )}
            </div>
          ) : null}
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close inspector">
          <X size={14} />
        </button>
      </div>

      <div className="inspector__body">
        {workspace === 'agent' ? (
          <>
            <SectionLabel>Run context</SectionLabel>
            <div className="prop-list">
              <div className="prop">
                <span className="prop__label">Mode</span>
                <span className="prop__value is-mono">agent</span>
              </div>
              <div className="prop">
                <span className="prop__label">Provider</span>
                <span className="prop__value is-mono">{providerLabel}</span>
              </div>
              <div className="prop">
                <span className="prop__label">Model</span>
                <span className="prop__value is-mono">{modelLabel}</span>
              </div>
              <div className="prop">
                <span className="prop__label">State</span>
                <span className="prop__value">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                    <StatusDot status={agentRunning ? 'online' : 'unknown'} />
                    {agentRunning ? 'executing turn' : 'waiting for input'}
                  </span>
                </span>
              </div>
              <div className="prop">
                <span className="prop__label">Messages</span>
                <span className="prop__value is-mono">
                  {stats.messages.toLocaleString()}
                </span>
              </div>
              <div className="prop">
                <span className="prop__label">Tool calls</span>
                <span className="prop__value is-mono">
                  {stats.toolCalls.toLocaleString()}
                </span>
              </div>
              <div className="prop">
                <span className="prop__label">Artifacts</span>
                <span className="prop__value is-mono">{stats.files}</span>
              </div>
              <div className="prop">
                <span className="prop__label">Console</span>
                <span className="prop__value is-mono">
                  {stats.consoleSegments.toLocaleString()} segments
                </span>
              </div>
              <div className="prop">
                <span className="prop__label">Tokens</span>
                <span className="prop__value is-mono">
                  {stats.apiTokens.toLocaleString()}
                </span>
              </div>
              <div className="prop">
                <span className="prop__label">Session</span>
                <span className="prop__value is-mono">
                  {(stats.sessionBytes / 1024 / 1024).toFixed(1)} MB
                </span>
              </div>
            </div>
          </>
        ) : null}

        {workspace === 'tools' ? (
          <>
            <SectionLabel>Main tools</SectionLabel>
            <div className="prop-list">
              <div className="prop">
                <span className="prop__label">Workflows</span>
                <span className="prop__value is-mono">{USER_TOOLS.length}</span>
              </div>
              <div className="prop">
                <span className="prop__label">Output</span>
                <span className="prop__value">streamed</span>
              </div>
              <div className="prop">
                <span className="prop__label">Session</span>
                <span className="prop__value is-mono">
                  {stats.consoleSegments.toLocaleString()} segments
                </span>
              </div>
            </div>
            <SectionLabel>How to run</SectionLabel>
            <p className="inspector-note">
              Open a workflow, fill its options and press Run. Output streams in
              the tool panel and the active session inventory refreshes when the
              tool finishes.
            </p>
          </>
        ) : null}

        {entity ? (
          <>
            <div className="inspector__hero" style={{ marginTop: workspace === 'agent' ? 18 : 0 }}>
              <span className="inspector__avatar">
                <Icon size={17} strokeWidth={1.6} />
              </span>
              <div style={{ minWidth: 0 }}>
                <div className="inspector__name">{entity.name}</div>
              </div>
            </div>

            <SectionLabel>Properties</SectionLabel>
            <div className="prop-list">
              {entityProps.map((prop) => (
                <div className="prop" key={prop.label}>
                  <span className="prop__label">{prop.label}</span>
                  {(() => {
                    const target =
                      prop.label === 'Domain'
                        ? ({ kind: 'host', value: prop.value } as const)
                        : prop.label === 'IP'
                          ? ({ kind: 'machine', value: prop.value } as const)
                          : prop.label === 'Port' && serviceEntity
                            ? ({ kind: 'service', value: serviceEntity.id } as const)
                            : null;
                    if (!target || !onFocusGraph) {
                      return (
                        <span className={`prop__value ${prop.mono ? 'is-mono' : ''}`}>
                          {prop.value}
                        </span>
                      );
                    }
                    return (
                      <button
                        type="button"
                        className={`prop__value prop__value--link ${
                          prop.mono ? 'is-mono' : ''
                        }`}
                        onClick={() => onFocusGraph(target)}
                        title="Focus in graph"
                      >
                        {prop.value}
                      </button>
                    );
                  })()}
                </div>
              ))}
            </div>

            {children.length ? (
              <>
                <SectionLabel>Children · {children.length}</SectionLabel>
                <div className="relation-list">
                  {children.slice(0, 8).map((child) => {
                    const ChildIcon = entityIcon(child);
                    return (
                      <button
                        type="button"
                        className="relation"
                        key={child.id}
                        onClick={() => onSelectEntity(child.id)}
                      >
                        <ChildIcon size={12} />
                        <span className="relation__label">{child.name}</span>
                        <StatusDot status={child.status} />
                      </button>
                    );
                  })}
                </div>
                {children.length > 8 ? (
                  <div className="relation__more">+{children.length - 8} more in inventory</div>
                ) : null}
              </>
            ) : null}

            {relationItems.length ? (
              <>
                <SectionLabel>Relations · {relationItems.length}</SectionLabel>
                <div className="relation-list">
                  {relationItems.map((relation) => (
                    <button
                      type="button"
                      className="relation"
                      key={`${relation.kind}-${relation.id}-${relation.label}`}
                      onClick={() => onSelectEntity(relation.id)}
                    >
                      <span className="relation__kind">{relation.kind}</span>
                      <span className="relation__label">{relation.label}</span>
                      <span className="mono" style={{ fontSize: 'var(--fs-8)', color: 'var(--text-muted)' }}>
                        ↗
                      </span>
                    </button>
                  ))}
                </div>
              </>
            ) : null}

            <SectionLabel>Actions</SectionLabel>
            <div className="inspector__actions">
              <Button size="sm" onClick={() => onOpenGraph(entity.id)}>
                <Crosshair size={12} /> Focus graph
              </Button>
              {social ? (
                <Button
                  size="sm"
                  onClick={() => onSetOrigin?.(entity)}
                  title="Use this object as the social graph origin"
                >
                  <Crosshair size={12} /> Set origin
                </Button>
              ) : (
                <Button size="sm" onClick={copyEntityUrl}>
                  {copied ? 'Copied' : 'Copy URL'}
                </Button>
              )}
              {entity.kind === 'directory' || entity.kind === 'endpoint' ? (
                <Button
                  size="sm"
                  className={entityHot ? 'is-hot' : ''}
                  disabled={hotBusy}
                  onClick={() => {
                    if (entityHot) {
                      setHotBusy(true);
                      Promise.resolve(onSetHot?.(entity, false, ''))
                        .catch((error) => {
                          window.alert(
                            error instanceof Error ? error.message : String(error),
                          );
                        })
                        .finally(() => setHotBusy(false));
                    } else {
                      onOpenHotDialog?.(entity);
                    }
                  }}
                  title={
                    entityHot
                      ? 'Unmark endpoint as hot'
                      : 'Mark endpoint as hot'
                  }
                >
                  <Flame size={12} /> Set hot
                </Button>
              ) : canEditEntity(entity) ? (
                <Button
                  size="sm"
                  onClick={() => onEditEntity?.(entity)}
                  title="Edit this object"
                >
                  <Pencil size={12} /> Edit
                </Button>
              ) : null}
              {entity.kind === 'directory' || entity.kind === 'endpoint' ? (
                tombstoned ? (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => onRecoverEntity?.(entity)}
                    title="Recover from tombstone"
                  >
                    Recover
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => onTombstoneEntity?.(entity)}
                    title="Mark as tombstone"
                  >
                    Remove
                  </Button>
                )
              ) : (
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => onRemoveEntity?.(entity)}
                  title="Delete permanently"
                >
                  <Trash2 size={12} /> Remove
                </Button>
              )}
            </div>

            {entity.kind === 'directory' || entity.kind === 'endpoint' ? (
              historyTarget ? (
                <>
                  <SectionLabel>History · {history.length}</SectionLabel>
                  <div className="inspector-history">
                    {historyLoading && !history.length ? (
                      <div className="inspector-history__empty">Loading…</div>
                    ) : null}
                    {historyError ? (
                      <div className="inspector-history__empty">
                        {historyError}
                      </div>
                    ) : null}
                    {history.map((item) => (
                      <button
                        type="button"
                        className="inspector-history__row"
                        key={item.id}
                        title={item.url}
                        onClick={() => onOpenRequest?.(item.id)}
                      >
                        <div className="inspector-history__line">
                          <span className="inspector-history__time">
                            {historyTime(item.ts)}
                          </span>
                          <span className="inspector-history__method">
                            {item.method}
                          </span>
                          <span
                            className={`inspector-history__status is-${httpStatusTone(
                              item.status,
                            )}`}
                          >
                            {item.status ?? '—'}
                          </span>
                          <span className="inspector-history__meta">
                            {item.duration_ms}ms · {historyBytes(item.resp_len)}
                          </span>
                        </div>
                        <div className="inspector-history__path">
                          {item.path}
                        </div>
                      </button>
                    ))}
                    {!history.length && !historyLoading && !historyError ? (
                      <div className="inspector-history__empty">
                        No requests recorded for this endpoint.
                      </div>
                    ) : null}
                  </div>
                </>
              ) : null
            ) : null}

            {social ? (
              <>
                <SectionLabel>
                  Connections · {entity.connections?.length ?? 0}
                </SectionLabel>
                <div className="inspector-history">
                  {(entity.connections ?? []).map((connection) => {
                    const target = entities.find(
                      (item) => item.id === connection.id,
                    );
                    const ConnIcon = target
                      ? entityIcon(target)
                      : KIND_ICON[
                          (connection.kind as keyof typeof KIND_ICON) ??
                            'social'
                        ] ?? KIND_ICON.social;
                    const label = target
                      ? target.kind === 'social' || target.kind === 'group'
                        ? propValue(target, 'Class') ||
                          KIND_LABEL[target.kind]
                        : KIND_LABEL[target.kind]
                      : connection.kind
                        ? KIND_LABEL[
                            connection.kind as keyof typeof KIND_LABEL
                          ] ?? connection.kind
                        : 'Object';
                    return (
                      <button
                        type="button"
                        className="inspector-history__row"
                        key={`${connection.connectionId ?? connection.id}-${connection.reason}`}
                        title={connection.reason}
                        onClick={() =>
                          onOpenConnection?.(entity, connection)
                        }
                      >
                        <div className="inspector-history__line">
                          <span
                            className="inspector-history__method"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 5,
                              minWidth: 0,
                            }}
                          >
                            <ConnIcon size={11} />
                            {label}
                          </span>
                          <span className="inspector-history__meta">
                            {connection.direction === 'incoming' ? '←' : '→'}{' '}
                            {connection.reason}
                          </span>
                        </div>
                        <div className="inspector-history__path">
                          {connection.name || connection.id}
                        </div>
                      </button>
                    );
                  })}
                  {!entity.connections?.length ? (
                    <div className="inspector-history__empty">
                      No connections for this object.
                    </div>
                  ) : null}
                </div>
              </>
            ) : null}
          </>
        ) : file ? (
          <>
            <div className="inspector__hero">
              <span className="inspector__avatar">
                <FileKindIcon size={17} strokeWidth={1.6} />
              </span>
              <div style={{ minWidth: 0 }}>
                <div className="inspector__name">{file.name}</div>
                <div className="inspector__sub">{file.path}</div>
                <div style={{ display: 'flex', gap: 5, marginTop: 7, flexWrap: 'wrap' }}>
                  <Tag>{FILE_KIND_LABEL[file.kind]}</Tag>
                  {file.missing ? <Tag tone="warn">not embedded</Tag> : null}
                  {file.tags.slice(0, 3).map((tag) => (
                    <Tag key={tag}>{tag}</Tag>
                  ))}
                </div>
              </div>
            </div>
            <SectionLabel>File</SectionLabel>
            <div className="prop-list">
              <div className="prop">
                <span className="prop__label">Size</span>
                <span className="prop__value is-mono">{file.size}</span>
              </div>
              <div className="prop">
                <span className="prop__label">Lines</span>
                <span className="prop__value is-mono">{file.lines.toLocaleString()}</span>
              </div>
              <div className="prop">
                <span className="prop__label">Updated</span>
                <span className="prop__value is-mono">{file.updated}</span>
              </div>
              <div className="prop">
                <span className="prop__label">Source</span>
                <span className="prop__value">{file.generatedBy}</span>
              </div>
              <div className="prop">
                <span className="prop__label">Path</span>
                <span className="prop__value is-mono">{file.path}</span>
              </div>
            </div>
            <SectionLabel>Actions</SectionLabel>
            <div className="inspector__actions">
              <Button size="sm" onClick={copyId}>
                {copied ? 'Copied' : 'Copy path'}
              </Button>
              <Button size="sm" onClick={() => downloadFile(file)}>
                <Download size={12} /> Download
              </Button>
            </div>
          </>
        ) : session ? (
          <>
            <div className="inspector__hero">
              <span className="inspector__avatar">
                <History size={17} strokeWidth={1.6} />
              </span>
              <div style={{ minWidth: 0 }}>
                <div className="inspector__name">{session.name}</div>
                <div className="inspector__sub">{session.id}</div>
                <div style={{ display: 'flex', gap: 6, marginTop: 7, flexWrap: 'wrap' }}>
                  {session.active ? <Tag solid>active</Tag> : <Tag>inactive</Tag>}
                  {session.target ? <Tag>{session.target}</Tag> : null}
                </div>
              </div>
            </div>
            <SectionLabel>Session</SectionLabel>
            <div className="prop-list">
              <div className="prop">
                <span className="prop__label">Created</span>
                <span className="prop__value is-mono">{session.created || '—'}</span>
              </div>
              <div className="prop">
                <span className="prop__label">Updated</span>
                <span className="prop__value is-mono">{session.updated || '—'}</span>
              </div>
              <div className="prop">
                <span className="prop__label">Target</span>
                <span className="prop__value">{session.target || '—'}</span>
              </div>
              <div className="prop">
                <span className="prop__label">Notes</span>
                <span className="prop__value">{session.notes || '—'}</span>
              </div>
              <div className="prop">
                <span className="prop__label">Mode</span>
                <span className="prop__value is-mono">{session.mode || 'agent'}</span>
              </div>
            </div>
          </>
        ) : report ? (
          <>
            <div className="inspector__hero">
              <span className="inspector__avatar">
                <FileText size={17} strokeWidth={1.6} />
              </span>
              <div style={{ minWidth: 0 }}>
                <div className="inspector__name">{report.title}</div>
                <div className="inspector__sub">
                  {report.type} · updated {report.updated}
                </div>
              </div>
            </div>
            <SectionLabel>Report</SectionLabel>
            <div className="prop-list">
              <div className="prop">
                <span className="prop__label">Type</span>
                <span className="prop__value is-mono">{report.type}</span>
              </div>
              <div className="prop">
                <span className="prop__label">Updated</span>
                <span className="prop__value is-mono">{report.updated}</span>
              </div>
              <div className="prop">
                <span className="prop__label">Source</span>
                <span className="prop__value">
                  {report.id.startsWith('reports/') ? report.id : 'session 03'}
                </span>
              </div>
              <div className="prop">
                <span className="prop__label">Summary</span>
                <span className="prop__value">{report.summary}</span>
              </div>
            </div>
            <SectionLabel>Actions</SectionLabel>
            <div className="inspector__actions">
              <Button size="sm" variant="primary">
                Export
              </Button>
              <Button size="sm">Copy</Button>
            </div>
          </>
        ) : workspace === 'tools' ? null : (
          <div className="empty">
            <Radar size={20} strokeWidth={1.4} />
            Select a node or row
          </div>
        )}
      </div>
    </aside>
  );
}
