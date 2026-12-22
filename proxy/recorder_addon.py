"""mitmproxy addon: persist every HTTP(S) exchange into the session store.

Run by ``mitmdump`` (see ``server/proxy_service.py``). The proxy is the only
egress path for Elwand tools, the agent HTTP clients and agent bash commands.

Environment:
  ELWAND_TRAFFIC_DB    SQLite path for this session
  ELWAND_TRAFFIC_BLOBS directory for large request/response bodies
  ELWAND_SESSION_ID    session identifier stored with every row
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import sqlite3
import threading
import time
import uuid
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

from mitmproxy import http

_INLINE_LIMIT = 512 * 1024
_DB_LOCK = threading.Lock()

_SCHEMA = """
CREATE TABLE IF NOT EXISTS exchanges (
  id           TEXT PRIMARY KEY,
  session_id   TEXT NOT NULL,
  ts           REAL NOT NULL,
  method       TEXT NOT NULL,
  scheme       TEXT,
  host         TEXT,
  port         INTEGER,
  path         TEXT,
  url          TEXT,
  status       INTEGER,
  content_type TEXT,
  req_headers  TEXT,
  req_body     BLOB,
  req_blob     TEXT,
  req_len      INTEGER,
  resp_headers TEXT,
  resp_body    BLOB,
  resp_blob    TEXT,
  resp_len     INTEGER,
  duration_ms  INTEGER,
  error        TEXT
);
CREATE INDEX IF NOT EXISTS idx_traffic_ts ON exchanges(ts);
CREATE INDEX IF NOT EXISTS idx_traffic_host ON exchanges(host);
CREATE INDEX IF NOT EXISTS idx_traffic_status ON exchanges(status);
"""


def _db_path() -> Path:
    raw = os.environ.get("ELWAND_TRAFFIC_DB", "").strip()
    if not raw:
        raise RuntimeError("ELWAND_TRAFFIC_DB is not set")
    path = Path(raw)
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def _connect() -> sqlite3.Connection:
    connection = sqlite3.connect(str(_db_path()), timeout=10)
    connection.execute("PRAGMA journal_mode=WAL")
    connection.execute("PRAGMA busy_timeout=10000")
    connection.executescript(_SCHEMA)
    return connection


def _blob_dir() -> Path:
    raw = os.environ.get("ELWAND_TRAFFIC_BLOBS", "").strip()
    path = Path(raw) if raw else _db_path().parent / "blobs"
    path.mkdir(parents=True, exist_ok=True)
    return path


def _strip_userinfo(url: str) -> str:
    try:
        parts = urlsplit(url)
    except ValueError:
        return url
    if not parts.username and not parts.password:
        return url
    host = parts.hostname or ""
    if ":" in host and not host.startswith("["):
        host = f"[{host}]"
    if parts.port:
        host = f"{host}:{parts.port}"
    return urlunsplit((parts.scheme, host, parts.path, parts.query, parts.fragment))


def _store_blob(data: bytes, kind: str) -> str:
    digest = hashlib.sha256(data).hexdigest()
    path = _blob_dir() / digest
    if not path.is_file():
        temporary = path.with_suffix(".tmp")
        temporary.write_bytes(data)
        os.replace(temporary, path)
    return f"{kind}:{digest}"


def _body(
    message,
    decoded: bool = False,
) -> tuple[bytes | None, str | None, int]:
    if message is None:
        return None, None, 0
    data = (message.content if decoded else message.raw_content) or b""
    if not data:
        return b"", None, 0
    if len(data) > _INLINE_LIMIT:
        return None, _store_blob(data, "body"), len(data)
    return data, None, len(data)


def _headers(message) -> str:
    if message is None:
        return "[]"
    return json.dumps(
        [[str(key), str(value)] for key, value in message.headers.items()],
        separators=(",", ":"),
    )


def _content_type(message) -> str:
    if message is None:
        return ""
    value = message.headers.get("content-type", "")
    return str(value)


def _record(
    flow: http.HTTPFlow,
    request_body: bytes | None,
    request_blob: str | None,
    request_len: int,
    response_body: bytes | None,
    response_blob: str | None,
    response_len: int,
    error: str = "",
) -> None:
    request = flow.request
    response = flow.response
    url = _strip_userinfo(request.pretty_url)
    try:
        parts = urlsplit(url)
        scheme = parts.scheme
        host = parts.hostname or ""
        port = parts.port or (443 if scheme == "https" else 80)
        path = parts.path or "/"
        if parts.query:
            path = f"{path}?{parts.query}"
    except ValueError:
        scheme = ""
        host = ""
        port = 0
        path = ""
    started = getattr(request, "timestamp_start", None) or time.time()
    ended = getattr(response, "timestamp_end", None) if response else time.time()
    duration_ms = max(0, int((ended - started) * 1000)) if ended else 0
    exchange_id = getattr(flow, "id", None) or uuid.uuid4().hex
    status = int(response.status_code) if response is not None else None

    row = (
        str(exchange_id),
        os.environ.get("ELWAND_SESSION_ID", ""),
        float(started),
        str(request.method or "GET").upper(),
        scheme,
        host,
        int(port),
        path,
        url,
        status,
        _content_type(response),
        _headers(request),
        request_body,
        request_blob,
        int(request_len),
        _headers(response),
        response_body,
        response_blob,
        int(response_len),
        duration_ms,
        error,
    )
    with _DB_LOCK:
        connection = _connect()
        try:
            connection.execute(
                """
                INSERT OR REPLACE INTO exchanges
                (id, session_id, ts, method, scheme, host, port, path, url,
                 status, content_type, req_headers, req_body, req_blob,
                 req_len, resp_headers, resp_body, resp_blob, resp_len,
                 duration_ms, error)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                row,
            )
            connection.commit()
        finally:
            connection.close()


def _record_flow(flow: http.HTTPFlow) -> None:
    req_body, req_blob, req_len = _body(flow.request)
    resp_body, resp_blob, resp_len = _body(flow.response, decoded=True)
    _record(
        flow,
        req_body,
        req_blob,
        req_len,
        resp_body,
        resp_blob,
        resp_len,
    )


class TrafficRecorder:
    def response(self, flow: http.HTTPFlow) -> None:
        try:
            _record_flow(flow)
        except Exception:
            # Never break the proxied request because recording failed.
            pass

    def error(self, flow: http.HTTPFlow) -> None:
        try:
            message = str(getattr(flow, "error", "") or "")
            req_body, req_blob, req_len = _body(flow.request)
            _record(
                flow,
                req_body,
                req_blob,
                req_len,
                None,
                None,
                0,
                message,
            )
        except Exception:
            pass

    def websocket_end(self, flow: http.HTTPFlow) -> None:
        try:
            _record_flow(flow)
        except Exception:
            pass


addons = [TrafficRecorder()]
