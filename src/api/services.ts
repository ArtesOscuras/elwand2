const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '';

export interface BackgroundService {
  key: string;
  name: string;
  description: string;
  kind: 'mdns' | 'revershell' | 'wifi' | string;
  on: boolean;
  available: boolean;
  detail: string;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${BASE}${path}`, {
    headers: {
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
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
}

export async function loadServices(): Promise<BackgroundService[]> {
  const payload = await request<{ services?: BackgroundService[] }>(
    '/api/services',
  );
  return payload.services ?? [];
}

export async function toggleService(
  key: string,
  on: boolean,
): Promise<{ message?: string; services?: BackgroundService[] }> {
  return request('/api/services/toggle', {
    method: 'POST',
    body: JSON.stringify({ key, on }),
  });
}


export interface RunningProcess {
  id: number;
  name: string;
  detail: string;
  icon: string;
  elapsed: number;
}

export async function loadProcesses(): Promise<RunningProcess[]> {
  const payload = await request<{ processes?: RunningProcess[] }>(
    '/api/processes',
  );
  return payload.processes ?? [];
}
