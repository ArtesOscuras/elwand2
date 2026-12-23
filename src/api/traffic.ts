const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '';

export interface TrafficExchange {
  id: string;
  ts: number;
  method: string;
  scheme: string;
  host: string;
  port: number;
  path: string;
  url: string;
  status: number | null;
  content_type: string;
  req_len: number;
  resp_len: number;
  duration_ms: number;
  error: string;
}

export interface TrafficBody {
  text: string;
  base64: boolean;
  bytes: number;
}

export interface TrafficDetail extends TrafficExchange {
  session_id: string;
  req_headers: [string, string][];
  resp_headers: [string, string][];
  req_body: TrafficBody;
  resp_body: TrafficBody;
}

export interface TrafficFilters {
  host?: string;
  method?: string;
  status?: string;
  q?: string;
  limit?: number;
  before?: number;
}

export async function loadTraffic(
  sessionId: string,
  filters: TrafficFilters = {},
): Promise<{
  items: TrafficExchange[];
  total: number;
  next_before: number | null;
}> {
  const params = new URLSearchParams({ session: sessionId, limit: String(filters.limit ?? 200) });
  for (const key of ['host', 'method', 'status', 'q'] as const) {
    const value = filters[key];
    if (value) params.set(key, value);
  }
  if (filters.before) params.set('before', String(filters.before));
  const response = await fetch(`${BASE}/api/traffic?${params}`, {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return response.json();
}

export interface TrafficStatus {
  host: string;
  path: string;
  status: number | null;
  resp_len: number | null;
  ts: number;
}

export async function loadTrafficStatuses(
  sessionId: string,
): Promise<TrafficStatus[]> {
  const params = new URLSearchParams({ session: sessionId });
  const response = await fetch(`${BASE}/api/traffic/statuses?${params}`, {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  const payload = (await response.json()) as { items?: TrafficStatus[] };
  return payload.items ?? [];
}

export async function loadTrafficHistory(
  sessionId: string,
  host: string,
  path: string,
  limit = 20,
): Promise<TrafficExchange[]> {
  const params = new URLSearchParams({
    session: sessionId,
    host,
    path,
    limit: String(limit),
  });
  const response = await fetch(`${BASE}/api/traffic/history?${params}`, {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  const payload = (await response.json()) as { items?: TrafficExchange[] };
  return payload.items ?? [];
}

export async function loadTrafficFormat(
  sessionId: string,
  id: string,
  language: string,
): Promise<string> {
  const response = await fetch(
    `${BASE}/api/traffic/${encodeURIComponent(id)}/format`,
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ session: sessionId, language }),
    },
  );
  const payload = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    text?: string;
    error?: string;
  };
  if (!response.ok || payload.ok === false) {
    throw new Error(payload.error || `${response.status} ${response.statusText}`);
  }
  return payload.text ?? '';
}

export async function loadTrafficDetail(
  sessionId: string,
  id: string,
): Promise<TrafficDetail> {
  const params = new URLSearchParams({ session: sessionId });
  const response = await fetch(`${BASE}/api/traffic/${encodeURIComponent(id)}?${params}`, {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return response.json();
}
