import { startTransition, useEffect, useMemo, useRef, useState } from 'react';
import type {
  Entity,
  EntityConnection,
  GraphFocusTarget,
  GraphViewId,
  ProcessViewId,
  RequestFocusTarget,
  SchemeId,
  WorkspaceId,
} from './types';
import { emptyBundle } from './data/empty';
import type { DataBundle, InventoryMutation, SessionMeta } from './data/types';
import {
  activateSession,
  createSession,
  deleteSession,
  importSession,
  loadBundleRevision,
  loadLiveBundle,
  loadSessions,
  mutateSession,
  renameSession,
  setEntityTombstone,
} from './api/live';
import { agentStatus } from './api/agent';
import {
  loadUiPreferences,
  saveUiPreferences,
} from './api/uiPreferences';
import {
  loadProcesses,
  loadServices,
  toggleService,
  type BackgroundService,
  type RunningProcess,
} from './api/services';
import { stopTool, toolInterfaces, type ToolInterface } from './api/tools';
import { loadShells, type ShellSession } from './api/shells';
import { stopConsole } from './api/console';
import { TopBar } from './components/shell/TopBar';
import { Rail } from './components/shell/Rail';
import { Inspector } from './components/shell/Inspector';
import { ConsolePanel } from './components/shell/ConsolePanel';
import { StatusBar } from './components/shell/StatusBar';
import { AgentWorkspace } from './workspaces/AgentWorkspace';
import { InventoryWorkspace } from './workspaces/InventoryWorkspace';
import { GraphWorkspace } from './workspaces/GraphWorkspace';
import { GraphPlaceholder } from './workspaces/GraphPlaceholder';
import { SocialGraph } from './workspaces/SocialGraph';
import {
  EntityEditDialog,
  canEditEntity,
} from './components/inventory/EntityEditDialog';
import { ConnectionDetailDialog } from './components/inventory/ConnectionDetailDialog';
import { HashDialog } from './components/inventory/HashDialog';
import { PasswordDialog } from './components/inventory/PasswordDialog';
import { CredentialDialog } from './components/inventory/CredentialDialog';
import { ConfirmDialog } from './components/shell/ConfirmDialog';
import { SetHotDialog } from './components/shell/SetHotDialog';
import { FindDialog } from './components/shell/FindDialog';
import { ReportsWorkspace } from './workspaces/ReportsWorkspace';
import { FilesWorkspace } from './workspaces/FilesWorkspace';
import { SessionsWorkspace } from './workspaces/SessionsWorkspace';
import { ToolsWorkspace } from './workspaces/ToolsWorkspace';
import { ShellsWorkspace } from './workspaces/ShellsWorkspace';
import { ServicesWorkspace } from './workspaces/ServicesWorkspace';
import { WifiWorkspace } from './workspaces/WifiWorkspace';
import { SkillsWorkspace } from './workspaces/SkillsWorkspace';
import { TrafficWorkspace } from './workspaces/TrafficWorkspace';
import { RequestsTool } from './components/tools/RequestsTool';
import {
  SettingsDialog,
  type SettingsTabId,
} from './components/settings/SettingsDialog';

const WORKSPACE_IDS: WorkspaceId[] = [
  'sessions',
  'agent',
  'skills',
  'graph',
  'inventory',
  'files',
  'reports',
  'tools',
  'wifi',
  'services',
  'traffic',
  'shells',
];
const SCHEME_KEY = 'nice-elwand-scheme';
const TEXT_SCALE_KEY = 'nice-elwand-text-scale';
const GRAPH_HIDDEN_STATUS_KEY = 'nice-elwand-graph-hidden-status-v2';
const GRAPH_HIDDEN_SIZE_KEY = 'nice-elwand-graph-hidden-size-v1';
const INSPECTOR_OPEN_KEY = 'nice-elwand-inspector-open';
const TERMINAL_OPEN_KEY = 'nice-elwand-terminal-open';
const INSPECTOR_WIDTH_KEY = 'nice-elwand-inspector-width';
const TERMINAL_HEIGHT_KEY = 'nice-elwand-terminal-height';
const TEXT_SCALE_MIN = 0.85;
const TEXT_SCALE_MAX = 1.4;
const TEXT_SCALE_STEP = 0.05;

type InventoryFocus =
  | { kind: 'group'; groupId: string; nonce: number }
  | { kind: 'entity'; entityId: string; nonce: number };

function textScaleFromStorage(): number {
  const raw = window.localStorage.getItem(TEXT_SCALE_KEY);
  const value = raw ? Number(raw) : NaN;
  if (!Number.isFinite(value)) return 1;
  return Math.min(TEXT_SCALE_MAX, Math.max(TEXT_SCALE_MIN, value));
}

function clampTextScale(value: number): number {
  return (
    Math.round(
      Math.min(TEXT_SCALE_MAX, Math.max(TEXT_SCALE_MIN, value)) * 100,
    ) / 100
  );
}

function schemeFromStorage(): SchemeId {
  const stored = window.localStorage.getItem(SCHEME_KEY);
  return stored === 'light' ? 'light' : 'dark';
}

function boolFromStorage(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === '1' || raw === 'true') return true;
    if (raw === '0' || raw === 'false') return false;
  } catch {
    // localStorage may be unavailable.
  }
  return fallback;
}

function numberFromStorage(
  key: string,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  try {
    const raw = window.localStorage.getItem(key);
    const value = raw ? Number(raw) : NaN;
    if (Number.isFinite(value)) {
      return Math.min(maximum, Math.max(minimum, value));
    }
  } catch {
    // localStorage may be unavailable.
  }
  return fallback;
}

function terminalHeightFromStorage(): number {
  const height = numberFromStorage(TERMINAL_HEIGHT_KEY, 224, 130, 620);
  return Math.min(height, Math.max(130, Math.floor(window.innerHeight * 0.7)));
}

function hiddenStatusFromStorage(): number[] {
  try {
    const raw = window.localStorage.getItem(GRAPH_HIDDEN_STATUS_KEY);
    if (!raw) return [404];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [404];
    const codes = parsed
      .map((value) => Number(value))
      .filter(
        (value) => Number.isInteger(value) && value >= 100 && value <= 599,
      );
    return [...new Set(codes)];
  } catch {
    return [404];
  }
}

function hiddenSizeFromStorage(): string {
  try {
    return window.localStorage.getItem(GRAPH_HIDDEN_SIZE_KEY) ?? '';
  } catch {
    return '';
  }
}

function workspaceFromHash(): WorkspaceId {
  const hash = window.location.hash.replace('#', '');
  return WORKSPACE_IDS.includes(hash as WorkspaceId) ? (hash as WorkspaceId) : 'agent';
}

function entityProp(entity: Entity, label: string): string {
  return entity.props.find((prop) => prop.label === label)?.value ?? '';
}

function preferredEntity(bundle: DataBundle) {
  return (
    bundle.entities.find((entity) => entity.kind === 'subdomain') ??
    bundle.entities.find((entity) => entity.kind === 'machine') ??
    bundle.entities[0]
  );
}

function graphBundleSignature(live: DataBundle): string {
  let hash = 2166136261;
  const push = (value: string) => {
    for (let index = 0; index < value.length; index += 1) {
      hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
    }
    hash >>>= 0;
  };
  push(String(live.entities.length));
  for (const entity of live.entities) {
    push(entity.id);
    push(entity.kind);
    push(entity.name);
    push(entity.subtitle);
    push(entity.status);
    push(entity.parentId ?? '');
    for (const prop of entity.props) {
      push(prop.label);
      push(String(prop.value));
    }
    for (const relation of entity.relations) {
      push(relation.kind);
      push(relation.id);
    }
  }
  return `${live.entities.length}:${(hash >>> 0).toString(16)}`;
}

export default function App() {
  const [bundle, setBundle] = useState<DataBundle>(emptyBundle);
  const [workspace, setWorkspace] = useState<WorkspaceId>(workspaceFromHash);
  const [graphView, setGraphView] = useState<GraphViewId>('network');
  const [socialDepth, setSocialDepth] = useState(0);
  const [processView, setProcessView] = useState<ProcessViewId>('services');
  const [selectedFilePath, setSelectedFilePath] = useState('');
  const [scheme, setScheme] = useState<SchemeId>(schemeFromStorage);
  const [textScale, setTextScale] = useState(textScaleFromStorage);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedVirtualEntity, setSelectedVirtualEntity] =
    useState<Entity | null>(null);
  const [inventoryFocus, setInventoryFocus] = useState<InventoryFocus | null>(
    null,
  );
  const [inventoryEdit, setInventoryEdit] = useState<{
    entityId: string;
    nonce: number;
  } | null>(null);
  const [graphEditEntity, setGraphEditEntity] = useState<Entity | null>(null);
  const [hotDialogEntity, setHotDialogEntity] = useState<Entity | null>(null);
  const [newHashOpen, setNewHashOpen] = useState(false);
  const [newPasswordOpen, setNewPasswordOpen] = useState(false);
  const [newCredentialOpen, setNewCredentialOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    kind: string;
    data: Record<string, unknown>;
  } | null>(null);
  const [socialFocus, setSocialFocus] = useState<{
    entityId: string;
    nonce: number;
  } | null>(null);
  const [socialOrigin, setSocialOrigin] = useState<{
    entityId: string;
    nonce: number;
  } | null>(null);
  const [inspectorConnection, setInspectorConnection] = useState<{
    source: Entity;
    connection: EntityConnection;
  } | null>(null);
  const [graphFocus, setGraphFocus] = useState<GraphFocusTarget | null>(null);
  const [requestFocus, setRequestFocus] = useState<RequestFocusTarget | null>(null);
  const [requestsOpen, setRequestsOpen] = useState(false);
  const [pendingTool, setPendingTool] = useState<string | null>(null);
  const [pendingToolTab, setPendingToolTab] = useState<string | null>(null);
  const [selectedReportId, setSelectedReportId] = useState('');
  const [inspectorOpen, setInspectorOpen] = useState(() =>
    boolFromStorage(INSPECTOR_OPEN_KEY, true),
  );
  const [inspectorWidth, setInspectorWidth] = useState(() =>
    numberFromStorage(INSPECTOR_WIDTH_KEY, 260, 260, 560),
  );
  const [terminalOpen, setTerminalOpen] = useState(() =>
    boolFromStorage(TERMINAL_OPEN_KEY, true),
  );
  const [terminalHeight, setTerminalHeight] = useState(
    terminalHeightFromStorage,
  );
  const [agentGraphOpen, setAgentGraphOpen] = useState(true);
  const [agentEndpointFocus, setAgentEndpointFocus] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTabId>('models');
  const [showTombstones, setShowTombstones] = useState(false);
  const [hiddenStatusCodes, setHiddenStatusCodes] = useState<number[]>(
    hiddenStatusFromStorage,
  );
  const [hiddenSizeRange, setHiddenSizeRange] = useState<string>(
    hiddenSizeFromStorage,
  );
  const [agentRunning, setAgentRunning] = useState(false);
  const [contextPct, setContextPct] = useState<number | null>(null);
  const [uiPrefsHydrated, setUiPrefsHydrated] = useState(false);
  const [sessions, setSessions] = useState<SessionMeta[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [sessionBusy, setSessionBusy] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [agentMeta, setAgentMeta] = useState({ provider: 'live', model: 'live' });
  const [services, setServices] = useState<BackgroundService[]>([]);
  const [processes, setProcesses] = useState<RunningProcess[]>([]);
  const [interfaces, setInterfaces] = useState<ToolInterface[]>([]);
  const [shells, setShells] = useState<ShellSession[]>([]);
  const [pendingShellId, setPendingShellId] = useState<number | null>(null);
  const [bundleReady, setBundleReady] = useState(false);
  const [bundleError, setBundleError] = useState(false);
  const graphInteractingRef = useRef(false);
  const pendingBundleRef = useRef<DataBundle | null>(null);
  const lastBundleSignatureRef = useRef('');

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      void loadServices().then((next) => {
        if (!cancelled) setServices(next);
      });
      void loadProcesses().then((next) => {
        if (!cancelled) setProcesses(next);
      });
      void loadShells().then((next) => {
        if (!cancelled) setShells(next);
      });
    };
    load();
    const timer = window.setInterval(load, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      void toolInterfaces().then((next) => {
        if (!cancelled) setInterfaces(next);
      });
    };
    load();
    const timer = window.setInterval(load, 10000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const selectedEntity =
    bundle.entities.find((entity) => entity.id === selectedId) ??
    (selectedVirtualEntity?.id === selectedId
      ? selectedVirtualEntity
      : undefined);
  const tombstoneIds = useMemo(
    () => new Set(bundle.tombstones ?? []),
    [bundle.tombstones],
  );
  const selectedSession =
    sessions.find((session) => session.id === selectedSessionId) ??
    sessions.find((session) => session.id === activeSessionId);
  const selectedReport = bundle.reports.find((report) => report.id === selectedReportId);
  const selectedFile =
    bundle.files.find((file) => file.path === selectedFilePath) ?? bundle.files[0];

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [sessionList, live] = await Promise.all([
          loadSessions(),
          loadLiveBundle(),
        ]);
        if (cancelled) return;
        if (!live) {
          setBundleError(true);
          setBundleReady(true);
          return;
        }
        setBundle(live);
        setActiveSessionId(live.meta.id);
        setSelectedSessionId((previous) => previous ?? live.meta.id);
        if (sessionList) {
          setSessions(sessionList.sessions);
          setActiveSessionId(sessionList.active ?? live.meta.id);
          setSelectedSessionId(
            (previous) =>
              previous ??
              sessionList.active ??
              sessionList.sessions[0]?.id ??
              live.meta.id,
          );
        }
        setBundleError(false);
        setBundleReady(true);
      } catch {
        if (!cancelled) {
          setBundleError(true);
          setBundleReady(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (bundle.source !== 'live') {
      setContextPct(null);
      return;
    }
    setContextPct(null);
    let cancelled = false;
    let inflight = false;
    const sync = () => {
      if (inflight) return;
      inflight = true;
      agentStatus(bundle.meta.id)
        .then((status) => {
          if (cancelled) return;
          setAgentMeta({
            provider: status.provider || 'live',
            model: status.model || 'live',
          });
          setAgentRunning(Boolean(status.running));
          if (status.context_pct !== undefined) {
            setContextPct(
              typeof status.context_pct === 'number'
                ? status.context_pct
                : null,
            );
          }
        })
        .catch(() => {})
        .finally(() => {
          inflight = false;
        });
    };
    void sync();
    const timer = window.setInterval(sync, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [bundle.meta.id, bundle.source]);

  useEffect(() => {
    if (selectedVirtualEntity?.id === selectedId) return;
    if (selectedId === null) return;
    if (bundle.entities.some((entity) => entity.id === selectedId)) return;
    setSelectedVirtualEntity(null);
    setSelectedId(preferredEntity(bundle)?.id ?? null);
  }, [bundle, selectedId, selectedVirtualEntity]);

  useEffect(() => {
    if (bundle.reports.some((report) => report.id === selectedReportId)) return;
    const preferred =
      bundle.reports.find((report) => report.id === 'reports/technologies.md') ??
      bundle.reports[0];
    setSelectedReportId(preferred?.id ?? '');
  }, [bundle, selectedReportId]);

  useEffect(() => {
    if (bundle.files.some((file) => file.path === selectedFilePath)) return;
    const preferred =
      bundle.files.find((file) => file.path === 'reports/technologies.md') ??
      bundle.files[0];
    if (preferred) setSelectedFilePath(preferred.path);
  }, [bundle, selectedFilePath]);

  useEffect(() => {
    let cancelled = false;
    void loadUiPreferences()
      .then((prefs) => {
        if (cancelled) return;
        if (prefs.scheme === 'light' || prefs.scheme === 'dark') {
          setScheme(prefs.scheme);
        }
        if (typeof prefs.text_scale === 'number') {
          setTextScale(clampTextScale(prefs.text_scale));
        }
        if (typeof prefs.inspector_open === 'boolean') {
          setInspectorOpen(prefs.inspector_open);
        }
        if (typeof prefs.terminal_open === 'boolean') {
          setTerminalOpen(prefs.terminal_open);
        }
        if (typeof prefs.inspector_width === 'number') {
          setInspectorWidth(Math.min(560, Math.max(260, prefs.inspector_width)));
        }
        if (typeof prefs.terminal_height === 'number') {
          const maxHeight = Math.max(130, Math.floor(window.innerHeight * 0.7));
          setTerminalHeight(
            Math.min(620, maxHeight, Math.max(130, prefs.terminal_height)),
          );
        }
        if (Array.isArray(prefs.graph_hidden_status_codes)) {
          setHiddenStatusCodes(
            prefs.graph_hidden_status_codes.filter(
              (code) => Number.isInteger(code) && code >= 100 && code <= 599,
            ),
          );
        }
        if (typeof prefs.graph_hidden_size_range === 'string') {
          setHiddenSizeRange(prefs.graph_hidden_size_range);
        }
        setUiPrefsHydrated(true);
      })
      .catch(() => {
        // Keep localStorage/default preferences if the API is unavailable.
        if (!cancelled) setUiPrefsHydrated(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!uiPrefsHydrated) return;
    const payload = {
      scheme,
      text_scale: textScale,
      inspector_open: inspectorOpen,
      terminal_open: terminalOpen,
      inspector_width: inspectorWidth,
      terminal_height: terminalHeight,
      graph_hidden_status_codes: hiddenStatusCodes,
      graph_hidden_size_range: hiddenSizeRange,
    };
    const timer = window.setTimeout(() => {
      void saveUiPreferences(payload).catch(() => {});
    }, 200);
    const flush = () => {
      void saveUiPreferences(payload, true).catch(() => {});
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', flush);
    };
  }, [
    uiPrefsHydrated,
    scheme,
    textScale,
    inspectorOpen,
    terminalOpen,
    inspectorWidth,
    terminalHeight,
    hiddenStatusCodes,
    hiddenSizeRange,
  ]);

  useEffect(() => {
    if (!uiPrefsHydrated) return;
    let timer = 0;
    let lastSaved = '';
    const saveWindowSize = () => {
      if (window.outerWidth < 400 || window.outerHeight < 300) return;
      const width = Math.round(window.outerWidth);
      const height = Math.round(window.outerHeight);
      // Keep the last normal (unmaximized) size so the launcher restores it.
      if (
        width >= window.screen.availWidth &&
        height >= Math.floor(window.screen.availHeight * 0.85)
      ) {
        return;
      }
      const key = `${width}x${height}`;
      if (key === lastSaved) return;
      lastSaved = key;
      void saveUiPreferences(
        { window_width: width, window_height: height },
        true,
      ).catch(() => {});
    };
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(saveWindowSize, 300);
    };
    saveWindowSize();
    window.addEventListener('resize', schedule);
    window.addEventListener('pagehide', saveWindowSize);
    window.addEventListener('beforeunload', saveWindowSize);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('pagehide', saveWindowSize);
      window.removeEventListener('beforeunload', saveWindowSize);
    };
  }, [uiPrefsHydrated]);

  useEffect(() => {
    document.body.dataset.scheme = scheme;
    window.localStorage.setItem(SCHEME_KEY, scheme);
  }, [scheme]);

  useEffect(() => {
    document.documentElement.style.setProperty('--text-scale', String(textScale));
    window.localStorage.setItem(TEXT_SCALE_KEY, String(textScale));
  }, [textScale]);

  useEffect(() => {
    window.localStorage.setItem(
      GRAPH_HIDDEN_STATUS_KEY,
      JSON.stringify(hiddenStatusCodes),
    );
  }, [hiddenStatusCodes]);

  useEffect(() => {
    window.localStorage.setItem(GRAPH_HIDDEN_SIZE_KEY, hiddenSizeRange);
  }, [hiddenSizeRange]);

  useEffect(() => {
    window.localStorage.setItem(INSPECTOR_OPEN_KEY, inspectorOpen ? '1' : '0');
  }, [inspectorOpen]);

  useEffect(() => {
    window.localStorage.setItem(TERMINAL_OPEN_KEY, terminalOpen ? '1' : '0');
  }, [terminalOpen]);

  useEffect(() => {
    window.localStorage.setItem(INSPECTOR_WIDTH_KEY, String(inspectorWidth));
  }, [inspectorWidth]);

  useEffect(() => {
    window.localStorage.setItem(TERMINAL_HEIGHT_KEY, String(terminalHeight));
  }, [terminalHeight]);

  useEffect(() => {
    if (window.location.hash.replace('#', '') !== workspace) {
      window.location.hash = workspace;
    }
  }, [workspace]);

  useEffect(() => {
    const root = document.documentElement;
    let x = window.innerWidth / 2;
    let y = window.innerHeight / 2;
    let frame = 0;
    const apply = () => {
      frame = 0;
      root.style.setProperty('--pointer-x', `${x}px`);
      root.style.setProperty('--pointer-y', `${y}px`);
    };
    const onMove = (event: PointerEvent) => {
      x = event.clientX;
      y = event.clientY;
      if (!frame) frame = window.requestAnimationFrame(apply);
    };
    apply();
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  useEffect(() => {
    const onHash = () => setWorkspace(workspaceFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable;

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        document.getElementById('elwand-console-input')?.focus();
        return;
      }
      const mod = event.metaKey || event.ctrlKey;
      if (mod && (event.key === '=' || event.key === '+')) {
        event.preventDefault();
        setTextScale((value) => clampTextScale(value + TEXT_SCALE_STEP));
        return;
      }
      if (mod && event.key === '-') {
        event.preventDefault();
        setTextScale((value) => clampTextScale(value - TEXT_SCALE_STEP));
        return;
      }
      if (mod && event.key === '0') {
        event.preventDefault();
        setTextScale(1);
        return;
      }
      if (typing) return;

      if ((event.metaKey || event.ctrlKey) && event.key === '`') {
        event.preventDefault();
        setTerminalOpen((value) => !value);
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'i') {
        event.preventDefault();
        setInspectorOpen((value) => !value);
        return;
      }
      const map: Record<string, WorkspaceId> = {
        '0': 'sessions',
        '1': 'agent',
        '2': 'skills',
        '3': 'graph',
        '4': 'inventory',
        '5': 'files',
        '6': 'shells',
        '7': 'tools',
        '8': 'wifi',
        '9': 'services',
      };
      if (map[event.key]) {
        setWorkspace(map[event.key]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const openGraph = (id: string) => {
    setWorkspace('graph');
    setGraphView('network');
    setGraphFocus({ kind: 'entity', value: id, nonce: Date.now() });
  };

  const focusGraph = (target: Omit<GraphFocusTarget, 'nonce'>) => {
    setWorkspace('graph');
    setGraphView('network');
    setGraphFocus({ ...target, nonce: Date.now() });
  };

  const openRequestInRequests = (
    id: string,
    tab: 'history' | 'repeater' = 'history',
  ) => {
    setRequestFocus({ id, tab, nonce: Date.now() });
    setRequestsOpen(true);
  };

  const handleTombstoneEntity = async (entity: Entity) => {
    const ids = await setEntityTombstone(bundle.meta.id, entity.id, true);
    if (!ids) return;
    setSelectedVirtualEntity(null);
    setSelectedId(null);
    await refreshBundle(bundle.meta.id, false);
  };

  const handleRecoverEntity = async (entity: Entity) => {
    const ids = await setEntityTombstone(bundle.meta.id, entity.id, false);
    if (!ids) return;
    await refreshBundle(bundle.meta.id, false);
  };

  const applySessions = (payload: {
    sessions: SessionMeta[];
    active: string | null;
    session?: SessionMeta;
  }) => {
    setSessions(payload.sessions);
    setActiveSessionId(payload.active);
    if (payload.session) setSelectedSessionId(payload.session.id);
  };

  const applyBundle = (live: DataBundle) => {
    lastBundleSignatureRef.current = graphBundleSignature(live);
    pendingBundleRef.current = null;
    setSelectedVirtualEntity(null);
    setBundle(live);
    setActiveSessionId(live.meta.id);
    setSelectedId((current) => {
      if (current === null) return null;
      if (live.entities.some((entity) => entity.id === current)) {
        return current;
      }
      return preferredEntity(live)?.id ?? null;
    });
    const report =
      live.reports.find((item) => item.id === 'reports/technologies.md') ??
      live.reports[0];
    setSelectedReportId(report?.id ?? '');
    const file =
      live.files.find((item) => item.path === 'reports/technologies.md') ??
      live.files[0];
    setSelectedFilePath(file?.path ?? '');
  };

  const commitLiveUpdate = (live: DataBundle) => {
    pendingBundleRef.current = null;
    lastBundleSignatureRef.current = graphBundleSignature(live);
    startTransition(() => {
      setBundle(live);
      setActiveSessionId(live.meta.id);
    });
  };

  const commitLiveDataOnly = (live: DataBundle) => {
    startTransition(() => {
      setBundle((previous) => ({
        ...live,
        entities: previous.entities,
      }));
      setActiveSessionId(live.meta.id);
    });
  };

  const handleGraphInteraction = (active: boolean) => {
    graphInteractingRef.current = active;
    if (active) return;
    const pending = pendingBundleRef.current;
    pendingBundleRef.current = null;
    if (!pending) return;
    window.setTimeout(() => {
      if (graphInteractingRef.current) {
        pendingBundleRef.current = pendingBundleRef.current ?? pending;
        return;
      }
      if (graphBundleSignature(pending) === lastBundleSignatureRef.current) {
        commitLiveDataOnly(pending);
        return;
      }
      commitLiveUpdate(pending);
    }, 120);
  };

  const refreshBundle = async (sessionId?: string | null, resetSelection = true) => {
    const live = await loadLiveBundle(sessionId ?? undefined);
    if (live) {
      if (resetSelection) {
        applyBundle(live);
      } else {
        const signature = graphBundleSignature(live);
        if (workspace === 'graph') {
          if (signature === lastBundleSignatureRef.current) {
            pendingBundleRef.current = null;
            commitLiveDataOnly(live);
          } else if (graphInteractingRef.current) {
            pendingBundleRef.current = live;
          } else {
            commitLiveUpdate(live);
          }
        } else {
          commitLiveUpdate(live);
        }
      }
    }
    return live;
  };

  useEffect(() => {
    if (
      (workspace !== 'inventory' &&
        workspace !== 'graph' &&
        workspace !== 'agent') ||
      bundle.source !== 'live'
    ) {
      return;
    }
    let cancelled = false;
    let busy = false;
    let lastRevision: string | null = null;

    const tick = async () => {
      if (cancelled || busy) return;
      busy = true;
      try {
        const revision = await loadBundleRevision(bundle.meta.id);
        if (cancelled) return;
        if (revision === null) {
          await refreshBundle(bundle.meta.id, false);
          return;
        }
        if (revision === lastRevision) return;
        const live = await refreshBundle(bundle.meta.id, false);
        if (!cancelled && live) lastRevision = revision;
      } finally {
        busy = false;
      }
    };

    void tick();
    const timer = window.setInterval(() => {
      void tick();
    }, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace, bundle.source, bundle.meta.id]);

  const handleActivateSession = async (id: string) => {
    setSessionBusy(true);
    setSessionError(null);
    try {
      const response = await activateSession(id);
      applySessions(response);
      setSelectedSessionId(id);
      await refreshBundle(id);
    } catch (error) {
      setSessionError(error instanceof Error ? error.message : String(error));
    } finally {
      setSessionBusy(false);
    }
  };

  const handleCreateSession = async (payload: {
    name: string;
    target: string;
    notes: string;
  }) => {
    setSessionBusy(true);
    setSessionError(null);
    try {
      const response = await createSession(payload);
      applySessions(response);
      await refreshBundle(response.active);
      setWorkspace('sessions');
    } catch (error) {
      setSessionError(error instanceof Error ? error.message : String(error));
    } finally {
      setSessionBusy(false);
    }
  };

  const handleRenameSession = async (id: string, name: string) => {
    setSessionBusy(true);
    setSessionError(null);
    try {
      const response = await renameSession(id, name);
      applySessions(response);
      setSelectedSessionId(id);
      if (id === activeSessionId) {
        setBundle((previous) =>
          previous.meta.id === id
            ? { ...previous, meta: { ...previous.meta, name } }
            : previous,
        );
      }
    } catch (error) {
      setSessionError(error instanceof Error ? error.message : String(error));
    } finally {
      setSessionBusy(false);
    }
  };

  const handleDeleteSession = async (id: string) => {
    setSessionBusy(true);
    setSessionError(null);
    try {
      const response = await deleteSession(id);
      setSessions(response.sessions);
      setActiveSessionId(response.active);
      if (selectedSessionId === id) {
        setSelectedSessionId(
          response.active ?? response.sessions[0]?.id ?? null,
        );
      }
    } catch (error) {
      setSessionError(error instanceof Error ? error.message : String(error));
    } finally {
      setSessionBusy(false);
    }
  };

  const handleConsoleMutation = async (mutation: InventoryMutation) => {
    if (!activeSessionId) {
      return [{ text: 'No active session.', tone: 'err' as const }];
    }
    try {
      const result = await mutateSession(activeSessionId, mutation);
      if (result.sessions) {
        setSessions(result.sessions);
        setActiveSessionId(result.active ?? activeSessionId);
      }
      if (mutation.action === 'delete') {
        const kind = mutation.kind;
        const data = mutation.data as Record<string, unknown>;
        const value = String(
          data.machine ?? data.domain ?? data.name ?? '',
        ).trim();
        const all =
          kind === 'all' ||
          kind === 'inventory' ||
          kind === 'dbs' ||
          ((kind === 'machine' || kind === 'domain') &&
            value.toLowerCase() === 'all');
        const selected = bundle.entities.find(
          (entity) => entity.id === selectedId,
        );
        const selectedMatches =
          Boolean(selected) &&
          ((kind === 'machine' &&
            selected?.kind === 'machine' &&
            (selected.name === value ||
              selected.props.some(
                (prop) => prop.label === 'IP' && prop.value === value,
              ))) ||
            (kind === 'domain' &&
              (selected?.kind === 'domain' ||
                selected?.kind === 'subdomain') &&
              selected.name === value));
        if (all || selectedMatches) {
          setSelectedId(null);
        }
      }
      await refreshBundle(result.active ?? activeSessionId);
      const operationalTone = (tone: string) =>
        tone === 'ok' ? ('muted' as const) : (tone as 'muted' | 'warn' | 'err' | 'cmd');
      if (result.lines?.length) {
        return result.lines.map((entry) => ({
          text: entry.text,
          tone: operationalTone(entry.tone),
        }));
      }
      return [{ text: result.message || 'Done.', tone: 'muted' as const }];
    } catch (error) {
      return [
        {
          text: error instanceof Error ? error.message : String(error),
          tone: 'err' as const,
        },
      ];
    }
  };

  const handleSetEndpointHot = async (
    entity: Entity,
    hot: boolean,
    reason?: string,
  ) => {
    if (!activeSessionId) throw new Error('No active session.');
    const target =
      entityProp(entity, 'Target') ||
      entityProp(entity, 'Domain') ||
      entityProp(entity, 'IP');
    const path = entityProp(entity, 'Path') || entity.name;
    const scheme = (
      entityProp(entity, 'Scheme') ||
      entityProp(entity, 'Protocol') ||
      'https'
    ).toLowerCase();
    const port = Number.parseInt(
      entityProp(entity, 'Port').split('/')[0],
      10,
    );
    const data: Record<string, unknown> = { target, path, scheme, hot };
    if (Number.isFinite(port) && port > 0) data.port = port;
    if (reason !== undefined) data.hot_reason = reason;
    const reply = await handleConsoleMutation({
      action: 'update',
      kind: entity.kind === 'endpoint' ? 'endpoint' : 'directory',
      data,
    });
    const error = reply.find((line) => line.tone === 'err');
    if (error) throw new Error(error.text);
  };

  const handleCreateCredential = async (data: {
    username: string;
    credential_type: string;
    secret: string;
    domain: string;
    notes: string;
    connections: { id: string; reason: string }[];
  }) => {
    const reply = await handleConsoleMutation({
      action: 'add',
      kind: 'credential',
      data,
    });
    const error = reply.find((line) => line.tone === 'err');
    if (error) throw new Error(error.text);
    setNewCredentialOpen(false);
  };

  const handleCreatePassword = async (data: {
    password: string;
    origin: string;
    notes: string;
    connections: { id: string; reason: string }[];
  }) => {
    const reply = await handleConsoleMutation({
      action: 'add',
      kind: 'password',
      data,
    });
    const error = reply.find((line) => line.tone === 'err');
    if (error) throw new Error(error.text);
    setNewPasswordOpen(false);
  };

  const handleCreateHash = async (data: {
    type: string;
    hash: string;
    salt: string;
    peper: string;
    hascat_mode: string;
    origin: string;
    notes: string;
    connections: { id: string; reason: string }[];
  }) => {
    const reply = await handleConsoleMutation({
      action: 'add',
      kind: 'hash',
      data,
    });
    const error = reply.find((line) => line.tone === 'err');
    if (error) throw new Error(error.text);
    setNewHashOpen(false);
  };

  const handleUpdateConnection = async (
    sourceId: string,
    connection: EntityConnection,
    reason: string,
  ) => {
    const reply = await handleConsoleMutation({
      action: 'update',
      kind: 'connection',
      data: {
        from: sourceId,
        to: connection.id,
        old_reason: connection.reason,
        reason,
        connectionId: connection.connectionId ?? '',
      },
    });
    const error = reply.find((line) => line.tone === 'err');
    if (error) throw new Error(error.text);
  };

  const handleDeleteConnection = async (
    sourceId: string,
    connection: EntityConnection,
  ) => {
    const reply = await handleConsoleMutation({
      action: 'delete',
      kind: 'connection',
      data: {
        from: sourceId,
        to: connection.id,
        reason: connection.reason,
        connectionId: connection.connectionId ?? '',
      },
    });
    const error = reply.find((line) => line.tone === 'err');
    if (error) throw new Error(error.text);
  };

  const handleRemoveEntity = async (entity: Entity) => {
    if (!activeSessionId) return;
    let kind: string = entity.kind;
    const data: Record<string, unknown> = {};
    if (kind === 'social' || kind === 'group') {
      data.id = entity.id;
    } else if (kind === 'person') {
      kind = 'people';
      data.name = entity.name;
    } else if (kind === 'user') {
      data.name = entityProp(entity, 'Username') || entity.name;
    } else if (kind === 'password') {
      data.name = entityProp(entity, 'Value') || entity.name;
    } else if (kind === 'credential') {
      const id = entityProp(entity, 'Credential ID');
      data.name = id ? `#${id}` : entityProp(entity, 'Username') || entity.name;
    } else if (kind === 'hash') {
      const id = entityProp(entity, 'Hash ID');
      data.name = id ? `#${id}` : entityProp(entity, 'Hash') || entity.name;
    } else if (kind === 'machine') {
      data.name = entityProp(entity, 'IP') || entity.name;
    } else if (kind === 'domain') {
      data.name = entity.name;
    } else if (kind === 'handshake') {
      data.name = entityProp(entity, 'File') || entity.name;
    } else if (
      kind === 'dictionary' ||
      kind === 'rule' ||
      kind === 'poc' ||
      kind === 'report' ||
      kind === 'shell' ||
      kind === 'navigation'
    ) {
      data.name = entity.name;
    } else if (kind === 'service') {
      window.alert('Removal is not supported for services yet.');
      return;
    } else {
      window.alert('Removal is not supported for this object yet.');
      return;
    }
    try {
      const result = await mutateSession(activeSessionId, {
        action: 'delete',
        kind,
        data,
      });
      setSelectedId(null);
      await refreshBundle(activeSessionId);
      if (!result.ok) {
        window.alert(result.message || 'Could not delete the object.');
      }
    } catch (error) {
      window.alert(error instanceof Error ? error.message : String(error));
    }
  };

  const handleImportSession = async (path: string) => {
    setSessionBusy(true);
    setSessionError(null);
    try {
      const response = await importSession(path);
      applySessions(response);
      if (response.session) setSelectedSessionId(response.session.id);
      setWorkspace('sessions');
    } catch (error) {
      setSessionError(error instanceof Error ? error.message : String(error));
    } finally {
      setSessionBusy(false);
    }
  };

  const openSettingsTab = (tab: SettingsTabId = 'models') => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  };

  if (!bundleReady) {
    return (
      <div className="auth-page">
        <div className="auth-card auth-card--loading">Loading workspace…</div>
      </div>
    );
  }

  if (bundleError) {
    return (
      <div className="auth-page">
        <div className="auth-card auth-card--loading">
          Could not load workspace.{' '}
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => window.location.reload()}
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="app">
      <TopBar
        workspace={workspace}
        graphView={graphView}
        onGraphViewChange={setGraphView}
        processView={processView}
        onProcessViewChange={setProcessView}
        socialDepth={socialDepth}
        onSocialDepthChange={setSocialDepth}
        scheme={scheme}
        meta={bundle.meta}
        contextPct={contextPct ?? undefined}
        modelLabel={agentMeta.model}
        onScheme={setScheme}
        sessions={sessions}
        activeSessionId={activeSessionId}
        sessionBusy={sessionBusy}
        sessionError={sessionError}
        onActivateSession={(id) => {
          void handleActivateSession(id);
        }}
        onToggleInspector={() => setInspectorOpen((value) => !value)}
        onToggleTerminal={() => setTerminalOpen((value) => !value)}
        inspectorOpen={inspectorOpen}
        terminalOpen={terminalOpen}
        agentGraphOpen={agentGraphOpen}
        onToggleAgentGraph={() => setAgentGraphOpen((value) => !value)}
        agentEndpointFocus={agentEndpointFocus}
        onToggleAgentEndpointFocus={() =>
          setAgentEndpointFocus((value) => !value)
        }
        showTombstones={showTombstones}
        onToggleTombstones={() => setShowTombstones((value) => !value)}
        hiddenStatusCodes={hiddenStatusCodes}
        onHiddenStatusCodesChange={setHiddenStatusCodes}
        hiddenSizeRange={hiddenSizeRange}
        onHiddenSizeRangeChange={setHiddenSizeRange}
        agentRunning={agentRunning}
        textScale={textScale}
        onTextScaleUp={() => setTextScale((value) => clampTextScale(value + TEXT_SCALE_STEP))}
        onTextScaleDown={() => setTextScale((value) => clampTextScale(value - TEXT_SCALE_STEP))}
        onTextScaleReset={() => setTextScale(1)}
      />

      <div className="app-body">
        <Rail
          workspace={workspace}
          onChange={setWorkspace}
          onToggleInspector={() => setInspectorOpen((value) => !value)}
          onToggleTerminal={() => setTerminalOpen((value) => !value)}
          onOpenSettings={() => openSettingsTab('models')}
        />

        <div className="main-area">
          <div
            className={`workspace-row ${inspectorOpen ? '' : 'is-inspector-closed'}`}
            style={{ ['--inspector-w' as string]: `${inspectorWidth}px` }}
          >
            <main className="workspace">
              {workspace === 'sessions' ? (
                <SessionsWorkspace
                  sessions={sessions}
                  activeId={activeSessionId}
                  selectedId={selectedSessionId}
                  onSelect={setSelectedSessionId}
                  onCreate={handleCreateSession}
                  onActivate={handleActivateSession}
                  onRename={handleRenameSession}
                  onDelete={handleDeleteSession}
                  onImport={handleImportSession}
                  busy={sessionBusy}
                  error={sessionError}
                  onClearError={() => setSessionError(null)}
                />
              ) : workspace === 'agent' ? (
                <AgentWorkspace
                  key={`${bundle.source}:${bundle.meta.id}`}
                  initialItems={bundle.chat.items}
                  stats={bundle.stats}
                  onRunningChange={setAgentRunning}
                  sessionId={bundle.meta.id}
                  live={bundle.source === 'live'}
                  running={agentRunning}
                  contextPct={contextPct}
                  onContextPctChange={setContextPct}
                  modelLabel={agentMeta.model}
                  entities={bundle.entities}
                  scheme={scheme}
                  tombstones={tombstoneIds}
                  showTombstones={showTombstones}
                  hiddenStatusCodes={hiddenStatusCodes}
                  hiddenSizeRange={hiddenSizeRange}
                  sessionOrigin={bundle.meta.graphOrigin ?? null}
                  graphOpen={agentGraphOpen}
                  endpointFocusEnabled={agentEndpointFocus}
                  selectedId={selectedId}
                  onSelectEntity={(id, virtualEntity) => {
                    setSelectedId(id);
                    setSelectedVirtualEntity(virtualEntity ?? null);
                  }}
                  onEditEntity={(id) => {
                    const entity = bundle.entities.find(
                      (item) => item.id === id,
                    );
                    if (!entity) return;
                    setSelectedId(id);
                    if (canEditEntity(entity)) {
                      setGraphEditEntity(entity);
                    } else {
                      window.alert(
                        'Editing is not supported for this object yet.',
                      );
                    }
                  }}
                  onRefresh={() => {
                    void refreshBundle(bundle.meta.id, false);
                  }}
                  onTurnEnd={() => {
                    void refreshBundle(bundle.meta.id, false);
                    void loadSessions().then((list) => {
                      if (list) applySessions(list);
                    });
                  }}
                />
              ) : workspace === 'tools' ? (
                <ToolsWorkspace
                  sessionId={bundle.meta.id}
                  live={bundle.source === 'live'}
                  entities={bundle.entities}
                  files={bundle.files}
                  onRefresh={() => {
                    void refreshBundle(bundle.meta.id, false);
                  }}
                  onOpenTraffic={() => setWorkspace('traffic')}
                  openToolId={pendingTool}
                  openToolTab={pendingToolTab}
                  onOpenToolConsumed={() => {
                    setPendingTool(null);
                    setPendingToolTab(null);
                  }}
                />
              ) : workspace === 'shells' ? (
                <ShellsWorkspace
                  openShellId={pendingShellId}
                  onOpenShellConsumed={() => setPendingShellId(null)}
                />
              ) : workspace === 'skills' ? (
                <SkillsWorkspace />
              ) : workspace === 'services' ? (
                <ServicesWorkspace view={processView} sessionId={bundle.meta.id} />
              ) : workspace === 'wifi' ? (
                <WifiWorkspace
                  sessionId={bundle.meta.id}
                  live={bundle.source === 'live'}
                  onRefresh={() => {
                    void refreshBundle(bundle.meta.id, false);
                  }}
                />
              ) : workspace === 'traffic' ? (
                <TrafficWorkspace
                  sessionId={bundle.meta.id}
                  live={bundle.source === 'live'}
                />
              ) : workspace === 'inventory' ? (
                <InventoryWorkspace
                  entities={bundle.entities}
                  selectedId={selectedId}
                  onSelect={setSelectedId}
                  sessionId={bundle.meta.id}
                  files={bundle.files}
                  onMutate={handleConsoleMutation}
                  onRefresh={() => {
                    void refreshBundle(bundle.meta.id, false);
                  }}
                  focusRequest={inventoryFocus}
                  onFocusConsumed={() => setInventoryFocus(null)}
                  editRequest={inventoryEdit}
                  onEditConsumed={() => setInventoryEdit(null)}
                />
              ) : workspace === 'graph' ? (
                graphView === 'network' ? (
                  <GraphWorkspace
                    key={bundle.meta.id}
                    scheme={scheme}
                    sessionId={bundle.meta.id}
                    entities={bundle.entities}
                    selectedId={selectedId}
                    onSelect={(id, virtualEntity) => {
                      setSelectedId(id);
                      setSelectedVirtualEntity(virtualEntity ?? null);
                    }}
                    onInteractionChange={handleGraphInteraction}
                    focusRequest={graphFocus}
                    onFocusConsumed={() => setGraphFocus(null)}
                    tombstones={tombstoneIds}
                    showTombstones={showTombstones}
                    hiddenStatusCodes={hiddenStatusCodes}
                    hiddenSizeRange={hiddenSizeRange}
                  />
                ) : (
                  graphView === 'social' ? (
                    <SocialGraph
                      entities={bundle.entities}
                      sessionId={bundle.meta.id}
                      selectedId={selectedId}
                      depth={socialDepth}
                      onDepthChange={setSocialDepth}
                      onSelect={(id) => setSelectedId(id)}
                      onEditEntity={(id) => {
                        const entity = bundle.entities.find(
                          (item) => item.id === id,
                        );
                        if (!entity) return;
                        setSelectedId(id);
                        if (canEditEntity(entity)) {
                          setGraphEditEntity(entity);
                        } else {
                          window.alert(
                            'Editing is not supported for this object yet.',
                          );
                        }
                      }}
                      focusRequest={socialFocus}
                      originRequest={socialOrigin}
                      sessionOrigin={bundle.meta.graphOrigin ?? null}
                      scheme={scheme}
                    />
                  ) : (
                    <GraphPlaceholder view={graphView} />
                  )
                )
              ) : workspace === 'reports' ? (
                <ReportsWorkspace
                  reports={bundle.reports}
                  selectedId={selectedReportId}
                  onSelect={setSelectedReportId}
                />
              ) : (
                <FilesWorkspace
                  files={bundle.files}
                  selectedPath={selectedFile?.path ?? ''}
                  onSelect={setSelectedFilePath}
                />
              )}
            </main>

            <Inspector
              workspace={workspace}
              sessionId={bundle.meta.id}
              providerLabel={agentMeta.provider}
              modelLabel={agentMeta.model}
              entity={
                workspace === 'reports' || workspace === 'files' || workspace === 'sessions' || workspace === 'tools' || workspace === 'shells' || workspace === 'skills' || workspace === 'wifi' || workspace === 'services' || workspace === 'traffic'
                  ? undefined
                  : selectedEntity
              }
              report={workspace === 'reports' ? selectedReport : undefined}
              file={workspace === 'files' ? selectedFile : undefined}
              session={workspace === 'sessions' ? selectedSession : undefined}
              entities={bundle.entities}
              onClose={() => setInspectorOpen(false)}
              onSelectEntity={(id, virtualEntity) => {
                setSelectedId(id);
                setSelectedVirtualEntity(virtualEntity ?? null);
              }}
              onOpenGraph={(id) => {
                if (workspace === 'graph' && graphView === 'social') {
                  setSelectedId(id);
                  setSocialFocus({ entityId: id, nonce: Date.now() });
                  return;
                }
                openGraph(id);
              }}
              onFocusGraph={focusGraph}
              social={workspace === 'graph' && graphView === 'social'}
              onSetOrigin={(entity) => {
                setSelectedId(entity.id);
                setSocialOrigin({ entityId: entity.id, nonce: Date.now() });
              }}
              onEditEntity={(entity) => {
                if (canEditEntity(entity)) {
                  setGraphEditEntity(entity);
                } else {
                  window.alert('Editing is not supported for this object yet.');
                }
              }}
              onOpenConnection={(source, connection) =>
                setInspectorConnection({ source, connection })
              }
              onTombstoneEntity={handleTombstoneEntity}
              onRecoverEntity={handleRecoverEntity}
              onRemoveEntity={handleRemoveEntity}
              onOpenRequest={openRequestInRequests}
              onSetHot={handleSetEndpointHot}
              onOpenHotDialog={(entity) => setHotDialogEntity(entity)}
              tombstoned={
                selectedEntity ? tombstoneIds.has(selectedEntity.id) : false
              }
              onResize={setInspectorWidth}
              agentRunning={agentRunning}
              stats={bundle.stats}
            />
          </div>

          {terminalOpen ? (
            <ConsolePanel
              key={`${bundle.source}:${bundle.meta.id}`}
              stats={bundle.stats}
              meta={bundle.meta}
              entities={bundle.entities}
              reports={bundle.reports}
              files={bundle.files}
              sessions={sessions}
              activeSessionId={activeSessionId}
              services={services}
              processes={processes}
              interfaces={interfaces}
              shells={shells}
              height={terminalHeight}
              onResize={setTerminalHeight}
              onOpenWorkspace={setWorkspace}
              onOpenGraphView={setGraphView}
              onProcessViewChange={setProcessView}
              onFocusEntity={(id) => {
                setSelectedId(id);
                setInventoryFocus({ kind: 'entity', entityId: id, nonce: Date.now() });
                setWorkspace('inventory');
              }}
              onFocusGroup={(groupId) => {
                setInventoryFocus({ kind: 'group', groupId, nonce: Date.now() });
                setWorkspace('inventory');
              }}
              onOpenShell={(id) => {
                setPendingShellId(id);
                setWorkspace('shells');
              }}
              onEditEntity={(id) => {
                const entity = bundle.entities.find((item) => item.id === id);
                if (!entity) return;
                if (canEditEntity(entity)) {
                  setGraphEditEntity(entity);
                }
              }}
              onNewHash={() => setNewHashOpen(true)}
              onNewPassword={() => setNewPasswordOpen(true)}
              onNewCredential={() => setNewCredentialOpen(true)}
              onServiceToggle={async (key, on) => {
                const result = await toggleService(key, on);
                if (result.services) setServices(result.services);
              }}
              onProcessStop={async () => {
                await Promise.allSettled([
                  stopTool(bundle.meta.id),
                  stopConsole(bundle.meta.id),
                ]);
                setProcesses(await loadProcesses());
              }}
              onOpenFind={(query) => {
                setFindQuery(query ?? '');
                setFindOpen(true);
              }}
              onOpenSettings={() => openSettingsTab('models')}
              onConfirmDelete={(payload) => setConfirmDelete(payload)}
              onOpenConnection={(payload) => {
                const source = bundle.entities.find(
                  (entity) => entity.id === payload.from,
                );
                if (!source) return;
                const target = bundle.entities.find(
                  (entity) => entity.id === payload.to,
                );
                setInspectorConnection({
                  source,
                  connection: {
                    id: payload.to,
                    name: target?.name ?? payload.to,
                    kind: target?.kind ?? '',
                    reason: payload.reason,
                    direction: 'outgoing',
                    connectionId: payload.connectionId,
                  },
                });
              }}
              onOpenTool={(toolId, tab) => {
                setPendingTool(toolId);
                setPendingToolTab(tab ?? null);
                setWorkspace('tools');
              }}
              onOpenReport={(id) => {
                setSelectedReportId(id);
                setWorkspace('reports');
              }}
              onOpenFile={(path) => {
                setSelectedFilePath(path);
                setWorkspace('files');
              }}
              onSwitchSession={handleActivateSession}
              onMutate={handleConsoleMutation}
              onRefresh={() => {
                void refreshBundle(bundle.meta.id, false);
              }}
            />
          ) : null}
        </div>
      </div>

      <StatusBar
        workspace={workspace}
        selectedName={
          workspace === 'reports'
            ? selectedReport?.title
            : workspace === 'files'
              ? selectedFile?.path
              : workspace === 'sessions'
                ? selectedSession?.name
                : workspace === 'tools'
                  ? 'user tools'
                  : workspace === 'skills'
                    ? 'skills'
                    : workspace === 'wifi'
                      ? 'wifi'
                      : workspace === 'services'
                        ? processView
                        : workspace === 'traffic'
                        ? 'traffic'
                        : selectedEntity?.name
        }
        agentRunning={agentRunning}
        inspectorOpen={inspectorOpen}
        terminalOpen={terminalOpen}
        stats={bundle.stats}
      />

      {requestsOpen ? (
        <RequestsTool
          sessionId={bundle.meta.id}
          live={bundle.source === 'live'}
          focusRequest={requestFocus}
          onFocusConsumed={() => setRequestFocus(null)}
          onClose={() => {
            setRequestsOpen(false);
            setRequestFocus(null);
          }}
          onRefresh={() => {
            void refreshBundle(bundle.meta.id, false);
          }}
        />
      ) : null}

      {inspectorConnection ? (
        <ConnectionDetailDialog
          source={inspectorConnection.source}
          connection={inspectorConnection.connection}
          entities={bundle.entities}
          onClose={() => setInspectorConnection(null)}
          onSelectEntity={(id) => {
            setSelectedId(id);
            setSelectedVirtualEntity(null);
            setInspectorConnection(null);
          }}
          onSaveReason={handleUpdateConnection}
          onDelete={handleDeleteConnection}
        />
      ) : null}

      {findOpen ? (
        <FindDialog
          entities={bundle.entities}
          files={bundle.files}
          reports={bundle.reports}
          initialQuery={findQuery}
          onClose={() => setFindOpen(false)}
          onSelectEntity={(id) => {
            setSelectedId(id);
            setInventoryFocus({
              kind: 'entity',
              entityId: id,
              nonce: Date.now(),
            });
            setWorkspace('inventory');
            setFindOpen(false);
          }}
          onSelectFile={(path) => {
            setSelectedFilePath(path);
            setWorkspace('files');
            setFindOpen(false);
          }}
          onSelectReport={(id) => {
            setSelectedReportId(id);
            setWorkspace('reports');
            setFindOpen(false);
          }}
          onOpenConnection={(payload) => {
            const source = bundle.entities.find(
              (entity) => entity.id === payload.from,
            );
            if (!source) return;
            const target = bundle.entities.find(
              (entity) => entity.id === payload.to,
            );
            setInspectorConnection({
              source,
              connection: {
                id: payload.to,
                name: target?.name ?? payload.to,
                kind: target?.kind ?? '',
                reason: payload.reason,
                direction: 'outgoing',
                connectionId: payload.connectionId,
              },
            });
            setFindOpen(false);
          }}
        />
      ) : null}

      {confirmDelete ? (
        <ConfirmDialog
          title={confirmDelete.title}
          message={confirmDelete.message}
          confirmLabel={confirmDelete.confirmLabel}
          onCancel={() => setConfirmDelete(null)}
          onConfirm={() => {
            const action = confirmDelete;
            setConfirmDelete(null);
            void handleConsoleMutation({
              action: 'delete',
              kind: action.kind,
              data: action.data,
            });
          }}
        />
      ) : null}

      {newCredentialOpen ? (
        <CredentialDialog
          entities={bundle.entities}
          onClose={() => setNewCredentialOpen(false)}
          onCreate={handleCreateCredential}
        />
      ) : null}

      {newPasswordOpen ? (
        <PasswordDialog
          entities={bundle.entities}
          onClose={() => setNewPasswordOpen(false)}
          onCreate={handleCreatePassword}
        />
      ) : null}

      {newHashOpen ? (
        <HashDialog
          entities={bundle.entities}
          onClose={() => setNewHashOpen(false)}
          onCreate={handleCreateHash}
        />
      ) : null}

      {graphEditEntity ? (
        <EntityEditDialog
          entity={graphEditEntity}
          entities={bundle.entities}
          onMutate={handleConsoleMutation}
          onRefresh={() => {
            void refreshBundle(bundle.meta.id, false);
          }}
          onClose={() => setGraphEditEntity(null)}
        />
      ) : null}

      {hotDialogEntity ? (
        <SetHotDialog
          endpointName={entityProp(hotDialogEntity, 'Path') || hotDialogEntity.name}
          initialReason={entityProp(hotDialogEntity, 'Hot reason')}
          onCancel={() => setHotDialogEntity(null)}
          onSave={async (reason) => {
            await handleSetEndpointHot(hotDialogEntity, true, reason);
            setHotDialogEntity(null);
          }}
        />
      ) : null}

      {settingsOpen ? (
        <SettingsDialog
          initialTab={settingsTab}
          onClose={() => setSettingsOpen(false)}
        />
      ) : null}
    </div>
  );
}
