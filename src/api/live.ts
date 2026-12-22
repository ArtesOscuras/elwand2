import type {
  DataBundle,
  InventoryMutation,
  MutationResult,
  SessionListResponse,
  SessionMutationResponse,
} from '../data/types';

const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '';

async function request<T>(
  path: string,
  options: RequestInit = {},
  timeoutMs = 8000,
): Promise<T> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${BASE}${path}`, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers ?? {}),
      },
      ...options,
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
  } finally {
    window.clearTimeout(timeout);
  }
}

function withSession(path: string, sessionId?: string | null): string {
  if (!sessionId) return path;
  const separator = path.includes('?') ? '&' : '?';
  return `${path}${separator}session=${encodeURIComponent(sessionId)}`;
}

export async function loadLiveBundle(
  sessionId?: string | null,
): Promise<DataBundle | null> {
  try {
    const health = await request<{ ok: boolean }>('/api/health', {}, 2200);
    if (!health.ok) return null;
    return await request<DataBundle>(
      withSession('/api/bundle', sessionId),
      {},
      20000,
    );
  } catch {
    return null;
  }
}

export interface HashcatMode {
  mode: string;
  name: string;
  example: string;
}

export async function loadHashcatModes(): Promise<HashcatMode[]> {
  try {
    const payload = await request<{ modes?: HashcatMode[] }>(
      '/api/hashcat/modes',
      {},
      8000,
    );
    return payload.modes ?? [];
  } catch {
    return [];
  }
}

export async function loadBundleRevision(
  sessionId?: string | null,
): Promise<string | null> {
  try {
    const payload = await request<{ revision?: string }>(
      withSession('/api/bundle/revision', sessionId),
      {},
      4000,
    );
    return payload.revision ?? null;
  } catch {
    return null;
  }
}

export async function setEntityTombstone(
  sessionId: string,
  entityId: string,
  tombstone = true,
): Promise<string[] | null> {
  try {
    const payload = await request<{ ids?: string[] }>(
      '/api/tombstones',
      {
        method: 'POST',
        body: JSON.stringify({
          session: sessionId,
          id: entityId,
          tombstone,
        }),
      },
      8000,
    );
    return payload.ids ?? [];
  } catch {
    return null;
  }
}

export async function loadSessions(): Promise<SessionListResponse | null> {
  try {
    return await request<SessionListResponse>('/api/sessions', {}, 5000);
  } catch {
    return null;
  }
}

export async function createSession(payload: {
  name: string;
  target?: string;
  notes?: string;
}): Promise<SessionMutationResponse> {
  return request<SessionMutationResponse>(
    '/api/sessions',
    { method: 'POST', body: JSON.stringify(payload) },
    15000,
  );
}

export async function renameSession(
  sessionId: string,
  name: string,
): Promise<SessionMutationResponse> {
  return request<SessionMutationResponse>(
    `/api/sessions/${encodeURIComponent(sessionId)}`,
    { method: 'PATCH', body: JSON.stringify({ name }) },
    15000,
  );
}

export async function deleteSession(
  sessionId: string,
): Promise<{ ok: boolean; active: string | null; sessions: SessionListResponse['sessions'] }> {
  return request(
    `/api/sessions/${encodeURIComponent(sessionId)}`,
    { method: 'DELETE' },
    15000,
  );
}

export async function activateSession(
  sessionId: string,
): Promise<SessionMutationResponse> {
  return request<SessionMutationResponse>(
    `/api/sessions/${encodeURIComponent(sessionId)}/activate`,
    { method: 'POST', body: '{}' },
    15000,
  );
}

export async function importSession(
  path: string,
): Promise<SessionMutationResponse> {
  return request<SessionMutationResponse>(
    '/api/sessions/import',
    { method: 'POST', body: JSON.stringify({ path }) },
    30000,
  );
}

export async function mutateSession(
  sessionId: string,
  mutation: InventoryMutation,
): Promise<MutationResult> {
  return request<MutationResult>(
    `/api/sessions/${encodeURIComponent(sessionId)}/mutate`,
    { method: 'POST', body: JSON.stringify(mutation) },
    30000,
  );
}

export interface FilePreview {
  ok: boolean;
  path: string;
  name: string;
  source: string;
  size: number;
  lines: string[];
  truncated: boolean;
}

export async function previewFile(
  sessionId: string,
  path: string,
): Promise<FilePreview> {
  return request<FilePreview>(
    withSession(`/api/preview?path=${encodeURIComponent(path)}`, sessionId),
    {},
    15000,
  );
}

export interface FileSearchMatch {
  line: number;
  text: string;
}

export interface FileSearch {
  ok: boolean;
  path: string;
  name: string;
  source: string;
  size: number;
  query: string;
  matches: FileSearchMatch[];
  truncated: boolean;
  scanned: number;
}

export async function searchFile(
  sessionId: string,
  path: string,
  query: string,
  limit = 200,
): Promise<FileSearch> {
  return request<FileSearch>(
    withSession(
      `/api/file-search?path=${encodeURIComponent(path)}&q=${encodeURIComponent(
        query,
      )}&limit=${limit}`,
      sessionId,
    ),
    {},
    20000,
  );
}

export async function saveFile(
  sessionId: string,
  path: string,
  content: string,
): Promise<{ ok: boolean; path: string; size: number }> {
  return request(
    '/api/file-save',
    {
      method: 'POST',
      body: JSON.stringify({ session: sessionId, path, content }),
    },
    15000,
  );
}
