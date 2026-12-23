import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Crosshair,
  Eye,
  EyeOff,
  Moon,
  PanelRight,
  Share2,
  Sun,
  TerminalSquare,
} from 'lucide-react';
import type {
  GraphViewId,
  ProcessViewId,
  SchemeId,
  WorkspaceId,
} from '../../types';
import type { SessionMeta } from '../../data/types';

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);
  return now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

const GRAPH_TABS: { id: GraphViewId; label: string }[] = [
  { id: 'network', label: 'Network' },
  { id: 'social', label: 'Social' },
  { id: 'active-directory', label: 'Active Directory' },
];

const PROCESS_TABS: { id: ProcessViewId; label: string }[] = [
  { id: 'process', label: 'Process' },
  { id: 'services', label: 'Services' },
];

export function TopBar({
  workspace,
  graphView,
  onGraphViewChange,
  processView,
  onProcessViewChange,
  socialDepth,
  onSocialDepthChange,
  scheme,
  meta,
  contextPct,
  modelLabel = 'live',
  onScheme,
  sessions,
  activeSessionId,
  sessionBusy,
  sessionError,
  onActivateSession,
  onToggleInspector,
  onToggleTerminal,
  inspectorOpen,
  terminalOpen,
  agentGraphOpen,
  onToggleAgentGraph,
  agentEndpointFocus,
  onToggleAgentEndpointFocus,
  showTombstones,
  onToggleTombstones,
  hiddenStatusCodes,
  onHiddenStatusCodesChange,
  hiddenSizeRange,
  onHiddenSizeRangeChange,
  agentRunning,
  textScale,
  onTextScaleUp,
  onTextScaleDown,
  onTextScaleReset,
}: {
  workspace: WorkspaceId;
  graphView: GraphViewId;
  onGraphViewChange: (view: GraphViewId) => void;
  processView: ProcessViewId;
  onProcessViewChange: (view: ProcessViewId) => void;
  socialDepth: number;
  onSocialDepthChange: (depth: number) => void;
  scheme: SchemeId;
  meta: SessionMeta;
  contextPct?: number;
  modelLabel?: string;
  onScheme: (scheme: SchemeId) => void;
  sessions: SessionMeta[];
  activeSessionId: string | null;
  sessionBusy: boolean;
  sessionError: string | null;
  onActivateSession: (id: string) => void;
  onToggleInspector: () => void;
  onToggleTerminal: () => void;
  inspectorOpen: boolean;
  terminalOpen: boolean;
  agentGraphOpen: boolean;
  onToggleAgentGraph: () => void;
  agentEndpointFocus: boolean;
  onToggleAgentEndpointFocus: () => void;
  showTombstones: boolean;
  onToggleTombstones: () => void;
  hiddenStatusCodes: number[];
  onHiddenStatusCodesChange: (codes: number[]) => void;
  hiddenSizeRange: string;
  onHiddenSizeRangeChange: (range: string) => void;
  agentRunning: boolean;
  textScale: number;
  onTextScaleUp: () => void;
  onTextScaleDown: () => void;
  onTextScaleReset: () => void;
}) {
  const clock = useClock();
  const [graphMenuOpen, setGraphMenuOpen] = useState(false);
  const [sessionMenuOpen, setSessionMenuOpen] = useState(false);
  const [codesText, setCodesText] = useState(
    hiddenStatusCodes.join(', '),
  );
  const [sizeText, setSizeText] = useState(hiddenSizeRange);
  const graphMenuRef = useRef<HTMLDivElement | null>(null);
  const sessionMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!graphMenuOpen) return;
    setCodesText(hiddenStatusCodes.join(', '));
    setSizeText(hiddenSizeRange);
  }, [graphMenuOpen, hiddenStatusCodes, hiddenSizeRange]);

  useEffect(() => {
    if (!graphMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (target && !graphMenuRef.current?.contains(target)) {
        setGraphMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setGraphMenuOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [graphMenuOpen]);

  useEffect(() => {
    if (!sessionMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (target && !sessionMenuRef.current?.contains(target)) {
        setSessionMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSessionMenuOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [sessionMenuOpen]);

  const commitCodes = () => {
    const codes = codesText
      .split(/[,\s]+/)
      .map((value) => Number.parseInt(value, 10))
      .filter(
        (value) => Number.isInteger(value) && value >= 100 && value <= 599,
      );
    onHiddenStatusCodesChange([...new Set(codes)]);
  };

  const commitSizeRange = () => {
    onHiddenSizeRangeChange(sizeText.trim());
  };

  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand__mark">E//</span>
        <span className="brand__text">
          <span className="brand__title">ELWAND</span>
        </span>
      </div>

      <div className="topbar__crumbs">
        {workspace === 'graph' ? (
          <>
            <div className="topbar-tabs" role="tablist" aria-label="Graph view">
              {GRAPH_TABS.map((tab) => (
                <button
                  type="button"
                  key={tab.id}
                  role="tab"
                  aria-selected={graphView === tab.id}
                  className={`topbar-tab ${
                    graphView === tab.id ? 'is-active' : ''
                  }`}
                  onClick={() => onGraphViewChange(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            {graphView === 'social' ? (
              <label className="topbar-depth">
                <span>Depth</span>
                <select
                  value={socialDepth}
                  onChange={(event) =>
                    onSocialDepthChange(Number(event.target.value))
                  }
                  aria-label="Social graph depth"
                >
                  <option value={1}>1</option>
                  <option value={2}>2</option>
                  <option value={3}>3</option>
                  <option value={5}>5</option>
                  <option value={10}>10</option>
                  <option value={25}>25</option>
                  <option value={0}>All</option>
                </select>
              </label>
            ) : null}
          </>
        ) : workspace === 'services' ? (
          <div
            className="topbar-tabs"
            role="tablist"
            aria-label="Process and services view"
          >
            {PROCESS_TABS.map((tab) => (
              <button
                type="button"
                key={tab.id}
                role="tab"
                aria-selected={processView === tab.id}
                className={`topbar-tab ${
                  processView === tab.id ? 'is-active' : ''
                }`}
                onClick={() => onProcessViewChange(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        ) : (
          <>
            <div className="topbar-menu session-menu" ref={sessionMenuRef}>
              <button
                type="button"
                className={`chip chip--session${
                  sessionMenuOpen ? ' is-open' : ''
                }`}
                title={`${meta.id} · switch session`}
                aria-haspopup="menu"
                aria-expanded={sessionMenuOpen}
                onClick={() => {
                  setGraphMenuOpen(false);
                  setSessionMenuOpen((value) => !value);
                }}
              >
                SESSION <strong>{meta.name.toUpperCase()}</strong>
                <ChevronDown size={10} className="topbar-menu__caret" />
              </button>
              {sessionMenuOpen ? (
                <div
                  className="topbar-popover session-menu__popover"
                  role="menu"
                  aria-label="Sessions"
                >
                  <div className="session-menu__list">
                    {sessions.length ? (
                      sessions.map((session) => {
                        const active = session.id === activeSessionId;
                        return (
                          <button
                            key={session.id}
                            type="button"
                            role="menuitemradio"
                            aria-checked={active}
                            className={`session-menu__item${
                              active ? ' is-active' : ''
                            }`}
                            disabled={sessionBusy}
                            title={session.name}
                            onClick={() => {
                              setSessionMenuOpen(false);
                              if (!active) onActivateSession(session.id);
                            }}
                          >
                            <span className="session-menu__body">
                              <span className="session-menu__name">
                                {session.name}
                              </span>
                              <span className="session-menu__meta">
                                {session.target || session.id}
                              </span>
                            </span>
                            {active ? <Check size={11} /> : null}
                          </button>
                        );
                      })
                    ) : (
                      <div className="session-menu__empty">
                        No sessions available.
                      </div>
                    )}
                  </div>
                  {sessionError ? (
                    <div className="session-menu__error">{sessionError}</div>
                  ) : null}
                </div>
              ) : null}
            </div>
            {meta.target ? (
              <span className="chip chip--target">
                TARGET <strong>{meta.target}</strong>
              </span>
            ) : null}
          </>
        )}
      </div>

      <div className="topbar__spacer" />

      <div className="topbar__right">
        {contextPct != null ? (
          <div className="context-meter" title="Context window usage">
            <span className="context-meter__label">CTX</span>
            <span className="context-meter__bar">
              <span
                className="context-meter__fill"
                style={{ width: `${Math.max(0, Math.min(100, contextPct))}%` }}
              />
            </span>
            <span className="context-meter__label">{contextPct}%</span>
          </div>
        ) : null}

        <span className="topbar__model mono">{modelLabel}</span>

        {agentRunning ? (
          <span className="live">
            <span className="live__dot" />
            Agent live
          </span>
        ) : null}

        <span className="mono" style={{ fontSize: 'var(--fs-9)', color: 'var(--text-muted)' }}>
          {clock}
        </span>

        <button
          type="button"
          className={`icon-btn${inspectorOpen ? ' is-active' : ''}`}
          title="Toggle inspector (Ctrl+I)"
          aria-label="Toggle inspector"
          onClick={onToggleInspector}
        >
          <PanelRight size={15} />
        </button>
        <button
          type="button"
          className={`icon-btn${terminalOpen ? ' is-active' : ''}`}
          title="Toggle terminal (Ctrl+`)"
          aria-label="Toggle terminal"
          onClick={onToggleTerminal}
        >
          <TerminalSquare size={15} />
        </button>
        {workspace === 'agent' ? (
          <>
            <button
              type="button"
              className={`icon-btn${agentGraphOpen ? ' is-active' : ''}`}
              title="Toggle agent graph"
              aria-label="Toggle agent graph"
              aria-pressed={agentGraphOpen}
              onClick={onToggleAgentGraph}
            >
              <Share2 size={15} />
            </button>
            <button
              type="button"
              className={`icon-btn${agentEndpointFocus ? ' is-active' : ''}`}
              title="Toggle endpoint focus"
              aria-label="Toggle endpoint focus"
              aria-pressed={agentEndpointFocus}
              onClick={onToggleAgentEndpointFocus}
            >
              <Crosshair size={15} />
            </button>
          </>
        ) : null}
        <div className="topbar-menu" ref={graphMenuRef}>
          <button
            type="button"
            className={`icon-btn topbar-menu__btn${
              showTombstones ||
              hiddenStatusCodes.length > 0 ||
              hiddenSizeRange.trim().length > 0 ||
              graphMenuOpen
                ? ' is-active'
                : ''
            }`}
            title="Graph visibility: tombstones, status codes and response size"
            aria-label="Graph visibility"
            aria-haspopup="dialog"
            aria-expanded={graphMenuOpen}
            onClick={() => {
              setSessionMenuOpen(false);
              setGraphMenuOpen((value) => !value);
            }}
          >
            {showTombstones ? <Eye size={15} /> : <EyeOff size={15} />}
            <ChevronDown size={9} className="topbar-menu__caret" />
          </button>
          {graphMenuOpen ? (
            <div className="topbar-popover" role="dialog">
              <div className="topbar-popover__title">Graph visibility</div>
              <label className="topbar-popover__check">
                <input
                  type="checkbox"
                  checked={showTombstones}
                  onChange={onToggleTombstones}
                />
                <span>Show tombstones</span>
              </label>
              <label className="topbar-popover__field">
                <span className="topbar-popover__label">
                  Hide status codes
                </span>
                <input
                  type="text"
                  value={codesText}
                  onChange={(event) => setCodesText(event.target.value)}
                  onBlur={commitCodes}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      commitCodes();
                      setGraphMenuOpen(false);
                    } else if (event.key === 'Escape') {
                      event.preventDefault();
                      event.stopPropagation();
                      setGraphMenuOpen(false);
                    }
                  }}
                  placeholder="404"
                  spellCheck={false}
                  aria-label="Status codes hidden from graph"
                />
                <span className="topbar-popover__hint">
                  Comma-separated, e.g. 404, 410
                </span>
              </label>
              <label className="topbar-popover__field">
                <span className="topbar-popover__label">
                  Hide response size (bytes)
                </span>
                <input
                  type="text"
                  value={sizeText}
                  onChange={(event) => setSizeText(event.target.value)}
                  onBlur={commitSizeRange}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      commitSizeRange();
                      setGraphMenuOpen(false);
                    } else if (event.key === 'Escape') {
                      event.preventDefault();
                      event.stopPropagation();
                      setGraphMenuOpen(false);
                    }
                  }}
                  placeholder="size or min-max"
                  spellCheck={false}
                  aria-label="Response byte size range hidden from graph"
                />
                <span className="topbar-popover__hint">
                  Exact bytes or inclusive range, e.g. 1234 or 200-400
                </span>
              </label>
            </div>
          ) : null}
        </div>

        <div className="text-size" title="Text size">
          <button
            type="button"
            className="text-size__btn"
            onClick={onTextScaleDown}
            aria-label="Decrease text size"
            title="Decrease text size (Ctrl+-)"
          >
            A−
          </button>
          <button
            type="button"
            className="text-size__value"
            onClick={onTextScaleReset}
            title="Reset text size (Ctrl+0)"
          >
            {Math.round(textScale * 100)}%
          </button>
          <button
            type="button"
            className="text-size__btn"
            onClick={onTextScaleUp}
            aria-label="Increase text size"
            title="Increase text size (Ctrl+=)"
          >
            A+
          </button>
        </div>

        <button
          type="button"
          className="scheme-switch"
          role="switch"
          aria-checked={scheme === 'light'}
          aria-label="Toggle day and night mode"
          title={scheme === 'light' ? 'Switch to night mode' : 'Switch to day mode'}
          onClick={() => onScheme(scheme === 'light' ? 'dark' : 'light')}
        >
          <Moon size={12} strokeWidth={1.7} className="scheme-switch__icon" />
          <span className="scheme-switch__track">
            <span className="scheme-switch__thumb" />
          </span>
          <Sun size={12} strokeWidth={1.7} className="scheme-switch__icon" />
        </button>
      </div>
    </header>
  );
}
