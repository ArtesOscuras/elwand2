import { useEffect, useMemo, useRef, useState } from 'react';
import { CircleStop, Play, Save, X } from 'lucide-react';
import type { Entity, TermLine, WorkspaceFile } from '../../types';
import type { ToolField, UserTool } from '../../console/tools';
import { DEFAULT_SHOW_CODES, DEFAULT_VHOST_SHOW_CODES } from '../../console/tools';
import {
  openToolEvents,
  loadToolStatus,
  runTool,
  saveToolResults,
  clearTool,
  stopTool,
  toolBrowsers,
  toolInterfaces,
  toolWifiInterfaces,
  type ToolBrowser,
  type ToolInterface,
  type ToolProgress,
} from '../../api/tools';
import { Button } from '../ui/primitives';
import { ScannerForm } from './ScannerForm';
import { FuzzerForm } from './FuzzerForm';
import { WebrecorderForm } from './WebrecorderForm';
import { BruteforceForm } from './BruteforceForm';
import { HashcatForm } from './HashcatForm';
import { DicmaForm } from './DicmaForm';
import { WifiForm } from './WifiForm';

type Values = Record<string, string | boolean>;

function initialValues(tool: UserTool): Values {
  const values: Values = {};
  for (const field of tool.fields) {
    values[field.key] =
      field.type === 'checkbox'
        ? Boolean(field.defaultValue)
        : String(field.defaultValue ?? '');
  }
  return values;
}

function visibleFields(tool: UserTool, values: Values): ToolField[] {
  const mode = String(values.mode ?? '');
  if (tool.id === 'scanner') {
    return tool.fields.filter((field) => {
      if (field.key === 'interface') return mode === 'network';
      if (field.key === 'port') return mode === 'port';
      if (field.key === 'target') return mode !== 'network';
      return true;
    });
  }
  if (tool.id === 'fuzzer') {
    return tool.fields.filter((field) => {
      if (field.key === 'port' || field.key === 'scheme' || field.key === 'follow') {
        return mode === 'directory' || mode === 'vhost';
      }
      if (field.key === 'method') return mode === 'directory' || mode === 'vhost';
      return true;
    });
  }
  if (tool.id === 'dicma') {
    return tool.fields.filter((field) => field.key !== 'n' || mode === 'related');
  }
  if (tool.id === 'wifioperator') {
    return tool.fields.filter((field) => {
      if (field.key === 'mode' || field.key === 'interface') return true;
      return mode === 'deauth';
    });
  }
  return tool.fields;
}

const VALUE_CACHE = new Map<string, Values>();

export function ToolModal({
  tool,
  sessionId,
  live,
  entities,
  files,
  onClose,
  onRefresh,
  initialTab,
}: {
  tool: UserTool;
  sessionId: string;
  live: boolean;
  entities: Entity[];
  files: WorkspaceFile[];
  initialTab?: string | null;
  onClose: () => void;
  onRefresh: () => void;
}) {
  const cacheKey = `${sessionId}:${tool.id}`;
  const [values, setValues] = useState<Values>(
    () => VALUE_CACHE.get(cacheKey) ?? initialValues(tool),
  );
  const [interfaces, setInterfaces] = useState<ToolInterface[]>([]);
  const [browsers, setBrowsers] = useState<ToolBrowser[]>([]);
  const [wifiInterfaces, setWifiInterfaces] = useState<string[]>([]);
  const [lines, setLines] = useState<{ text: string; tone: TermLine['tone'] }[]>([]);
  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [progress, setProgress] = useState<ToolProgress | null>(null);
  const [timeoutCount, setTimeoutCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const onRefreshRef = useRef(onRefresh);
  const runningRef = useRef(running);
  const Icon = tool.icon;

  useEffect(() => {
    onRefreshRef.current = onRefresh;
  }, [onRefresh]);

  useEffect(() => {
    runningRef.current = running;
  }, [running]);

  useEffect(() => {
    setValues(
      VALUE_CACHE.get(`${sessionId}:${tool.id}`) ?? initialValues(tool),
    );
    setProgress(null);
    setError(null);
  }, [sessionId, tool]);

  useEffect(() => {
    if (!initialTab || tool.id !== 'scanner') return;
    setValues((prev) => ({ ...prev, mode: initialTab }));
  }, [initialTab, tool.id]);

  useEffect(() => {
    VALUE_CACHE.set(`${sessionId}:${tool.id}`, values);
  }, [sessionId, tool.id, values]);

  useEffect(() => {
    if (tool.id === 'wifioperator') return;
    if (!tool.fields.some((field) => field.key === 'interface')) return;
    let cancelled = false;
    void toolInterfaces().then((items) => {
      if (cancelled) return;
      setInterfaces(items);
      if (items.length) {
        setValues((prev) =>
          prev.interface ? prev : { ...prev, interface: items[0].name },
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [tool]);

  useEffect(() => {
    if (tool.id !== 'wifioperator') return;
    let cancelled = false;
    void toolWifiInterfaces().then((items) => {
      if (cancelled) return;
      setWifiInterfaces(items);
      if (items.length) {
        setValues((prev) => ({ ...prev, interface: items[0] }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [tool.id]);

  useEffect(() => {
    if (tool.id !== 'webrecorder') return;
    let cancelled = false;
    void toolBrowsers().then((items) => {
      if (cancelled) return;
      setBrowsers(items);
      if (items.length) {
        const preferred =
          items.find((item) => item.label === 'Google Chrome') ?? items[0];
        setValues((prev) =>
          prev.browser ? prev : { ...prev, browser: preferred.path },
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [tool.id]);

  useEffect(() => {
    let cancelled = false;
    let source: EventSource | undefined;
    const handleEvent = (event: {
      type: string;
      text?: string;
      tone?: TermLine['tone'];
      job?: string;
      current?: number;
      total?: number;
      found?: number;
      speed?: number;
      timeouts?: number;
    }) => {
      if (
        (event.type === 'tool_line' || event.type === 'console_line') &&
        event.text
      ) {
        setLines((prev) => [
          ...prev.slice(-2000),
          { text: event.text ?? '', tone: event.tone ?? 'muted' },
        ]);
        return;
      }
      if (event.type === 'tool_progress') {
        const timeouts =
          event.timeouts === undefined
            ? undefined
            : Number(event.timeouts);
        if (timeouts !== undefined) setTimeoutCount(timeouts);
        setProgress({
          job: event.job ?? tool.id,
          current: Number(event.current ?? 0),
          total: Number(event.total ?? 0),
          found: event.found,
          speed: event.speed,
          timeouts,
        });
        return;
      }
      if (event.type === 'tool_done' || event.type === 'console_done') {
        setRunning(false);
        setProgress(null);
        onRefreshRef.current();
        return;
      }
      if (event.type === 'tool_refresh' || event.type === 'console_refresh') {
        onRefreshRef.current();
      }
    };
    void loadToolStatus(sessionId).then((status) => {
      if (cancelled) return;
      const sameTool = Boolean(
        status && (status.job === tool.id || status.last_job === tool.id),
      );
      if (status && sameTool) {
        setLines(
          (status.lines ?? []).map((line) => ({
            text: line.text,
            tone: line.tone,
          })),
        );
        setRunning(Boolean(status.running && status.job === tool.id));
        setTimeoutCount(Number(status.timeouts ?? 0));
        if (!status.running) setProgress(null);
      } else {
        setLines([]);
        setRunning(false);
        setTimeoutCount(0);
      }
      source = openToolEvents(
        sessionId,
        handleEvent,
        undefined,
        status?.last_seq,
      );
    });
    return () => {
      cancelled = true;
      source?.close();
    };
  }, [sessionId, tool.id]);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);

  const fields = useMemo(() => visibleFields(tool, values), [tool, values]);

  const setValue = (key: string, value: string | boolean) => {
    setValues((prev) => ({ ...prev, [key]: value }));
  };

  const options = () => {
    const out: Record<string, unknown> = {};
    const fuzzer = tool.id === 'fuzzer';
    const mode = String(values.mode ?? 'directory');
    for (const [key, value] of Object.entries(values)) {
      // Fuzzer filters live under per-mode keys; the active mode's values are
      // copied to `show_codes` / `hide_range` below.
      if (
        fuzzer &&
        (key.endsWith(':show_codes') ||
          key.endsWith(':hide_range') ||
          key.endsWith(':threads') ||
          key.endsWith(':scheme') ||
          key.endsWith(':port') ||
          key.endsWith(':timeout'))
      ) {
        continue;
      }
      if (typeof value === 'boolean') {
        out[key] = value;
      } else if (String(value ?? '').trim() !== '') {
        out[key] = String(value).trim();
      }
    }
    if (fuzzer && mode !== 'passive') {
      const defaultShowCodes =
        mode === 'vhost' ? DEFAULT_VHOST_SHOW_CODES : DEFAULT_SHOW_CODES;
      const scopedFilters: [string, string][] = [
        ['show_codes', defaultShowCodes],
        ['hide_range', ''],
      ];
      for (const [key, fallback] of scopedFilters) {
        const scoped = values[`${mode}:${key}`];
        const current =
          scoped === undefined ? fallback : String(scoped).trim();
        if (current) {
          out[key] = current;
        } else {
          delete out[key];
        }
      }
      if (mode === 'directory' || mode === 'vhost') {
        const modeDefaultScheme = mode === 'vhost' ? 'http' : 'https';
        const scopedScheme = values[`${mode}:scheme`];
        const scheme =
          String(scopedScheme ?? modeDefaultScheme).trim() ||
          modeDefaultScheme;
        out.scheme = scheme;
        const defaultPort = scheme === 'https' ? '443' : '80';
        const scopedPort = values[`${mode}:port`];
        out.port =
          String(scopedPort ?? defaultPort).trim() || defaultPort;
      }
      const defaultTimeout = mode === 'dns' ? '1' : '5';
      const scopedTimeout = values[`${mode}:timeout`];
      out.timeout =
        String(scopedTimeout ?? defaultTimeout).trim() || defaultTimeout;
      if (mode === 'vhost') {
        delete out.follow;
      }
      if (mode !== 'dns') {
        delete out.dns_only;
      }
      if (mode === 'dns' && Boolean(values.dns_only)) {
        delete out.threads;
      } else {
        const defaultThreads = mode === 'dns' ? '20' : '100';
        const scopedThreads = values[`${mode}:threads`];
        out.threads =
          String(scopedThreads ?? defaultThreads).trim() || defaultThreads;
      }
    }
    return out;
  };

  const start = async () => {
    if (!live || running) return;
    setError(null);
    setProgress(null);
    setTimeoutCount(0);
    setLines([
      { text: `Running ${tool.name.toLowerCase()}…`, tone: 'muted' },
    ]);
    try {
      const result = await runTool(sessionId, tool.id, options());
      if (result.lines?.length) {
        setLines((prev) => [...prev, ...(result.lines ?? [])]);
      }
      if (!result.ok) {
        setRunning(false);
        setError(result.error ?? 'Tool rejected the request.');
        return;
      }
      setRunning(Boolean(result.running));
    } catch (exc) {
      setRunning(false);
      setError(exc instanceof Error ? exc.message : String(exc));
    }
  };

  const stop = async () => {
    try {
      const result = await stopTool(sessionId);
      if (result.lines?.length) {
        setLines((prev) => [...prev, ...(result.lines ?? [])]);
      }
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
    }
  };

  const save = async () => {
    if (!live || saving) return;
    setSaving(true);
    setError(null);
    try {
      const result = await saveToolResults(sessionId);
      if (result.lines?.length) {
        setLines((prev) => [...prev, ...(result.lines ?? [])]);
      }
      if (!result.ok) {
        setError(result.error ?? 'Could not save the results.');
        return;
      }
      onRefreshRef.current();
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setSaving(false);
    }
  };

  const clear = async () => {
    if (clearing) return;
    setClearing(true);
    setError(null);
    setProgress(null);
    setTimeoutCount(0);
    setLines([]);
    try {
      await clearTool(sessionId);
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setClearing(false);
    }
  };

  const close = () => {
    onClose();
  };

  return (
    <div
      className="tool-modal-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        className={`tool-modal ${
          tool.id === 'scanner'
            ? 'tool-modal--scanner'
            : tool.id === 'fuzzer'
              ? 'tool-modal--fuzzer'
              : ''
        }`}
        role="dialog"
        aria-modal="true"
        aria-label={tool.name}
      >
        <div className="tool-modal__head">
          <span className="tool-modal__icon">
            <Icon size={18} strokeWidth={1.7} />
          </span>
          <div className="tool-modal__title">
            <span className="tool-modal__name">{tool.name}</span>
            <span className="tool-modal__desc">{tool.description}</span>
          </div>
          {running ? (
            <span className="tool-modal__state is-running">running</span>
          ) : null}
          <button type="button" className="icon-btn" onClick={close} aria-label="Close">
            <X size={15} />
          </button>
        </div>

        <div className="tool-modal__body">
          <div className={`tool-form ${
            tool.id === 'scanner' ||
            tool.id === 'fuzzer' ||
            tool.id === 'webrecorder' ||
            tool.id === 'bruteforce' ||
            tool.id === 'hashcat' ||
            tool.id === 'dicma' ||
            tool.id === 'wifioperator'
              ? 'tool-form--workflow'
              : ''
          }`}>
            {tool.id === 'scanner' ? (
              <ScannerForm
                sessionId={sessionId}
                values={values}
                setValue={setValue}
                interfaces={interfaces}
                entities={entities}
                running={running}
              />
            ) : null}
            {tool.id === 'fuzzer' ? (
              <FuzzerForm
                sessionId={sessionId}
                values={values}
                setValue={setValue}
                entities={entities}
                files={files}
                running={running}
              />
            ) : null}
            {tool.id === 'webrecorder' ? (
              <WebrecorderForm
                values={values}
                setValue={setValue}
                entities={entities}
                browsers={browsers}
                running={running}
              />
            ) : null}
            {tool.id === 'bruteforce' ? (
              <BruteforceForm
                values={values}
                setValue={setValue}
                entities={entities}
                files={files}
                running={running}
              />
            ) : null}
            {tool.id === 'hashcat' ? (
              <HashcatForm
                values={values}
                setValue={setValue}
                entities={entities}
                files={files}
                running={running}
              />
            ) : null}
            {tool.id === 'dicma' ? (
              <DicmaForm
                values={values}
                setValue={setValue}
                entities={entities}
                files={files}
                running={running}
              />
            ) : null}
            {tool.id === 'wifioperator' ? (
              <WifiForm
                values={values}
                setValue={setValue}
                wifiInterfaces={wifiInterfaces}
                fallbackInterfaces={interfaces.map((item) => item.name)}
                running={running}
              />
            ) : null}
            {tool.id !== 'scanner' &&
            tool.id !== 'fuzzer' &&
            tool.id !== 'webrecorder' &&
            tool.id !== 'bruteforce' &&
            tool.id !== 'hashcat' &&
            tool.id !== 'dicma' &&
            tool.id !== 'wifioperator'
              ? fields.map((field) => {
              const value = values[field.key];
              if (field.type === 'checkbox') {
                return (
                  <label className="tool-check" key={field.key}>
                    <input
                      type="checkbox"
                      checked={Boolean(value)}
                      disabled={running}
                      onChange={(event) => setValue(field.key, event.target.checked)}
                    />
                    {field.label}
                  </label>
                );
              }
              if (field.type === 'textarea') {
                return (
                  <label className="tool-field tool-field--wide" key={field.key}>
                    <span className="tool-field__label">{field.label}</span>
                    <textarea
                      className="tool-input tool-textarea"
                      value={String(value ?? '')}
                      placeholder={field.placeholder}
                      disabled={running}
                      onChange={(event) => setValue(field.key, event.target.value)}
                    />
                    {field.help ? <span className="tool-field__help">{field.help}</span> : null}
                  </label>
                );
              }
              if (field.type === 'select') {
                const options =
                  field.key === 'interface' && interfaces.length
                    ? interfaces.map((item) => ({
                        value: item.name,
                        label: `${item.name} · ${item.ip}`,
                      }))
                    : field.options ?? [];
                return (
                  <label className="tool-field" key={field.key}>
                    <span className="tool-field__label">{field.label}</span>
                    <select
                      className="tool-input"
                      value={String(value ?? '')}
                      disabled={running}
                      onChange={(event) => setValue(field.key, event.target.value)}
                    >
                      {options.length === 0 ? (
                        <option value="">No interfaces found</option>
                      ) : null}
                      {options.map((option) => (
                        <option value={option.value} key={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    {field.help ? <span className="tool-field__help">{field.help}</span> : null}
                  </label>
                );
              }
              return (
                <label className="tool-field" key={field.key}>
                  <span className="tool-field__label">{field.label}</span>
                  <input
                    className="tool-input"
                    type={field.type === 'number' ? 'number' : 'text'}
                    value={String(value ?? '')}
                    placeholder={field.placeholder}
                    min={field.min}
                    max={field.max}
                    disabled={running}
                    onChange={(event) => setValue(field.key, event.target.value)}
                  />
                  {field.help ? <span className="tool-field__help">{field.help}</span> : null}
                </label>
              );
              })
              : null}
          </div>

          <div className="tool-output">
            <div className="tool-output__head">
              <span>Output</span>
              <span className="tool-output__progress">
                {progress
                  ? `${progress.current.toLocaleString()} / ${progress.total.toLocaleString()}${
                      progress.found ? ` · ${progress.found} found` : ''
                    }`
                  : running
                    ? 'working…'
                    : 'ready'}
              </span>
              <span
                className={`tool-output__timeouts ${
                  timeoutCount > 0 ? 'has-timeouts' : ''
                }`}
              >
                Timeouts: {timeoutCount}
              </span>
            </div>
            <div className="tool-log" ref={logRef}>
              {lines.length === 0 ? (
                <div className="tool-log__line tool-log__line--muted">
                  Configure the tool and press Run.
                </div>
              ) : null}
              {lines.map((line, index) => (
                <div
                  className={`tool-log__line tool-log__line--${line.tone}`}
                  key={`${index}-${line.text}`}
                >
                  {line.text}
                </div>
              ))}
            </div>
          </div>
        </div>

        {error ? <div className="tool-modal__error">{error}</div> : null}

        <div className="tool-modal__footer">
          <Button size="sm" variant="ghost" onClick={close}>
            Close
          </Button>
          {tool.id === 'scanner' || tool.id === 'fuzzer' ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={clear}
              disabled={clearing}
            >
              Clear
            </Button>
          ) : null}
          {tool.id === 'fuzzer' ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={save}
              disabled={!live || saving}
            >
              <Save size={12} /> Save
            </Button>
          ) : null}
          <Button
            size="sm"
            onClick={stop}
            disabled={!running || tool.supportsStop === false}
          >
            <CircleStop size={12} /> Stop
          </Button>
          <Button size="sm" variant="primary" onClick={start} disabled={!live || running}>
            <Play size={12} /> Run
          </Button>
        </div>
      </div>
    </div>
  );
}
