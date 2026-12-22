import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Bot, Sparkles } from 'lucide-react';
import type { ChatItem, ChatMessage, Entity, SchemeId, ToolCall } from '../types';
import type { SessionStats } from '../data/types';
import { ToolCard } from '../components/agent/ToolCard';
import { ToolRun } from '../components/agent/ToolRun';
import { PromptBar } from '../components/agent/PromptBar';
import { AgentActivityPanel, type AgentGraphEvent } from '../components/agent/AgentActivityPanel';
import { MarkdownDoc } from '../components/markdown/MarkdownDoc';
import { agentChat, agentStatus, agentStop, openAgentEvents } from '../api/agent';
import { loadSkills, setActiveSkillProfile } from '../api/skills';

type Mode = 'agent' | 'consultor';

type RenderItem =
  | { kind: 'message'; message: ChatMessage }
  | { kind: 'toolGroup'; tools: ToolCall[] };

function groupTools(items: ChatItem[]): RenderItem[] {
  const out: RenderItem[] = [];
  let batch: ToolCall[] = [];
  const flush = () => {
    if (!batch.length) return;
    out.push({ kind: 'toolGroup', tools: batch });
    batch = [];
  };
  for (const item of items) {
    if (item.kind === 'tool') {
      batch.push(item.tool);
    } else {
      flush();
      out.push({ kind: 'message', message: item.message });
    }
  }
  flush();
  return out;
}

const uid = () => Math.random().toString(36).slice(2, 9);
const clock = () =>
  new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

const REFRESH_ON_RESULT_TOOLS = new Set([
  'inventory',
  'manage_object_connections',
  'manage_endpoint',
  'add_person',
  'delete_person',
  'add_user',
  'delete_user',
  'add_machine',
  'delete_machine',
  'add_domain',
  'delete_domain',
  'add_subdomain',
  'add_credential',
  'delete_credential',
  'add_hash',
  'delete_hash',
  'add_password',
  'delete_password',
]);

function introFor(text: string) {
  const value = text.toLowerCase();
  if (value.includes('report') || value.includes('write'))
    return 'On it. I will pull the current session state, group the findings by host, and draft the report skeleton.';
  if (value.includes('smb') || value.includes('pivot') || value.includes('share'))
    return 'Copy. I am re-checking the SMB path and correlating it with the existing credential set.';
  if (value.includes('scan') || value.includes('enumerate'))
    return 'Copy. I am mapping the requested surface against the current host inventory before launching anything.';
  return 'Copy. I am inspecting the current session state and choosing the next concrete action.';
}

function finalFor(text: string) {
  const value = text.toLowerCase();
  if (value.includes('report') || value.includes('write'))
    return (
      'Draft is ready in Reports.\n\n' +
      'Structure:\n' +
      '• Executive summary — 2 high-impact paths, no internet-wide exposure.\n' +
      '• Host inventory — 10 machines, 14 services, 52 web paths.\n' +
      '• Attack paths — fileshare → svc_backup → ws-ops-01 → dc01.\n' +
      '• Remediation — anonymous SMB reads, credential reuse, kerberoastable SPNs.\n\n' +
      'Say the word if you want it trimmed to a one-page client summary.'
    );
  if (value.includes('smb') || value.includes('pivot') || value.includes('share'))
    return (
      'Confirmed. The pivot is real but narrow.\n\n' +
      '• fileshare still allows anonymous read on backups/.\n' +
      '• notes/ops.txt references svc_backup, matching the NTLM hash already recovered.\n' +
      '• ws-ops-01 rejects relay (signing required), but the hash grants SMB access.\n\n' +
      'I added 1 credential and 2 graph edges to the session. Next best move is to validate the hash against ws-ops-01 and collect DPAPI material.'
    );
  if (value.includes('scan') || value.includes('enumerate'))
    return (
      'Surface is unchanged since the last sweep: 10 live hosts, 14 exposed services, 52 web paths.\n\n' +
      'The only new lead is the vpn-edge TLS fingerprint. I would keep it as a low-priority thread and finish the internal path first.'
    );
  return (
    'Done. I updated the session state and left a short note in the progress log.\n\n' +
    'The highest-value next step is still the credential reuse path on ws-ops-01. I can continue there or switch to the vpn-edge fingerprint.'
  );
}

export function AgentWorkspace({
  onRunningChange,
  initialItems,
  stats,
  sessionId,
  live,
  modelLabel,
  running,
  contextPct,
  onContextPctChange,
  onTurnEnd,
  entities,
  scheme,
  tombstones,
  showTombstones,
  hiddenStatusCodes,
  sessionOrigin,
  graphOpen,
  endpointFocusEnabled,
  onRefresh,
}: {
  onRunningChange: (running: boolean) => void;
  initialItems: ChatItem[];
  stats: SessionStats;
  sessionId: string;
  live: boolean;
  modelLabel: string;
  running?: boolean;
  contextPct?: number | null;
  onContextPctChange?: (pct: number | null) => void;
  onTurnEnd?: () => void;
  entities: Entity[];
  scheme: SchemeId;
  tombstones?: Set<string>;
  showTombstones?: boolean;
  hiddenStatusCodes?: number[];
  sessionOrigin?: string | null;
  graphOpen: boolean;
  endpointFocusEnabled: boolean;
  onRefresh?: () => void;
}) {
  const [items, setItems] = useState<ChatItem[]>(initialItems);
  const [graphEvent, setGraphEvent] = useState<AgentGraphEvent | null>(null);
  const [mode, setMode] = useState<Mode>('agent');
  const [profiles, setProfiles] = useState<
    { id: string; name: string; builtin: boolean }[]
  >([
    { id: 'agent', name: 'Agent', builtin: true },
    { id: 'investigator', name: 'Investigator', builtin: true },
  ]);
  const [activeProfile, setActiveProfile] = useState('agent');
  const [profileError, setProfileError] = useState('');
  const [profileWarning, setProfileWarning] = useState(false);
  const [busy, setBusy] = useState(live && Boolean(running));
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const alive = useRef(true);
  const stopRef = useRef(false);
  const startingRef = useRef(false);
  const streamingIdRef = useRef<string | null>(null);
  const onTurnEndRef = useRef(onTurnEnd);
  const onRefreshRef = useRef(onRefresh);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    onTurnEndRef.current = onTurnEnd;
  }, [onTurnEnd]);

  useEffect(() => {
    onRefreshRef.current = onRefresh;
  }, [onRefresh]);

  const clearProfileWarning = () => {
    setProfileWarning(false);
  };

  useEffect(() => {
    let cancelled = false;
    void loadSkills()
      .then((payload) => {
        if (cancelled) return;
        setProfiles(
          payload.profiles.map((profile) => ({
            id: profile.id,
            name: profile.name,
            builtin: profile.builtin,
          })),
        );
        setActiveProfile(payload.active_profile);
      })
      .catch(() => {
        // Keep built-in fallback profiles if the API is unreachable.
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  const changeProfile = async (nextProfile: string) => {
    if (!nextProfile || nextProfile === activeProfile) return;
    setProfileError('');
    try {
      const payload = await setActiveSkillProfile(nextProfile);
      setProfiles(
        payload.profiles.map((profile) => ({
          id: profile.id,
          name: profile.name,
          builtin: profile.builtin,
        })),
      );
      setActiveProfile(payload.active_profile);
      // The backend recalculates the XXH3 context hash in a separate thread
      // and pushes the deterministic context_warning event / status.
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : String(error));
    }
  };

  // The backend owns the turn lifecycle; remounting this workspace (after
  // visiting another window) must recover a turn that is still running even
  // though its original turn_start/turn_end SSE events were missed.
  useEffect(() => {
    if (!live) return;
    let cancelled = false;
    const sync = async () => {
      try {
        const status = await agentStatus(sessionId);
        if (cancelled) return;
        if (status.context_pct !== undefined) {
          onContextPctChange?.(
            typeof status.context_pct === 'number' ? status.context_pct : null,
          );
        }
        if (typeof status.context_warning === 'boolean') {
          setProfileWarning(status.context_warning);
        }
        if (startingRef.current) return;
        const isRunning = Boolean(status.running);
        setBusy(isRunning);
        onRunningChange(isRunning);
      } catch {
        // Keep the last known state; the next poll will retry.
      }
    };
    void sync();
    const timer = window.setInterval(() => void sync(), 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [live, sessionId, onRunningChange, onContextPctChange]);

  useEffect(() => {
    if (!live || running === undefined) return;
    if (startingRef.current) return;
    setBusy(Boolean(running));
  }, [live, running]);

  useEffect(() => {
    if (!live) return;
    const source = openAgentEvents(sessionId, (event) => {
      const finishStreaming = () => {
        const id = streamingIdRef.current;
        if (!id) return;
        setItems((prev) =>
          prev.map((item) =>
            item.kind === 'message' && item.message.id === id
              ? { ...item, message: { ...item.message, streaming: false } }
              : item,
          ),
        );
        streamingIdRef.current = null;
      };

      if (event.type === 'turn_start') {
        setBusy(true);
        setGraphEvent(null);
        stickRef.current = true;
        return;
      }
      if (event.type === 'assistant_delta') {
        const delta = event.text ?? '';
        if (!delta) return;
        setBusy(true);
        if (!streamingIdRef.current) {
          const id = uid();
          streamingIdRef.current = id;
          setItems((prev) => [
            ...prev,
            {
              kind: 'message',
              message: {
                id,
                role: 'assistant',
                text: delta,
                time: clock(),
                streaming: true,
              },
            },
          ]);
        } else {
          const id = streamingIdRef.current;
          setItems((prev) =>
            prev.map((item) =>
              item.kind === 'message' && item.message.id === id
                ? {
                    ...item,
                    message: { ...item.message, text: item.message.text + delta },
                  }
                : item,
            ),
          );
        }
        return;
      }
      if (event.type === 'assistant_flush') {
        finishStreaming();
        return;
      }
      if (event.type === 'tool_start') {
        setBusy(true);
        const toolId = event.id || uid();
        setGraphEvent({
          id: toolId,
          name: event.name || 'tool',
          phase: 'running',
          args: event.args || '',
          engine: event.engine || undefined,
          query: event.query || undefined,
          num_results: event.num_results,
          results: event.results,
          result_count: event.result_count,
          duration_ms: event.duration_ms,
          origin: event.origin || undefined,
          path: event.path || undefined,
          method: event.method || undefined,
          browser: event.browser || undefined,
          cookies: event.cookies,
          content_type: event.content_type || undefined,
          body_preview: event.body_preview || undefined,
          url: event.url || undefined,
          command: event.command || undefined,
          started_at: event.started_at,
          exit_code: event.exit_code,
          proxy_requests: event.proxy_requests,
          progress_text: event.progress_text || undefined,
          browser_url: event.browser_url || undefined,
          browser_steps: [],
          inventory_action: event.inventory_action || undefined,
          inventory_param: event.inventory_param || undefined,
          inventory_object: event.inventory_object || undefined,
          inventory_details: event.inventory_details || undefined,
          inventory_footer: event.inventory_footer || undefined,
          endpoint_action: event.endpoint_action || undefined,
          endpoint_scheme: event.endpoint_scheme || undefined,
          endpoint_path: event.endpoint_path || undefined,
          endpoint_note: event.endpoint_note || undefined,
          endpoint_footer: event.endpoint_footer || undefined,
        });
        setItems((prev) =>
          prev.some((item) => item.kind === 'tool' && item.tool.id === toolId)
            ? prev
            : [
                ...prev,
                {
                  kind: 'tool',
                  tool: {
                    id: toolId,
                    name: event.name || 'tool',
                    args: event.args || '',
                    output: '',
                    status: 'running',
                    duration: '—',
                  },
                },
              ],
        );
        return;
      }
      if (event.type === 'browser_step') {
        setGraphEvent((current) => {
          if (!current || current.name !== 'browser') return current;
          if (event.id && current.id !== event.id) return current;
          const action = event.action || '';
          const detail = event.detail || '';
          const steps =
            action || detail
              ? [...(current.browser_steps ?? []), { action, detail }].slice(-3)
              : (current.browser_steps ?? []);
          return {
            ...current,
            browser_url: event.url || current.browser_url,
            browser_steps: steps,
          };
        });
        return;
      }
      if (event.type === 'tool_result') {
        setBusy(true);
        const toolId = event.id || '';
        const resolvedToolId = toolId || uid();
        setGraphEvent((current) => {
          const phase = event.status === 'error' ? 'error' : 'done';
          if (current && current.id === resolvedToolId) {
            return {
              ...current,
              phase,
              output: event.output || '',
              results: event.results ?? current.results,
              result_count: event.result_count ?? current.result_count,
              duration_ms: event.duration_ms ?? current.duration_ms,
              command: event.command ?? current.command,
              started_at: event.started_at ?? current.started_at,
              exit_code: event.exit_code ?? current.exit_code,
              proxy_requests: event.proxy_requests ?? current.proxy_requests,
              progress_text: event.progress_text ?? current.progress_text,
              browser: event.browser ?? current.browser,
              browser_url: event.browser_url ?? current.browser_url,
              inventory_action: event.inventory_action ?? current.inventory_action,
              inventory_param: event.inventory_param ?? current.inventory_param,
              inventory_object: event.inventory_object ?? current.inventory_object,
              inventory_details: event.inventory_details ?? current.inventory_details,
              inventory_footer: event.inventory_footer ?? current.inventory_footer,
              endpoint_action: event.endpoint_action ?? current.endpoint_action,
              endpoint_scheme: event.endpoint_scheme ?? current.endpoint_scheme,
              endpoint_path: event.endpoint_path ?? current.endpoint_path,
              endpoint_note: event.endpoint_note ?? current.endpoint_note,
              endpoint_footer: event.endpoint_footer ?? current.endpoint_footer,
            };
          }
          return {
            id: resolvedToolId,
            name: event.name || 'tool',
            phase,
            args: event.args || '',
            output: event.output || '',
            engine: event.engine || undefined,
            query: event.query || undefined,
            num_results: event.num_results,
            results: event.results,
            result_count: event.result_count,
            duration_ms: event.duration_ms,
            origin: event.origin || undefined,
            path: event.path || undefined,
            method: event.method || undefined,
            browser: event.browser || undefined,
            cookies: event.cookies,
            content_type: event.content_type || undefined,
            body_preview: event.body_preview || undefined,
            url: event.url || undefined,
            command: event.command || undefined,
            started_at: event.started_at,
            exit_code: event.exit_code,
            proxy_requests: event.proxy_requests,
            progress_text: event.progress_text || undefined,
            browser_url: event.browser_url || undefined,
            browser_steps: [],
            inventory_action: event.inventory_action || undefined,
            inventory_param: event.inventory_param || undefined,
            inventory_object: event.inventory_object || undefined,
            inventory_details: event.inventory_details || undefined,
            inventory_footer: event.inventory_footer || undefined,
            endpoint_action: event.endpoint_action || undefined,
            endpoint_scheme: event.endpoint_scheme || undefined,
            endpoint_path: event.endpoint_path || undefined,
            endpoint_note: event.endpoint_note || undefined,
            endpoint_footer: event.endpoint_footer || undefined,
          };
        });
        setItems((prev) => {
          const found = prev.some(
            (item) => item.kind === 'tool' && item.tool.id === toolId,
          );
          if (!found) {
            return [
              ...prev,
              {
                kind: 'tool',
                tool: {
                  id: toolId || uid(),
                  name: event.name || 'tool',
                  args: event.args || '',
                  output: event.output || '',
                  status: event.status === 'error' ? 'error' : 'done',
                  duration: '—',
                },
              },
            ];
          }
          return prev.map((item) =>
            item.kind === 'tool' && item.tool.id === toolId
              ? {
                  ...item,
                  tool: {
                    ...item.tool,
                    output: event.output || '',
                    status: event.status === 'error' ? 'error' : 'done',
                  },
                }
              : item,
          );
        });
        if (
          event.status !== 'error' &&
          event.name &&
          REFRESH_ON_RESULT_TOOLS.has(event.name)
        ) {
          onRefreshRef.current?.();
        }
        return;
      }
      if (event.type === 'turn_end') {
        finishStreaming();
        setBusy(false);
        onTurnEndRef.current?.();
        return;
      }
      if (event.type === 'turn_error') {
        finishStreaming();
        setBusy(false);
        setItems((prev) => [
          ...prev,
          {
            kind: 'message',
            message: {
              id: uid(),
              role: 'system',
              text: `agent error · ${event.error || 'unknown error'}`,
              time: clock(),
            },
          },
        ]);
        return;
      }
      if (event.type === 'turn_stopped') {
        finishStreaming();
        setBusy(false);
        setItems((prev) => [
          ...prev,
          {
            kind: 'message',
            message: { id: uid(), role: 'system', text: 'turn stopped by user', time: clock() },
          },
        ]);
        return;
      }
      if (event.type === 'context') {
        onContextPctChange?.(
          typeof event.context_pct === 'number' ? event.context_pct : null,
        );
        return;
      }
      if (event.type === 'context_warning') {
        setProfileWarning(Boolean(event.warning));
        return;
      }
      if (event.type === 'compaction_start') {
        setItems((prev) => [
          ...prev,
          {
            kind: 'message',
            message: {
              id: uid(),
              role: 'system',
              text: 'compacting context…',
              time: clock(),
            },
          },
        ]);
        return;
      }
      if (event.type === 'compaction_end') {
        if (event.ok) clearProfileWarning();
        const message =
          event.message ||
          (event.ok ? 'Context compacted' : 'Compaction skipped.');
        setItems((prev) => [
          ...prev,
          {
            kind: 'message',
            message: {
              id: uid(),
              role: 'system',
              text: message,
              time: clock(),
            },
          },
        ]);
        onTurnEndRef.current?.();
        return;
      }
      if (event.type === 'status') {
        setBusy(Boolean(event.running));
      }
    });
    return () => source.close();
  }, [live, sessionId, onContextPctChange]);

  useEffect(() => {
    onRunningChange(busy);
  }, [busy, onRunningChange]);

  useEffect(() => {
    return () => {
      // Mock turns live only inside this component; real agent turns are
      // tracked by the backend status poll and must not be cleared on unmount.
      if (!live) onRunningChange(false);
    };
  }, [live, onRunningChange]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (stickRef.current) el.scrollTop = el.scrollHeight;
  }, [items]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  const updateMessage = (id: string, patch: { text?: string; streaming?: boolean }) => {
    setItems((prev) =>
      prev.map((item) =>
        item.kind === 'message' && item.message.id === id
          ? { ...item, message: { ...item.message, ...patch } }
          : item,
      ),
    );
  };

  const streamText = async (id: string, text: string) => {
    const words = text.split(' ');
    for (let index = 0; index < words.length; index += 1) {
      if (!alive.current || stopRef.current) return false;
      updateMessage(id, { text: words.slice(0, index + 1).join(' '), streaming: true });
      await sleep(24 + Math.random() * 34);
    }
    if (!alive.current || stopRef.current) return false;
    updateMessage(id, { text, streaming: false });
    return true;
  };

  const runMockTurn = async (text: string) => {
    stopRef.current = false;
    stickRef.current = true;
    setBusy(true);
    setGraphEvent(null);
    const time = clock();
    setItems((prev) => [
      ...prev,
      {
        kind: 'message',
        message: { id: uid(), role: 'user', text, time },
      },
    ]);

    await sleep(420);
    if (!alive.current || stopRef.current) {
      setBusy(false);
      return;
    }

    const introId = uid();
    setItems((prev) => [
      ...prev,
      {
        kind: 'message',
        message: { id: introId, role: 'assistant', text: '', time: clock(), streaming: true },
      },
    ]);
    const introOk = await streamText(introId, introFor(text));
    if (!introOk) {
      setBusy(false);
      return;
    }

    const toolId = uid();
    const tool: ToolCall = {
      id: toolId,
      name: 'smb_list',
      args: 'fileshare:/backups/notes --recursive',
      output: '',
      status: 'running',
      duration: '—',
    };
    setItems((prev) => [...prev, { kind: 'tool', tool }]);
    setGraphEvent({
      id: toolId,
      name: tool.name,
      phase: 'running',
      args: tool.args,
    });

    await sleep(1500);
    if (!alive.current || stopRef.current) {
      setBusy(false);
      return;
    }
    setGraphEvent((current) =>
      current && current.id === toolId
        ? {
            ...current,
            phase: 'done',
            output:
              'notes/ops.txt        → svc_backup credential reference\n' +
              'notes/runbook.md     → 12 lines, no secrets\n' +
              'backups/hr$/         → ACCESS DENIED\n' +
              'extracted 1 artifact · 1 credential candidate',
          }
        : current,
    );
    setItems((prev) =>
      prev.map((item) =>
        item.kind === 'tool' && item.tool.id === toolId
          ? {
              ...item,
              tool: {
                ...item.tool,
                status: 'done',
                duration: '1.7s',
                output:
                  'notes/ops.txt        → svc_backup credential reference\n' +
                  'notes/runbook.md     → 12 lines, no secrets\n' +
                  'backups/hr$/         → ACCESS DENIED\n' +
                  'extracted 1 artifact · 1 credential candidate',
              },
            }
          : item,
      ),
    );

    await sleep(320);
    if (!alive.current || stopRef.current) {
      setBusy(false);
      return;
    }

    const finalId = uid();
    setItems((prev) => [
      ...prev,
      {
        kind: 'message',
        message: { id: finalId, role: 'assistant', text: '', time: clock(), streaming: true },
      },
    ]);
    const finalOk = await streamText(finalId, finalFor(text));
    if (!finalOk) {
      setBusy(false);
      return;
    }
    setBusy(false);
  };

  const runTurn = async (text: string) => {
    clearProfileWarning();
    if (live) {
      stopRef.current = false;
      stickRef.current = true;
      startingRef.current = true;
      setBusy(true);
      setItems((prev) => [
        ...prev,
        {
          kind: 'message',
          message: { id: uid(), role: 'user', text, time: clock() },
        },
      ]);
      try {
        await agentChat(sessionId, text, mode);
        startingRef.current = false;
      } catch (error) {
        startingRef.current = false;
        let stillRunning = false;
        try {
          stillRunning = Boolean((await agentStatus(sessionId)).running);
        } catch {
          stillRunning = false;
        }
        setBusy(stillRunning);
        setItems((prev) => [
          ...prev,
          {
            kind: 'message',
            message: {
              id: uid(),
              role: 'system',
              text: `agent error · ${error instanceof Error ? error.message : String(error)}`,
              time: clock(),
            },
          },
        ]);
      }
      return;
    }
    await runMockTurn(text);
  };

  const stop = () => {
    if (live) {
      void agentStop(sessionId);
      return;
    }
    stopRef.current = true;
    setBusy(false);
    setItems((prev) => [
      ...prev.map((item) =>
        item.kind === 'message'
          ? { ...item, message: { ...item.message, streaming: false } }
          : item.kind === 'tool' && item.tool.status === 'running'
            ? {
                ...item,
                tool: { ...item.tool, status: 'error' as const, output: 'cancelled by user', duration: '—' },
              }
            : item,
      ),
      {
        kind: 'message',
        message: { id: uid(), role: 'system', text: 'turn stopped by user', time: clock() },
      },
    ]);
  };

  const renderItems = useMemo(() => groupTools(items), [items]);

  return (
    <div className={`agent${graphOpen ? '' : ' is-viz-closed'}`}>
      <div className="agent__conversation">
      <div className="agent__head">
        <div className="mode-tabs" role="tablist" aria-label="Agent mode">
          {(
            [
              ['agent', 'Agent', Bot],
              ['consultor', 'Consultor', Sparkles],
            ] as [Mode, string, typeof Bot][]
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={mode === id}
              className={`mode-tab ${mode === id ? 'is-active' : ''}`}
              onClick={() => setMode(id)}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Icon size={11} strokeWidth={1.8} />
                {label}
              </span>
            </button>
          ))}
        </div>
        <label className="agent-profile">
          <span>Profile</span>
          <select
            value={activeProfile}
            disabled={busy}
            onChange={(event) => void changeProfile(event.target.value)}
          >
            {profiles.map((profile) => (
              <option value={profile.id} key={profile.id}>
                {profile.name}
              </option>
            ))}
          </select>
        </label>
        {profileError ? (
          <span className="agent-profile__error">{profileError}</span>
        ) : null}
        <span style={{ flex: 1 }} />
        <span className="chip chip--ghost">
          {stats.messages.toLocaleString()} msgs
        </span>
        <span className="chip chip--ghost">
          {stats.toolCalls.toLocaleString()} tools
        </span>
        <span className="chip chip--ghost">{stats.files} files</span>
        <span className="chip chip--ghost">queue 0</span>
      </div>

      <div
        className={`agent__warning ${profileWarning ? '' : 'is-hidden'}`}
        role="status"
        aria-live="polite"
        aria-hidden={!profileWarning}
      >
        <AlertTriangle size={14} strokeWidth={1.9} />
        <span>
          Profile or skills changed: the effective context no longer matches the
          XXH3 hash captured after the last model response, so the cached context
          will miss and token cost increases significantly. Compact the context
          before continuing, or send a prompt to continue. This warning clears
          after compaction or when you send a prompt.
        </span>
      </div>

      <div className="chat" ref={scrollRef} onScroll={handleScroll}>
        <div className="chat__inner">
          {renderItems.length === 0 ? (
            <div className="empty">No messages yet</div>
          ) : null}
          {renderItems.map((item) =>
            item.kind === 'toolGroup' ? (
              item.tools.length === 1 ? (
                <ToolCard key={item.tools[0].id} tool={item.tools[0]} />
              ) : (
                <ToolRun key={`run-${item.tools[0].id}`} tools={item.tools} />
              )
            ) : item.message.role === 'system' ? (
              <div className="msg msg--system" key={item.message.id}>
                {item.message.text}
              </div>
            ) : item.message.role === 'user' ? (
              <div className="msg msg--user" key={item.message.id}>
                <div className="msg__meta">
                  <strong>User prompt</strong>
                  <span>·</span>
                  <span>{item.message.time}</span>
                </div>
                <div className="msg__bubble">{item.message.text}</div>
              </div>
            ) : (
              <div className="msg msg--assistant" key={item.message.id}>
                <div className="msg__meta">
                  <strong>{mode === 'consultor' ? '◈ Consultor' : '▣ Assistant'}</strong>
                  <span>·</span>
                  <span>{modelLabel}</span>
                  <span>·</span>
                  <span>{item.message.time}</span>
                </div>
                <div className="assistant-text">
                  <MarkdownDoc content={item.message.text} className="chat-md" />
                  {item.message.streaming ? <span className="stream-cursor" /> : null}
                </div>
              </div>
            ),
          )}
        </div>
      </div>

      <PromptBar
        key={`${live ? 'live' : 'demo'}:${sessionId}`}
        mode={mode}
        busy={busy}
        contextPct={live ? contextPct : 32}
        draftKey={`${live ? 'live' : 'demo'}:${sessionId}`}
        onSubmit={(text) => void runTurn(text)}
        onStop={stop}
      />
      </div>

      {graphOpen ? (
        <AgentActivityPanel
          sessionId={sessionId}
          live={live}
          entities={entities}
          scheme={scheme}
          tombstones={tombstones}
          showTombstones={showTombstones}
          hiddenStatusCodes={hiddenStatusCodes}
          sessionOrigin={sessionOrigin}
          endpointFocusEnabled={endpointFocusEnabled}
          graphEvent={graphEvent}
          onRefresh={onRefresh}
        />
      ) : null}
    </div>
  );
}
