import { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import {
  loadTraffic,
  loadTrafficDetail,
  type TrafficDetail,
  type TrafficExchange,
} from '../api/traffic';
import { Button } from '../components/ui/primitives';

function fmtBytes(value: number): string {
  if (!value) return '—';
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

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

function statusTone(status: number | null): string {
  if (status == null) return 'err';
  if (status < 300) return 'ok';
  if (status < 400) return 'warn';
  return 'err';
}

function BodyView({ title, body }: { title: string; body: TrafficDetail['req_body'] }) {
  return (
    <section className="traffic-detail__section">
      <div className="traffic-detail__label">
        {title} <span>{fmtBytes(body.bytes)}</span>
      </div>
      {body.base64 ? (
        <div className="traffic-detail__binary">Binary body ({fmtBytes(body.bytes)})</div>
      ) : body.text ? (
        <pre className="traffic-detail__body">{body.text}</pre>
      ) : (
        <div className="traffic-detail__empty">Empty body.</div>
      )}
    </section>
  );
}

function HeadersView({
  title,
  headers,
}: {
  title: string;
  headers: [string, string][];
}) {
  return (
    <section className="traffic-detail__section">
      <div className="traffic-detail__label">{title}</div>
      {headers.length ? (
        <div className="traffic-detail__headers">
          {headers.map(([name, value], index) => (
            <div className="traffic-detail__header" key={`${name}-${index}`}>
              <span>{name}</span>
              <code>{value}</code>
            </div>
          ))}
        </div>
      ) : (
        <div className="traffic-detail__empty">No headers.</div>
      )}
    </section>
  );
}

export function TrafficWorkspace({
  sessionId,
  live,
}: {
  sessionId: string;
  live: boolean;
}) {
  const [items, setItems] = useState<TrafficExchange[]>([]);
  const [total, setTotal] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<TrafficDetail | null>(null);
  const [host, setHost] = useState('');
  const [method, setMethod] = useState('');
  const [status, setStatus] = useState('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const filters = useMemo(
    () => ({ host: host.trim(), method, status, q: query.trim(), limit: 300 }),
    [host, method, status, query],
  );

  const refresh = async () => {
    if (!live) return;
    setLoading(true);
    setError(null);
    try {
      const result = await loadTraffic(sessionId, filters);
      setItems(result.items);
      setTotal(result.total);
      if (!selectedId && result.items[0]) setSelectedId(result.items[0].id);
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setItems([]);
    setSelectedId(null);
    setDetail(null);
  }, [sessionId]);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => {
      void refresh();
    }, 4000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, live, filters]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    void loadTrafficDetail(sessionId, selectedId)
      .then((value) => {
        if (!cancelled) setDetail(value);
      })
      .catch(() => {
        if (!cancelled) setDetail(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, sessionId]);

  return (
    <div className="traffic-workspace">
      <header className="traffic-head">
        <div>
          <div className="eyebrow">ELWAND / TRAFFIC</div>
          <h1 className="tools-title">Traffic</h1>
          <p className="tools-subtitle">
            Every HTTP(S) request routed through the internal recording proxy:
            user tools, agent tools and agent bash commands.
          </p>
        </div>
        <div className="traffic-head__right">
          <span className="chip chip--ghost">{total} exchanges</span>
          <Button size="sm" variant="ghost" onClick={() => void refresh()}>
            <RefreshCw size={12} /> Refresh
          </Button>
        </div>
      </header>

      <div className="traffic-filters">
        <label className="traffic-filter">
          <Search size={13} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter URL / path…"
            spellCheck={false}
          />
        </label>
        <input
          className="traffic-filter__input"
          value={host}
          onChange={(event) => setHost(event.target.value)}
          placeholder="Host"
          spellCheck={false}
        />
        <input
          className="traffic-filter__input traffic-filter__input--short"
          value={method}
          onChange={(event) => setMethod(event.target.value.toUpperCase())}
          placeholder="Method"
          spellCheck={false}
        />
        <input
          className="traffic-filter__input traffic-filter__input--short"
          value={status}
          onChange={(event) => setStatus(event.target.value.replace(/\D/g, ''))}
          placeholder="Status"
          spellCheck={false}
        />
        {loading ? <span className="traffic-loading">loading…</span> : null}
      </div>

      {error ? <div className="traffic-error">{error}</div> : null}

      <div className="traffic-body">
        <div className="traffic-list">
          <div className="traffic-row traffic-row--head">
            <span>Time</span>
            <span>Method</span>
            <span>Host / path</span>
            <span>Status</span>
            <span>Resp</span>
            <span>Time</span>
          </div>
          {items.map((item) => (
            <button
              type="button"
              key={item.id}
              className={`traffic-row ${selectedId === item.id ? 'is-selected' : ''}`}
              onClick={() => setSelectedId(item.id)}
            >
              <span className="traffic-row__time">{fmtTime(item.ts)}</span>
              <span className="traffic-row__method">{item.method}</span>
              <span className="traffic-row__url">
                <strong>{item.host}</strong>
                <span>{item.path}</span>
              </span>
              <span className={`traffic-row__status traffic-row__status--${statusTone(item.status)}`}>
                {item.status ?? 'ERR'}
              </span>
              <span className="traffic-row__size">{fmtBytes(item.resp_len)}</span>
              <span className="traffic-row__duration">{item.duration_ms} ms</span>
            </button>
          ))}
          {!items.length ? (
            <div className="traffic-empty">
              No exchanges recorded yet. Traffic appears here as soon as a tool,
              the agent or an agent bash command makes an HTTP(S) request.
            </div>
          ) : null}
        </div>

        <aside className="traffic-detail">
          {detail ? (
            <>
              <div className="traffic-detail__head">
                <div>
                  <div className="eyebrow">{detail.method}</div>
                  <div className="traffic-detail__url">{detail.url}</div>
                </div>
                <span className={`traffic-detail__status traffic-row__status--${statusTone(detail.status)}`}>
                  {detail.status ?? 'ERR'}
                </span>
              </div>
              <div className="traffic-detail__meta">
                <span>{detail.duration_ms} ms</span>
                <span>{fmtBytes(detail.req_len)} request</span>
                <span>{fmtBytes(detail.resp_len)} response</span>
                {detail.error ? <span className="traffic-detail__error">{detail.error}</span> : null}
              </div>
              <HeadersView title="Request headers" headers={detail.req_headers} />
              <BodyView title="Request body" body={detail.req_body} />
              <HeadersView title="Response headers" headers={detail.resp_headers} />
              <BodyView title="Response body" body={detail.resp_body} />
            </>
          ) : (
            <div className="traffic-empty">Select an exchange to inspect it.</div>
          )}
        </aside>
      </div>
    </div>
  );
}
