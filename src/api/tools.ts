import type { TermLine } from '../types';

const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '';

export interface ToolLine {
  text: string;
  tone: TermLine['tone'];
}

export interface ToolProgress {
  job: string;
  current: number;
  total: number;
  found?: number;
  speed?: number;
  timeouts?: number;
}

export interface ToolRunResult {
  ok: boolean;
  lines?: ToolLine[];
  running?: boolean;
  job?: string;
  error?: string;
}

export interface ToolEvent {
  seq: number;
  type: string;
  text?: string;
  tone?: TermLine['tone'];
  job?: string;
  session?: string;
  current?: number;
  total?: number;
  found?: number;
  speed?: number;
  timeouts?: number;
}

export interface ToolInterface {
  name: string;
  ip: string;
  netmask: string;
}

export interface ResolvedTarget {
  ok: boolean;
  ip: string;
}

export async function resolveToolTarget(
  sessionId: string,
  target: string,
): Promise<ResolvedTarget> {
  return post<ResolvedTarget>('/api/tools/resolve', {
    session: sessionId,
    target,
  });
}

export interface ToolBrowser {
  path: string;
  label: string;
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      typeof payload === 'object' && payload && 'error' in payload
        ? String((payload as { error: unknown }).error)
        : `${response.status} ${response.statusText}`,
    );
  }
  return payload as T;
}

export function runTool(
  sessionId: string,
  tool: string,
  options: Record<string, unknown>,
): Promise<ToolRunResult> {
  return post('/api/tools/run', { session: sessionId, tool, options });
}

export function stopTool(sessionId: string): Promise<ToolRunResult> {
  return post('/api/tools/stop', { session: sessionId });
}

export interface ToolSaveResult {
  ok: boolean;
  saved: number;
  lines?: ToolLine[];
  error?: string;
}

export function saveToolResults(sessionId: string): Promise<ToolSaveResult> {
  return post('/api/tools/save', { session: sessionId });
}

export function clearTool(sessionId: string): Promise<ToolRunResult> {
  return post('/api/tools/clear', { session: sessionId });
}

export async function toolBrowsers(): Promise<ToolBrowser[]> {
  const response = await fetch(`${BASE}/api/tools/browsers`, {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) return [];
  const payload = (await response.json().catch(() => ({}))) as {
    browsers?: ToolBrowser[];
  };
  return Array.isArray(payload.browsers) ? payload.browsers : [];
}

export async function toolWordlists(sessionId: string): Promise<string[]> {
  const response = await fetch(
    `${BASE}/api/tools/wordlists?session=${encodeURIComponent(sessionId)}`,
    { headers: { Accept: 'application/json' } },
  );
  if (!response.ok) return [];
  const payload = (await response.json().catch(() => ({}))) as {
    wordlists?: string[];
  };
  return Array.isArray(payload.wordlists) ? payload.wordlists : [];
}

export async function toolWifiInterfaces(): Promise<string[]> {
  const response = await fetch(`${BASE}/api/tools/wifi/interfaces`, {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) return [];
  const payload = (await response.json().catch(() => ({}))) as {
    interfaces?: { name: string }[];
  };
  return Array.isArray(payload.interfaces)
    ? payload.interfaces.map((item) => item.name)
    : [];
}

export async function toolInterfaces(): Promise<ToolInterface[]> {
  const response = await fetch(`${BASE}/api/tools/interfaces`, {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) return [];
  const payload = (await response.json().catch(() => ({}))) as {
    interfaces?: ToolInterface[];
  };
  return Array.isArray(payload.interfaces) ? payload.interfaces : [];
}

export interface ToolStatus {
  running: string;
  job: string;
  last_job: string;
  timeouts?: number;
  lines: ToolLine[];
  last_seq: number;
}

export async function loadToolStatus(sessionId: string): Promise<ToolStatus | null> {
  try {
    const response = await fetch(
      `${BASE}/api/tools/status?session=${encodeURIComponent(sessionId)}`,
      { headers: { Accept: 'application/json' } },
    );
    if (!response.ok) return null;
    return (await response.json()) as ToolStatus;
  } catch {
    return null;
  }
}

export function openToolEvents(
  sessionId: string,
  onEvent: (event: ToolEvent) => void,
  onError?: () => void,
  since?: number,
): EventSource {
  const query = new URLSearchParams({ session: sessionId });
  if (typeof since === 'number') query.set('since', String(since));
  const source = new EventSource(
    `${BASE}/api/tools/events?${query.toString()}`,
  );
  source.onmessage = (message) => {
    try {
      onEvent(JSON.parse(message.data) as ToolEvent);
    } catch {
      // ignore malformed event
    }
  };
  source.onerror = () => onError?.();
  return source;
}
