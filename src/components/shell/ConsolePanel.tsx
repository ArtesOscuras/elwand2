import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from 'react';
import type {
  Entity,
  GraphViewId,
  ProcessViewId,
  Report,
  TermLine,
  WorkspaceFile,
  WorkspaceId,
} from '../../types';
import type { InventoryMutation, SessionMeta, SessionStats } from '../../data/types';
import {
  getSuggestions,
  runCommand,
  type ConsoleContext,
  type ConsoleSuggestion,
} from '../../console/commands';
import { consoleExec, openConsoleEvents } from '../../api/console';
import type { BackgroundService, RunningProcess } from '../../api/services';
import type { ToolInterface } from '../../api/tools';

type ConsoleEntry = TermLine & { prompt?: boolean };

const uid = () => Math.random().toString(36).slice(2, 9);

export function ConsolePanel({
  stats,
  meta,
  entities,
  reports,
  files,
  sessions,
  activeSessionId,
  services,
  processes,
  interfaces,
  height,
  onResize,
  onOpenWorkspace,
  onOpenGraphView,
  onProcessViewChange,
  onFocusEntity,
  onFocusGroup,
  onEditEntity,
  onNewHash,
  onNewPassword,
  onNewCredential,
  onOpenFind,
  onOpenSettings,
  onServiceToggle,
  onProcessStop,
  onOpenConnection,
  onConfirmDelete,
  onOpenTool,
  onOpenReport,
  onOpenFile,
  onSwitchSession,
  onMutate,
  onRefresh,
}: {
  stats: SessionStats;
  meta: SessionMeta;
  entities: Entity[];
  reports: Report[];
  files: WorkspaceFile[];
  sessions: SessionMeta[];
  activeSessionId: string | null;
  services: BackgroundService[];
  processes: RunningProcess[];
  interfaces: ToolInterface[];
  height: number;
  onResize: (height: number) => void;
  onOpenWorkspace: (workspace: WorkspaceId) => void;
  onOpenGraphView: (view: GraphViewId) => void;
  onProcessViewChange: (view: ProcessViewId) => void;
  onFocusEntity: (id: string) => void;
  onFocusGroup: (groupId: string) => void;
  onEditEntity: (id: string) => void;
  onNewHash: () => void;
  onNewPassword: () => void;
  onNewCredential: () => void;
  onOpenFind: (query?: string) => void;
  onOpenSettings: () => void;
  onServiceToggle: (key: string, on: boolean) => Promise<void>;
  onProcessStop: (id: number) => Promise<void>;
  onOpenConnection: (payload: {
    from: string;
    to: string;
    reason: string;
    connectionId?: string;
  }) => void;
  onConfirmDelete: (payload: {
    title: string;
    message: string;
    confirmLabel: string;
    kind: string;
    data: Record<string, unknown>;
  }) => void;
  onOpenTool: (toolId: string, tab?: string) => void;
  onOpenReport: (id: string) => void;
  onOpenFile: (path: string) => void;
  onSwitchSession: (id: string) => void;
  onMutate: (
    mutation: InventoryMutation,
  ) => Promise<{ text: string; tone: TermLine['tone'] }[]>;
  onRefresh: () => void;
}) {
  const [entries, setEntries] = useState<ConsoleEntry[]>([]);
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const [suggestions, setSuggestions] = useState<ConsoleSuggestion[]>([]);
  const [suggestRange, setSuggestRange] = useState({ start: 0, end: 0 });
  const [activeSuggestion, setActiveSuggestion] = useState(0);
  const [popupOpen, setPopupOpen] = useState(false);
  const [popupContext, setPopupContext] = useState('');
  const [popupPosition, setPopupPosition] = useState({ left: 8, top: 44, width: 420, maxHeight: 320 });

  const bodyRef = useRef<HTMLDivElement>(null);
  const promptWrapRef = useRef<HTMLDivElement>(null);
  const popupListRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const stickRef = useRef(true);
  const dragRef = useRef<{ startY: number; startH: number } | null>(null);
  const onRefreshRef = useRef(onRefresh);

  const ctx = useMemo<ConsoleContext>(
    () => ({
      meta,
      stats,
      entities,
      reports,
      files,
      sessions,
      activeSessionId,
      services,
      processes,
      interfaces,
    }),
    [
      meta,
      stats,
      entities,
      reports,
      files,
      sessions,
      activeSessionId,
      services,
      processes,
      interfaces,
    ],
  );

  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [entries]);

  useEffect(() => {
    onRefreshRef.current = onRefresh;
  }, [onRefresh]);

  useEffect(() => {
    const source = openConsoleEvents(meta.id, (event) => {
      if (event.type === 'console_line' && event.text) {
        setEntries((prev) => [
          ...prev,
          {
            id: uid(),
            ts: '',
            text: event.text ?? '',
            tone: event.tone ?? 'muted',
          },
        ]);
        stickRef.current = true;
      } else if (event.type === 'console_done' || event.type === 'console_refresh') {
        onRefreshRef.current();
      }
    });
    return () => source.close();
  }, [meta.id]);

  useEffect(() => {
    const move = (event: PointerEvent) => {
      if (!dragRef.current) return;
      const next = dragRef.current.startH + (dragRef.current.startY - event.clientY);
      onResize(Math.max(130, Math.min(window.innerHeight * 0.7, next)));
    };
    const up = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      document.body.style.cursor = '';
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [onResize]);

  const updatePopupPosition = (value: string, start: number, end: number) => {
    const wrap = promptWrapRef.current;
    const inputEl = inputRef.current;
    if (!wrap || !inputEl) return;
    const style = window.getComputedStyle(inputEl);
    const measurer = document.createElement('canvas').getContext('2d');
    let prefixWidth = 0;
    if (measurer) {
      measurer.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      prefixWidth = measurer.measureText(value.slice(0, start)).width;
    }
    let tokenWidth = 0;
    if (measurer) {
      tokenWidth = measurer.measureText(value.slice(start, end)).width;
    }
    const wrapRect = wrap.getBoundingClientRect();
    const inputRect = inputEl.getBoundingClientRect();
    const panel = wrap.closest('.console-panel') as HTMLElement | null;
    const panelRect = panel?.getBoundingClientRect();
    const anchor = Math.max(
      8,
      inputRect.left - wrapRect.left + prefixWidth - inputEl.scrollLeft,
    );
    const width = Math.min(
      520,
      Math.max(280, wrapRect.width - 24, Math.min(tokenWidth + 80, 520)),
    );
    const left = Math.max(8, Math.min(anchor, wrapRect.width - width - 8));
    const top = Math.max(0, inputRect.bottom - wrapRect.top + 4);
    const availableHeight = panelRect
      ? Math.max(80, panelRect.bottom - inputRect.bottom - 10)
      : 320;
    const maxHeight = Math.min(340, availableHeight);
    setPopupPosition({ left, top, width, maxHeight });
  };

  const refreshSuggestions = (value: string) => {
    const result = getSuggestions(value, ctx);
    setSuggestions(result.suggestions);
    setSuggestRange({ start: result.start, end: result.end });
    setActiveSuggestion(0);
    setPopupContext(result.context);
    setPopupOpen(value.trim().length > 0 && result.suggestions.length > 0);
  };

  useLayoutEffect(() => {
    if (!popupOpen) return;
    updatePopupPosition(input, suggestRange.start, suggestRange.end);
  }, [input, popupOpen, suggestions, suggestRange.start, suggestRange.end, height]);

  useEffect(() => {
    if (!popupOpen) return;
    const reposition = () => updatePopupPosition(input, suggestRange.start, suggestRange.end);
    window.addEventListener('resize', reposition);
    const wrap = promptWrapRef.current;
    const observer =
      wrap && typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(reposition)
        : null;
    if (wrap && observer) observer.observe(wrap);
    return () => {
      window.removeEventListener('resize', reposition);
      observer?.disconnect();
    };
  }, [popupOpen, input, suggestRange, height]);

  useLayoutEffect(() => {
    if (!popupOpen) return;
    const list = popupListRef.current;
    if (!list) return;
    const active = list.querySelector(
      '.console__suggestion.is-active',
    ) as HTMLElement | null;
    active?.scrollIntoView({ block: 'nearest' });
  }, [popupOpen, suggestions, activeSuggestion]);

  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    const value = event.target.value;
    setInput(value);
    setHistoryIndex(history.length);
    refreshSuggestions(value);
  };

  const applySuggestion = (suggestion: ConsoleSuggestion) => {
    if (!suggestion.value) {
      setPopupOpen(false);
      inputRef.current?.focus();
      return;
    }
    const inserted = /\s/.test(suggestion.value)
      ? `"${suggestion.value.replace(/"/g, '\\"')}"`
      : suggestion.value;
    const next = `${input.slice(0, suggestRange.start)}${inserted} `;
    setInput(next);
    inputRef.current?.focus();
    refreshSuggestions(next);
  };

  const clearConsole = () => {
    setEntries([]);
    setInput('');
    setSuggestions([]);
    setPopupOpen(false);
    inputRef.current?.focus();
  };

  const appendLines = (lines: { text: string; tone: TermLine['tone'] }[]) => {
    if (!lines.length) return;
    setEntries((prev) => [
      ...prev,
      ...lines.map((line) => ({
        id: uid(),
        ts: '',
        text: line.text,
        tone: line.tone,
      })),
    ]);
    stickRef.current = true;
  };

  const execute = (raw: string) => {
    const text = raw.trim();
    if (!text) return;
    const result = runCommand(text, ctx);
    if (result.clear) {
      clearConsole();
      return;
    }
    const promptEntry: ConsoleEntry = {
      id: uid(),
      ts: '',
      text: `Elwand> ${text}`,
      tone: 'cmd',
      prompt: true,
    };
    const output: ConsoleEntry[] = result.lines.map((line) => ({
      id: uid(),
      ts: '',
      text: line.text,
      tone: line.tone,
    }));
    setEntries((prev) => [...prev, promptEntry, ...output]);
    stickRef.current = true;

    const nextHistory = [...history, text];
    setHistory(nextHistory);
    setHistoryIndex(nextHistory.length);
    setInput('');
    setSuggestions([]);
    setPopupOpen(false);
    inputRef.current?.focus();

    if (result.openWorkspace) onOpenWorkspace(result.openWorkspace);
    if (result.openGraphView) onOpenGraphView(result.openGraphView);
    if (result.openProcessView) onProcessViewChange(result.openProcessView);
    if (result.focusEntity) onFocusEntity(result.focusEntity);
    if (result.focusGroup) onFocusGroup(result.focusGroup);
    if (result.editEntity) onEditEntity(result.editEntity);
    if (result.newHash) onNewHash();
    if (result.newPassword) onNewPassword();
    if (result.newCredential) onNewCredential();
    if (result.openFind) onOpenFind(result.findQuery);
    if (result.openSettings) onOpenSettings();
    if (result.processStop) {
      const { id: processId, label } = result.processStop;
      void onProcessStop(processId)
        .then(() => {
          appendLines([{ text: `${label} stopped.`, tone: 'muted' }]);
        })
        .catch((error: unknown) => {
          appendLines([
            {
              text: `process error · ${
                error instanceof Error ? error.message : String(error)
              }`,
              tone: 'err',
            },
          ]);
        });
    }
    if (result.serviceToggle) {
      const action = result.serviceToggle;
      void onServiceToggle(action.key, action.on)
        .then(() => {
          appendLines([
            {
              text: `${action.label} ${action.on ? 'started' : 'stopped.'}`,
              tone: 'muted',
            },
          ]);
        })
        .catch((error: unknown) => {
          appendLines([
            {
              text: `service error · ${
                error instanceof Error ? error.message : String(error)
              }`,
              tone: 'err',
            },
          ]);
        });
    }
    if (result.openConnection) onOpenConnection(result.openConnection);
    if (result.confirmDelete) onConfirmDelete(result.confirmDelete);
    if (result.openTool) onOpenTool(result.openTool, result.openToolTab);
    if (result.openReport) onOpenReport(result.openReport);
    if (result.openFile) onOpenFile(result.openFile);
    if (result.switchSession) onSwitchSession(result.switchSession);
    if (result.mutation) {
      const mutation = result.mutation;
      void onMutate(mutation).then((lines) => {
        const meaningful = lines.filter(
          (line) => line.tone === 'err' || line.tone === 'warn',
        );
        appendLines(meaningful);
      });
    }
    if (result.remoteCommand) {
      const command = result.remoteCommand;
      void consoleExec(meta.id, command)
        .then((remote) => {
          if (remote.lines?.length) appendLines(remote.lines);
          if (!remote.ok && remote.error) {
            appendLines([{ text: remote.error, tone: 'err' }]);
          }
        })
        .catch((error: unknown) => {
          appendLines([
            {
              text: `console error · ${
                error instanceof Error ? error.message : String(error)
              }`,
              tone: 'err',
            },
          ]);
        });
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Tab') {
      event.preventDefault();
      if (popupOpen && suggestions[activeSuggestion]) {
        applySuggestion(suggestions[activeSuggestion]);
        return;
      }
      if (!input.trim()) {
        const result = getSuggestions('', ctx);
        setSuggestions(result.suggestions);
        setSuggestRange({ start: result.start, end: result.end });
        setActiveSuggestion(0);
        setPopupOpen(result.suggestions.length > 0);
      }
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      execute(input);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      if (popupOpen) setPopupOpen(false);
      else setInput('');
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (popupOpen && suggestions.length) {
        setActiveSuggestion((value) => Math.max(0, value - 1));
        return;
      }
      if (!history.length) return;
      const next = Math.max(0, historyIndex - 1);
      setHistoryIndex(next);
      setInput(history[next]);
      setPopupOpen(false);
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (popupOpen && suggestions.length) {
        setActiveSuggestion((value) =>
          Math.min(suggestions.length - 1, value + 1),
        );
        return;
      }
      if (!history.length) return;
      const next = Math.min(history.length, historyIndex + 1);
      setHistoryIndex(next);
      setInput(next >= history.length ? '' : history[next]);
      setPopupOpen(false);
      return;
    }
    if (event.ctrlKey && event.key.toLowerCase() === 'l') {
      event.preventDefault();
      clearConsole();
    }
  };

  const handleScroll = () => {
    const el = bodyRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  return (
    <section className="terminal console-panel" style={{ height }} aria-label="Elwand console">
      <div
        className="terminal__resizer"
        onPointerDown={(event) => {
          dragRef.current = { startY: event.clientY, startH: height };
          document.body.style.cursor = 'ns-resize';
          event.preventDefault();
        }}
      />
      <div className="console__prompt-wrap" ref={promptWrapRef}>
        {popupOpen && suggestions.length ? (
          <div
            className="console__popup"
            style={{
              left: popupPosition.left,
              top: popupPosition.top,
              width: popupPosition.width,
              maxHeight: popupPosition.maxHeight,
            }}
          >
            <div className="console__popup-head">
              <span className="console__popup-context">{popupContext}</span>
              <span className="console__popup-count">{suggestions.length}</span>
            </div>
            <div className="console__popup-list" role="listbox" ref={popupListRef}>
              {suggestions.map((suggestion, index) => (
                <button
                  type="button"
                  role="option"
                  aria-selected={index === activeSuggestion}
                  key={`${suggestion.kind}-${suggestion.value}-${index}`}
                  className={`console__suggestion ${
                    index === activeSuggestion ? 'is-active' : ''
                  }`}
                  onMouseEnter={() => setActiveSuggestion(index)}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    applySuggestion(suggestion);
                  }}
                >
                  <span className="console__suggestion-label">{suggestion.label}</span>
                  {suggestion.description ? (
                    <span className="console__suggestion-desc">
                      {suggestion.description}
                    </span>
                  ) : null}
                  {suggestion.hint ? (
                    <span className="console__suggestion-hint">{suggestion.hint}</span>
                  ) : null}
                  <span className="console__suggestion-kind">{suggestion.kind}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <div
          className="console__prompt"
          onClick={() => inputRef.current?.focus()}
        >
          <span className="console__prompt-label">Elwand&gt;</span>
          <input
            id="elwand-console-input"
            ref={inputRef}
            className="console__input"
            value={input}
            onChange={onChange}
            onKeyDown={onKeyDown}
            onKeyUp={(event) => {
              if (!popupOpen) return;
              if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
                updatePopupPosition(input, suggestRange.start, suggestRange.end);
              }
            }}
            onScroll={() => {
              if (popupOpen) {
                updatePopupPosition(input, suggestRange.start, suggestRange.end);
              }
            }}
            onBlur={() => window.setTimeout(() => setPopupOpen(false), 120)}
            spellCheck={false}
            autoComplete="off"
            aria-label="Elwand console command"
          />
          <span className="console__hint">
            <span className="kbd">Tab</span> complete
          </span>
        </div>
      </div>

      <div className="terminal__body console__body" ref={bodyRef} onScroll={handleScroll}>
        {entries.map((entry) => (
          <div
            className={`term-line term-line--${entry.tone} ${
              entry.prompt ? 'term-line--prompt' : ''
            }`}
            key={entry.id}
          >
            {entry.ts ? <span className="term-line__ts">{entry.ts}</span> : null}
            <span className="term-line__text">{entry.text}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
