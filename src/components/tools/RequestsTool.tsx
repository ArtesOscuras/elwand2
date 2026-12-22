import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ArrowLeft, ChevronDown, ChevronUp, RefreshCw, Search, Send, X } from 'lucide-react';
import {
  loadTraffic,
  loadTrafficDetail,
  type TrafficDetail,
  type TrafficExchange,
} from '../../api/traffic';
import { sendRepeaterRequest, type RepeaterResponse } from '../../api/requests';
import type { RequestFocusTarget } from '../../types';
import { Button } from '../ui/primitives';

function fmtTime(ts: number): string {
  try {
    return new Date(ts * 1000).toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '—';
  }
}

function fmtBytes(value: number): string {
  if (!value) return '—';
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function statusTone(status: number | null): string {
  if (status == null) return 'err';
  if (status < 300) return 'ok';
  if (status < 400) return 'warn';
  return 'err';
}

function formatHeaders(headers: [string, string][]): string {
  return headers.map(([name, value]) => `${name}: ${value}`).join('\n');
}

function parseHeaders(value: string): [string, string][] {
  const headers: [string, string][] = [];
  for (const line of value.split('\n')) {
    const index = line.indexOf(':');
    if (index <= 0) continue;
    const name = line.slice(0, index).trim();
    if (!name) continue;
    headers.push([name, line.slice(index + 1).trimStart()]);
  }
  return headers;
}

function requestPath(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname || '/'}${parsed.search || ''}`;
  } catch {
    return url;
  }
}

function hostFromUrl(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

function parseRawRequest(
  value: string,
  schemeHint: string,
): { method: string; url: string; headers: [string, string][]; body: string } | null {
  const normalized = value.replace(/\r\n/g, '\n');
  const separator = normalized.indexOf('\n\n');
  const head = separator >= 0 ? normalized.slice(0, separator) : normalized;
  const body = separator >= 0 ? normalized.slice(separator + 2) : '';
  const lines = head.split('\n');
  const requestLine = lines.shift()?.trim() || '';
  const match = requestLine.match(/^(\S+)\s+(\S+)(?:\s+\S+)?$/);
  if (!match) return null;
  const method = match[1].toUpperCase();
  const target = match[2];
  const headers = parseHeaders(lines.join('\n'));
  if (/^https?:\/\//i.test(target)) {
    return { method, url: target, headers, body };
  }
  const host = headers.find(([name]) => name.toLowerCase() === 'host')?.[1];
  if (!host) return null;
  const path = target.startsWith('/') ? target : `/${target}`;
  return {
    method,
    url: `${schemeHint || 'https'}://${host.replace(/^https?:\/\//i, '')}${path}`,
    headers,
    body,
  };
}

function bodyPreview(body: TrafficDetail['req_body']): string {
  if (body.base64) return `[binary body · ${fmtBytes(body.bytes)}]`;
  return body.text;
}

function rawHeadersBody(headers: [string, string][], body: string): string {
  const formatted = formatHeaders(headers);
  return `${formatted}${formatted ? '\n' : ''}\n${body}`;
}

function parseRawEditor(value: string): {
  headers: [string, string][];
  body: string;
} {
  const normalized = value.replace(/\r\n/g, '\n');
  const separator = normalized.indexOf('\n\n');
  const headersPart =
    separator >= 0 ? normalized.slice(0, separator) : normalized;
  const body = separator >= 0 ? normalized.slice(separator + 2) : '';
  return { headers: parseHeaders(headersPart), body };
}

function rawRequest(
  detail: TrafficDetail,
  binaryPlaceholder = true,
): string {
  const headers = [...detail.req_headers];
  if (!headers.some(([name]) => name.toLowerCase() === 'host')) {
    const host = hostFromUrl(detail.url);
    if (host) headers.unshift(['Host', host]);
  }
  const body = detail.req_body.base64
    ? binaryPlaceholder
      ? `[binary body · ${fmtBytes(detail.req_body.bytes)}]`
      : ''
    : detail.req_body.text;
  return `${detail.method} ${requestPath(detail.url)} HTTP/1.1\n${rawHeadersBody(
    headers,
    body,
  )}`;
}

function rawResponse(detail: TrafficDetail): string {
  const headers = formatHeaders(detail.resp_headers);
  const body = bodyPreview(detail.resp_body);
  return `HTTP/1.1 ${detail.status ?? 0}\n${headers}${
    headers ? '\n' : ''
  }\n${body}`;
}

function rawRepeaterResponse(response: RepeaterResponse): string {
  const headers = formatHeaders(response.headers);
  const body = response.body.base64
    ? `[binary body · ${fmtBytes(response.body.bytes)}]`
    : response.body.text;
  return `HTTP/1.1 ${response.status}${
    response.reason ? ` ${response.reason}` : ''
  }\n${headers}${headers ? '\n' : ''}\n${body}`;
}

function recordedResponse(detail: TrafficDetail): RepeaterResponse | null {
  const hasResponse =
    detail.status != null ||
    detail.resp_headers.length > 0 ||
    detail.resp_body.bytes > 0 ||
    Boolean(detail.error);
  if (!hasResponse) return null;
  return {
    ok: true,
    status: detail.status ?? 0,
    reason: '',
    url: detail.url,
    headers: detail.resp_headers,
    body: detail.resp_body,
    bytes: detail.resp_body.bytes,
    duration_ms: detail.duration_ms,
    truncated: false,
  };
}

interface RawMatch {
  start: number;
  end: number;
}

function SearchableRaw({
  text,
  header,
  headerClassName = 'requests-detail__title',
}: {
  text: string;
  header: ReactNode;
  headerClassName?: string;
}) {
  const [query, setQuery] = useState('');
  const [activeMatch, setActiveMatch] = useState(0);
  const preRef = useRef<HTMLPreElement | null>(null);

  const matches = useMemo<RawMatch[]>(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    const haystack = text.toLowerCase();
    const found: RawMatch[] = [];
    let from = 0;
    while (from <= haystack.length) {
      const start = haystack.indexOf(needle, from);
      if (start === -1) break;
      found.push({ start, end: start + needle.length });
      from = start + needle.length;
    }
    return found;
  }, [query, text]);

  const safeActive =
    matches.length > 0 ? Math.min(activeMatch, matches.length - 1) : 0;

  useEffect(() => {
    setActiveMatch(0);
  }, [query]);

  useEffect(() => {
    if (!matches.length) return;
    preRef.current
      ?.querySelector('.requests-hit.is-current')
      ?.scrollIntoView({ block: 'center' });
  }, [matches, safeActive]);

  const stepMatch = (delta: number) => {
    if (!matches.length) return;
    setActiveMatch((safeActive + delta + matches.length) % matches.length);
  };

  const chunks: ReactNode[] = [];
  let cursor = 0;
  matches.forEach((match, index) => {
    if (match.start > cursor) {
      chunks.push(text.slice(cursor, match.start));
    }
    chunks.push(
      <mark
        key={`hit-${index}`}
        className={`requests-hit ${
          index === safeActive ? 'is-current' : ''
        }`}
      >
        {text.slice(match.start, match.end)}
      </mark>,
    );
    cursor = match.end;
  });
  if (cursor < text.length) chunks.push(text.slice(cursor));

  return (
    <div className="requests-response-view">
      <div className={`${headerClassName} requests-response-view__head`}>
        <div className="requests-response-view__title">{header}</div>
        <div className="requests-search">
          <Search size={11} />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                stepMatch(event.shiftKey ? -1 : 1);
              } else if (event.key === 'Escape' && query) {
                event.preventDefault();
                event.stopPropagation();
                setQuery('');
                setActiveMatch(0);
              }
            }}
            placeholder="Search response…"
            aria-label="Search response"
            spellCheck={false}
          />
          {query.trim() ? (
            <span className="requests-search__count">
              {matches.length ? `${safeActive + 1}/${matches.length}` : '0/0'}
            </span>
          ) : null}
          <button
            type="button"
            className="requests-search__btn"
            onClick={() => stepMatch(-1)}
            disabled={!matches.length}
            aria-label="Previous match"
            title="Previous match (Shift+Enter)"
          >
            <ChevronUp size={11} />
          </button>
          <button
            type="button"
            className="requests-search__btn"
            onClick={() => stepMatch(1)}
            disabled={!matches.length}
            aria-label="Next match"
            title="Next match (Enter)"
          >
            <ChevronDown size={11} />
          </button>
          {query ? (
            <button
              type="button"
              className="requests-search__btn"
              onClick={() => {
                setQuery('');
                setActiveMatch(0);
              }}
              aria-label="Clear search"
              title="Clear search"
            >
              <X size={11} />
            </button>
          ) : null}
        </div>
      </div>
      <pre className="requests-raw" ref={preRef}>
        {chunks.length ? chunks : '\u200b'}
      </pre>
    </div>
  );
}

export function RequestsTool({
  sessionId,
  live,
  onClose,
  onRefresh,
  focusRequest,
  onFocusConsumed,
}: {
  sessionId: string;
  live: boolean;
  onClose: () => void;
  onRefresh?: () => void;
  focusRequest?: RequestFocusTarget | null;
  onFocusConsumed?: () => void;
}) {
  const [tab, setTab] = useState<'history' | 'repeater'>('history');
  const [items, setItems] = useState<TrafficExchange[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [historyDetail, setHistoryDetail] = useState<TrafficDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [repeaterReady, setRepeaterReady] = useState(false);

  const [schemeHint, setSchemeHint] = useState('https');
  const [rawText, setRawText] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [response, setResponse] = useState<RepeaterResponse | null>(null);
  const [responseFlash, setResponseFlash] = useState(0);

  const refreshHistory = useCallback(async () => {
    if (!live) return;
    setLoading(true);
    setError(null);
    try {
      const result = await loadTraffic(sessionId, { limit: 500 });
      setItems(result.items);
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setLoading(false);
    }
  }, [live, sessionId]);

  useEffect(() => {
    setItems([]);
    setSelectedId(null);
    setHistoryDetail(null);
    setRepeaterReady(false);
    setTab('history');
    void refreshHistory();
    const timer = window.setInterval(() => {
      void refreshHistory();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [sessionId, refreshHistory]);

  useEffect(() => {
    if (!focusRequest || !live) return;
    let cancelled = false;
    const targetTab = focusRequest.tab ?? 'history';
    setTab(targetTab);
    setQuery('');
    setSelectedId(focusRequest.id);
    setHistoryDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    setRepeaterReady(false);
    void loadTrafficDetail(sessionId, focusRequest.id)
      .then((detail) => {
        if (!cancelled) {
          setHistoryDetail(detail);
          setDetailError(null);
          if (targetTab === 'repeater') {
            try {
              setSchemeHint(
                new URL(detail.url).protocol.replace(':', '') || 'https',
              );
            } catch {
              setSchemeHint('https');
            }
            setRawText(rawRequest(detail, false));
            setResponse(recordedResponse(detail));
            setSendError(null);
            setRepeaterReady(true);
          }
        }
      })
      .catch((exc) => {
        if (!cancelled) {
          setDetailError(exc instanceof Error ? exc.message : String(exc));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setDetailLoading(false);
          onFocusConsumed?.();
        }
      });
    return () => {
      cancelled = true;
    };
  }, [focusRequest?.id, focusRequest?.tab, focusRequest?.nonce, sessionId, live]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return items;
    return items.filter((item) =>
      `${item.method} ${item.host} ${item.path} ${item.url} ${item.status ?? ''}`
        .toLowerCase()
        .includes(needle),
    );
  }, [items, query]);

  const openHistory = async (item: TrafficExchange) => {
    setSelectedId(item.id);
    setDetailLoading(true);
    setDetailError(null);
    setHistoryDetail(null);
    setRepeaterReady(false);
    setResponse(null);
    try {
      const detail = await loadTrafficDetail(sessionId, item.id);
      setHistoryDetail(detail);
    } catch (exc) {
      setDetailError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setDetailLoading(false);
    }
  };

  const sendToRepeater = () => {
    if (!historyDetail) return;
    try {
      setSchemeHint(new URL(historyDetail.url).protocol.replace(':', '') || 'https');
    } catch {
      setSchemeHint('https');
    }
    setRawText(rawRequest(historyDetail, false));
    setResponse(recordedResponse(historyDetail));
    setSendError(null);
    setRepeaterReady(true);
    setTab('repeater');
  };

  const backToHistory = () => {
    setSelectedId(null);
    setHistoryDetail(null);
    setDetailError(null);
  };

  const send = async () => {
    if (sending) return;
    setSending(true);
    setSendError(null);
    try {
      const parsed = parseRawRequest(rawText, schemeHint);
      if (!parsed) {
        throw new Error('Invalid raw request: missing request line or Host header.');
      }
      const result = await sendRepeaterRequest({
        session: sessionId,
        method: parsed.method,
        url: parsed.url,
        headers: parsed.headers,
        body: parsed.body,
      });
      setResponse(result);
      setResponseFlash((value) => value + 1);
      window.setTimeout(() => void refreshHistory(), 700);
      onRefresh?.();
    } catch (exc) {
      setSendError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className="tool-modal-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="tool-modal requests-modal" role="dialog" aria-modal="true">
        <div className="tool-modal__head">
          <span className="tool-modal__icon">
            <Send size={18} strokeWidth={1.7} />
          </span>
          <div className="tool-modal__title">
            <span className="tool-modal__name">Requests</span>
            <span className="tool-modal__desc">
              Proxy history and request repeater
            </span>
          </div>
          <span className="tool-modal__state">{items.length} recorded</span>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close"
          >
            <X size={15} />
          </button>
        </div>

        <div className="requests-tabs">
          <button
            type="button"
            className={tab === 'history' ? 'is-active' : ''}
            onClick={() => setTab('history')}
          >
            History
          </button>
          <button
            type="button"
            className={tab === 'repeater' ? 'is-active' : ''}
            onClick={() => setTab('repeater')}
          >
            Repeater
          </button>
        </div>

        {tab === 'history' ? (
          <div className="requests-history">
            <div className="requests-history__tools">
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Filter by host, path, method…"
                spellCheck={false}
              />
              <span className="requests-history__count">
                {filtered.length} requests
              </span>
              {selectedId ? (
                <Button size="sm" variant="ghost" onClick={backToHistory}>
                  <ArrowLeft size={12} /> Back
                </Button>
              ) : null}
              <Button size="sm" variant="ghost" onClick={() => void refreshHistory()}>
                <RefreshCw size={12} /> Refresh
              </Button>
            </div>
            {error ? <div className="requests-error">{error}</div> : null}
            {!live ? (
              <div className="requests-empty">Live session required.</div>
            ) : (
              <div
                className={`requests-history__body ${
                  selectedId ? 'is-detail' : 'is-list'
                }`}
              >
                <div className="requests-history__list">
                  <div className="requests-history__head">
                    <span>Time</span>
                    <span>Method</span>
                    <span>Host / path</span>
                    <span>Status</span>
                    <span>Resp</span>
                  </div>
                  {filtered.map((item) => (
                    <button
                      type="button"
                      key={item.id}
                      className={`requests-history__row ${
                        selectedId === item.id ? 'is-selected' : ''
                      }`}
                      onClick={() => void openHistory(item)}
                    >
                      <span className="requests-history__time">
                        {fmtTime(item.ts)}
                      </span>
                      <span className="requests-history__method">
                        {item.method}
                      </span>
                      <span className="requests-history__target">
                        <span>{item.host}</span>
                        {item.path}
                      </span>
                      <span
                        className={`requests-history__status is-${statusTone(
                          item.status,
                        )}`}
                      >
                        {item.status ?? '—'}
                      </span>
                      <span className="requests-history__size">
                        {fmtBytes(item.resp_len)}
                      </span>
                    </button>
                  ))}
                  {!filtered.length && !loading ? (
                    <div className="requests-empty">
                      No requests match the current filter.
                    </div>
                  ) : null}
                  {loading && !filtered.length ? (
                    <div className="requests-empty">Loading…</div>
                  ) : null}
                </div>

                {selectedId ? (
                  <div className="requests-history__detail">
                  {detailLoading ? (
                    <div className="requests-empty requests-empty--center">
                      Loading request…
                    </div>
                  ) : detailError ? (
                    <div className="requests-error">{detailError}</div>
                  ) : historyDetail ? (
                    <>
                      <div className="requests-detail__section">
                        <div className="requests-detail__title">
                          <span>Request</span>
                          <span className="requests-detail__meta">
                            {historyDetail.method} {historyDetail.url}
                          </span>
                        </div>
                        <pre className="requests-raw">
                          {rawRequest(historyDetail)}
                        </pre>
                      </div>

                      <div className="requests-detail__section">
                        {historyDetail.status == null &&
                        !historyDetail.resp_headers.length &&
                        !historyDetail.resp_body.bytes ? (
                          <>
                            <div className="requests-detail__title">
                              <span>Response</span>
                              <span className="requests-detail__meta">
                                no response
                              </span>
                            </div>
                            <div className="requests-empty">
                              No response was recorded for this request.
                            </div>
                          </>
                        ) : (
                          <SearchableRaw
                            text={rawResponse(historyDetail)}
                            header={
                              <>
                                <span>Response</span>
                                {historyDetail.status != null ? (
                                  <span
                                    className={`requests-history__status is-${statusTone(
                                      historyDetail.status,
                                    )}`}
                                  >
                                    {historyDetail.status}
                                  </span>
                                ) : (
                                  <span className="requests-detail__meta">
                                    no response
                                  </span>
                                )}
                              </>
                            }
                          />
                        )}
                      </div>

                      <div className="requests-detail__actions">
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={sendToRepeater}
                        >
                          <Send size={12} /> Send to Repeater
                        </Button>
                      </div>
                    </>
                  ) : null}
                  </div>
                ) : null}
              </div>
            )}
          </div>
        ) : (
          <div className="requests-repeater">
            {!repeaterReady ? (
              <div className="requests-empty requests-empty--center">
                Select a request in History and press “Send to Repeater”.
              </div>
            ) : (
              <>
                <div className="requests-pane requests-pane--request">
                  <div className="requests-pane__head">
                    <span>Request</span>
                    {detailLoading ? <span>loading…</span> : null}
                  </div>
                  <div className="requests-repeater__actions">
                    <Button size="sm" variant="primary" onClick={() => void send()} disabled={sending}>
                      <Send size={12} /> {sending ? 'Sending…' : 'Send'}
                    </Button>
                  </div>
                  <textarea
                    className="requests-raw-editor"
                    value={rawText}
                    onChange={(event) => setRawText(event.target.value)}
                    spellCheck={false}
                    aria-label="Raw request"
                  />
                </div>

                <div className="requests-pane requests-pane--response">
                  {responseFlash ? (
                    <div
                      key={responseFlash}
                      className="requests-response-flash"
                      aria-hidden="true"
                    />
                  ) : null}
                  {sendError ? <div className="requests-error">{sendError}</div> : null}
                  {response ? (
                    <SearchableRaw
                      text={rawRepeaterResponse(response)}
                      headerClassName="requests-pane__head"
                      header={
                        <>
                          <span>Response</span>
                          <span>
                            {response.status || '—'} · {response.duration_ms} ms ·{' '}
                            {fmtBytes(response.bytes)}
                          </span>
                        </>
                      }
                    />
                  ) : (
                    <>
                      <div className="requests-pane__head">
                        <span>Response</span>
                      </div>
                      <div className="requests-empty">
                        No response yet. Send the request to see the result.
                      </div>
                    </>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
