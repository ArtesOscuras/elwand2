import type { TermLine } from '../types';

const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '';

export interface ConsoleLine {
  text: string;
  tone: TermLine['tone'];
}

export interface ConsoleExecResult {
  ok: boolean;
  lines?: ConsoleLine[];
  running?: boolean;
  job?: string;
  error?: string;
}

export interface ConsoleEvent {
  seq: number;
  type: string;
  text?: string;
  tone?: TermLine['tone'];
  job?: string;
  session?: string;
}

export async function consoleExec(
  sessionId: string,
  command: string,
): Promise<ConsoleExecResult> {
  const response = await fetch(`${BASE}/api/console`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ session: sessionId, command }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      typeof payload === 'object' && payload && 'error' in payload
        ? String((payload as { error: unknown }).error)
        : `${response.status} ${response.statusText}`,
    );
  }
  return payload as ConsoleExecResult;
}

export function openConsoleEvents(
  sessionId: string,
  onEvent: (event: ConsoleEvent) => void,
  onError?: () => void,
): EventSource {
  const source = new EventSource(
    `${BASE}/api/console/events?session=${encodeURIComponent(sessionId)}`,
  );
  source.onmessage = (message) => {
    try {
      onEvent(JSON.parse(message.data) as ConsoleEvent);
    } catch {
      // ignore malformed event
    }
  };
  source.onerror = () => {
    onError?.();
  };
  return source;
}


export async function stopConsole(sessionId: string): Promise<ConsoleExecResult> {
  const response = await fetch(`${BASE}/api/console/stop`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ session: sessionId }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      typeof payload === 'object' && payload && 'error' in payload
        ? String((payload as { error: unknown }).error)
        : `${response.status} ${response.statusText}`,
    );
  }
  return payload as ConsoleExecResult;
}
