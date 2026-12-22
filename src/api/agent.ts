const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '';

export interface AgentProxyRequest {
  id?: string;
  method: string;
  url: string;
  ts?: number;
}

export interface AgentEvent {
  seq: number;
  type: string;
  text?: string;
  mode?: string;
  id?: string;
  name?: string;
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
  action?: string;
  detail?: string;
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
  status?: string;
  content?: string;
  error?: string;
  level?: string;
  running?: boolean;
  message?: string;
  ok?: boolean;
  before?: number;
  after?: number;
  skipped?: boolean;
  stopped?: boolean;
  force?: boolean;
  context_pct?: number | null;
  context_limit?: number;
  tokens?: number;
  estimated_tokens?: number;
  used_tokens?: number;
  context_warning?: boolean;
  context_hash?: string;
  warning?: boolean;
  changed?: boolean;
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message =
      typeof payload === 'object' && payload && 'error' in payload
        ? String((payload as { error: unknown }).error)
        : `${response.status} ${response.statusText}`;
    throw new Error(message);
  }
  return payload as T;
}

export interface AgentStatus {
  running: boolean;
  compacting?: boolean;
  mode: string;
  last_seq: number;
  provider?: string;
  model?: string;
  context_pct?: number | null;
  context_limit?: number;
  tokens?: number;
  estimated_tokens?: number;
  used_tokens?: number;
  context_warning?: boolean;
  context_hash?: string;
}

export async function agentStatus(sessionId?: string): Promise<AgentStatus> {
  const query = sessionId ? `?session=${encodeURIComponent(sessionId)}` : '';
  const response = await fetch(`${BASE}/api/agent/status${query}`, {
    headers: { Accept: 'application/json' },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      typeof payload === 'object' && payload && 'error' in payload
        ? String((payload as { error: unknown }).error)
        : `${response.status} ${response.statusText}`,
    );
  }
  return payload as AgentStatus;
}

export function agentChat(
  sessionId: string,
  text: string,
  mode: 'agent' | 'consultor',
): Promise<{ ok: boolean; session: string; mode: string }> {
  return post('/api/agent/chat', { session: sessionId, text, mode });
}

export function agentCompact(
  sessionId: string,
): Promise<{ ok: boolean; session: string; compacting?: boolean }> {
  return post('/api/agent/compact', { session: sessionId });
}

export function agentStop(sessionId: string): Promise<{ ok: boolean }> {
  return post('/api/agent/stop', { session: sessionId });
}

export function openAgentEvents(
  sessionId: string,
  onEvent: (event: AgentEvent) => void,
  onError?: () => void,
): EventSource {
  const source = new EventSource(
    `${BASE}/api/agent/events?session=${encodeURIComponent(sessionId)}`,
  );
  source.onmessage = (message) => {
    try {
      onEvent(JSON.parse(message.data) as AgentEvent);
    } catch {
      // ignore malformed event
    }
  };
  source.onerror = () => {
    onError?.();
  };
  return source;
}
