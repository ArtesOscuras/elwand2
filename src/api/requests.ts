import type { TrafficBody } from './traffic';

const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '';

export interface RepeaterResponse {
  ok: boolean;
  status: number;
  reason: string;
  url: string;
  headers: [string, string][];
  body: TrafficBody;
  bytes: number;
  duration_ms: number;
  truncated: boolean;
  error?: string;
}

export async function sendRepeaterRequest(payload: {
  session: string;
  method: string;
  url: string;
  headers: [string, string][];
  body: string;
}): Promise<RepeaterResponse> {
  const response = await fetch(`${BASE}/api/requests/send`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const data = (await response.json().catch(() => ({}))) as
    | RepeaterResponse
    | { error?: string };
  if (!response.ok) {
    throw new Error(
      'error' in data && data.error
        ? String(data.error)
        : `${response.status} ${response.statusText}`,
    );
  }
  return data as RepeaterResponse;
}
