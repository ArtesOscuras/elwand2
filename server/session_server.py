#!/usr/bin/env python3
"""HTTP API for the Elwand UI.

The server exposes the real Elwand session store (default:
``~/.local/share/elwand/sessions``) and serves the production ``dist/`` build.

Run next to the Vite dev server::

    python3 server/session_server.py
    npm run dev

The Vite dev server proxies ``/api`` here.
"""

from __future__ import annotations

import argparse
import json
import mimetypes
import os
import re
import secrets
import sqlite3
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlparse

from elwand_source import SOURCE
from runtime_paths import resource_root
from session_store import SessionStore
import format_service
import repeater_service
import traffic_store
import service_manager
import settings_service
import shell_service
import wifi_service

ROOT = resource_root()
DIST = ROOT / "dist"
DEFAULT_SESSION = ROOT / "file.zip"
MAX_BODY_BYTES = 1024 * 1024

REDACTIONS = [
    (
        re.compile(r'(?i)(client_secret\s*[:=]\s*)("[^"]*"|\'[^\']*\'|[^\s,;}]+)'),
        r'\1"<redacted>"',
    ),
    (
        re.compile(r'(?i)(CLIENT_SECRET\s*=\s*)("[^"]*"|\'[^\']*\'|[^\s,;]+)'),
        r'\1"<redacted>"',
    ),
    (
        re.compile(r'(?i)(slas_access_token\s*[:=]\s*)([^\s;,"\']+)'),
        r'\1<redacted>',
    ),
    (
        re.compile(r'(?i)(authorization:\s*bearer\s+)(\S+)'),
        r'\1<redacted>',
    ),
    (
        re.compile(r"\beyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\b"),
        "<redacted-jwt>",
    ),
]


def redact_text(value: str) -> str:
    for pattern, replacement in REDACTIONS:
        value = pattern.sub(replacement, value)
    return value


def redact_payload(value, enabled: bool):
    if not enabled:
        return value
    if isinstance(value, str):
        return redact_text(value)
    if isinstance(value, list):
        return [redact_payload(item, enabled) for item in value]
    if isinstance(value, dict):
        return {key: redact_payload(item, enabled) for key, item in value.items()}
    return value


class Handler(BaseHTTPRequestHandler):
    store: SessionStore
    agent = None
    console = None
    tools = None
    settings = None
    proxy = None
    ingest = None
    redact = True
    access_token = ""
    server_version = "Elwand2/0.1"

    def _cookie_value(self, name: str) -> str:
        raw = self.headers.get("Cookie") or ""
        for part in raw.split(";"):
            key, _, value = part.strip().partition("=")
            if key == name:
                return unquote(value)
        return ""

    def _check_access(self) -> str:
        token = str(getattr(self, "access_token", "") or "")
        if not token:
            return "ok"
        cookie = self._cookie_value("elwand_token")
        if cookie and secrets.compare_digest(cookie, token):
            return "ok"
        parsed = urlparse(self.path)
        if parsed.path == "/":
            supplied = (parse_qs(parsed.query).get("token") or [""])[0]
            if supplied and secrets.compare_digest(supplied, token):
                self.send_response(302)
                self.send_header("Location", "/")
                self.send_header(
                    "Set-Cookie",
                    f"elwand_token={quote(token, safe='')}; "
                    "HttpOnly; SameSite=Strict; Path=/",
                )
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                return "handled"
        self._error(401, "Authentication required.")
        return "denied"

    def log_message(self, fmt, *args):  # noqa: A003 - stdlib signature
        sys.stderr.write("[api] " + (fmt % args) + "\n")

    # ── responses ───────────────────────────────────────────────────────
    def _cors(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")

    def _sync_proxy(self) -> None:
        proxy = getattr(self, "proxy", None)
        if proxy is None:
            return
        active = self.store.active_id()
        if not active:
            return
        try:
            proxy.switch(active)
        except Exception as exc:  # noqa: BLE001
            sys.stderr.write(f"[proxy] switch failed: {exc}\n")

    def _ensure_proxy(self, session_id: str) -> None:
        proxy = getattr(self, "proxy", None)
        if proxy is None:
            raise RuntimeError("The mandatory traffic proxy is unavailable.")
        proxy.switch(session_id)

    def _send_json(self, payload, status: int = 200) -> None:
        payload = redact_payload(payload, self.redact)
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self._cors()
        self.end_headers()
        self.wfile.write(body)

    def _send_bytes(self, body: bytes, content_type: str, status: int = 200,
                    cache: str = "no-store") -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        self._cors()
        self.end_headers()
        self.wfile.write(body)

    def _error(self, status: int, message: str) -> None:
        self._send_json({"error": message}, status)

    def _send_sse_hub(self, hub, since: int | None) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "close")
        self._cors()
        self.end_headers()
        try:
            while True:
                events = hub.wait(since, timeout=15.0)
                if events:
                    for event in events:
                        since = int(event["seq"])
                        payload = redact_payload(event, self.redact)
                        data = json.dumps(payload, ensure_ascii=False)
                        self.wfile.write(
                            f"id: {since}\ndata: {data}\n\n".encode("utf-8")
                        )
                else:
                    self.wfile.write(b": ping\n\n")
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            return

    def _send_sse(self, session_id: str, since: int | None) -> None:
        if self.agent is None:
            self._error(503, "Agent service is not available.")
            return
        self._send_sse_hub(self.agent.hub(session_id), since)

    def _send_console_sse(self, session_id: str, since: int | None) -> None:
        if self.console is None:
            self._error(503, "Console service is not available.")
            return
        self._send_sse_hub(self.console.hub(session_id), since)

    def _send_tools_sse(self, session_id: str, since: int | None) -> None:
        if self.tools is None:
            self._error(503, "Tools service is not available.")
            return
        self._send_sse_hub(self.tools.hub(session_id), since)

    def _body(self) -> dict:
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except (TypeError, ValueError):
            length = 0
        if length > MAX_BODY_BYTES:
            raise ValueError("Request body too large.")
        raw = self.rfile.read(length) if length > 0 else b""
        if not raw:
            return {}
        try:
            data = json.loads(raw.decode("utf-8"))
        except (ValueError, UnicodeDecodeError) as exc:
            raise ValueError("Invalid JSON body.") from exc
        return data if isinstance(data, dict) else {}

    # ── routing ─────────────────────────────────────────────────────────
    def do_OPTIONS(self):  # noqa: N802 - stdlib signature
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):  # noqa: N802 - stdlib signature
        if self._check_access() != "ok":
            return
        parsed = urlparse(self.path)
        if parsed.path.startswith("/api/"):
            try:
                self._api_get(parsed.path, parse_qs(parsed.query))
            except ValueError as exc:
                self._error(400, str(exc))
            except FileNotFoundError as exc:
                self._error(404, str(exc))
            except Exception as exc:  # noqa: BLE001 - prototype API
                self._error(500, str(exc))
            return
        self._static(parsed.path)

    def do_POST(self):  # noqa: N802 - stdlib signature
        if self._check_access() != "ok":
            return
        parsed = urlparse(self.path)
        try:
            self._api_post(parsed.path, parse_qs(parsed.query), self._body())
        except ValueError as exc:
            self._error(400, str(exc))
        except FileNotFoundError as exc:
            self._error(404, str(exc))
        except Exception as exc:  # noqa: BLE001
            self._error(500, str(exc))

    def do_PATCH(self):  # noqa: N802 - stdlib signature
        if self._check_access() != "ok":
            return
        parsed = urlparse(self.path)
        try:
            self._api_patch(parsed.path, parse_qs(parsed.query), self._body())
        except ValueError as exc:
            self._error(400, str(exc))
        except FileNotFoundError as exc:
            self._error(404, str(exc))
        except Exception as exc:  # noqa: BLE001
            self._error(500, str(exc))

    def do_DELETE(self):  # noqa: N802 - stdlib signature
        if self._check_access() != "ok":
            return
        parsed = urlparse(self.path)
        try:
            self._api_delete(parsed.path, parse_qs(parsed.query))
        except ValueError as exc:
            self._error(400, str(exc))
        except FileNotFoundError as exc:
            self._error(404, str(exc))
        except Exception as exc:  # noqa: BLE001
            self._error(500, str(exc))

    # ── helpers ─────────────────────────────────────────────────────────
    @staticmethod
    def _int(query, name, default, minimum, maximum):
        try:
            value = int((query.get(name) or [default])[0])
        except (TypeError, ValueError):
            value = default
        return max(minimum, min(maximum, value))

    @staticmethod
    def _optional_int(query, name):
        raw = (query.get(name) or [None])[0]
        if raw is None:
            return None
        try:
            return int(raw)
        except (TypeError, ValueError):
            return None

    @staticmethod
    def _session(query) -> str | None:
        value = (query.get("session") or [None])[0]
        return value or None

    def _sessions_payload(self) -> dict:
        return {
            "sessions": self.store.list_sessions(),
            "active": self.store.active_id(),
        }

    # ── GET ─────────────────────────────────────────────────────────────
    def _api_get(self, path: str, query: dict) -> None:
        session_id = self._session(query)
        if path == "/api/health":
            data = self.store.data(session_id)
            self._send_json(
                {
                    "ok": True,
                    "session": data.meta_view,
                    "stats": data.stats,
                    "active": self.store.active_id(),
                }
            )
            return
        if path == "/api/sessions":
            self._send_json(self._sessions_payload())
            return
        if path == "/api/session":
            summary = self.store.summary(session_id)
            summary["active"] = (session_id or self.store.active_id()) == self.store.active_id()
            self._send_json(summary)
            return
        if path == "/api/tombstones":
            self._send_json({"ids": self.store.tombstones(session_id)})
            return
        if path == "/api/bundle/revision":
            self._send_json({"revision": self.store.revision(session_id)})
            return
        if path == "/api/ui-preferences":
            if self.settings is None:
                self._error(503, "Settings service is not available.")
                return
            self._send_json(self.settings.load_ui_preferences())
            return
        if path == "/api/settings":
            if self.settings is None:
                self._error(503, "Settings service is not available.")
                return
            self._send_json(self.settings.snapshot())
            return
        if path == "/api/skills":
            if self.settings is None:
                self._error(503, "Settings service is not available.")
                return
            self._send_json(self.settings.skills_payload())
            return
        if path == "/api/processes":
            try:
                from src import process_registry

                processes = process_registry.list_active()
            except Exception:
                processes = []
            self._send_json({"processes": processes})
            return
        if path == "/api/services":
            self._send_json({"services": service_manager.manager.services()})
            return
        if path == "/api/wifi":
            iface = str((query.get("iface") or [""])[0] or "").strip() or None
            self._send_json(wifi_service.service.snapshot(iface))
            return
        if path == "/api/shells":
            self._send_json({"shells": shell_service.list_shells()})
            return
        if path == "/api/shells/output":
            sid = self._int(query, "id", 0, 0, 10_000_000)
            chars = self._int(query, "chars", 50_000, 1, 500_000)
            self._send_json(shell_service.drain_output(sid, chars))
            return
        if path == "/api/hashcat/modes":
            db_path = ROOT / "vendor" / "elwand" / "src" / "data" / "hashcat.dbs"
            modes = []
            try:
                connection = sqlite3.connect(str(db_path))
                rows = connection.execute(
                    'SELECT "Hash-Mode", "Hash-Name", "Example" '
                    'FROM DefaultMode ORDER BY "Hash-Mode"'
                ).fetchall()
                connection.close()
                modes = [
                    {
                        "mode": "" if mode == -1 else str(mode),
                        "name": str(name or ""),
                        "example": str(example or ""),
                    }
                    for mode, name, example in rows
                ]
            except Exception as exc:
                self._error(500, f"Could not load hashcat modes: {exc}")
                return
            self._send_json({"modes": modes})
            return
        if path == "/api/bundle":
            # Always return the complete conversation history.
            self._send_json(self.store.bundle(session_id))
            return
        if path == "/api/agent/status":
            active = session_id or self.store.active_id()
            if self.agent is None:
                self._error(503, "Agent service is not available.")
                return
            self._send_json(self.agent.status(active))
            return
        if path == "/api/agent/events":
            active = session_id or self.store.active_id()
            since_raw = (query.get("since") or [None])[0] or self.headers.get("Last-Event-ID")
            try:
                since = int(since_raw) if since_raw not in (None, "") else None
            except (TypeError, ValueError):
                since = None
            self._send_sse(active, since)
            return
        if path == "/api/console/status":
            active = session_id or self.store.active_id()
            if self.console is None:
                self._error(503, "Console service is not available.")
                return
            self._send_json(self.console.status(active))
            return
        if path == "/api/console/events":
            active = session_id or self.store.active_id()
            since_raw = (query.get("since") or [None])[0] or self.headers.get("Last-Event-ID")
            try:
                since = int(since_raw) if since_raw not in (None, "") else None
            except (TypeError, ValueError):
                since = None
            self._send_console_sse(active, since)
            return
        if path == "/api/tools/interfaces":
            if self.tools is None:
                self._error(503, "Tools service is not available.")
                return
            self._send_json({"interfaces": self.tools.interfaces()})
            return
        if path == "/api/tools/browsers":
            if self.tools is None:
                self._error(503, "Tools service is not available.")
                return
            self._send_json({"browsers": self.tools.browsers()})
            return
        if path == "/api/tools/wordlists":
            if self.tools is None:
                self._error(503, "Tools service is not available.")
                return
            active = session_id or self.store.active_id()
            self._send_json({"wordlists": self.tools.wordlists(active)})
            return
        if path == "/api/tools/wifi/interfaces":
            if self.tools is None:
                self._error(503, "Tools service is not available.")
                return
            self._send_json({"interfaces": self.tools.wifi_interfaces()})
            return
        if path == "/api/tools/status":
            active = session_id or self.store.active_id()
            if self.tools is None:
                self._error(503, "Tools service is not available.")
                return
            self._send_json(self.tools.status(active))
            return
        if path == "/api/tools/events":
            active = session_id or self.store.active_id()
            since_raw = (query.get("since") or [None])[0] or self.headers.get("Last-Event-ID")
            try:
                since = int(since_raw) if since_raw not in (None, "") else None
            except (TypeError, ValueError):
                since = None
            self._send_tools_sse(active, since)
            return
        if path == "/api/proxy/status":
            proxy = getattr(self, "proxy", None)
            active = self.store.active_id()
            if proxy is not None and active:
                try:
                    self._ensure_proxy(active)
                except Exception as exc:  # noqa: BLE001
                    self._error(503, f"Traffic proxy unavailable: {exc}")
                    return
            self._send_json(proxy.status() if proxy is not None else {"running": False})
            return
        if path == "/api/traffic":
            active = session_id or self.store.active_id()
            if active:
                self._ensure_proxy(active)
            if not active:
                self._send_json({"items": [], "total": 0, "next_before": None})
                return
            before = self._optional_int(query, "before")
            if before is None:
                raw_before = (query.get("before") or [None])[0]
                try:
                    before = float(raw_before) if raw_before else None
                except (TypeError, ValueError):
                    before = None
            self._send_json(
                traffic_store.list_exchanges(
                    self.store.session_dir(active),
                    limit=self._int(query, "limit", 200, 1, 1000),
                    before=before,
                    host=str((query.get("host") or [""])[0] or ""),
                    method=str((query.get("method") or [""])[0] or ""),
                    status=str((query.get("status") or [""])[0] or ""),
                    query=str((query.get("q") or [""])[0] or ""),
                )
            )
            return
        if path == "/api/traffic/history":
            active = session_id or self.store.active_id()
            if not active:
                self._send_json({"items": [], "total": 0})
                return
            self._send_json(
                traffic_store.list_endpoint_exchanges(
                    self.store.session_dir(active),
                    host=str((query.get("host") or [""])[0] or ""),
                    path=str((query.get("path") or [""])[0] or ""),
                    limit=self._int(query, "limit", 20, 1, 100),
                )
            )
            return
        if path == "/api/traffic/statuses":
            active = session_id or self.store.active_id()
            if not active:
                self._send_json({"items": []})
                return
            self._send_json(traffic_store.latest_statuses(self.store.session_dir(active)))
            return
        match_traffic = re.match(r"^/api/traffic/([^/]+)$", path)
        if match_traffic:
            active = session_id or self.store.active_id()
            item = (
                traffic_store.get_exchange(
                    self.store.session_dir(active), unquote(match_traffic.group(1))
                )
                if active
                else None
            )
            if item is None:
                self._error(404, "Traffic exchange not found.")
            else:
                self._send_json(item)
            return
        data = self.store.data(session_id)
        if path == "/api/messages":
            limit = self._int(query, "limit", 120, 1, 300)
            before = self._optional_int(query, "before")
            self._send_json(data.chat_page(before, limit))
            return
        if path == "/api/inventory":
            self._send_json({"entities": data.entities})
            return
        if path == "/api/files":
            self._send_json({"files": data.files})
            return
        if path == "/api/reports":
            self._send_json({"reports": data.reports})
            return
        if path == "/api/terminal":
            limit = self._int(query, "limit", 160, 1, 500)
            self._send_json(
                {"lines": data.terminal_lines[-limit:], "total": data._terminal_total}
            )
            return
        if path == "/api/tools":
            limit = self._int(query, "limit", 60, 1, 500)
            self._send_json({"items": data.tool_items[-limit:], "total": data._tool_total})
            return
        if path == "/api/events":
            self._send_json({"events": data.event_items})
            return
        if path == "/api/preview":
            active = session_id or self.store.active_id()
            wanted = str((query.get("path") or [""])[0] or "").strip()
            self._preview_file(active, wanted)
            return
        if path == "/api/file-search":
            active = session_id or self.store.active_id()
            wanted = str((query.get("path") or [""])[0] or "").strip()
            needle = str((query.get("q") or [""])[0] or "").strip()
            limit = self._int(query, "limit", 200, 1, 1000)
            self._search_file(active, wanted, needle, limit)
            return
        if path == "/api/file-raw":
            active = session_id or self.store.active_id()
            if not active:
                self._error(404, "No active session.")
                return
            wanted = str((query.get("path") or [""])[0] or "")
            session_data = self.store.data(active)
            entry = next(
                (
                    item
                    for item in session_data.files
                    if item.get("path") == wanted and not item.get("missing")
                ),
                None,
            )
            absolute = str((entry or {}).get("absolutePath") or "")
            if not entry or not absolute:
                self._error(404, "File not found.")
                return
            session_dir = self.store.session_dir(active).resolve()
            try:
                file_path = Path(absolute).resolve()
            except OSError:
                self._error(404, "File not found.")
                return
            if file_path != session_dir and session_dir not in file_path.parents:
                self._error(403, "Invalid file path.")
                return
            if not file_path.is_file():
                self._error(404, "File not found.")
                return
            body = file_path.read_bytes()
            content_type = (
                mimetypes.guess_type(str(file_path))[0]
                or "application/octet-stream"
            )
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header(
                "Content-Disposition",
                f"attachment; filename*=UTF-8''{quote(file_path.name)}",
            )
            self.send_header("Cache-Control", "no-store")
            self._cors()
            self.end_headers()
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError, OSError):
                pass
            return
        if path == "/api/file":
            wanted = (query.get("path") or [""])[0]
            for item in data.files:
                if item["path"] == wanted:
                    self._send_json(item)
                    return
            self._error(404, "file not found")
            return
        self._error(404, "unknown endpoint")

    def _resolve_preview_path(self, session_id: str, target: str):
        if not target:
            raise ValueError("No file path.")
        from src import elwand_paths

        target = target.lstrip("/")
        if not target.startswith(("lst/", "dictionaries/", "rules/", "pocs/", "reports/")):
            raise ValueError("Preview is limited to inventory files.")
        directory = self.store.session_dir(session_id)
        if not directory.is_dir():
            raise FileNotFoundError("Session not found.")
        elwand_paths.set_session_dir(directory)

        candidates: list[tuple[Path, str]] = []
        for base, origin in (
            (directory / "workingdirectory", "session"),
            (directory, "session"),
        ):
            candidate = (base / target).resolve()
            try:
                base_resolved = base.resolve()
            except OSError:
                continue
            if candidate.is_file() and (
                candidate == base_resolved or base_resolved in candidate.parents
            ):
                candidates.append((candidate, origin))
        if not candidates:
            from src.elwand_paths import resolve_lst, resolve_rules

            name = Path(target).name
            resolved = None
            if target.startswith(("lst/", "dictionaries/")):
                resolved = resolve_lst(name)
            elif target.startswith("rules/"):
                resolved = resolve_rules(name)
            if resolved:
                candidate = Path(str(resolved)).resolve()
                source_root = SOURCE.resolve()
                if candidate.is_file() and (
                    candidate == source_root or source_root in candidate.parents
                ):
                    candidates.append((candidate, "stock"))
        if not candidates:
            raise FileNotFoundError(f"File not found: {target}")
        return target, candidates[0][0], candidates[0][1]

    def _preview_file(self, session_id: str, target: str) -> None:
        target, file_path, origin = self._resolve_preview_path(session_id, target)
        limit = None if target.startswith(("pocs/", "reports/")) else 1000
        preview: list[str] = []
        truncated = False
        try:
            with file_path.open("r", encoding="utf-8", errors="replace") as handle:
                for index, line in enumerate(handle):
                    if limit is not None and index >= limit:
                        truncated = True
                        break
                    preview.append(line.rstrip("\n\r"))
            size = file_path.stat().st_size
        except OSError as exc:
            self._error(500, f"Could not read file: {exc}")
            return
        self._send_json(
            {
                "ok": True,
                "path": target,
                "name": file_path.name,
                "source": origin,
                "size": size,
                "lines": preview,
                "truncated": truncated,
            }
        )

    def _search_file(self, session_id: str, target: str, needle: str, limit: int) -> None:
        if not needle:
            raise ValueError("Search query is empty.")
        target, file_path, origin = self._resolve_preview_path(session_id, target)
        lowered = needle.lower()
        matches = []
        truncated = False
        scanned = 0
        try:
            with file_path.open("r", encoding="utf-8", errors="replace") as handle:
                for line_number, line in enumerate(handle, 1):
                    scanned = line_number
                    text = line.rstrip("\n\r")
                    if lowered in text.lower():
                        matches.append({"line": line_number, "text": text})
                        if len(matches) >= limit:
                            truncated = True
                            break
            size = file_path.stat().st_size
        except OSError as exc:
            self._error(500, f"Could not read file: {exc}")
            return
        self._send_json(
            {
                "ok": True,
                "path": target,
                "name": file_path.name,
                "source": origin,
                "size": size,
                "query": needle,
                "matches": matches,
                "truncated": truncated,
                "scanned": scanned,
            }
        )

    # ── POST ────────────────────────────────────────────────────────────
    def _api_post(self, path: str, query: dict, body: dict) -> None:
        if path == "/api/ui-preferences":
            if self.settings is None:
                self._error(503, "Settings service is not available.")
                return
            self._send_json(self.settings.save_ui_preferences(body))
            return
        if path == "/api/skills":
            if self.settings is None:
                self._error(503, "Settings service is not available.")
                return
            self._send_json(self.settings.skills_action(body))
            return
        if path.startswith("/api/settings"):
            if self.settings is None:
                self._error(503, "Settings service is not available.")
                return
            if path == "/api/settings/prompts":
                self._send_json(self.settings.save_prompts(body))
                return
            if path == "/api/settings/preferences":
                self._send_json(self.settings.set_preference(body))
                return
            if path == "/api/settings/search-engines":
                action = str(body.get("action") or "save").strip().lower()
                if action == "save":
                    self._send_json(self.settings.save_search_engines(body))
                    return
                if action == "test":
                    self._send_json(self.settings.test_search_engine(body))
                    return
                raise ValueError(f"Unknown search engines action: {action}")
            if path == "/api/settings/models/detect":
                self._send_json(self.settings.detect_models(body))
                return
            if path == "/api/settings/models":
                action = str(body.get("action") or "").strip()
                if action == "save_provider":
                    self._send_json(self.settings.save_provider(body))
                    return
                if action == "delete_provider":
                    self._send_json(self.settings.delete_provider(body))
                    return
                if action == "set_active":
                    self._send_json(self.settings.set_active_provider(body))
                    return
                if action == "save_config":
                    self._send_json(self.settings.save_models(body))
                    return
                raise ValueError(f"Unknown models action: {action}")
            raise ValueError("Unknown settings endpoint.")
        match_format = re.match(r"^/api/traffic/([^/]+)/format$", path)
        if match_format:
            session_id = str(body.get("session") or self.store.active_id() or "")
            if not session_id:
                raise ValueError("No session.")
            detail = traffic_store.get_exchange(
                self.store.session_dir(session_id),
                unquote(match_format.group(1)),
            )
            if detail is None:
                self._error(404, "Traffic exchange not found.")
                return
            response_body = detail.get("resp_body") or {}
            if response_body.get("base64"):
                self._send_json(
                    {
                        "ok": False,
                        "error": "Binary response cannot be formatted.",
                        "text": "",
                    }
                )
                return
            language = str(body.get("language") or "").strip().lower()
            if not language:
                language = format_service.language_for(
                    detail.get("path") or "", detail.get("content_type") or ""
                )
            self._send_json(
                format_service.format_text(language, response_body.get("text") or "")
            )
            return
        if path == "/api/services/toggle":
            key = str(body.get("key") or "").strip()
            enable = bool(body.get("on", body.get("enable", False)))
            if not key:
                raise ValueError("Missing service key.")
            if key.startswith("wifi:"):
                active = self.store.active_id()
                if active:
                    try:
                        from src import elwand_paths

                        elwand_paths.set_session_dir(self.store.session_dir(active))
                    except Exception:
                        pass
            result = service_manager.manager.toggle(key, enable)
            self._send_json(result)
            return
        if path == "/api/wifi/channel":
            self._send_json(
                wifi_service.service.lock_channel(body.get("channel"))
            )
            return
        if path == "/api/shells/send":
            try:
                sid = int(body.get("id") or 0)
            except (TypeError, ValueError) as exc:
                raise ValueError("Invalid shell id.") from exc
            if not sid:
                raise ValueError("Missing shell id.")
            mode = str(body.get("mode") or "command")
            data = body.get("data")
            self._send_json(
                shell_service.send(
                    sid,
                    "" if data is None else str(data),
                    mode,
                    rows=body.get("rows"),
                    cols=body.get("cols"),
                )
            )
            return
        if path == "/api/shells/agent":
            try:
                sid = int(body.get("id") or 0)
            except (TypeError, ValueError) as exc:
                raise ValueError("Invalid shell id.") from exc
            if not sid:
                raise ValueError("Missing shell id.")
            enabled = body.get("enabled")
            self._send_json(
                shell_service.set_agent_access(
                    sid, None if enabled is None else bool(enabled)
                )
            )
            return
        if path == "/api/shells/close":
            try:
                sid = int(body.get("id") or 0)
            except (TypeError, ValueError) as exc:
                raise ValueError("Invalid shell id.") from exc
            if not sid:
                raise ValueError("Missing shell id.")
            self._send_json(shell_service.close(sid))
            return
        if path == "/api/requests/send":
            session_id = str(body.get("session") or self.store.active_id() or "")
            if not session_id:
                raise ValueError("No session.")
            self._ensure_proxy(session_id)
            proxy = getattr(self, "proxy", None)
            status = proxy.status() if proxy is not None else {}
            result = repeater_service.send_request(
                method=str(body.get("method") or "GET"),
                url=str(body.get("url") or ""),
                headers=body.get("headers") if isinstance(body.get("headers"), list) else [],
                body=str(body.get("body") or ""),
                proxy_url=str(status.get("proxy") or ""),
                ca_cert=str(status.get("ca") or ""),
            )
            self._send_json(result, 200 if result.get("ok") else 502)
            return
        if path == "/api/tombstones":
            session_id = str(body.get("session") or self.store.active_id() or "")
            entity_id = str(body.get("id") or "").strip()
            if not session_id or not entity_id:
                raise ValueError("Missing session or entity id.")
            ids = self.store.set_tombstone(
                session_id, entity_id, bool(body.get("tombstone", True))
            )
            self._send_json({"ok": True, "ids": ids})
            return
        if path == "/api/file-save":
            session_id = str(body.get("session") or self.store.active_id() or "")
            if not session_id:
                raise ValueError("No session.")
            target = str(body.get("path") or "").strip().lstrip("/")
            content = body.get("content")
            if not target.startswith("pocs/"):
                raise ValueError("Only POC files can be edited.")
            relative = Path(target)
            if relative.is_absolute() or ".." in relative.parts:
                raise ValueError("Invalid file path.")
            if not isinstance(content, str):
                raise ValueError("Invalid file content.")
            session_dir = self.store.session_dir(session_id)
            if not session_dir.is_dir():
                raise FileNotFoundError("Session not found.")
            base = (session_dir / "workingdirectory" / "pocs").resolve()
            target_path = (session_dir / "workingdirectory" / relative).resolve()
            if target_path != base and base not in target_path.parents:
                raise ValueError("Invalid file path.")
            target_path.parent.mkdir(parents=True, exist_ok=True)
            temporary = target_path.with_suffix(target_path.suffix + ".tmp")
            temporary.write_text(content, encoding="utf-8")
            os.replace(temporary, target_path)
            self.store.invalidate(session_id)
            self._send_json(
                {
                    "ok": True,
                    "path": target,
                    "size": len(content.encode("utf-8")),
                }
            )
            return
        if path == "/api/agent/chat":
            if self.agent is None:
                self._error(503, "Agent service is not available.")
                return
            session_id = str(body.get("session") or self.store.active_id() or "")
            if not session_id:
                raise ValueError("No session.")
            self._ensure_proxy(session_id)
            result = self.agent.chat(
                session_id,
                str(body.get("text") or ""),
                str(body.get("mode") or "agent"),
                message_id=str(body.get("id") or "").strip() or None,
            )
            self._send_json(result, 202)
            return
        if path == "/api/agent/stop":
            if self.agent is None:
                self._error(503, "Agent service is not available.")
                return
            session_id = str(body.get("session") or self.store.active_id() or "")
            self._send_json(self.agent.stop(session_id))
            return
        if path == "/api/agent/compact":
            if self.agent is None:
                self._error(503, "Agent service is not available.")
                return
            session_id = str(body.get("session") or self.store.active_id() or "")
            self._send_json(self.agent.compact(session_id), 202)
            return
        if path == "/api/console/stop":
            if self.console is None:
                self._error(503, "Console service is not available.")
                return
            session_id = str(body.get("session") or self.store.active_id() or "")
            if not session_id:
                raise ValueError("No session.")
            self._send_json(self.console.stop(session_id))
            return
        if path == "/api/console":
            if self.console is None:
                self._error(503, "Console service is not available.")
                return
            session_id = str(body.get("session") or self.store.active_id() or "")
            if not session_id:
                raise ValueError("No session.")
            self._ensure_proxy(session_id)
            self._send_json(
                self.console.execute(session_id, str(body.get("command") or ""))
            )
            return
        if path == "/api/tools/run":
            if self.tools is None:
                self._error(503, "Tools service is not available.")
                return
            session_id = str(body.get("session") or self.store.active_id() or "")
            if not session_id:
                raise ValueError("No session.")
            self._ensure_proxy(session_id)
            self._send_json(
                self.tools.execute(
                    session_id,
                    str(body.get("tool") or ""),
                    body.get("options") if isinstance(body.get("options"), dict) else {},
                )
            )
            return
        if path == "/api/tools/resolve":
            if self.tools is None:
                self._error(503, "Tools service is not available.")
                return
            session_id = str(body.get("session") or self.store.active_id() or "")
            if not session_id:
                raise ValueError("No session.")
            self._send_json(
                self.tools.resolve_target(
                    session_id, str(body.get("target") or "")
                )
            )
            return
        if path == "/api/tools/save":
            if self.tools is None:
                self._error(503, "Tools service is not available.")
                return
            session_id = str(body.get("session") or self.store.active_id() or "")
            if not session_id:
                raise ValueError("No session.")
            self._send_json(self.tools.save_results(session_id))
            return
        if path == "/api/tools/clear":
            if self.tools is None:
                self._error(503, "Tools service is not available.")
                return
            session_id = str(body.get("session") or self.store.active_id() or "")
            if not session_id:
                raise ValueError("No session.")
            self._send_json(self.tools.clear(session_id))
            return
        if path == "/api/tools/stop":
            if self.tools is None:
                self._error(503, "Tools service is not available.")
                return
            session_id = str(body.get("session") or self.store.active_id() or "")
            self._send_json(self.tools.stop(session_id))
            return
        if path == "/api/sessions":
            session = self.store.create(
                name=body.get("name"),
                target=str(body.get("target") or ""),
                notes=str(body.get("notes") or ""),
                activate=bool(body.get("activate", True)),
            )
            self._sync_proxy()
            self._send_json(
                {
                    "session": session,
                    "active": self.store.active_id(),
                    "sessions": self.store.list_sessions(),
                },
                201,
            )
            return
        if path == "/api/sessions/import":
            raw_path = str(body.get("path") or "file.zip").strip()
            candidate = Path(raw_path)
            if not candidate.is_absolute():
                candidate = (ROOT / candidate).resolve()
            session = self.store.import_zip(
                candidate, activate=bool(body.get("activate", False))
            )
            self._sync_proxy()
            self._send_json(
                {
                    "session": session,
                    "active": self.store.active_id(),
                    "sessions": self.store.list_sessions(),
                },
                201,
            )
            return
        match = re.match(r"^/api/sessions/([^/]+)/mutate$", path)
        if match:
            session_id = unquote(match.group(1))
            action = str(body.get("action") or "")
            kind = str(body.get("kind") or "")
            result = self.store.mutate(
                session_id,
                action,
                kind,
                body.get("data") if isinstance(body.get("data"), dict) else {},
            )
            if action.lower() == "delete" and kind.lower() in {"wifi", "all"}:
                wifi_service.service.reset()
            self._send_json(result)
            return
        match = re.match(r"^/api/sessions/([^/]+)/activate$", path)
        if match:
            session = self.store.activate(unquote(match.group(1)))
            self._sync_proxy()
            self._send_json(
                {
                    "session": session,
                    "active": self.store.active_id(),
                    "sessions": self.store.list_sessions(),
                }
            )
            return
        self._error(404, "unknown endpoint")

    # ── PATCH ───────────────────────────────────────────────────────────
    def _api_patch(self, path: str, query: dict, body: dict) -> None:
        match = re.match(r"^/api/sessions/([^/]+)$", path)
        if match:
            session = self.store.rename(
                unquote(match.group(1)), str(body.get("name") or "")
            )
            self._send_json(
                {
                    "session": session,
                    "active": self.store.active_id(),
                    "sessions": self.store.list_sessions(),
                }
            )
            return
        self._error(404, "unknown endpoint")

    # ── DELETE ──────────────────────────────────────────────────────────
    def _api_delete(self, path: str, query: dict) -> None:
        match = re.match(r"^/api/sessions/([^/]+)$", path)
        if match:
            session_id = unquote(match.group(1))
            if self.console is not None:
                status = self.console.status(session_id)
                if status.get("running"):
                    self._error(
                        409,
                        "A console job is running in this session. Stop it first.",
                    )
                    return
            if self.tools is not None:
                status = self.tools.status(session_id)
                if status.get("running"):
                    self._error(
                        409,
                        "A tool is running in this session. Stop it first.",
                    )
                    return
            self.store.delete(session_id)
            self._sync_proxy()
            self._send_json(
                {
                    "ok": True,
                    "active": self.store.active_id(),
                    "sessions": self.store.list_sessions(),
                }
            )
            return
        self._error(404, "unknown endpoint")

    # ── static build ────────────────────────────────────────────────────
    def _static(self, path: str) -> None:
        index = DIST / "index.html"
        if not index.exists():
            self._send_json(
                {
                    "error": "dist/ not built",
                    "hint": "Use the Vite dev server (npm run dev) or run npm run build",
                },
                404,
            )
            return
        relative = unquote(path).lstrip("/")
        if not relative or relative == "index.html":
            target = index
        else:
            target = (DIST / relative).resolve()
            if DIST.resolve() not in target.parents and target != DIST.resolve():
                self._error(400, "invalid path")
                return
            if not target.is_file():
                target = index
        content_type = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        if target.suffix == ".html":
            cache = "no-store"
        elif "/assets/" in str(target):
            cache = "public, max-age=31536000, immutable"
        else:
            cache = "public, max-age=3600"
        self._send_bytes(target.read_bytes(), content_type, cache=cache)


def main() -> None:
    parser = argparse.ArgumentParser(description="Elwand live session API")
    parser.add_argument("--home", default=os.environ.get("ELWAND_HOME", ""))
    parser.add_argument("--sessions-dir", default=os.environ.get("ELWAND_SESSIONS_DIR", ""))
    parser.add_argument(
        "--import-zip",
        default=os.environ.get("NICE_ELWAND_IMPORT_ZIP", str(DEFAULT_SESSION)),
        help="optional ZIP to import once if its session id is not present",
    )
    parser.add_argument("--host", default=os.environ.get("ELWAND_HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("ELWAND_PORT", "8010")))
    parser.add_argument(
        "--no-redact",
        action="store_true",
        help="serve the raw session content, including secrets (local only)",
    )
    parser.add_argument(
        "--token",
        default=os.environ.get("ELWAND_ACCESS_TOKEN", ""),
        help="require this token (cookie set after /?token=...) before serving",
    )
    args = parser.parse_args()
    Handler.access_token = str(args.token or "")

    try:
        store = SessionStore(
            home=args.home or None,
            sessions_dir=args.sessions_dir or None,
            import_zip=args.import_zip or None,
        )
    except Exception as exc:  # noqa: BLE001 - startup diagnostics
        print(f"Failed to open session store: {exc}", file=sys.stderr)
        raise SystemExit(1)

    Handler.store = store
    try:
        from proxy_service import ProxyService

        Handler.proxy = ProxyService(store)
        active_for_proxy = store.active_id()
        if active_for_proxy:
            Handler.proxy.start(active_for_proxy)
            print(f"  proxy   : {Handler.proxy.proxy_url} (session {active_for_proxy})")
        else:
            print("  proxy   : waiting for a session")
    except Exception as exc:  # noqa: BLE001
        print(f"Traffic proxy unavailable: {exc}", file=sys.stderr)
        raise SystemExit(1)
    try:
        from agent_service import AgentService
        Handler.agent = AgentService(store)
    except Exception as exc:  # noqa: BLE001
        print(f"Agent service unavailable: {exc}", file=sys.stderr)
        Handler.agent = None
    try:
        from console_service import ConsoleService
        Handler.console = ConsoleService(
            store,
            engine_lock=getattr(Handler.agent, "_engine_lock", None),
            agent=Handler.agent,
        )
    except Exception as exc:  # noqa: BLE001
        print(f"Console service unavailable: {exc}", file=sys.stderr)
        Handler.console = None
    if Handler.console is not None:
        store.engine_lock = Handler.console._engine_lock
    try:
        Handler.settings = settings_service.SettingsService(store)
        Handler.settings.agent = Handler.agent
    except Exception as exc:
        print(f"Settings service unavailable: {exc}", file=sys.stderr)
        Handler.settings = None
    try:
        from tool_service import ToolService
        Handler.tools = ToolService(
            store, engine_lock=getattr(Handler.agent, "_engine_lock", None)
        )
    except Exception as exc:  # noqa: BLE001
        print(f"Tools service unavailable: {exc}", file=sys.stderr)
        Handler.tools = None
    try:
        from traffic_ingest import TrafficIngest

        Handler.ingest = TrafficIngest(store).start()
        print("  ingest  : proxy traffic -> inventory")
    except Exception as exc:  # noqa: BLE001
        print(f"Traffic ingest unavailable: {exc}", file=sys.stderr)
        Handler.ingest = None
    Handler.redact = not args.no_redact
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    server.daemon_threads = True

    import signal

    def _shutdown_handler(signum, frame):  # noqa: ARG001
        raise SystemExit(0)

    signal.signal(signal.SIGTERM, _shutdown_handler)
    signal.signal(signal.SIGINT, _shutdown_handler)

    active = store.active_meta()
    sessions = store.list_sessions()
    print("Elwand — live session store")
    print(f"  home    : {store.home}")
    print(f"  sessions: {store.sessions_root}  ({len(sessions)} sessions)")
    print(f"  active  : {active.get('name')} ({active.get('id')})")
    print(f"  agent   : {'ready' if Handler.agent is not None else 'unavailable'}")
    print(f"  console : {'ready' if Handler.console is not None else 'unavailable'}")
    print(f"  tools   : {'ready' if Handler.tools is not None else 'unavailable'}")
    print(f"  settings: {'ready' if Handler.settings is not None else 'unavailable'}")
    print(f"  redact  : {'on' if Handler.redact else 'OFF (raw session)'}")
    print(f"  API     : http://{args.host}:{args.port}/api")
    if (DIST / "index.html").exists():
        print(f"  UI      : http://{args.host}:{args.port}/")
    else:
        print("  UI      : npm run dev  →  http://localhost:5199")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
