import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Globe2, Share2 } from 'lucide-react';
import type { Entity, GraphFocusTarget, SchemeId } from '../../types';
import { loadTraffic } from '../../api/traffic';
import type { AgentProxyRequest } from '../../api/agent';
import { GraphWorkspace } from '../../workspaces/GraphWorkspace';
import { SocialGraph } from '../../workspaces/SocialGraph';

type ActivityView = 'network' | 'social';

export interface AgentGraphEvent {
  id: string;
  name: string;
  phase: 'running' | 'done' | 'error';
  args?: string;
  output?: string;
  engine?: string;
  query?: string;
  num_results?: number;
  results?: { domain: string; title: string; url?: string }[];
  result_count?: number;
  duration_ms?: number;
  origin?: string;
  path?: string;
  method?: string;
  browser?: string;
  cookies?: string[];
  content_type?: string;
  body_preview?: string;
  url?: string;
  command?: string;
  started_at?: number;
  exit_code?: number;
  proxy_requests?: AgentProxyRequest[];
  progress_text?: string;
  browser_url?: string;
  browser_steps?: { action: string; detail: string }[];
  inventory_action?: string;
  inventory_param?: string;
  inventory_object?: string;
  inventory_details?: string;
  inventory_footer?: string;
  endpoint_action?: string;
  endpoint_scheme?: string;
  endpoint_path?: string;
  endpoint_note?: string;
  endpoint_footer?: string;
  file_path?: string;
}

const SOCIAL_ACTIVITY_KINDS = new Set<Entity['kind']>([
  'person',
  'social',
  'group',
]);

function socialActivitySignature(
  entities: Entity[],
  sessionOrigin?: string | null,
): string {
  const rows = entities
    .filter((entity) => SOCIAL_ACTIVITY_KINDS.has(entity.kind))
    .map((entity) =>
      JSON.stringify({
        id: entity.id,
        kind: entity.kind,
        name: entity.name,
        subtitle: entity.subtitle,
        status: entity.status,
        tags: entity.tags,
        props: entity.props.map((prop) => [prop.label, String(prop.value)]),
        connections: (entity.connections ?? []).map((connection) => [
          connection.id,
          connection.name ?? '',
          connection.kind ?? '',
          connection.reason,
          connection.direction ?? '',
          connection.connectionId ?? '',
        ]),
      }),
    )
    .sort();
  return `${sessionOrigin ?? ''}|${rows.join('\n')}`;
}

interface PendingEndpointFocus {
  id: string;
  host: string;
  path: string;
  scheme: string;
  port: number;
  nonce: number;
}

function entityPropValue(entity: Entity, label: string): string {
  const value = entity.props.find((prop) => prop.label === label)?.value;
  return value == null ? '' : String(value);
}

function normalizeEndpointPath(value: string): string {
  const trimmed = String(value || '/').trim();
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  const compact = withLeading.replace(/\/+/g, '/');
  if (compact === '/') return '/';
  return compact.replace(/\/+$/, '') || '/';
}

function findEndpointEntity(
  entities: Entity[],
  target: PendingEndpointFocus,
): Entity | undefined {
  const host = target.host.trim().toLowerCase();
  const path = normalizeEndpointPath(
    String(target.path || '/').split('?')[0].split('#')[0],
  );
  if (!host) return undefined;
  const candidates = entities.filter((entity) => {
    if (entity.kind !== 'directory' && entity.kind !== 'endpoint') {
      return false;
    }
    const entityHost = (
      entityPropValue(entity, 'Domain') ||
      entityPropValue(entity, 'Target')
    )
      .trim()
      .toLowerCase();
    if (entityHost !== host) return false;
    return (
      normalizeEndpointPath(entityPropValue(entity, 'Path') || entity.name) ===
      path
    );
  });
  if (!candidates.length) return undefined;
  const score = (entity: Entity) => {
    let value = 0;
    if (
      entityPropValue(entity, 'Scheme').toLowerCase() ===
      target.scheme.toLowerCase()
    ) {
      value += 2;
    }
    if (
      (Number.parseInt(entityPropValue(entity, 'Port'), 10) || 0) ===
      target.port
    ) {
      value += 1;
    }
    return value;
  };
  return [...candidates].sort((left, right) => score(right) - score(left))[0];
}

const ENGINE_LABELS: Record<string, string> = {
  ddgs: 'DDGS',
  deepseek: 'DeepSeek',
  opencode: 'OpenCode',
  exa: 'Exa',
  firecrawl: 'Firecrawl',
  parallel: 'Parallel',
  tavily: 'Tavily',
  tinyfish: 'Tinyfish',
  keenable: 'Keenable',
  brave: 'Brave',
  list_engines: 'List engines',
};

function formatEngineName(value?: string): string {
  const key = String(value || '').trim().toLowerCase();
  if (!key) return '';
  return ENGINE_LABELS[key] ?? key.charAt(0).toUpperCase() + key.slice(1);
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms)) return '—';
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

function formatCookieNames(cookies?: string[]): string {
  const names = Array.from(
    new Set((cookies ?? []).map((name) => String(name || '').trim()).filter(Boolean)),
  );
  if (!names.length) return 'none';
  const limit = 5;
  const shown = names.slice(0, limit).join(', ');
  return names.length > limit ? `${shown}, +${names.length - limit} more` : shown;
}

function buildEndpoint(origin?: string, path?: string): string {
  const rawOrigin = (origin || '').trim();
  const rawPath = (path || '').trim();
  if (!rawOrigin) return rawPath;
  if (!rawPath) return rawOrigin.replace(/\/+$/, '');
  if (/^https?:\/\//i.test(rawPath)) return rawPath;
  return (
    rawOrigin.replace(/\/+$/, '') +
    (rawPath.startsWith('/') ? rawPath : `/${rawPath}`)
  );
}

function EndpointParts({ endpoint }: { endpoint: string }) {
  const queryIndex = endpoint.indexOf('?');
  const basePart = queryIndex >= 0 ? endpoint.slice(0, queryIndex) : endpoint;
  const queryPart = queryIndex >= 0 ? endpoint.slice(queryIndex + 1) : '';
  const lastSlash = basePart.lastIndexOf('/');
  const prefix = lastSlash >= 0 ? basePart.slice(0, lastSlash + 1) : '';
  const last = lastSlash >= 0 ? basePart.slice(lastSlash + 1) : basePart;
  const params = queryPart ? queryPart.split('&') : [];

  return (
    <>
      {prefix}
      {last ? (
        <span className="agent-graph-event__endpoint-last">{last}</span>
      ) : null}
      {queryIndex >= 0 ? (
        <>
          {'?'}
          {params.map((param, index) => {
            const eq = param.indexOf('=');
            const key = eq >= 0 ? param.slice(0, eq) : param;
            const value = eq >= 0 ? param.slice(eq + 1) : null;
            return (
              <span key={`${param}-${index}`}>
                {index > 0 ? '&' : ''}
                <span className="agent-graph-event__endpoint-params">
                  {key}
                </span>
                {value !== null ? (
                  <>
                    {'='}
                    <span className="agent-graph-event__endpoint-value">
                      {value}
                    </span>
                  </>
                ) : null}
              </span>
            );
          })}
        </>
      ) : null}
    </>
  );
}

function FetchEndpoint({
  origin,
  path,
}: {
  origin?: string;
  path?: string;
}) {
  const endpoint = buildEndpoint(origin, path);
  if (!endpoint) {
    return <span className="agent-graph-event__endpoint">—</span>;
  }
  return (
    <span className="agent-graph-event__endpoint">
      <EndpointParts endpoint={endpoint} />
    </span>
  );
}

function renderHighlightedCommand(command: string): ReactNode[] {
  const chars: { char: string; green: boolean }[] = [];
  const stack: { quote: '' | "'" | '"' }[] = [];
  let ctx: { quote: '' | "'" | '"' } = { quote: '' };
  let expectCommand = true;
  let commandWord = false;
  let index = 0;

  const push = (text: string, green: boolean) => {
    for (const char of text) chars.push({ char, green });
  };

  while (index < command.length) {
    const ch = command[index];
    const next = command[index + 1];

    if (ch === '\\' && ctx.quote !== "'" && index + 1 < command.length) {
      push(ch + command[index + 1], commandWord);
      index += 2;
      continue;
    }

    if (ctx.quote === "'") {
      push(ch, commandWord);
      if (ch === "'") ctx.quote = '';
      index += 1;
      continue;
    }

    if (ctx.quote === '"') {
      if (ch === '"') {
        push(ch, commandWord);
        ctx.quote = '';
        index += 1;
        continue;
      }
      if (ch === '$' && next === '(') {
        commandWord = false;
        push('$(', false);
        stack.push({ quote: ctx.quote });
        ctx = { quote: '' };
        expectCommand = true;
        index += 2;
        continue;
      }
      push(ch, commandWord);
      index += 1;
      continue;
    }

    if (ch === "'" || ch === '"') {
      push(ch, commandWord);
      ctx.quote = ch;
      index += 1;
      continue;
    }

    if (ch === '$' && next === '(') {
      commandWord = false;
      push('$(', false);
      stack.push({ quote: ctx.quote });
      ctx = { quote: '' };
      expectCommand = true;
      index += 2;
      continue;
    }

    if (ch === ')' && stack.length > 0) {
      commandWord = false;
      push(ch, false);
      ctx = stack.pop()!;
      expectCommand = false;
      index += 1;
      continue;
    }

    if (ch === ';' || ch === '|' || ch === '\n') {
      commandWord = false;
      push(ch, false);
      expectCommand = true;
      index += 1;
      continue;
    }

    if (/\s/.test(ch)) {
      commandWord = false;
      push(ch, false);
      index += 1;
      continue;
    }

    if (expectCommand) {
      expectCommand = false;
      commandWord = true;
    }

    push(ch, commandWord);
    index += 1;
  }

  const nodes: ReactNode[] = [];
  let start = 0;
  while (start < chars.length) {
    let end = start + 1;
    while (end < chars.length && chars[end].green === chars[start].green) {
      end += 1;
    }
    const text = chars
      .slice(start, end)
      .map((entry) => entry.char)
      .join('');
    nodes.push(
      chars[start].green ? (
        <span key={start} className="agent-graph-event__command-name">
          {text}
        </span>
      ) : (
        text
      ),
    );
    start = end;
  }
  return nodes;
}

function ProxyRequestLine({ request }: { request: AgentProxyRequest }) {
  const wrapRef = useRef<HTMLSpanElement | null>(null);
  const measureRef = useRef<HTMLSpanElement | null>(null);
  const [displayUrl, setDisplayUrl] = useState(request.url);

  useLayoutEffect(() => {
    const wrapper = wrapRef.current;
    const measure = measureRef.current;
    if (!wrapper || !measure) return;
    const update = () => {
      const fullWidth = measure.getBoundingClientRect().width;
      const maxWidth = wrapper.clientWidth;
      if (!maxWidth || !request.url) {
        setDisplayUrl(request.url);
        return;
      }
      if (fullWidth <= maxWidth + 0.5) {
        setDisplayUrl(request.url);
        return;
      }
      const chars = Array.from(request.url);
      const charWidth = fullWidth / Math.max(1, chars.length);
      const fitChars = Math.max(1, Math.floor(maxWidth / charWidth) - 1);
      setDisplayUrl(`…${chars.slice(-fitChars).join('')}`);
    };
    update();
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    observer?.observe(wrapper);
    window.addEventListener('resize', update);
    let cancelled = false;
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!cancelled) update();
      });
    }
    return () => {
      cancelled = true;
      observer?.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [request.url]);

  return (
    <div className="agent-graph-event__proxy">
      <span className="agent-graph-event__proxy-method">
        {request.method || 'GET'}
      </span>
      <span
        ref={wrapRef}
        className="agent-graph-event__proxy-url"
        title={request.url}
      >
        <span
          ref={measureRef}
          className="agent-graph-event__proxy-url-measure"
          aria-hidden="true"
        >
          {request.url}
        </span>
        <EndpointParts endpoint={displayUrl} />
      </span>
    </div>
  );
}

function ManageEndpointPath({ path }: { path: string }) {
  const wrapRef = useRef<HTMLSpanElement | null>(null);
  const measureRef = useRef<HTMLSpanElement | null>(null);
  const [displayPath, setDisplayPath] = useState(path);

  useLayoutEffect(() => {
    const wrapper = wrapRef.current;
    const measure = measureRef.current;
    if (!wrapper || !measure) {
      setDisplayPath(path);
      return;
    }
    const update = () => {
      const maxWidth = wrapper.clientWidth;
      const fullWidth = measure.getBoundingClientRect().width;
      if (!maxWidth || !path) {
        setDisplayPath(path);
        return;
      }
      if (fullWidth <= maxWidth + 0.5) {
        setDisplayPath(path);
        return;
      }
      const chars = Array.from(path);
      const charWidth = fullWidth / Math.max(1, chars.length);
      const fitChars = Math.max(1, Math.floor(maxWidth / charWidth) - 1);
      setDisplayPath(`…${chars.slice(-fitChars).join('')}`);
    };
    update();
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    observer?.observe(wrapper);
    window.addEventListener('resize', update);
    let cancelled = false;
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!cancelled) update();
      });
    }
    return () => {
      cancelled = true;
      observer?.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [path]);

  return (
    <span
      ref={wrapRef}
      className="agent-graph-event__manage-endpoint-target"
      title={path}
    >
      <span
        ref={measureRef}
        className="agent-graph-event__manage-endpoint-target-measure"
        aria-hidden="true"
      >
        {path}
      </span>
      <span className="agent-graph-event__manage-endpoint-target-text">
        {displayPath}
      </span>
    </span>
  );
}

const MAX_BASH_PROXY_REQUESTS = 3;

function mergeProxyRequests(
  current: AgentProxyRequest[],
  incoming: AgentProxyRequest[],
): AgentProxyRequest[] {
  const map = new Map<string, AgentProxyRequest>();
  for (const request of [...current, ...incoming]) {
    const key =
      request.id ||
      `${request.ts ?? ''}:${request.method}:${request.url}`;
    if (!map.has(key)) map.set(key, request);
  }
  return Array.from(map.values())
    .sort(
      (left, right) =>
        (left.ts ?? 0) - (right.ts ?? 0) ||
        String(left.id || '').localeCompare(String(right.id || '')),
    )
    .slice(-MAX_BASH_PROXY_REQUESTS);
}

function WebsearchQuery({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [centered, setCentered] = useState(false);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const lines = Array.from(range.getClientRects()).filter(
        (rect) => rect.width > 0,
      );
      setCentered(lines.length <= 1);
    };
    measure();
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(element);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [text]);

  return (
    <div
      ref={ref}
      className={`agent-graph-event__query${centered ? ' is-centered' : ''}`}
    >
      {text || '—'}
    </div>
  );
}

export function AgentActivityPanel({
  sessionId,
  live,
  entities,
  scheme,
  tombstones,
  showTombstones,
  hiddenStatusCodes,
  hiddenSizeRange,
  sessionOrigin,
  selectedId,
  endpointFocusEnabled,
  onSelect,
  onEditEntity,
  graphEvent,
  onRefresh,
}: {
  sessionId: string;
  live: boolean;
  entities: Entity[];
  scheme: SchemeId;
  tombstones?: Set<string>;
  showTombstones?: boolean;
  hiddenStatusCodes?: number[];
  hiddenSizeRange?: string;
  sessionOrigin?: string | null;
  selectedId: string | null;
  endpointFocusEnabled: boolean;
  onSelect: (id: string, entity?: Entity) => void;
  onEditEntity: (id: string) => void;
  graphEvent?: AgentGraphEvent | null;
  onRefresh?: () => void;
}) {
  const [view, setView] = useState<ActivityView>('network');
  const [focusRequest, setFocusRequest] = useState<GraphFocusTarget | null>(
    null,
  );
  const [pendingEndpoints, setPendingEndpoints] = useState<
    PendingEndpointFocus[]
  >([]);
  const [liveBash, setLiveBash] = useState<{
    id: string;
    requests: AgentProxyRequest[];
  } | null>(null);
  const socialSignature = useMemo(
    () => socialActivitySignature(entities, sessionOrigin),
    [entities, sessionOrigin],
  );
  const previousSocialRef = useRef<string | null>(null);
  const trafficCursorRef = useRef<{
    ts: number;
    id: string;
    total: number;
  } | null>(null);
  const onRefreshRef = useRef(onRefresh);
  const endpointFocusRef = useRef(endpointFocusEnabled);

  useEffect(() => {
    onRefreshRef.current = onRefresh;
  }, [onRefresh]);

  useEffect(() => {
    endpointFocusRef.current = endpointFocusEnabled;
  }, [endpointFocusEnabled]);

  useEffect(() => {
    setView('network');
    setFocusRequest(null);
    setPendingEndpoints([]);
    previousSocialRef.current = null;
    trafficCursorRef.current = null;
  }, [sessionId]);

  useEffect(() => {
    if (!endpointFocusEnabled) {
      setPendingEndpoints([]);
      setFocusRequest(null);
    }
  }, [endpointFocusEnabled]);

  useEffect(() => {
    if (!endpointFocusEnabled || pendingEndpoints.length === 0) return;
    let match:
      | {
          index: number;
          target: PendingEndpointFocus;
          entity: Entity;
        }
      | undefined;
    for (let index = 0; index < pendingEndpoints.length; index += 1) {
      const target = pendingEndpoints[index];
      const entity = findEndpointEntity(entities, target);
      if (entity) {
        match = { index, target, entity };
        break;
      }
    }
    if (!match) return;
    setFocusRequest({
      kind: 'entity',
      value: match.entity.id,
      nonce: Date.now(),
    });
    const matchedId = match.target.id;
    setPendingEndpoints((current) => {
      const index = current.findIndex((item) => item.id === matchedId);
      return index >= 0 ? current.slice(0, index) : current;
    });
  }, [endpointFocusEnabled, entities, pendingEndpoints]);

  useEffect(() => {
    if (!endpointFocusEnabled || pendingEndpoints.length === 0) return;
    const refreshTimer = window.setInterval(() => {
      onRefreshRef.current?.();
    }, 1000);
    const clearTimer = window.setTimeout(() => {
      setPendingEndpoints([]);
    }, 12000);
    return () => {
      window.clearInterval(refreshTimer);
      window.clearTimeout(clearTimer);
    };
  }, [endpointFocusEnabled, pendingEndpoints]);

  useEffect(() => {
    if (previousSocialRef.current === null) {
      previousSocialRef.current = socialSignature;
      return;
    }
    if (previousSocialRef.current !== socialSignature) {
      previousSocialRef.current = socialSignature;
      setView('social');
    }
  }, [socialSignature]);

  useEffect(() => {
    if (!live) return;
    let cancelled = false;
    let busy = false;
    const tick = async () => {
      if (cancelled || busy) return;
      busy = true;
      try {
        const result = await loadTraffic(sessionId, { limit: 50 });
        if (cancelled) return;
        const latest = result.items[0];
        const cursor = trafficCursorRef.current;
        if (!latest) {
          if (!cursor) {
            trafficCursorRef.current = { ts: 0, id: '', total: result.total };
          }
          return;
        }
        if (!cursor) {
          trafficCursorRef.current = {
            ts: latest.ts,
            id: latest.id,
            total: result.total,
          };
          if (endpointFocusRef.current) {
            setPendingEndpoints((current) => {
              if (current.some((item) => item.id === latest.id)) return current;
              return [
                {
                  id: latest.id,
                  host: latest.host,
                  path: latest.path,
                  scheme: latest.scheme,
                  port: latest.port,
                  nonce: Date.now(),
                },
                ...current,
              ].slice(0, 20);
            });
          }
          return;
        }
        const changed =
          result.total > cursor.total ||
          latest.ts > cursor.ts ||
          (latest.ts === cursor.ts && latest.id !== cursor.id);
        if (!changed) return;
        let fresh = result.items.filter(
          (item) =>
            item.ts > cursor.ts ||
            (item.ts === cursor.ts && item.id !== cursor.id),
        );
        if (!fresh.length && result.total > cursor.total) fresh = [latest];
        trafficCursorRef.current = {
          ts: latest.ts,
          id: latest.id,
          total: result.total,
        };
        setView('network');
        onRefreshRef.current?.();
        if (endpointFocusRef.current && fresh.length) {
          const nonce = Date.now();
          const additions = fresh.map((item, index) => ({
            id: item.id,
            host: item.host,
            path: item.path,
            scheme: item.scheme,
            port: item.port,
            nonce: nonce + index,
          }));
          setPendingEndpoints((current) => {
            const existingIds = new Set(current.map((item) => item.id));
            const next = additions.filter((item) => !existingIds.has(item.id));
            return [...next, ...current].slice(0, 20);
          });
        }
      } catch {
        // Traffic may be unavailable while the session proxy is starting.
      } finally {
        busy = false;
      }
    };
    void tick();
    const timer = window.setInterval(() => {
      void tick();
    }, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [live, sessionId]);

  useEffect(() => {
    if (!live) return;
    if (
      !graphEvent ||
      graphEvent.name !== 'bash' ||
      graphEvent.phase !== 'running' ||
      typeof graphEvent.started_at !== 'number'
    ) {
      return;
    }
    const startedAt = graphEvent.started_at;
    const eventId = graphEvent.id;
    let cancelled = false;
    let busy = false;
    const tick = async () => {
      if (cancelled || busy) return;
      busy = true;
      try {
        const result = await loadTraffic(sessionId, { limit: 200 });
        if (cancelled) return;
        const fresh: AgentProxyRequest[] = result.items
          .filter((item) => item.ts >= startedAt - 0.02)
          .map((item) => ({
            id: item.id,
            method: item.method,
            url: item.url,
            ts: item.ts,
          }));
        if (!fresh.length) return;
        setLiveBash((current) => ({
          id: eventId,
          requests: mergeProxyRequests(
            current && current.id === eventId ? current.requests : [],
            fresh,
          ),
        }));
      } catch {
        // Traffic may be unavailable while the session proxy is starting.
      } finally {
        busy = false;
      }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), 500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [live, sessionId, graphEvent]);

  const bashProxyRequests = useMemo(() => {
    if (!graphEvent || graphEvent.name !== 'bash') return [];
    const liveRequests =
      liveBash && liveBash.id === graphEvent.id ? liveBash.requests : [];
    return mergeProxyRequests(liveRequests, graphEvent.proxy_requests ?? []);
  }, [graphEvent, liveBash]);

  return (
    <div className="agent-viz">
      <div className="agent-viz__body">
        <div
          className="mode-tabs agent-viz__tabs"
          role="tablist"
          aria-label="Model activity view"
        >
          {(
            [
              ['network', 'Network', Globe2],
              ['social', 'Social', Share2],
            ] as [ActivityView, string, typeof Globe2][]
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={view === id}
              className={`mode-tab ${view === id ? 'is-active' : ''}`}
              onClick={() => setView(id)}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Icon size={11} strokeWidth={1.8} />
                {label}
              </span>
            </button>
          ))}
        </div>
        {view === 'network' ? (
          <GraphWorkspace
            embedded
            key={`activity-network:${sessionId}`}
            scheme={scheme}
            sessionId={sessionId}
            entities={entities}
            selectedId={selectedId}
            onSelect={onSelect}
            tombstones={tombstones}
            showTombstones={showTombstones}
            hiddenStatusCodes={hiddenStatusCodes}
            hiddenSizeRange={hiddenSizeRange}
            focusRequest={endpointFocusEnabled ? focusRequest : null}
            onFocusConsumed={() => setFocusRequest(null)}
            autoFocusEnabled={endpointFocusEnabled}
            persistStateKey={`nice-elwand-agent-graph-v1:${sessionId}`}
          />
        ) : (
          <SocialGraph
            embedded
            key={`activity-social:${sessionId}`}
            entities={entities}
            sessionId={sessionId}
            selectedId={selectedId}
            depth={0}
            onDepthChange={() => {}}
            onSelect={(id) => onSelect(id)}
            onEditEntity={onEditEntity}
            sessionOrigin={sessionOrigin}
            scheme={scheme}
            persistStateKey={`nice-elwand-agent-social-graph-v1:${sessionId}`}
          />
        )}
        {graphEvent ? (
          <div
            key={graphEvent.id}
            className={`agent-graph-event is-${graphEvent.phase}`}
            role="status"
            aria-live="polite"
            data-tool={graphEvent.name}
          >
            <div className="agent-graph-event__title">{graphEvent.name}</div>
            {graphEvent.name === 'websearch' && graphEvent.engine ? (
              <div className="agent-graph-event__engine">
                {formatEngineName(graphEvent.engine)}
              </div>
            ) : (graphEvent.name === 'webfetch' ||
                graphEvent.name === 'browser') &&
              graphEvent.browser ? (
              <div className="agent-graph-event__engine">
                {graphEvent.browser}
              </div>
            ) : null}
            <div
              className={`agent-graph-event__status is-${graphEvent.phase}`}
            >
              <span className="agent-graph-event__led" />
              {graphEvent.phase === 'running'
                ? 'running'
                : graphEvent.phase === 'error'
                  ? 'error'
                  : 'done'}
            </div>
            {graphEvent.name === 'websearch' ? (
              <>
                <div className="agent-graph-event__websearch">
                  <WebsearchQuery text={graphEvent.query || '—'} />
                  {graphEvent.results?.length ? (
                    <div className="agent-graph-event__results">
                      {graphEvent.results.slice(0, 3).map((result, index) => (
                        <div
                          className="agent-graph-event__result"
                          key={`${result.url || result.domain}-${index}`}
                        >
                          <span
                            className="agent-graph-event__result-domain"
                            title={result.domain}
                          >
                            {result.domain}
                          </span>
                          <span
                            className="agent-graph-event__result-title"
                            title={result.title}
                          >
                            {result.title}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
                <div className="agent-graph-event__footer">
                  {graphEvent.result_count !== undefined ? (
                    <>
                      <span>{graphEvent.result_count} results</span>
                      {graphEvent.duration_ms !== undefined ? (
                        <span>· {formatDuration(graphEvent.duration_ms)}</span>
                      ) : null}
                    </>
                  ) : graphEvent.phase === 'running' ? (
                    <span>searching…</span>
                  ) : null}
                </div>
              </>
            ) : graphEvent.name === 'webfetch' ? (
              <div className="agent-graph-event__webfetch">
                <div className="agent-graph-event__request">
                  <span className="agent-graph-event__method">
                    {graphEvent.method || 'GET'}
                  </span>
                  <FetchEndpoint
                    origin={graphEvent.origin}
                    path={graphEvent.path}
                  />
                </div>
                {graphEvent.content_type ||
                (graphEvent.cookies && graphEvent.cookies.length > 0) ? (
                  <div className="agent-graph-event__cookies-row">
                    {graphEvent.content_type ? (
                      <span className="agent-graph-event__content-type">
                        {graphEvent.content_type}
                      </span>
                    ) : null}
                    {graphEvent.cookies && graphEvent.cookies.length > 0 ? (
                      <span className="agent-graph-event__cookies">
                        {formatCookieNames(graphEvent.cookies)}
                      </span>
                    ) : null}
                  </div>
                ) : null}
                {graphEvent.body_preview !== undefined ? (
                  <span className="agent-graph-event__value">
                    {graphEvent.body_preview || '—'}
                  </span>
                ) : null}
              </div>
            ) : graphEvent.name === 'bash' ? (
              <div className="agent-graph-event__bash">
                <div className="agent-graph-event__command">
                  <span className="agent-graph-event__prompt">$ </span>
                  {renderHighlightedCommand(graphEvent.command || '—')}
                </div>
                {graphEvent.exit_code !== undefined ? (
                  <div className="agent-graph-event__footer">
                    <span>exit {graphEvent.exit_code}</span>
                  </div>
                ) : null}
              </div>
            ) : graphEvent.name === 'read' || graphEvent.name === 'write' ? (
              <div className="agent-graph-event__file-path">
                {graphEvent.file_path || '—'}
              </div>
            ) : graphEvent.name === 'progress_append' ? (
              <div className="agent-graph-event__progress">
                <div className="agent-graph-event__progress-text">
                  Updating progress.md file...
                </div>
                {graphEvent.phase !== 'running' &&
                (graphEvent.output || '').trim() ? (
                  <div className="agent-graph-event__footer">
                    <span>{(graphEvent.output || '').trim()}</span>
                  </div>
                ) : null}
              </div>
            ) : graphEvent.name === 'browser' ? (
              <div className="agent-graph-event__browser">
                <div className="agent-graph-event__browser-url">
                  <EndpointParts endpoint={graphEvent.browser_url || 'about:blank'} />
                </div>
                {graphEvent.browser_steps?.length ? (
                  <div className="agent-graph-event__browser-log">
                    {graphEvent.browser_steps.slice(-3).map((step, index) => (
                      <div
                        className="agent-graph-event__browser-step"
                        key={`${step.action}-${index}`}
                      >
                        <span className="agent-graph-event__browser-action">
                          {step.action}
                        </span>
                        <span className="agent-graph-event__browser-detail">
                          {step.detail}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : graphEvent.name === 'inventory' ? (
              <div className="agent-graph-event__inventory">
                <div className="agent-graph-event__inventory-head">
                  <span className="agent-graph-event__inventory-action">
                    {graphEvent.inventory_action || 'inventory'}
                    {graphEvent.inventory_param ? (
                      <span className="agent-graph-event__inventory-action-param">
                        {' '}· {graphEvent.inventory_param}
                      </span>
                    ) : null}
                  </span>
                  {graphEvent.inventory_object ? (
                    <span className="agent-graph-event__inventory-object">
                      {graphEvent.inventory_object}
                    </span>
                  ) : null}
                </div>
                {graphEvent.inventory_details ? (
                  <div className="agent-graph-event__inventory-details">
                    {graphEvent.inventory_details}
                  </div>
                ) : null}
                {graphEvent.inventory_footer ? (
                  <div className="agent-graph-event__footer">
                    <span>{graphEvent.inventory_footer}</span>
                  </div>
                ) : null}
              </div>
            ) : graphEvent.name === 'manage_endpoint' ? (
              <div className="agent-graph-event__manage-endpoint">
                <div className="agent-graph-event__manage-endpoint-head">
                  <span className="agent-graph-event__manage-endpoint-action">
                    {graphEvent.endpoint_action || 'manage_endpoint'}
                    {graphEvent.endpoint_scheme ? (
                      <span className="agent-graph-event__manage-endpoint-param">
                        {' '}· {graphEvent.endpoint_scheme}
                      </span>
                    ) : null}
                  </span>
                  {graphEvent.endpoint_path ? (
                    <ManageEndpointPath path={graphEvent.endpoint_path} />
                  ) : null}
                </div>
                {graphEvent.endpoint_note ? (
                  <div className="agent-graph-event__manage-endpoint-note">
                    {graphEvent.endpoint_note}
                  </div>
                ) : null}
                {graphEvent.endpoint_footer ? (
                  <div className="agent-graph-event__footer">
                    <span>{graphEvent.endpoint_footer}</span>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="agent-graph-event__text">Remaining to edit</div>
            )}
          </div>
        ) : null}
        {graphEvent &&
        graphEvent.name === 'bash' &&
        bashProxyRequests.length ? (
          <div className="agent-graph-event__proxy-window">
            <div className="agent-graph-event__proxies">
              {bashProxyRequests.map((request, index) => (
                <ProxyRequestLine
                  key={
                    request.id ||
                    `${request.ts ?? 't'}-${request.method}-${index}`
                  }
                  request={request}
                />
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
